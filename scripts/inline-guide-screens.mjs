/**
 * 把「知进-全流程使用文档.html」引用的截图内联为 data URI，使单个 HTML 文件可独立打开。
 * 背景：文档通过聊天/邮件/网盘单独分享或部署到子路径时，同级的 screenshots/ 目录往往不存在，
 * 相对路径 src="screenshots/xx.png" 会 404，用户看到图片空白。
 *
 * 幂等：为每个 <img> 记录 data-file="screenshots/xx.png"，之后重复执行只更新 base64，
 * 因此 tests/capture-user-guide-screens.mjs 重新生成截图后再跑一次本脚本即可同步。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const docsDir = path.join(root, 'docs');
const htmlPath = path.join(docsDir, '知进-全流程使用文档.html');
const mimeFor = extension => ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' })[extension] || 'application/octet-stream';

let html = readFileSync(htmlPath, 'utf8');
let inlined = 0;

html = html.replace(/<img\b([^>]*)>/g, (tag, attributes) => {
  let file = /\bdata-file="([^"]+)"/.exec(attributes)?.[1];
  if (!file) {
    const src = /\bsrc="([^"]+)"/.exec(attributes)?.[1] || '';
    if (!src.startsWith('screenshots/')) return tag;
    file = src;
  }
  const bytes = readFileSync(path.join(docsDir, file));
  const dataUri = `data:${mimeFor(path.extname(file).toLowerCase())};base64,${bytes.toString('base64')}`;
  let next = attributes.replace(/\bsrc="[^"]*"/, `src="${dataUri}"`);
  if (!/\bdata-file="/.test(next)) next += ` data-file="${file}"`;
  inlined += 1;
  return `<img${next}>`;
});

writeFileSync(htmlPath, html);
console.log(`已内联 ${inlined} 张截图到 ${path.relative(root, htmlPath)}，文档可脱离 screenshots 目录独立打开。`);
