import fs from 'node:fs/promises';
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.mjs':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8', '.webmanifest':'application/manifest+json', '.svg':'image/svg+xml', '.png':'image/png' };
const assets = {};
async function collect(directory, prefix = '') {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'server') continue;
    const filename = path.join(directory, entry.name);
    const route = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) await collect(filename, route);
    else if (entry.isFile()) assets[route] = { body: (await fs.readFile(filename)).toString('base64'), type: types[path.extname(entry.name)] || 'application/octet-stream' };
  }
}
const cloudBundle = await build({ entryPoints: [path.join(root, 'cloud-runtime.mjs')], bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022' });
await fs.mkdir(dist, { recursive: true });
await fs.writeFile(path.join(dist, 'cloud-bundle.js'), cloudBundle.outputFiles[0].text);
await collect(dist);
const wrap = async (filename, name, exposed) => {
  const source = (await fs.readFile(path.join(root, filename), 'utf8')).replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  return `const ${name} = (() => {\n${source}\nreturn { ${exposed.join(', ')} };\n})();\n`;
};
let worker = `import { createReminderService } from './backend/reminders.mjs';\n`;
worker += await wrap('dist/paper-feedback.mjs', 'paperFeedback', ['validatePaperModules']);
worker += 'const { validatePaperModules } = paperFeedback;\n';
worker += await wrap('dist/engine.mjs', 'engine', ['validateBackup']);
worker += await wrap('dist/legacy.mjs', 'legacy', ['parseLegacy']);
worker += 'const { validateBackup } = engine;\nconst { parseLegacy } = legacy;\n';
worker += await wrap('backend/api.mjs', 'api', ['HttpError', 'createApiHandler']);
worker += 'const { HttpError, createApiHandler } = api;\n';
worker += await wrap('backend/cloud-store.mjs', 'storage', ['CloudStore']);
worker += `const ASSETS = ${JSON.stringify(assets)};\n`;
worker += `
export default {
  async scheduled(event,env,ctx){ctx.waitUntil(createReminderService(new storage.CloudStore(env.DB,env.BUCKET),env).run());},
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      const store=new storage.CloudStore(env.DB,env.BUCKET);
      const handler = createApiHandler(store, req => req.headers.get('oai-authenticated-user-id'), 'cloud',createReminderService(store,env));
      return handler(request);
    }
    if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405 });
    const asset = ASSETS[url.pathname === '/' ? '/index.html' : url.pathname];
    if (!asset) return new Response('Not found', { status: 404 });
    return new Response(request.method === 'HEAD' ? null : Uint8Array.from(atob(asset.body), c => c.charCodeAt(0)), {
      headers: { 'Content-Type': asset.type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }
    });
  }
};
`;
const bundled=await build({stdin:{contents:worker,resolveDir:root,sourcefile:'worker-entry.mjs'},bundle:true,write:false,format:'esm',platform:'browser',target:'es2022'});worker=bundled.outputFiles[0].text;
await fs.mkdir(path.join(dist, 'server'), { recursive: true });
await fs.mkdir(path.join(dist, '.openai'), { recursive: true });
await fs.writeFile(path.join(dist, 'server/index.js'), worker);
await fs.copyFile(path.join(root, '.openai/hosting.json'), path.join(dist, '.openai/hosting.json'));
await fs.cp(path.join(root, 'drizzle'), path.join(dist, '.openai/drizzle'), { recursive: true });
const built = await import(`data:text/javascript;base64,${Buffer.from(worker).toString('base64')}`);
if (typeof built.default?.fetch !== 'function') throw new Error('Worker fetch 导出无效');
const home = await built.default.fetch(new Request('https://example.test/'), {});
if (home.status !== 200 || !(await home.text()).includes('知进')) throw new Error('Worker 首页资源验证失败');
const unauthenticated = await built.default.fetch(new Request('https://example.test/api/state'), {});
if (unauthenticated.status !== 401) throw new Error('Worker 身份验证失败');
console.log(`已构建独立 Worker，包含 ${Object.keys(assets).length} 个前端资源；首页与匿名访问验证通过。`);
