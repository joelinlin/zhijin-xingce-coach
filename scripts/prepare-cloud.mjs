import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const web = path.join(root, 'web');

const exists = async (target) => {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
};

if (!await exists(web)) throw new Error(`缺少前端资源目录：${web}`);
// 发布沙箱可能复用上一次的 dist/；每次都以 web/ 镜像刷新前端资源，
// 但保留 dist/server、dist/.openai 等云端专用目录，不删除现有数据。
await fs.mkdir(dist, { recursive: true });
await fs.cp(web, dist, { recursive: true, force: true });
// P3-1 版本号单一来源：发布沙箱走 npm install(postinstall) → npm start 路径时
// 不会执行 npm run build，这里按 package.json 注入，页脚不得留 __APP_VERSION__ 占位符。
const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const indexHtml = await fs.readFile(path.join(web, 'index.html'), 'utf8');
if (!indexHtml.includes('__APP_VERSION__')) throw new Error('web/index.html 缺少 __APP_VERSION__ 占位符，无法注入版本号');
await fs.writeFile(path.join(dist, 'index.html'), indexHtml.split('__APP_VERSION__').join(pkg.version), 'utf8');
// P2-2 应用壳清单注入：npm start 路径没有内容指纹产物，按规范文件名推导预缓存清单，
// 推导规则与 scripts/build.mjs 一致（HTML 引用资源 + 入口 app.js）。
const shellRefs = [...new Set([...indexHtml.matchAll(/(?:href|src)="\.\/([^"]+)"/g)].map(match => match[1]))];
const shellAssets = [...new Set(['/index.html', ...shellRefs.map(ref => `/${ref}`), '/app.js'])];
// 应用壳版本必须包含资源内容摘要：发布沙箱路径无内容指纹文件名，
// 若只按版本号+文件名计算，源码更新而版本号未升时 Service Worker 缓存永不失效。
const shellContentHash = crypto.createHash('sha256');
for (const ref of shellAssets) {
  const file = path.join(dist, ref);
  try {
    shellContentHash.update(await fs.readFile(file));
  } catch {
    shellContentHash.update(ref);
  }
  shellContentHash.update('|');
}
const shellVersion = crypto.createHash('sha256').update(`${pkg.version}|${shellAssets.join('|')}|${shellContentHash.digest('hex')}`).digest('hex').slice(0, 16);
const workerSource = await fs.readFile(path.join(web, 'notification-worker.js'), 'utf8');
if (!workerSource.includes('__APP_SHELL_VERSION__') || !workerSource.includes('__APP_SHELL_ASSETS_JSON__'))
  throw new Error('notification-worker.js 缺少应用壳占位符，无法注入');
await fs.writeFile(path.join(dist, 'notification-worker.js'),
  workerSource.split('__APP_SHELL_VERSION__').join(shellVersion).split('__APP_SHELL_ASSETS_JSON__').join(JSON.stringify(shellAssets)),
  'utf8');
console.log(`已同步：从 web/ 刷新前端资源到 dist/，版本号 ${pkg.version} 与应用壳清单（${shellAssets.length} 资源）已注入`);
