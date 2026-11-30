// 跨环境解析测试夹具组件（CDN 库与旧站词库）。
// 原脚本读取原开发机 /tmp 中手工抓取的副本；此解析器按顺序尝试：
// ZHIJIN_VENDOR_DIR → /tmp/zhijin-old-inspect 与 /tmp/zhijin46-old → 项目 .cache/vendor → 按官方地址下载并缓存。
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CACHE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.cache', 'vendor');

const URLS = {
  'pdf-4.10.38.mjs': ['https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs', 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.mjs'],
  'pdf-worker-4.10.38.mjs': ['https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs', 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.mjs'],
  'xlsx-0.20.3.cjs': ['https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js'],
  'lib-chengyu.js': ['https://3a45262a03144113b1fb621f704123d3.app.workbuddy.link/assets/lib-chengyu.js?v=4.1.3&sharecode=KZ53SBYKBR'],
  'lib-shibi.js': ['https://3a45262a03144113b1fb621f704123d3.app.workbuddy.link/assets/lib-shibi.js?v=4.1.3&sharecode=KZ53SBYKBR'],
};

async function download(url, target) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`下载失败 ${response.status}：${url}`);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, Buffer.from(await response.arrayBuffer()));
}

export async function ensureVendorFile(name, urls) {
  const candidates = [process.env.ZHIJIN_VENDOR_DIR && path.join(process.env.ZHIJIN_VENDOR_DIR, name),
    path.join('/tmp/zhijin-old-inspect', name), path.join('/tmp/zhijin46-old', name), path.join(CACHE, name)].filter(Boolean);
  for (const p of candidates) if (existsSync(p)) return p;
  const sources = urls || URLS[name] || [];
  const target = path.join(CACHE, name);
  for (const url of sources) {
    try { await download(url, target); console.log(`[vendor] 已缓存 ${name} ← ${url}`); return target; }
    catch (error) { console.warn(`[vendor] ${error.message}`); }
  }
  throw new Error(`缺少测试夹具 ${name}。请设置 ZHIJIN_VENDOR_DIR，或联网后重试（自动下载到 .cache/vendor）。`);
}
