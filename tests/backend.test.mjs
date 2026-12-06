import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createApiHandler } from '../backend/api.mjs';
import { LocalStore } from '../backend/local-store.mjs';
import { CloudStore, SNAPSHOT_KEEP_WINDOW } from '../backend/cloud-store.mjs';
import { HISTORY_LIMIT, SNAPSHOT_TABLE, HISTORY_TABLE } from '../cloud-runtime.mjs';
import { createServer } from '../server.mjs';
import * as engine from '../dist/engine.mjs';

const baseState = () => ({ version: 1, profile: structuredClone(engine.DEFAULT_PROFILE), records: [], completed: {}, verified: {}, exam: 'hainan' });
const state = () => engine.migrateState ? engine.migrateState(baseState()) : baseState();
const archive = { version: '3.9.0', wrongQuestions: [{ id: 'question-1', module: '资料分析', point: '基期', notes: ['保留原始笔记'], materialImageId: 'image-1' }], reviewRecords: [{ wqid: 'question-1', qtype: '原题' }], _images: { 'image-1': 'data:image/png;base64,iVBORw0KGgo=' } };
const origin = 'https://study.example';
const request = (route, { method = 'GET', user = 'alice', body, headers = {} } = {}) => new Request(origin + route, {
  method,
  headers: { ...(user ? { 'oai-authenticated-user-id': user } : {}), ...(['PUT', 'DELETE'].includes(method) ? { origin, 'content-type': 'application/json' } : {}), ...headers },
  ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
});
const identify = request => request.headers.get('oai-authenticated-user-id');
async function temporary(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'zhijin-backend-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test('API rejects anonymous access and only returns private no-store responses', async t => {
  const handler = createApiHandler(new LocalStore(await temporary(t)), identify);
  for (const route of ['/api/state', '/api/legacy', '/api/session']) {
    const response = await handler(request(route, { user: null }));
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.ok((await response.json()).error);
  }
  const session = await handler(request('/api/session'));
  assert.deepEqual(await session.json(), { authenticated: true, mode: 'cloud', userId: 'alice' });
});

test('state persists through store restart and is isolated between users', async t => {
  const directory = await temporary(t);
  const handler = createApiHandler(new LocalStore(directory), identify);
  const data = state();
  data.profile.name = '用户甲';
  const saved = await handler(request('/api/state', { method: 'PUT', body: { revision: 0, state: data } }));
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { revision: 1 });
  const restarted = createApiHandler(new LocalStore(directory), identify);
  assert.deepEqual(await (await restarted(request('/api/state'))).json(), { revision: 1, state: data });
  assert.deepEqual(await (await restarted(request('/api/state', { user: 'bob' }))).json(), { revision: 0, state: null });
});

test('simultaneous local writes use compare-and-swap without losing the winner', async t => {
  const handler = createApiHandler(new LocalStore(await temporary(t)), identify);
  const a = state(), b = state();
  a.profile.name = 'iPad'; b.profile.name = 'iPhone';
  const results = await Promise.all([a, b].map(data => handler(request('/api/state', { method: 'PUT', body: { revision: 0, state: data } }))));
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  const saved = await (await handler(request('/api/state'))).json();
  assert.equal(saved.revision, 1);
  assert.equal(saved.state.profile.name, results[0].status === 200 ? 'iPad' : 'iPhone');
});

test('invalid input, cross-origin writes and changed user identity are rejected', async t => {
  const handler = createApiHandler(new LocalStore(await temporary(t)), identify);
  const cases = [
    [{ body: '{bad' }, 400],
    [{ body: { revision: -1, state: state() } }, 400],
    [{ body: { revision: 0, state: { version: 99 } } }, 400],
    [{ body: { revision: 0, state: state() }, headers: { origin: 'https://other.example' } }, 403],
    [{ body: { revision: 0, state: state() }, headers: { 'x-sync-user-id': 'bob' } }, 409],
    [{ body: { revision: 0, state: state() }, headers: { 'content-type': 'text/plain' } }, 415],
    [{ body: { revision: 0, state: state() }, headers: { 'content-length': String(5 * 1024 * 1024) } }, 413],
  ];
  for (const [options, expected] of cases) {
    const response = await handler(request('/api/state', { method: 'PUT', ...options }));
    assert.equal(response.status, expected);
    assert.equal(typeof (await response.json()).error, 'string');
  }
  const invalidArchive = await handler(request('/api/legacy', { method: 'PUT', body: { revision: 0, archive: { _images: {} } } }));
  assert.equal(invalidArchive.status, 400);
  assert.deepEqual(await (await handler(request('/api/state'))).json(), { revision: 0, state: null });
});

