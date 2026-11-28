const KEY = 'zhijin.sync.v1';
const defaults = () => ({ userId: null, revision: null, dirty: false, archiveUserId: null, archiveRevision: null, archiveDirty: false });
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function environment() {
  return { storage: globalThis.localStorage, fetcher: globalThis.fetch.bind(globalThis) };
}
function metadata(storage) {
  const raw = storage.getItem(KEY);
  if (!raw) return defaults();
  const parsed = JSON.parse(raw);
  if (!isObject(parsed)) throw new Error('同步标记无法读取，请先导出本机数据');
  return { ...defaults(), ...parsed };
}
function remember(storage, update) {
  const next = { ...metadata(storage), ...update };
  storage.setItem(KEY, JSON.stringify(next));
  return next;
}
function conflict(kind, message, remoteRevision = null) {
  return Object.assign(new Error(message), { code: 'conflict', conflict: { kind, message, remoteRevision } });
}
function checkIdentity(owner, userId) {
  if (owner && owner !== userId)
    throw conflict('identity', '登录身份已变化。本机数据已保留，请先导出，再选择使用当前账户的服务器数据。');
}
async function request(fetcher, path, payload, userId) {
  let response;
  try {
    response = await fetcher(path, payload === undefined
      ? { credentials: 'same-origin' }
      : { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Sync-User-Id': userId }, body: JSON.stringify(payload) });
  } catch {
    throw Object.assign(new Error('网络暂不可用，本机数据已保留，联网后可重试同步'), { code: 'offline' });
  }
  let data;
  try { data = await response.json(); }
  catch { throw new Error('服务器返回了无法读取的同步响应'); }
  if (response.status === 409)
    throw conflict('revision', data.error || '服务器数据已被其他设备更新。本机数据已保留，请先导出再处理冲突。');
  if (!response.ok) throw Object.assign(new Error(data.error || `同步请求失败（${response.status}）`), { code: 'http', status: response.status });
  return data;
}
async function session(fetcher) {
  const data = await request(fetcher, '/api/session');
  if (data.authenticated !== true) throw new Error('请先登录后同步学习数据');
  if (typeof data.userId !== 'string' || !data.userId)
    throw new Error('服务器未提供稳定的用户标识，暂不上传本机数据');
  return data;
}
function checkRevision(data) {
  if (!Number.isInteger(data.revision) || data.revision < 0)
    throw new Error('服务器同步版本无效');
  return data;
}
async function remoteValue(fetcher, path, field) {
  const data = checkRevision(await request(fetcher, path));
  if (data[field] !== null && !isObject(data[field])) throw new Error('服务器学习数据格式无效');
  return data;
}
function hasLocalEvidence(state) {
  return ['records', 'reviews', 'reviewRecords', 'verified', 'reviewDrafts'].some(key => {
    const value = state?.[key];
    return Array.isArray(value) ? value.length > 0 : isObject(value) && Object.keys(value).length > 0;
  });
}

export function createSync({ getState, onRemoteState, onStatus = () => {}, onConflict = () => {} }) {
  const { storage, fetcher } = environment();
  let status = { phase: 'idle', message: '尚未同步', conflict: null };
  let inFlight = null;
  let timer = null;
  let queuedPush = false;
  let changes = 0;
  let applyingRemote = false;
  const getStatus = () => {
    const saved = metadata(storage);
    return { ...status, dirty: saved.dirty, revision: saved.revision, userId: saved.userId };
  };
  function report(phase, message, detail = null) {
    status = { phase, message, conflict: detail };
    onStatus(getStatus());
  }
  function handleError(error) {
    if (error.code === 'conflict') {
      report('conflict', error.message, error.conflict);
      onConflict(error.conflict);
    } else report(error.code === 'offline' ? 'offline' : 'error', error.message);
    return getStatus();
  }
  function applyRemote(remote, userId) {
    remember(storage, { userId, revision: remote.revision, dirty: false });
    applyingRemote = true;
    try { onRemoteState(remote.state); }
    finally { applyingRemote = false; }
    report('synced', '已与服务器同步');
  }
  async function synchronize() {
    if (status.phase === 'conflict') return getStatus();
    report('syncing', '正在同步学习数据');
    const account = await session(fetcher);
    checkIdentity(metadata(storage).userId, account.userId);
    const remote = await remoteValue(fetcher, '/api/state', 'state');
    let saved = metadata(storage);
    const firstSync = saved.revision === null;
    if (firstSync && remote.state !== null && (saved.dirty || hasLocalEvidence(getState())))
      throw conflict('initial', '本机和服务器都有学习数据。本机数据已保留，请先导出，再选择使用服务器数据。', remote.revision);
    if (saved.dirty && !firstSync && saved.revision !== remote.revision)
      throw conflict('revision', '其他设备已更新学习数据。本机未上传的改动已保留，请先导出再处理冲突。', remote.revision);
    if (!saved.dirty && !(firstSync && remote.state === null)) {
      applyRemote(remote, account.userId);
      return getStatus();
    }
    if (firstSync) saved = remember(storage, { userId: account.userId, revision: remote.revision, dirty: true });
    const sentChanges = changes;
    const response = checkRevision(await request(fetcher, '/api/state', { revision: saved.revision, state: getState() }, account.userId));
    const dirty = changes !== sentChanges;
    remember(storage, { userId: account.userId, revision: response.revision, dirty });
    report(dirty ? 'pending' : 'synced', dirty ? '本机还有新改动，等待同步' : '已与服务器同步');
    return getStatus();
  }
  function run(pushRequested = false) {
    if (inFlight) {
      if (pushRequested) queuedPush = true;
      return inFlight;
    }
    inFlight = synchronize().catch(handleError).finally(() => {
      inFlight = null;
      if (queuedPush) {
        queuedPush = false;
        if (status.phase !== 'conflict') void run(true);
      }
    });
    return inFlight;
  }
  function push() {
    if (applyingRemote) return;
    changes += 1;
    remember(storage, { dirty: true });
    if (status.phase === 'conflict') { onStatus(getStatus()); return; }
    report('pending', '已保存在本机，等待同步');
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void run(true); }, 250);
  }
  async function useRemote() {
    clearTimeout(timer);
    timer = null;
    queuedPush = false;
    if (inFlight) await inFlight;
    report('syncing', '正在读取服务器数据');
    try {
      const account = await session(fetcher);
      const remote = await remoteValue(fetcher, '/api/state', 'state');
      applyRemote(remote, account.userId);
    } catch (error) { handleError(error); }
    return getStatus();
  }
  return { start: () => run(), push, pull: () => run(), useRemote, getStatus };
}

