import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const html = readFileSync(fileURLToPath(new URL('../docs/知进-全流程使用文档.html', import.meta.url)), 'utf8');
const images = [...html.matchAll(/<img\b([^>]*)>/g)].map(match => match[1]);

test('指导文档截图全部内联，脱离 screenshots 目录也能独立打开', () => {
  assert.equal(images.length, 10);
  assert.doesNotMatch(html, /<img[^>]+src="screenshots\//, '不应残留相对路径引用');
  for (const attributes of images) {
    const file = /\bdata-file="([^"]+)"/.exec(attributes)?.[1];
    const src = /\bsrc="([^"]+)"/.exec(attributes)?.[1];
    assert.ok(file, '每张图片需要 data-file 以便重新生成截图后同步');
    assert.match(file, /^screenshots\/[\w-]+\.png$/);
    assert.ok(src?.startsWith('data:image/png;base64,'), `${file} 未内联为 PNG data URI`);
    const bytes = Buffer.from(src.slice('data:image/png;base64,'.length), 'base64');
    assert.ok(bytes.length > 5000, `${file} 的 base64 内容过小`);
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} 不是有效 PNG`);
  }
});
