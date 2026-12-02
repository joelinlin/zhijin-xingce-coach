import test from 'node:test';
import assert from 'node:assert/strict';

const image = name => ({ name, type: 'image/png', size: 1024 });
let moduleCount = 0;

async function installTesseract(t, workerFactory) {
  const state = { created: 0, terminated: 0, options: null };
  const worker = {
    async recognize(file) {
      state.options?.logger?.({ status: 'recognizing text', progress: 0.5 });
      state.seen ??= [];
      state.seen.push(file.name);
      return { data: { text: `识别 ${file.name}`, confidence: 92, blocks: [{ text: file.name }] } };
    },
    async terminate() { state.terminated++; },
  };
  globalThis.Tesseract = {
    async createWorker(languages, cores, options) {
      state.created++;
      state.languages = languages;
      state.options = options;
      return workerFactory?.(worker, state) ?? worker;
    },
  };
  t.after(() => { delete globalThis.Tesseract; });
  const { recognizeScreenshots } = await import(`../dist/ocr.mjs?worker-test=${++moduleCount}`);
  return { recognizeScreenshots, state, worker };
}

test('连续识别多张截图只创建一次 worker，语言包与进度回调复用', async t => {
  const { recognizeScreenshots, state } = await installTesseract(t);
  const phases = [];
  const first = await recognizeScreenshots([image('第一张.png')], p => phases.push(p.phase));
  const second = await recognizeScreenshots([image('第二张.png')], p => phases.push(p.phase));
  assert.equal(state.created, 1);
  assert.equal(state.terminated, 0);
  assert.deepEqual(state.seen, ['第一张.png', '第二张.png']);
  assert.deepEqual(state.languages, ['chi_sim', 'eng']);
  assert.equal(first[0].text, '识别 第一张.png');
  assert.equal(second[0].blocks[0].text, '第二张.png');
  assert.ok(phases.includes('recognizing text'));
});

test('并发识别排队共用 worker，取消后重建而不是复用已终止的 worker', async t => {
  const { recognizeScreenshots, state, worker } = await installTesseract(t, async (current, info) => {
    if (info.created === 1) {
      current.recognize = async file => {
        info.seen ??= [];
        info.seen.push(file.name);
        await new Promise(resolve => setTimeout(resolve, 5));
        return { data: { text: file.name, confidence: 80, blocks: [] } };
      };
    }
    return current;
  });
  const [a, b] = await Promise.all([recognizeScreenshots([image('并发A.png')]), recognizeScreenshots([image('并发B.png')])]);
  assert.equal(state.created, 1);
  assert.equal(a[0].text, '并发A.png');
  assert.equal(b[0].text, '并发B.png');

  const controller = new AbortController();
  worker.recognize = async () => { controller.abort(); return { data: { text: '取消中', confidence: 80, blocks: [] } }; };
  await assert.rejects(recognizeScreenshots([image('取消.png')], () => {}, controller.signal), /取消识别/);
  await recognizeScreenshots([image('重建后.png')]);
  assert.equal(state.created, 2);
  assert.equal(state.terminated, 1);
});