const archiveQueues = new WeakMap();
function archiveQueue(storage) {
  if (!archiveQueues.has(storage)) archiveQueues.set(storage, { tail: Promise.resolve(), changes: 0 });
  return archiveQueues.get(storage);
}
function enqueueArchive(queue, operation) {
  const result = queue.tail.then(operation);
  queue.tail = result.catch(() => {});
  return result;
}

export async function loadArchive() {
  const { storage, fetcher } = environment();
  return enqueueArchive(archiveQueue(storage), async () => {
    const account = await session(fetcher);
    const owner = metadata(storage);
    checkIdentity(owner.archiveUserId || owner.userId, account.userId);
    const remote = await remoteValue(fetcher, '/api/legacy', 'archive');
    const saved = metadata(storage);
    if (saved.archiveDirty) {
      if ((saved.archiveRevision === null && remote.archive !== null)
          || (saved.archiveRevision !== null && saved.archiveRevision !== remote.revision))
        throw conflict('revision', '服务器旧复盘资料已变化，本机待上传资料已保留。请先导出再处理冲突。', remote.revision);
      throw Object.assign(new Error('本机旧复盘资料尚未上传，请重试上传或先使用本机资料'), { code: 'pending' });
    }
    remember(storage, { archiveUserId: account.userId, archiveRevision: remote.revision });
    return remote;
  });
}

export async function pushArchive(raw) {
  if (!isObject(raw)) throw new TypeError('旧复盘备份必须是对象');
  const { storage, fetcher } = environment();
  const queue = archiveQueue(storage);
  const sentChanges = ++queue.changes;
  remember(storage, { archiveDirty: true });
  return enqueueArchive(queue, async () => {
    const account = await session(fetcher);
    let saved = metadata(storage);
    checkIdentity(saved.archiveUserId || saved.userId, account.userId);
    const remote = await remoteValue(fetcher, '/api/legacy', 'archive');
    if (saved.archiveRevision === null && remote.archive !== null)
      throw conflict('initial', '服务器已有旧复盘资料，本机导入内容已保留。请先导出再选择使用服务器资料。', remote.revision);
    if (saved.archiveRevision !== null && saved.archiveRevision !== remote.revision)
      throw conflict('revision', '服务器旧复盘资料已被其他设备更新，本机资料尚未覆盖服务器。', remote.revision);
    if (saved.archiveRevision === null)
      saved = remember(storage, { archiveUserId: account.userId, archiveRevision: remote.revision });
    const result = checkRevision(await request(fetcher, '/api/legacy', { revision: saved.archiveRevision, archive: raw }, account.userId));
    remember(storage, { archiveUserId: account.userId, archiveRevision: result.revision, archiveDirty: queue.changes !== sentChanges });
    return { archive: raw, revision: result.revision };
  });
}

export async function acceptArchiveRemote() {
  const { storage, fetcher } = environment();
  const queue = archiveQueue(storage);
  const acceptedChanges = queue.changes;
  return enqueueArchive(queue, async () => {
    const account = await session(fetcher);
    const remote = await remoteValue(fetcher, '/api/legacy', 'archive');
    remember(storage, { archiveUserId: account.userId, archiveRevision: remote.revision, archiveDirty: queue.changes !== acceptedChanges });
    return remote;
  });
}
