const KEY = 'zhijin.sync.v1';
let cloudTransport = null;
let cloudActive = false;
// 浏览器接入真实云服务时注入；仅在用户已登录云端（cloudActive=true）时启用云传输。
// 未登录或本地模式一律回退原有 /api 传输，既有测试与本地运行行为不变。
export function setCloudTransport(transport) { cloudTransport = transport; }
export function setCloudActive(active) { cloudActive = Boolean(active); }
const useCloud = () => cloudTransport && cloudActive;
const defaults = () => ({ userId: null, revision: null, dirty: false, archiveUserId: null, archiveRevision: null, archiveDirty: false });
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// 冲突清单与历史差异共用同一套六类口径；顺序即 UI 展示顺序。
export const CONFLICT_FIELDS = ['records', 'reviews', 'reviewDrafts', 'wrongQuestions', 'reviewRecords', '_images'];
export const FIELD_LABELS = {
  records: '训练记录', reviews: '纠正动作', reviewDrafts: '重做草稿',
  wrongQuestions: '原题', reviewRecords: '复盘记录', _images: '图片',
};
const dataImagePattern = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

/** 判断一个值是否为内嵌 base64 图片。 */
export function isDataImage(value) { return typeof value === 'string' && dataImagePattern.test(value); }

/**
 * 内容哈希：优先 Web Crypto SHA-256；无 crypto.subtle 的环境用确定性 FNV-1a，
 * 保证同一张图片在浏览器与 Node 单测中都得到稳定、可去重的引用 ID。
 */