test('legacy archive round trip preserves original notes, images and review links', async t => {
  const directory = await temporary(t);
  const handler = createApiHandler(new LocalStore(directory), identify);
  const saved = await handler(request('/api/legacy', { method: 'PUT', body: { revision: 0, archive } }));
  assert.equal(saved.status, 200);
  const restarted = new LocalStore(directory);
  assert.deepEqual(await restarted.get('alice', 'legacy'), { revision: 1, archive });
  assert.deepEqual(await restarted.get('bob', 'legacy'), { revision: 0, archive: null });
});

class SqliteD1 {
  constructor(sql) { this.sql = sql; }
  prepare(source) {
    const statement = this.sql.prepare(source);
    return {
      bind: (...parameters) => ({
        first: async () => statement.get(...parameters) || null,
        all: async () => ({ results: statement.all(...parameters) }),
        execute: () => ({ meta: { changes: Number(statement.run(...parameters).changes) } }),
        run: async () => ({ meta: { changes: Number(statement.run(...parameters).changes) } }),
      }),
    };
  }
  async batch(statements) {
    this.sql.exec('BEGIN');
    try { const result = statements.map(statement => statement.execute()); this.sql.exec('COMMIT'); return result; }
    catch (error) { this.sql.exec('ROLLBACK'); throw error; }
  }
}

async function cloud(t, options = {}) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  const directory = new URL('../drizzle/', import.meta.url);
  for (const filename of (await fs.readdir(directory)).filter(name => name.endsWith('.sql')).sort())
    sql.exec(await fs.readFile(new URL(filename, directory), 'utf8'));
  const objects = new Map();
  const deletedKeys = [];
  const bucket = {
    put: async (key, value) => { objects.set(key, value); },
    get: async key => objects.has(key) ? { text: async () => objects.get(key) } : null,
    delete: async key => { objects.delete(key); deletedKeys.push(key); },
    list: async ({ limit = 1000 } = {}) => ({ objects: [...objects.keys()].slice(0, limit).map(key => ({ key })), truncated: false }),
  };
  return { store: new CloudStore(new SqliteD1(sql), bucket, options), sql, objects, deletedKeys };
}

const tableNames = sql => sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
  .map(row => row.name).filter(name => !name.startsWith('sqlite_')).sort();
const countRows = (sql, statement) => Number(sql.prepare(statement).all()[0].n);

test('D1 state chunks preserve Unicode and keep users separate', async t => {
  const { store, sql } = await cloud(t);
  const data = state();
  data.largeNotes = '甲'.repeat(199990) + '😀'.repeat(200) + '中文'.repeat(400000);
  assert.equal(await store.put('alice', 'state', 0, data), 1);
  assert.deepEqual(await store.get('alice', 'state'), { revision: 1, state: data });
  assert.deepEqual(await store.get('bob', 'state'), { revision: 0, state: null });
  for (const row of sql.prepare('SELECT payload FROM state_chunks').all())
    assert.ok(Buffer.byteLength(row.payload) < 800000);
});

