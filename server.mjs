import http from 'node:http';
import zlib from 'node:zlib';
import { createReminderService } from './backend/reminders.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { createApiHandler } from './backend/api.mjs';
import { LocalStore } from './backend/local-store.mjs';

const root = path.resolve(fileURLToPath(new URL('./dist/', import.meta.url)));
export const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.mjs':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8', '.webmanifest':'application/manifest+json', '.svg':'image/svg+xml', '.png':'image/png' };
const FINGERPRINT = /\.[a-f0-9]{12}\.(js|mjs|css|png|svg|webmanifest|json)$/;
const COMPRESSIBLE = /\.(html|js|mjs|css|json|webmanifest|svg)$/i;

/** 内容指纹资源 immutable；HTML 与未带指纹的规范文件名保持 no-cache。 */
export function cacheControlFor(filename) {
  return FINGERPRINT.test(path.basename(filename))
    ? 'public, max-age=31536000, immutable'
    : 'no-cache';
}

export function createServer({ dataDirectory = process.env.DATA_DIR || fileURLToPath(new URL('./.local-data/', import.meta.url)) } = {}) {
  const store=new LocalStore(dataDirectory),reminders=createReminderService(store,process.env);
  const publicDeploy = process.env.PUBLIC_DEPLOY === 'true' || (process.env.PUBLIC_DEPLOY !== 'false' && Boolean(process.env.PORT));
  const api = createApiHandler(store, () => 'local-user', 'local',reminders);
  const timer=process.env.PUSH_SCHEDULER_ENABLED==='true'?setInterval(()=>reminders.run().catch(()=>{}),60000):null;timer?.unref();
  const server=http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (!publicDeploy && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) { res.writeHead(403); res.end('Local access only'); return; }
      if (url.pathname.startsWith('/api/')) {
        const request = new Request(url, {
          method: req.method, headers: req.headers,
          ...(!['GET', 'HEAD'].includes(req.method) ? { body: Readable.toWeb(req), duplex: 'half' } : {}),
        });
        const response = await api(request);
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); res.end(); return; }
      const pathname = decodeURIComponent(url.pathname);
      if (pathname.split('/').some(part => part.startsWith('.')) || pathname.startsWith('/server/')) { res.writeHead(404); res.end('Not found'); return; }
      const filename = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
      if (!filename.startsWith(`${root}${path.sep}`)) { res.writeHead(403); res.end(); return; }
      const body = await fs.readFile(filename);
      const headers = { 'Content-Type':types[path.extname(filename)] || 'application/octet-stream', 'Cache-Control':cacheControlFor(filename), 'X-Content-Type-Options':'nosniff' };
      let payload = body;
      if (req.method !== 'HEAD' && COMPRESSIBLE.test(filename) && body.length > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
        payload = zlib.gzipSync(body);
        headers['Content-Encoding'] = 'gzip';
        headers['Vary'] = 'Accept-Encoding';
      }
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : payload);
    } catch { res.writeHead(404); res.end('Not found'); }
  });
  server.on('close',()=>{if(timer)clearInterval(timer);});return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4173);
  const publicDeploy = process.env.PUBLIC_DEPLOY === 'true' || (process.env.PUBLIC_DEPLOY !== 'false' && Boolean(process.env.PORT));
  const host = publicDeploy ? '0.0.0.0' : '127.0.0.1';
  createServer().listen(port, host, () => console.log(`${host === '0.0.0.0' ? 'Public' : 'Local'}: http://${host}:${port}`));
}
