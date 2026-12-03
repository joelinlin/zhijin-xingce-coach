import test from 'node:test';
import assert from 'node:assert/strict';
import { formatImportError, readStudyFiles } from '../dist/import-files.mjs';

const file = (name, text = '', type = 'text/plain') => new File([text], name, { type });
const hasThreeParts = message => /行号\s*\d+/.test(message) && /字段「[^」]+」/.test(message) && /原因：\S+/.test(message);

test('导入错误格式统一包含字段 / 行号 / 原因三要素', () => {
  const message = formatImportError({ field: '模块', line: 7, reason: '模块“资炓分析”未识别' });
  assert.match(message, /行号 7/);
  assert.match(message, /字段「模块」/);
  assert.match(message, /原因：模块“资炓分析”未识别/);
  assert.ok(hasThreeParts(message));
  assert.ok(hasThreeParts(formatImportError({ reason: '未知错误' })));
});

test('含已知错误字段的文件，所有失败提示三要素覆盖率 100%', async () => {
  const result = await readStudyFiles([
    file('bad.exe', 'x', 'application/octet-stream'),
    { name: 'huge.txt', size: 11 * 1024 * 1024 },
    file('empty.txt', '   '),
    file('gif.png', 'x', 'image/gif'),
    file('bad.csv', '题号,模块\n1,资炓分析'),
  ]);
  assert.ok(result.warnings.length >= 4);
  for (const warning of result.warnings) {
    assert.ok(hasThreeParts(warning), `缺少三要素：${warning}`);
  }
  assert.ok(result.warnings.some(warning => warning.includes('字段「文件」') && /不支持该格式/.test(warning)));
  assert.ok(result.warnings.some(warning => /超过10MB上限/.test(warning)));
  assert.ok(result.warnings.some(warning => /没有可读取的文字/.test(warning)));
});

test('PDF 页级失败同样保留三要素，且不改变原有可恢复行为', async () => {
  globalThis.pdfjsLib = {
    GlobalWorkerOptions: {},
    getDocument: () => ({ promise: Promise.resolve({ numPages: 2, getPage: async number => {
      if (number === 1) throw Error('页面损坏');
      return { getTextContent: async () => ({ items: [{ str: '第二页可用', transform: [1, 0, 0, 1, 0, 100], hasEOL: true }] }), cleanup() {} };
    } }), destroy() {} }),
  };
  const result = await readStudyFiles([file('report.pdf', '', 'application/pdf')]);
  assert.ok(result.warnings.every(hasThreeParts));
  assert.match(result.warnings[0], /字段「PDF页」/);
  assert.match(result.warnings[0], /第1页读取失败/);
  assert.match(result.text, /第二页可用/);
});