test('D1/R2 concurrent CAS prevents stale writes and removes failed objects', async t => {
  const { store, objects } = await cloud(t);
  const results = await Promise.allSettled([
    store.put('alice', 'legacy', 0, archive),
    store.put('alice', 'legacy', 0, { ...archive, marker: 'second-device' }),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.status, 409);
  assert.equal(objects.size, 1);
  const saved = await store.get('alice', 'legacy');
  assert.equal(saved.revision, 1);
  assert.equal(saved.archive.wrongQuestions[0].id, 'question-1');
  assert.deepEqual(await store.get('bob', 'legacy'), { revision: 0, archive: null });
});

test('a lost D1 acknowledgement does not delete an already committed archive', async t => {
  const { store, objects } = await cloud(t);
  const originalBatch = store.db.batch.bind(store.db);
  store.db.batch = async statements => { await originalBatch(statements); throw new Error('Response interrupted'); };
  await assert.rejects(store.put('alice', 'legacy', 0, archive), /Response interrupted/);
  assert.equal(objects.size, 1);
  assert.deepEqual(await store.get('alice', 'legacy'), { revision: 1, archive });
});

test('HTTP local server ignores spoofed identity headers and serves Apple resources', async t => {
  const directory = await temporary(t);
  const server = createServer({ dataDirectory: directory });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const localOrigin = `http://127.0.0.1:${server.address().port}`;
  const session = await fetch(localOrigin + '/api/session', { headers: { 'oai-authenticated-user-id': 'spoofed' } });
  assert.deepEqual(await session.json(), { authenticated: true, mode: 'local', userId: 'local-user', images: true });
  const saved = await fetch(localOrigin + '/api/state', {
    method: 'PUT', headers: { origin: localOrigin, 'content-type': 'application/json' },
    body: JSON.stringify({ revision: 0, state: state() }),
  });
  assert.equal(saved.status, 200);
  assert.equal((await (await fetch(localOrigin + '/api/state')).json()).revision, 1);
  assert.equal((await fetch(localOrigin + '/')).status, 200);
  assert.equal((await fetch(localOrigin + '/manifest.webmanifest')).headers.get('content-type'), 'application/manifest+json');
  assert.equal((await fetch(localOrigin + '/apple-touch-icon.png')).headers.get('content-type'), 'image/png');
  assert.equal((await fetch(localOrigin + '/.openai/hosting.json')).status, 404);
  assert.equal((await fetch(localOrigin + '/server/index.js')).status, 404);
});

for (const type of ['local', 'cloud']) test(`${type}: history preview, restore and undo preserve payloads and isolate owners`, async t => {
  const store = type === 'local' ? new LocalStore(await temporary(t)) : (await cloud(t)).store;
  const handler = createApiHandler(store, identify);
  for (const kind of ['state', 'legacy']) {
    const field = kind === 'state' ? 'state' : 'archive';
    const first = kind === 'state' ? state() : structuredClone(archive);
    const second = { ...first, marker: 'accidental-edit' };
    await store.put('alice', kind, 0, first);
    await store.put('alice', kind, 1, second);
    const rows = await (await handler(request(`/api/history/${kind}`))).json();
    assert.equal(rows.length, 1);assert.equal(rows[0].revision, 1);assert.ok(Date.parse(rows[0].capturedAt));
    const preview = await (await handler(request(`/api/history/${kind}/1`))).json();
    assert.deepEqual(preview[field], first);
    assert.equal((await store.get('alice', kind)).revision, 2, 'preview is read-only');
    assert.deepEqual(await (await handler(request(`/api/history/${kind}`, { user: 'bob' }))).json(), []);
    assert.equal((await handler(request(`/api/history/${kind}/1`, { user: 'bob' }))).status, 404);
    assert.equal((await handler(request(`/api/history/${kind}/1`, { user: null }))).status, 401);
    const restore = async (version, revision, headers) => handler(request(`/api/history/${kind}/${version}`, { method: 'PUT', body: { revision }, headers }));
    assert.equal((await restore(1, 1)).status, 409, 'stale preview cannot overwrite');
    assert.equal((await restore(1, 2, { origin: 'https://other.test' })).status, 403);
    assert.equal((await restore(1, 2, { 'x-sync-user-id': 'bob' })).status, 409);
    const restored = await restore(1, 2);assert.equal(restored.status, 200);
    assert.deepEqual(await restored.json(), { revision: 3, [field]: first });
    assert.deepEqual((await store.history('alice', kind, 2))[field], second, 'pre-restore copy retained');
    assert.equal((await restore(2, 3)).status, 200);
    assert.deepEqual((await store.get('alice', kind))[field], second);
    assert.equal((await restore(777, 4)).status, 404);
  }
});

for (const type of ['local', 'cloud']) test(`${type}: history retains twenty previous versions; stale writes add no version`, async t => {
  const store = type === 'local' ? new LocalStore(await temporary(t)) : (await cloud(t)).store;
  for (let n = 0; n < 23; n++) await store.put('alice', 'state', n, { ...state(), marker: n });
  const rows = await store.history('alice', 'state');
  assert.equal(rows.length, 20);assert.equal(rows[0].revision, 22);assert.equal(rows.at(-1).revision, 3);
  await assert.rejects(store.history('alice', 'state', 1), error => error.status === 404);
  await assert.rejects(store.put('alice', 'state', 22, state()), error => error.status === 409);
  assert.deepEqual(await store.history('alice', 'state'), rows);
  assert.equal((await store.get('alice', 'state')).revision, 23);
});

test('N-1: empty migrations create both real cloud-runtime tables with zero name diff', async t => {
  assert.equal(SNAPSHOT_KEEP_WINDOW, HISTORY_LIMIT, 'GC 窗口必须与 cloud-runtime 的 HISTORY_LIMIT 同源同值');
  const { sql } = await cloud(t);
  const expected = [SNAPSHOT_TABLE, HISTORY_TABLE].sort();
  assert.deepEqual(tableNames(sql), [
    'state_chunks', 'sync_heads', 'sync_history', SNAPSHOT_TABLE, HISTORY_TABLE,
  ].sort());
  const actual = tableNames(sql).filter(name => name.startsWith('study_')).sort();
  assert.deepEqual(actual, expected, '迁移表名与 cloud-runtime 实际路径差集必须为 0');
  // 字段对齐 cloud-runtime.mjs 的 readSnapshot / writeHistory / listHistory。
  sql.prepare('INSERT INTO study_snapshots (kind, revision, payload, owner_name) VALUES (?, ?, ?, ?)')
    .run('state', 1, '{"version":1}', 'alice');
  sql.prepare('INSERT INTO study_history (kind, revision, payload, owner_name) VALUES (?, ?, ?, ?)')
    .run('state', 1, '{"version":1}', 'alice');
  const [snapshotRow] = sql.prepare('SELECT kind, revision, payload, owner_name FROM study_snapshots').all();
  assert.equal(snapshotRow.kind, 'state');
  assert.equal(snapshotRow.revision, 1);
  assert.equal(snapshotRow.payload, '{"version":1}');
  assert.equal(snapshotRow.owner_name, 'alice');
  const [historyRow] = sql.prepare('SELECT kind, revision, payload, owner_name, captured_at FROM study_history').all();
  assert.equal(historyRow.kind, 'state');
  assert.equal(historyRow.revision, 1);
  assert.equal(historyRow.payload, '{"version":1}');
  assert.equal(historyRow.owner_name, 'alice');
  assert.ok(historyRow.captured_at, 'captured_at 由数据库默认填充，供 listHistory 展示');
});

test('N-2: fifty state writes stay bounded and GC never deletes a referenced snapshot', async t => {
  const { store, sql } = await cloud(t);
  for (let n = 0; n < 50; n++) assert.equal(await store.put('alice', 'state', n, { ...state(), marker: n }), n + 1);
  await store.gcTask;
  assert.equal(countRows(sql, 'SELECT COUNT(*) AS n FROM sync_history'), HISTORY_LIMIT);
  const chunks = new Set(sql.prepare('SELECT DISTINCT snapshot FROM state_chunks').all().map(row => row.snapshot));
  const referenced = new Set(sql.prepare('SELECT snapshot FROM sync_history UNION SELECT snapshot FROM sync_heads').all().map(row => row.snapshot));
  assert.ok(chunks.size <= HISTORY_LIMIT + 1, `分片快照数 ${chunks.size} 不应随时间线性增长`);
  assert.ok(referenced.size <= HISTORY_LIMIT + 1);
  assert.equal([...referenced].filter(snapshot => !chunks.has(snapshot)).length, 0, '有效快照不得被 GC 删除');
  assert.equal((await store.get('alice', 'state')).state.marker, 49);
  for (const revision of [30, 40, 49])
    assert.equal((await store.history('alice', 'state', revision)).state.marker, revision - 1);
});

test('N-2: legacy R2 objects are collected and a window of 2 reclaims older snapshots', async t => {
  const { store, sql, objects, deletedKeys } = await cloud(t, { keepWindow: 2 });
  for (let n = 0; n < 20; n++) await store.put('alice', 'legacy', n, { ...archive, marker: n });
  await store.gcTask;
  assert.equal(countRows(sql, 'SELECT COUNT(*) AS n FROM sync_history'), 2);
  assert.equal(objects.size, 3, '稳态 = 2 份历史 + 1 份当前快照，不随写入次数增长');
  assert.ok(deletedKeys.length >= 17, `bucket.delete mock 计数 ${deletedKeys.length} 应回收旧对象`);
  assert.ok(deletedKeys.every(key => key.startsWith('legacy/')));
  assert.equal((await store.get('alice', 'legacy')).archive.marker, 19);
  assert.equal(await store.deleteHistory('alice', 'legacy', 18).then(() => true, () => false), true);
  await store.gcTask;
  assert.equal(countRows(sql, 'SELECT COUNT(*) AS n FROM sync_history'), 1);
  assert.equal(objects.size, 2);
});

test('P3-3: deleting a non-current version removes one history row and keeps the head', async t => {
  const { store, sql } = await cloud(t);
  const handler = createApiHandler(store, identify);
  for (let n = 0; n < 5; n++) await store.put('alice', 'state', n, { ...state(), marker: n });
  await store.gcTask;
  const before = countRows(sql, 'SELECT COUNT(*) AS n FROM sync_history');
  assert.equal(before, 4);
  await assert.rejects(store.deleteHistory('alice', 'state', 5), error => error.status === 409);
  assert.equal((await handler(request('/api/history/state/5', { method: 'DELETE' }))).status, 409, '当前有效版本不可删除');
  assert.equal((await handler(request('/api/history/state/1', { method: 'DELETE', headers: { origin: 'https://other.example' } }))).status, 403);
  const response = await handler(request('/api/history/state/1', { method: 'DELETE' }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { deleted: true, revision: 1 });
  assert.equal(countRows(sql, 'SELECT COUNT(*) AS n FROM sync_history'), before - 1);
  await assert.rejects(store.history('alice', 'state', 1), error => error.status === 404);
  assert.equal((await handler(request('/api/history/state/999', { method: 'DELETE' }))).status, 404);
  assert.equal((await store.get('alice', 'state')).revision, 5);
  await store.gcTask;
  assert.equal(countRows(sql, 'SELECT COUNT(*) AS n FROM sync_history'), before - 1);
});
