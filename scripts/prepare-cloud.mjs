import fs from 'node:fs/promises';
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
console.log('已同步：从 web/ 刷新前端资源到 dist/');
