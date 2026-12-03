import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDebouncedSaver, externalizeImages, hydrateImages, fieldDiff, mergeFieldDiff, CONFLICT_FIELDS, FIELD_LABELS } from '../web/sync.mjs';
import { LocalStore } from '../backend/local-store.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = async relative => fs.readFile(path.join(root, relative), 'utf8');
const appSource = await read('web/app.js');
const featuresSource = await read('web/features.mjs');
const insightsSource = await read('web/review-insights.mjs');
const runtimeSource = await read('cloud-runtime.mjs');

/** 静态递归解析 app.js 的 import 图，确认两件大件不在首屏依赖中。 */
async function staticImportGraph(entry) {
  const seen = new Set();
  const stack = [path.resolve(root, entry)];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = await fs.readFile(file, 'utf8');
    for (const match of source.matchAll(/^import\s+.*?\bfrom\s+['"]([^'"]+)['"]/gm)) {
      const specifier = match[1];
      if (!specifier.startsWith('.') || !/\.(?:mjs|js)$/.test(specifier)) continue;
      stack.push(path.resolve(path.dirname(file), specifier));
    }
  }
  return seen;
}

test('T10: app.js has no static import of the two large modules, directly or transitively', async () => {
  assert.doesNotMatch(appSource, /^\s*import\s+.*from\s+['"]\.\/cloud-bundle\.js['"]/m);
  assert.doesNotMatch(appSource, /^\s*import\s+.*from\s+['"]\.\/reference-content\.mjs['"]/m);
  const graph = [...await staticImportGraph('web/app.js')];
  assert.equal(graph.filter(file => /cloud-bundle\.js$/.test(file)).length, 0);
  assert.equal(graph.filter(file => /reference-content\.mjs$/.test(file)).length, 0);
  assert.match(appSource, /import\('\.\/cloud-bundle\.js'\)/);
  assert.match(appSource, /import\('\.\/redo-workbench\.mjs'\)/);
  assert.match(featuresSource, /import\('\.\/redo-workbench\.mjs'\)/);
  assert.ok(graph.length > 20, 'first-screen graph still contains the real application modules');
});

test('T10: cloud bundle is gated by a persisted login marker, not loaded for anonymous first paint', () => {
  assert.match(appSource, /cloudLoginMarked\(\)/);
  assert.match(appSource, /if\(cloudLoginMarked\(\)\)\{[\s\S]*?ensureCloudBundle\(\)/);
  assert.match(appSource, /setCloudTransport\(cloudTransport\)/);
});

test('T11/P0-3: identical base64 images collapse to one content-hash reference', async () => {
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
  const backup = { wrongQuestions: [{ id: 'q1' }], _images: { a: image, b: image } };
  const result = await externalizeImages(backup);
  assert.equal(result.count, 1, 'two identical images store one Blob');
  assert.equal(result.deduped, 1);
  assert.equal(Object.keys(result.images).length, 1);
  assert.equal(result.archive._images.a, result.archive._images.b);
  assert.match(result.archive._images.a, /^img-[0-9a-f]{24}$/);
  assert.doesNotMatch(JSON.stringify(result.archive), /base64/);
  const hydrated = hydrateImages(result.archive, result.images);
  assert.equal(hydrated._images.a, image);
  assert.equal(hydrated._images.b, image);
});

test('T11: the export keeps image references and the persisted state has no base64 payload', () => {
  assert.match(appSource, /delete snapshot\._images/);
  assert.match(appSource, /localStorage\.setItem\(`\$\{KEY\}\.\$\{shard\}`/);
  assert.match(appSource, /legacyArchive:legacy\?\.raw\|\|null/);
});

test('T05/P0-4: 20 rapid saves result in exactly one underlying write', async () => {
  let writes = 0;
  const saver = createDebouncedSaver({ write: () => { writes += 1; }, delay: 5 });
  for (let i = 0; i < 20; i += 1) saver.save();
  assert.equal(writes, 0, 'all 20 calls are debounced');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(writes, 1);
  assert.match(appSource, /createDebouncedSaver\(\{write:persistState,delay:250\}\)/);
});

test('T17: six-class field diff counts and merge produce a consistent snapshot with zero record difference', () => {
  const local = {
    records: [{ id: 'r1', correct: 1 }, { id: 'r2', correct: 2 }],
    reviews: [{ id: 'a1' }],
    reviewDrafts: [{ id: 'd1' }],
    wrongQuestions: [{ id: 'q1' }],
    reviewRecords: [{ id: 'l1' }],
    _images: { i1: 'img-one' },
  };
  const remote = {
    records: [{ id: 'r1', correct: 9 }, { id: 'r3', correct: 3 }],
    reviews: [{ id: 'a2' }],
    reviewDrafts: [{ id: 'd1' }],
    wrongQuestions: [{ id: 'q2' }],
    reviewRecords: [{ id: 'l1', note: 'remote' }],
    _images: { i2: 'img-two' },
  };
  const diffs = fieldDiff(local, remote);
  assert.deepEqual(diffs.map(diff => diff.field), CONFLICT_FIELDS);
  assert.deepEqual(Object.values(FIELD_LABELS).length, CONFLICT_FIELDS.length);
  const byField = Object.fromEntries(diffs.map(diff => [diff.field, diff]));
  assert.deepEqual(byField.records.added, ['r3']);
  assert.deepEqual(byField.records.removed, ['r2']);
  assert.deepEqual(byField.records.changed, ['r1']);
  assert.equal(byField.reviews.added.length, 1);
  assert.equal(byField.wrongQuestions.added.length, 1);
  assert.equal(byField.reviewRecords.changed.length, 1);
  assert.equal(byField._images.added.length, 1);
  assert.equal(byField.reviewDrafts.added.length + byField.reviewDrafts.changed.length, 0);

  const merged = mergeFieldDiff(local, remote, {}, { 'records:r1': 'remote', 'reviewRecords:l1': 'remote' });
  assert.equal(merged.records.find(row => row.id === 'r1').correct, 9);
  assert.equal(merged.records.length, 3);
  const remaining = fieldDiff(merged, remote);
  assert.deepEqual(remaining.map(diff => diff.field), CONFLICT_FIELDS);
  const expectedRecordIds = new Set([...local.records, ...remote.records].map(row => row.id));
  assert.deepEqual(new Set(merged.records.map(row => row.id)), expectedRecordIds, 'merge keeps the union of record IDs');
  assert.ok(remaining.every(diff => diff.added.length === 0 && diff.changed.length === 0), 'no remote record is missing or stale after merge');
});

test('T15/N-7: sidebar has at least nine entries; toolbar has at most five single-row buttons', () => {
  const routeLine = appSource.match(/const routes=(\[.*?\]);/s)?.[1] || '';
  const entries = [...routeLine.matchAll(/\['[a-z]+','/g)].length;
  assert.ok(entries >= 9, `sidebar entries = ${entries}`);
  assert.match(appSource, /const toolRoutes=/);
  const toolbarStart = featuresSource.indexOf('function libraryToolbar()');
  const toolbarEnd = featuresSource.indexOf('function openLibraryMenu()', toolbarStart);
  const toolbar = featuresSource.slice(toolbarStart, toolbarEnd);
  const buttons = [...toolbar.matchAll(/\$\{(?:mark|button)\(/g)].length;
  assert.ok(buttons <= 5, `toolbar buttons = ${buttons}`);
  const filterBar = featuresSource.match(/<div class="filters">\$\{select\('复习范围'[\s\S]*?<\/div>/)?.[0] || '';
  const duplicated = ['words', 'methods', 'insights', 'causes'].filter(action => toolbar.includes(`'${action}'`) && filterBar.includes(`'${action}'`));
  assert.deepEqual(duplicated, [], `duplicate exposure = ${duplicated.length}`);
});

test('T14: production source has zero hardcoded demonstration score constants', () => {
  const constants = ['约70%／30分钟提升到85%／25分钟', '两场整卷17/30、11/25', '整卷21/35、18/25', '102分59秒、105分19秒'];
  for (const constant of constants) {
    assert.equal(appSource.includes(constant), false, `hardcoded constant found: ${constant}`);
  }
  assert.match(appSource, /dynamicReason\('data',ready\)/);
  assert.match(appSource, /paperTimingHint\(\)/);
});

test('T26: modal focus is captured and restored; interactive elements expose role/aria-label', () => {
  assert.ok(appSource.includes('modalTrigger=document.activeElement'));
  assert.ok(appSource.includes("addEventListener('close',()=>{"));
  assert.ok(appSource.includes('modalTriggerSelector'));
  assert.ok(appSource.includes('target.focus();'));
  assert.match(appSource, /setAttribute\('aria-modal','true'\)/);
  assert.match(insightsSource, /aria-label="\$\{esc\(String\(text\)/);
  assert.match(insightsSource, /role="tablist" aria-label="统计分区"/);
  assert.match(insightsSource, /onclick="window\.print\(\)" aria-label="打印或保存 PDF"/);
  assert.ok(appSource.includes('event.ctrlKey||event.metaKey'));
  assert.ok(appSource.includes('primary.click();'));
});

test('T06/P3-3: cloud runtime exposes deleteHistory and cloudTransport.delete with current-version guard', () => {
  assert.match(runtimeSource, /async function deleteHistory\(kind, revision\)/);
  assert.match(runtimeSource, /当前有效版本不可删除/);
  assert.ok(runtimeSource.includes("async delete(path)"));
  assert.ok(runtimeSource.includes("path.match(/^\\/api\\/history\\/(state|legacy)\\/([1-9]\\d*)$/)"));
  assert.ok(runtimeSource.includes(".delete().eq('kind', kind).eq('revision', revision)"));
});

test('T06 backend: LocalStore.deleteHistory removes old revision, rejects current and missing', async () => {
  const directory = await fs.mkdtemp(path.join(path.dirname(root), 'xingce-history-'));
  try {
    const store = new LocalStore(directory);
    const first = await store.put('user-1', 'state', 0, { records: [] });
    assert.equal(first, 1);
    await store.put('user-1', 'state', 1, { records: [{ id: 'r1' }] });
    const rows = await store.history('user-1', 'state');
    assert.deepEqual(rows.map(row => row.revision), [1]);
    assert.equal(await store.deleteHistory('user-1', 'state', 1), true);
    await assert.rejects(() => store.deleteHistory('user-1', 'state', 2), error => error.status === 409);
    await assert.rejects(() => store.deleteHistory('user-1', 'state', 1), error => error.status === 404);
    const after = await store.history('user-1', 'state');
    assert.equal(after.length, 0);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('T06 UI: recovery keeps backup/confirm/dirty guards and adds timeline, field diff and delete', () => {
  assert.match(appSource, /class="history-timeline"/);
  assert.match(appSource, /data-recovery-delete=/);
  assert.match(appSource, /confirm-revision-delete/);
  assert.match(appSource, /fieldDiff\(current\|\|\{\},next\|\|\{\}\)/);
  assert.match(appSource, /download\(\{kind:'zhijin-complete',version:1,state,legacyArchive:legacy\?\.raw\|\|null\},`知进恢复前完整副本_/);
  assert.match(appSource, /if\(historyStatus\(\)\.dirty\|\|historyStatus\(\)\.archiveDirty\)throw Error/);
  assert.match(appSource, /restore\.disabled=!\(backedUp&&confirm\.checked\)/);
});
