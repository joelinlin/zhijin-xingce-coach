import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createSync, loadArchive, pushArchive, acceptArchiveRemote } from '../dist/sync.mjs';

const KEY = 'zhijin.sync.v1';
const STATE_KEY = 'zhijin.study.v1';
const originalFetch = globalThis.fetch;
const originalStorage = globalThis.localStorage;
after(() => { globalThis.fetch = originalFetch; globalThis.localStorage = originalStorage; });
const copy = value => JSON.parse(JSON.stringify(value));
const emptyState = () => ({ version: 1, records: [], verified: {}, profile: { name: '备考同学' } });
const withRecord = id => ({ ...emptyState(), records: [{ id }] });
const response = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const storage = () => {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) };
};
async function until(check, message = 'condition did not settle') {
  const end = Date.now() + 4000;
  while (!check()) {
    if (Date.now() > end) throw new Error(message);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}
function server() {
  const accounts = new Map();
  const api = {
    putCount: 0, activePuts: 0, maxActivePuts: 0, beforePut: null, afterPut: null,
    account(userId) {
      if (!accounts.has(userId)) accounts.set(userId, { revision: 0, state: null, archiveRevision: 0, archive: null });
      return accounts.get(userId);
    },
    fetchFor(control) {
      return async (path, options = {}) => {
        if (control.offline) throw new Error('offline');
        if (path === '/api/session') return response({ authenticated: true, mode: 'cloud', ...(control.noUserId ? {} : { userId: control.userId }) });
        const account = api.account(control.userId);
        const archive = path === '/api/legacy';
        const field = archive ? 'archive' : 'state';
        const revisionKey = archive ? 'archiveRevision' : 'revision';
        if (options.method !== 'PUT') return response({ revision: account[revisionKey], [field]: copy(account[field]) });
        api.putCount += 1;
        api.activePuts += 1;
        api.maxActivePuts = Math.max(api.maxActivePuts, api.activePuts);
        try {
          if (api.beforePut) await api.beforePut(path, account);
          if (options.headers['X-Sync-User-Id'] !== control.userId) return response({ error: '登录身份已变化' }, 409);
          assert.equal(options.headers['Content-Type'], 'application/json');
          const body = JSON.parse(options.body);
          if (body.revision !== account[revisionKey]) return response({ error: '版本已变化' }, 409);
          account[field] = copy(body[field]);
          account[revisionKey] += 1;
          const revision = account[revisionKey];
          if (api.afterPut) await api.afterPut(path, account);
          return response({ revision });
        } finally { api.activePuts -= 1; }
      };
    },
  };
  return api;
}
function device(api, initial = emptyState(), saved = storage()) {
  let current = copy(initial);
  const control = { userId: 'user-a', offline: false, noUserId: false };
  const fetcher = api.fetchFor(control);
  const conflicts = [];
  const statuses = [];
  saved.setItem(STATE_KEY, JSON.stringify(current));
  const activate = () => { globalThis.localStorage = saved; globalThis.fetch = fetcher; };
  const persist = state => { current = copy(state ?? emptyState()); saved.setItem(STATE_KEY, JSON.stringify(current)); };
  activate();
  const sync = createSync({ getState: () => current, onRemoteState: persist, onStatus: value => statuses.push(value), onConflict: value => conflicts.push(value) });
  return { sync, control, storage: saved, conflicts, statuses, activate, state: () => current, meta: () => JSON.parse(saved.getItem(KEY) || '{}'), edit(state) { persist(state); sync.push(); } };
}

test('首次服务器为空上传本机；防抖上传保存最新内容与版本', async () => {
  const api = server();
  const a = device(api, withRecord('local-1'));
  await a.sync.start();
  assert.deepEqual(api.account('user-a').state, withRecord('local-1'));
  assert.equal(a.meta().revision, 1);
  a.edit(withRecord('local-2'));
  a.edit(withRecord('local-3'));
  assert.equal(a.meta().dirty, true);
  await until(() => a.meta().revision === 2 && !a.meta().dirty);
  assert.equal(api.putCount, 2);
  assert.equal(api.account('user-a').state.records[0].id, 'local-3');
});

test('干净默认设备接受远端；初次已有本地证据时提示冲突并保留双方', async () => {
  const api = server();
  Object.assign(api.account('user-a'), { revision: 4, state: withRecord('remote') });
  const clean = device(api);
  await clean.sync.start();
  assert.equal(clean.state().records[0].id, 'remote');
  assert.equal(api.putCount, 0);
  for (const initial of [withRecord('local'), { ...emptyState(), reviews: [{ id: 'review' }] }, { ...emptyState(), verified: { q1: { note: 'local' } } }, { ...emptyState(), reviewDrafts: { q1: { draft: { attemptId: 'a', fields: { reason: '本机尚未提交' } } } } }]) {
    const local = device(api, initial);
    await local.sync.start();
    assert.equal(local.sync.getStatus().phase, 'conflict');
    assert.equal(local.conflicts[0].kind, 'initial');
    assert.deepEqual(local.state(), initial);
    assert.equal(api.account('user-a').state.records[0].id, 'remote');
    await local.sync.useRemote();
    assert.equal(local.state().records[0].id, 'remote');
    assert.equal(local.meta().dirty, false);
  }
});

test('断网保存保留dirty，刷新后的实例可重试上传', async () => {
  const api = server();
  const a = device(api);
  await a.sync.start();
  a.control.offline = true;
  a.edit(withRecord('offline-edit'));
  await until(() => a.sync.getStatus().phase === 'offline');
  assert.equal(a.meta().dirty, true);
  const restarted = device(api, JSON.parse(a.storage.getItem(STATE_KEY)), a.storage);
  await restarted.sync.start();
  assert.equal(api.account('user-a').state.records[0].id, 'offline-edit');
  assert.equal(restarted.meta().dirty, false);
});

test('两设备竞争：干净设备可拉取，旧版本的本地改动不会覆盖另一设备', async () => {
  const api = server();
  const a = device(api);
  await a.sync.start();
  const b = device(api);
  await b.sync.start();
  a.edit(withRecord('a-1'));
  await until(() => a.meta().revision === 2);
  await b.sync.pull();
  assert.equal(b.state().records[0].id, 'a-1');
  a.edit(withRecord('a-2'));
  await until(() => a.meta().revision === 3);
  b.edit(withRecord('b-local'));
  await until(() => b.sync.getStatus().phase === 'conflict');
  assert.equal(b.meta().dirty, true);
  assert.equal(b.state().records[0].id, 'b-local');
  assert.equal(api.account('user-a').state.records[0].id, 'a-2');
  const puts = api.putCount;
  await b.sync.pull();
  assert.equal(api.putCount, puts);
  await b.sync.useRemote();
  assert.equal(b.state().records[0].id, 'a-2');
});

test('GET和PUT之间发生更新时，服务端409保留本地待同步数据', async () => {
  const api = server();
  const a = device(api);
  await a.sync.start();
  api.beforePut = async (path, account) => {
    api.beforePut = null;
    account.revision += 1;
    account.state = withRecord('racing-device');
  };
  a.edit(withRecord('local-race'));
  await until(() => a.sync.getStatus().phase === 'conflict');
  assert.equal(a.meta().dirty, true);
  assert.equal(a.meta().revision, 1);
  assert.equal(a.state().records[0].id, 'local-race');
  assert.equal(api.account('user-a').state.records[0].id, 'racing-device');
});

test('请求单飞：上传期间新增修改最终上传，旧响应不清除新dirty', async () => {
  const api = server();
  const a = device(api);
  await a.sync.start();
  let release;
  let entered = false;
  api.beforePut = async () => { entered = true; await new Promise(resolve => { release = resolve; }); api.beforePut = null; };
  a.edit(withRecord('first-edit'));
  await until(() => entered);
  a.edit(withRecord('newer-edit'));
  await new Promise(resolve => setTimeout(resolve, 300));
  release();
  await until(() => a.meta().revision === 3 && !a.meta().dirty);
  assert.equal(api.maxActivePuts, 1);
  assert.equal(api.account('user-a').state.records[0].id, 'newer-edit');
});

test('身份变化不上传旧账户缓存，显式接收远端后才切换身份', async () => {
  const api = server();
  const a = device(api, withRecord('private-a'));
  await a.sync.start();
  a.control.userId = 'user-b';
  await a.sync.pull();
  assert.equal(a.conflicts.at(-1).kind, 'identity');
  assert.equal(a.state().records[0].id, 'private-a');
  assert.equal(api.account('user-b').state, null);
  await a.sync.useRemote();
  assert.equal(a.meta().userId, 'user-b');
  assert.equal(a.state().records.length, 0);
  a.edit(withRecord('explicitly-imported'));
  await until(() => api.account('user-b').revision === 1);
  assert.equal(api.account('user-a').state.records[0].id, 'private-a');
});

test('后端缺少稳定身份时停止上传', async () => {
  const api = server();
  const a = device(api, withRecord('local'));
  a.control.noUserId = true;
  await a.sync.start();
  assert.equal(a.sync.getStatus().phase, 'error');
  assert.equal(api.putCount, 0);
});

test('旧复盘服务器为空只读取，显式上传保留raw且不写入localStorage', async () => {
  const api = server();
  const a = device(api);
  a.activate();
  assert.deepEqual(await loadArchive(), { archive: null, revision: 0 });
  assert.equal(api.putCount, 0);
  const raw = { version: '3.9.0', wrongQuestions: [{ id: 'q1' }], _images: { img: 'large-private-image-value' }, unknown: 'preserved' };
  assert.deepEqual(await pushArchive(raw), { archive: raw, revision: 1 });
  assert.deepEqual((await loadArchive()).archive, raw);
  assert.equal(a.meta().archiveDirty, false);
  assert.ok(!a.storage.getItem(KEY).includes('large-private-image-value'));
});

test('旧复盘两设备CAS冲突保留待上传标记，明确接收后才清除', async () => {
  const api = server();
  const a = device(api);
  a.activate();
  await pushArchive({ source: 'first' });
  const b = device(api);
  b.activate();
  await loadArchive();
  a.activate();
  await pushArchive({ source: 'a-new' });
  b.activate();
  await assert.rejects(pushArchive({ source: 'b-local' }), error => error.code === 'conflict');
  assert.equal(b.meta().archiveDirty, true);
  assert.equal(api.account('user-a').archive.source, 'a-new');
  await assert.rejects(loadArchive(), error => error.code === 'conflict');
  assert.deepEqual(await acceptArchiveRemote(), { archive: { source: 'a-new' }, revision: 2 });
  assert.equal(b.meta().archiveDirty, false);
});

test('旧复盘断网后保留pending，重试成功后更新版本', async () => {
  const api = server();
  const a = device(api);
  a.control.offline = true;
  a.activate();
  await assert.rejects(pushArchive({ source: 'offline' }), error => error.code === 'offline');
  assert.equal(a.meta().archiveDirty, true);
  a.control.offline = false;
  await assert.rejects(loadArchive(), error => error.code === 'pending');
  await pushArchive({ source: 'offline' });
  assert.equal(a.meta().archiveDirty, false);
  assert.equal(a.meta().archiveRevision, 1);
});

test('旧复盘身份改变时停止读取和上传，显式接收空远端供调用方清除本机缓存', async () => {
  const api = server();
  const a = device(api);
  a.activate();
  await pushArchive({ source: 'account-a' });
  a.control.userId = 'user-b';
  await assert.rejects(loadArchive(), error => error.conflict?.kind === 'identity');
  await assert.rejects(pushArchive({ source: 'account-a' }), error => error.conflict?.kind === 'identity');
  assert.equal(api.account('user-b').archive, null);
  assert.deepEqual(await acceptArchiveRemote(), { archive: null, revision: 0 });
  assert.equal(a.meta().archiveUserId, 'user-b');
});

test('旧存档同设备连续保存串行执行，各自返回版本，旧响应不清除后续dirty', async () => {
  const api = server();
  const a = device(api);
  const releases = [];
  api.beforePut = async () => { await new Promise(resolve => releases.push(resolve)); };
  const first = pushArchive({ wordStars: ['词语'], wordReviews: [] });
  await until(() => releases.length === 1);
  const second = pushArchive({ wordStars: ['词语'], wordReviews: [{ id: 'review-1' }] });
  assert.equal(a.meta().archiveDirty, true);
  releases[0]();
  assert.deepEqual(await first, { archive: { wordStars: ['词语'], wordReviews: [] }, revision: 1 });
  await until(() => releases.length === 2);
  assert.equal(a.meta().archiveRevision, 1);
  assert.equal(a.meta().archiveDirty, true);
  assert.equal(api.maxActivePuts, 1);
  releases[1]();
  assert.deepEqual(await second, { archive: { wordStars: ['词语'], wordReviews: [{ id: 'review-1' }] }, revision: 2 });
  assert.equal(a.meta().archiveRevision, 2);
  assert.equal(a.meta().archiveDirty, false);
  assert.equal(api.account('user-a').archive.wordReviews.length, 1);
});

test('旧存档已落服务端而写响应尚未返回时，读取等待写入确认而不制造版本冲突', async () => {
  const api = server();
  const a = device(api);
  let release;
  api.afterPut = async () => { await new Promise(resolve => { release = resolve; }); };
  const writing = pushArchive({ wordStars: ['词语'], wordReviews: [] });
  await until(() => Boolean(release));
  assert.equal(api.account('user-a').archiveRevision, 1);
  assert.equal(a.meta().archiveRevision, 0);
  let readSettled = false;
  const reading = loadArchive().finally(() => { readSettled = true; });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(readSettled, false);
  release();
  assert.equal((await writing).revision, 1);
  assert.deepEqual(await reading, { archive: { wordStars: ['词语'], wordReviews: [] }, revision: 1 });
  assert.equal(a.meta().archiveDirty, false);
  assert.equal(a.meta().archiveRevision, 1);
});

test('history recovery refuses pending edits and stale previews, and never applies over edits made during restore', async () => {
  const saved = storage(); globalThis.localStorage = saved;
  saved.setItem(KEY, JSON.stringify({ userId: 'user-a', revision: 3, dirty: false }));
  let applied = null, writes = 0, release;
  globalThis.fetch = async (path, options = {}) => {
    if (path === '/api/session') return response({ authenticated: true, userId: 'user-a' });
    if (path.startsWith('/api/history/')) { writes++; if (release) await new Promise(resolve => { release.resolve = resolve; }); return response({ revision: 4, state: withRecord('old') }); }
    return response({ revision: 3, state: emptyState() });
  };
  const sync = createSync({ getState: emptyState, onRemoteState: value => { applied = value; } });
  await assert.rejects(sync.restoreHistory(1, 2), /版本已变化/);assert.equal(writes, 0);
  saved.setItem(KEY, JSON.stringify({ userId: 'user-a', revision: 3, dirty: true }));
  await assert.rejects(sync.restoreHistory(1, 3), /未完成的同步/);assert.equal(writes, 0);
  saved.setItem(KEY, JSON.stringify({ userId: 'user-a', revision: 3, dirty: false }));
  await sync.restoreHistory(1, 3);assert.equal(applied.records[0].id, 'old');assert.equal(sync.getStatus().revision, 4);
  applied = null;release = {};saved.setItem(KEY, JSON.stringify({ userId: 'user-a', revision: 3, dirty: false }));
  const pending = sync.restoreHistory(1, 3);await until(() => !!release.resolve);sync.push();release.resolve();
  await assert.rejects(pending, /本机有新改动/);assert.equal(applied, null);assert.equal(sync.getStatus().dirty, true);
  await new Promise(resolve => setTimeout(resolve, 280));
});