export async function hashDataUrl(dataUrl) {
  const source = String(dataUrl);
  if (globalThis.crypto?.subtle?.digest) {
    const bytes = new TextEncoder().encode(source);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fnv-${hash.toString(16).padStart(8, '0')}`;
}

/**
 * 把备份中的 base64 图片抽成引用 ID：state/archive 内只留下 `img-<hash>`，
 * 相同内容共用一个 ID，从而只写一份 Blob。
 */
export async function externalizeImages(archive) {
  if (!isObject(archive)) return { archive, images: {}, count: 0, deduped: 0 };
  const source = isObject(archive._images) ? archive._images : {};
  const images = {};
  const refs = {};
  for (const [key, value] of Object.entries(source)) {
    if (!isDataImage(value)) { refs[key] = value; continue; }
    const hash = await hashDataUrl(value);
    const id = `img-${hash.slice(0, 24)}`;
    images[id] = value;
    refs[key] = id;
  }
  return { archive: { ...archive, _images: refs }, images, count: Object.keys(images).length, deduped: Object.keys(source).length - Object.keys(images).length };
}

/** 导出备份时把引用 ID 还原成 base64；未找到的引用保留原 ID，不编造图片内容。 */
export function hydrateImages(archive, images) {
  if (!isObject(archive) || !isObject(images)) return archive;
  const refs = isObject(archive._images) ? archive._images : {};
  return { ...archive, _images: Object.fromEntries(Object.entries(refs).map(([key, id]) => [key, images[id] ?? id])) };
}

function entriesOf(value) {
  if (Array.isArray(value)) return value.map((item, index) => [String(item?.id ?? item?.key ?? index), item]);
  if (isObject(value)) return Object.entries(value).map(([key, item]) => [String(key), item]);
  return [];
}
const fingerprint = value => JSON.stringify(value ?? null);

/** 生成六类字段级差异：新增 / 删除 / 变更计数与逐条键名。 */
export function fieldDiff(local, remote, fields = CONFLICT_FIELDS) {
  return fields.map(field => {
    const left = new Map(entriesOf(isObject(local) ? local[field] : undefined));
    const right = new Map(entriesOf(isObject(remote) ? remote[field] : undefined));
    const added = [...right.keys()].filter(key => !left.has(key));
    const removed = [...left.keys()].filter(key => !right.has(key));
    const changed = [...left.keys()].filter(key => right.has(key) && fingerprint(left.get(key)) !== fingerprint(right.get(key)));
    return { field, label: FIELD_LABELS[field] || field, localCount: left.size, remoteCount: right.size, added, removed, changed };
  });
}

/**
 * 逐条合并：choices[field] = local | remote | merge；
 * itemChoices[`${field}:${id}`] = local | remote 仅作用于 merge 模式下的单条记录。
 * merge 默认保留本地同 ID 记录，远程新增记录追加进来。
 */
export function mergeFieldDiff(local, remote, choices = {}, itemChoices = {}) {
  const merged = isObject(local) ? { ...local } : {};
  for (const field of CONFLICT_FIELDS) {
    const choice = choices[field] || 'merge';
    const localValue = isObject(local) ? local[field] : undefined;
    const remoteValue = isObject(remote) ? remote[field] : undefined;
    if (choice === 'local' || remoteValue === undefined) { merged[field] = localValue; continue; }
    if (choice === 'remote') { merged[field] = remoteValue; continue; }
    const left = entriesOf(localValue), right = entriesOf(remoteValue);
    const isArray = Array.isArray(localValue) || Array.isArray(remoteValue);
    const result = isArray ? [...(Array.isArray(localValue) ? localValue : left.map(([, value]) => value))]
      : { ...(isObject(localValue) ? localValue : Object.fromEntries(left)) };
    const seen = new Map(left);
    for (const [key, value] of right) {
      const side = itemChoices[`${field}:${key}`] || 'local';
      if (!seen.has(key)) {
        if (isArray) result.push(value); else result[key] = value;
        seen.set(key, value);
      } else if (side === 'remote') {
        if (isArray) {
          const index = result.findIndex((item, i) => String(item?.id ?? item?.key ?? i) === key);
          if (index >= 0) result[index] = value; else result.push(value);
        } else result[key] = value;
        seen.set(key, value);
      }
    }
    merged[field] = result;
  }
  return merged;
}

/** 250ms 尾沿防抖：20 次连续勾选只触发一次底层写入。 */
export function createDebouncedSaver({ write, delay = 250 }) {
  let timer = null;
  function flush() {
    if (timer === null) return false;
    clearTimeout(timer);
    timer = null;
    write();
    return true;
  }
  return {
    save() { if (timer !== null) clearTimeout(timer); timer = setTimeout(flush, delay); return true; },
    flush,
    get pending() { return timer !== null; },
  };
}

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
  if (useCloud()) {
    try {
      return payload === undefined ? await cloudTransport.get(path) : await cloudTransport.put(path, payload, userId);
    } catch (error) {
      if (error?.code === 'conflict') throw error;
      if (error?.code === 'offline') throw Object.assign(new Error('网络暂不可用，本机数据已保留，联网后可重试同步'), { code: 'offline' });
      if (error?.code === 'auth') throw new Error('请先登录后再同步学习数据');
      throw error;
    }
  }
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
  const data = useCloud() ? await cloudTransport.session() : await request(fetcher, '/api/session');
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
  async function restoreHistory(revision, expectedRevision) {
    if (inFlight || timer || metadata(storage).dirty) throw Error('还有未完成的同步，请先同步后重新预览历史版本');
    const before = changes;
    inFlight = (async () => {
      const account = await session(fetcher);
      const saved = metadata(storage);
      checkIdentity(saved.userId, account.userId);
      if (saved.dirty || saved.revision !== expectedRevision) throw Error('本机版本已变化，请重新预览');
      const remote = await request(fetcher, `/api/history/state/${revision}`, { revision: expectedRevision }, account.userId);
      if (changes !== before) throw conflict('revision', '恢复期间本机有新改动，已保留本机内容。请导出后处理同步冲突。', remote.revision);
      applyRemote(remote, account.userId);
      return remote;
    })();
    try { return await inFlight; }
    catch (error) { handleError(error); throw error; }
    finally { inFlight = null; }
  }
  /** 读取冲突时云端的最新快照，供字段级逐条清单展示。 */
  async function getConflictDetail() {
    const account = await session(fetcher);
    const remote = await remoteValue(fetcher, '/api/state', 'state');
    return { local: getState(), remote: remote.state, revision: remote.revision, message: status.conflict?.message || '' };
  }

  /**
   * 冲突合并写：以云端当前 revision 为基准写入合并后的新快照。
   * 走正常 PUT 路径，因此旧版本仍进历史窗口，不会额外多留一份快照。
   */
  async function resolveConflict(nextState) {
    if (status.phase !== 'conflict') throw new Error('当前没有待处理的同步冲突');
    if (!isObject(nextState)) throw new TypeError('合并后的学习数据格式无效');
    const account = await session(fetcher);
    const remote = await remoteValue(fetcher, '/api/state', 'state');
    const expected = status.conflict?.remoteRevision;
    if (expected != null && remote.revision !== expected) throw new Error('云端版本已变化，请重新查看差异后合并');
    const sentChanges = changes;
    const response = checkRevision(await request(fetcher, '/api/state', { revision: remote.revision, state: nextState }, account.userId));
    const dirty = changes !== sentChanges;
    remember(storage, { userId: account.userId, revision: response.revision, dirty });
    report(dirty ? 'pending' : 'synced', dirty ? '合并已上传，本机还有新改动等待同步' : '冲突已合并并同步', null);
    return getStatus();
  }

  /** 删除历史版本：云端走 cloudTransport.delete，本地/Worker 走同源 DELETE。 */
  async function deleteRevision(kind, revision) {
    if (!['state', 'legacy'].includes(kind)) throw new Error('请选择学习记录或原题资料');
    if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('历史版本无效');
    const path = `/api/history/${kind}/${revision}`;
    if (useCloud()) {
      const result = await cloudTransport.delete(path);
      return { deleted: true, revision, ...(isObject(result) ? result : {}) };
    }
    const account = await session(fetcher);
    checkIdentity(metadata(storage).userId, account.userId);
    let response;
    try { response = await fetcher(path, { method: 'DELETE', credentials: 'same-origin' }); }
    catch { throw Object.assign(new Error('网络暂不可用，本机数据已保留，联网后可重试'), { code: 'offline' }); }
    if (response.ok) return { deleted: true, revision };
    let data = {};
    try { data = await response.json(); } catch {}
    const messages = {
      409: '当前有效版本不可删除，请先恢复到其他版本',
      404: '该版本已清理或超过保留范围',
      403: '请从当前应用内删除历史版本',
      405: '当前本机模式不支持删除历史版本',
    };
    throw Object.assign(new Error(messages[response.status] || data.error || `删除失败（${response.status}）`), { code: 'http', status: response.status });
  }

  return { start: () => run(), push, pull: () => run(), useRemote, getStatus, restoreHistory, getConflictDetail, resolveConflict, deleteRevision };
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

export async function readHistory(kind, revision) {
  if (!['state', 'legacy'].includes(kind)) throw Error('请选择学习记录或原题资料');
  const { storage, fetcher } = environment();
  const account = await session(fetcher), saved = metadata(storage);
  checkIdentity(kind === 'state' ? saved.userId : saved.archiveUserId || saved.userId, account.userId);
  return request(fetcher, `/api/history/${kind}${revision ? `/${revision}` : ''}`);
}

export function historyStatus() { return metadata(globalThis.localStorage); }

export async function restoreArchiveHistory(revision, expectedRevision) {
  const { storage, fetcher } = environment(), queue = archiveQueue(storage);
  const before = queue.changes;
  return enqueueArchive(queue, async () => {
    const account = await session(fetcher), saved = metadata(storage);
    checkIdentity(saved.archiveUserId || saved.userId, account.userId);
    if (saved.archiveDirty || saved.archiveRevision !== expectedRevision || queue.changes !== before) throw Error('原题资料有新改动，请先同步后重新预览');
    const remote = await request(fetcher, `/api/history/legacy/${revision}`, { revision: expectedRevision }, account.userId);
    if (queue.changes !== before) throw conflict('revision', '恢复期间原题资料有新改动，本机内容已保留，请导出后处理同步冲突。', remote.revision);
    remember(storage, { archiveUserId: account.userId, archiveRevision: remote.revision, archiveDirty: false });
    return remote;
  });
}
