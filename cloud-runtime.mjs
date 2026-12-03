import { createWorkBuddyCloud } from '@tencent-ai/workbuddy-cloud-sdk';
import { publicConfig } from './cloud-config.mjs';

export const cloud = createWorkBuddyCloud({
  endpoint: publicConfig.endpoint,
  oauthRelayBaseUrl: publicConfig.oauthRelayBaseUrl,
  publishableKey: publicConfig.publishableKey,
});

// 表名与历史窗口是云端数据路径的唯一事实源；后端快照 GC 复用这些常量，避免两处口径漂移。
export const SNAPSHOT_TABLE = 'study_snapshots';
export const HISTORY_TABLE = 'study_history';
export const HISTORY_LIMIT = 20;
const fieldOf = kind => (kind === 'state' ? 'state' : 'archive');
const asMessage = error => (error && typeof error.message === 'string' ? error.message : '云服务暂不可用，请稍后重试');

function appError(error, fallback = '云服务暂不可用，请稍后重试') {
  if (error && (error.kind === 'network' || error.kind === 'backend-unavailable'))
    return Object.assign(new Error('网络暂不可用，本机数据已保留，联网后可重试同步'), { code: 'offline' });
  return Object.assign(new Error(asMessage(error) || fallback), { code: error?.code || 'cloud' });
}
function dbError(error) {
  if (error?.code === '42501') return appError({ ...error, message: '没有权限访问这份云端数据，请先登录当前账号' });
  if (error?.code === '42P01') return appError({ ...error, message: '云端数据表尚未就绪，请联系应用管理员' });
  return appError(error);
}
function revisionConflict(message, remoteRevision = null) {
  return Object.assign(new Error(message), {
    code: 'conflict',
    conflict: { kind: 'revision', message, remoteRevision },
  });
}
function noSession() {
  return Object.assign(new Error('请先登录后再同步学习数据'), { code: 'auth' });
}

let sessionCache = null;
export const currentSession = () => sessionCache;
export const currentUserName = () => sessionCache?.user?.name ?? null;

export async function readSession() {
  const { data, error } = await cloud.auth.getSession();
  if (error) throw appError(error, '读取登录状态失败，请重新登录');
  sessionCache = data ?? null;
  return sessionCache;
}

export async function restoreCloudAuth() {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('code') || url.searchParams.has('error')) {
      const provider = url.searchParams.get('provider');
      if (provider !== 'workbuddy' && provider !== 'wechat') {
        sessionCache = null;
        return { session: null, error: new Error('授权回调缺少有效的登录方式，请重新登录。') };
      }
      const handler = provider === 'workbuddy' ? cloud.auth.handleWorkBuddyCallback : cloud.auth.handleWechatWebCallback;
      if (typeof handler !== 'function') {
        sessionCache = null;
        return { session: null, error: new Error('当前应用版本不支持此登录方式，请更新后重试。') };
      }
      const result = await handler.call(cloud.auth);
      if (result.error) {
        sessionCache = null;
        return { session: null, error: appError(result.error, '登录未完成，请重试') };
      }
      sessionCache = result.data ?? null;
      for (const key of ['code', 'state', 'provider']) url.searchParams.delete(key);
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      return { session: sessionCache, error: null };
    }
    return { session: await readSession(), error: null };
  } catch (error) {
    return { session: null, error: appError(error, '登录状态恢复失败，请重试') };
  }
}

export async function startOAuth(provider) {
  if (provider !== 'workbuddy' && provider !== 'wechat') throw new Error('暂不支持此登录方式');
  const back = new URL(window.location.href);
  back.pathname = '/';
  for (const key of ['code', 'state', 'provider']) back.searchParams.delete(key);
  const redirectTo = provider === 'workbuddy' ? back.toString() : window.location.origin;
  const result = await cloud.auth.signInWithOAuth({ provider, redirectTo });
  if (result.error) throw appError(result.error, '登录未完成，请重试');
  if (!result.data?.url) throw new Error('登录入口暂不可用，请稍后重试');
  window.location.assign(result.data.url);
}

let pendingPhone = null;
export async function sendPhoneCode(phone) {
  if (!/^1\d{10}$/.test(phone)) throw new Error('请输入正确的 11 位手机号');
  const result = await cloud.auth.sendOtp({ phone });
  if (result.error) {
    pendingPhone = null;
    throw appError(result.error, '验证码发送失败，请稍后重试');
  }
  pendingPhone = { phone, verificationId: result.data.verificationId, isExistingUser: result.data.isExistingUser };
  return { sent: true, isExistingUser: pendingPhone.isExistingUser };
}

export async function verifyPhoneCode(phone, token) {
  if (!pendingPhone || pendingPhone.phone !== phone) throw new Error('请先获取当前手机号的验证码');
  if (!/^\d{4,8}$/.test(token)) throw new Error('请输入收到的验证码');
  const result = await cloud.auth.verifyOtp({
    phone: pendingPhone.phone,
    verificationId: pendingPhone.verificationId,
    isExistingUser: pendingPhone.isExistingUser,
    token,
  });
  if (result.error) throw appError(result.error, '验证码不正确或已过期，请重试');
  sessionCache = result.data;
  pendingPhone = null;
  return sessionCache;
}

export async function signOutCloud() {
  const { error } = await cloud.auth.signOut();
  sessionCache = null;
  pendingPhone = null;
  if (error) throw appError(error, '退出登录失败，请重试');
}

async function readSnapshot(kind) {
  if (!sessionCache) throw noSession();
  const { data, error } = await cloud.database.from(SNAPSHOT_TABLE)
    .select('revision,payload').eq('kind', kind).maybeSingle();
  if (error) throw dbError(error);
  const field = fieldOf(kind);
  if (!data) return { revision: 0, [field]: null };
  let value;
  try { value = JSON.parse(data.payload); }
  catch { throw new Error('云端学习数据格式异常，请导出本机备份后联系管理员'); }
  return { revision: data.revision, [field]: value };
}

async function writeHistory(kind, revision, payload) {
  const { error } = await cloud.database.from(HISTORY_TABLE)
    .insert({ kind, revision, payload, owner_name: currentUserName() });
  if (error && error.code !== '23505') throw dbError(error);
}

async function pruneHistory(kind) {
  const { data, error } = await cloud.database.from(HISTORY_TABLE)
    .select('revision').eq('kind', kind).order('revision', { ascending: false }).range(HISTORY_LIMIT, HISTORY_LIMIT + 99);
  if (error) throw dbError(error);
  const old = (data || []).map(row => row.revision);
  if (!old.length) return;
  const { error: deleteError } = await cloud.database.from(HISTORY_TABLE)
    .delete().eq('kind', kind).in('revision', old);
  if (deleteError) throw dbError(deleteError);
}

async function writeSnapshot(kind, expectedRevision, value) {
  if (!sessionCache) throw noSession();
  const field = fieldOf(kind);
  const payload = JSON.stringify(value);
  const { data: head, error: headError } = await cloud.database.from(SNAPSHOT_TABLE)
    .select('revision').eq('kind', kind).maybeSingle();
  if (headError) throw dbError(headError);
  const current = head?.revision ?? 0;
  if (current !== expectedRevision)
    throw revisionConflict('另一台设备已更新云端学习数据。本机数据已保留，请先导出再处理冲突。', current);
  const revision = expectedRevision + 1;
  const row = { revision, payload, owner_name: currentUserName() };
  if (current === 0) row.kind = kind;
  const query = current === 0
    ? cloud.database.from(SNAPSHOT_TABLE).insert(row).select('revision')
    : cloud.database.from(SNAPSHOT_TABLE).update(row).eq('kind', kind).eq('revision', expectedRevision).select('revision');
  const { data, error } = await query;
  if (error) throw dbError(error);
  if (!Array.isArray(data) || data.length !== 1) {
    const latest = await cloud.database.from(SNAPSHOT_TABLE).select('revision').eq('kind', kind).maybeSingle();
    throw revisionConflict('另一台设备已更新云端学习数据。本机数据已保留，请先导出再处理冲突。', latest.data?.revision ?? null);
  }
  await writeHistory(kind, revision, payload);
  await pruneHistory(kind);
  return { revision };
}

async function listHistory(kind) {
  if (!sessionCache) throw noSession();
  const { data, error } = await cloud.database.from(HISTORY_TABLE)
    .select('revision,captured_at').eq('kind', kind).order('revision', { ascending: false }).limit(HISTORY_LIMIT);
  if (error) throw dbError(error);
  return (data || []).map(row => ({ revision: row.revision, capturedAt: row.captured_at }));
}

async function readHistory(kind, revision) {
  if (!sessionCache) throw noSession();
  const { data, error } = await cloud.database.from(HISTORY_TABLE)
    .select('revision,payload').eq('kind', kind).eq('revision', revision).maybeSingle();
  if (error) throw dbError(error);
  if (!data) throw new Error('历史版本不存在或已超过保留范围');
  let value;
  try { value = JSON.parse(data.payload); }
  catch { throw new Error('云端历史数据格式异常，请导出本机备份后联系管理员'); }
  return { revision: data.revision, [fieldOf(kind)]: value };
}

async function deleteHistory(kind, revision) {
  if (!sessionCache) throw noSession();
  if (!['state', 'legacy'].includes(kind)) throw new Error('请选择学习记录或原题资料');
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('历史版本无效');
  const { data: head, error: headError } = await cloud.database.from(SNAPSHOT_TABLE)
    .select('revision').eq('kind', kind).maybeSingle();
  if (headError) throw dbError(headError);
  if (head?.revision === revision)
    throw Object.assign(new Error('当前有效版本不可删除，请先恢复到其他版本'), {
      code: 'conflict', conflict: { kind: 'current', message: '当前有效版本不可删除，请先恢复到其他版本', remoteRevision: revision },
    });
  const { error } = await cloud.database.from(HISTORY_TABLE)
    .delete().eq('kind', kind).eq('revision', revision);
  if (error) throw dbError(error);
  return { deleted: true, revision };
}

export const cloudTransport = {
  async session() {
    if (!sessionCache) {
      try { await readSession(); }
      catch { return { authenticated: false }; }
    }
    return sessionCache
      ? { authenticated: true, userId: sessionCache.user.id, mode: 'cloud' }
      : { authenticated: false };
  },
  async get(path) {
    if (path === '/api/state') return readSnapshot('state');
    if (path === '/api/legacy') return readSnapshot('legacy');
    const match = path.match(/^\/api\/history\/(state|legacy)(?:\/([1-9]\d*))?$/);
    if (!match) throw new Error('云端同步路径不存在');
    return match[2] ? readHistory(match[1], Number(match[2])) : listHistory(match[1]);
  },
  async delete(path) {
    const match = path.match(/^\/api\/history\/(state|legacy)\/([1-9]\d*)$/);
    if (!match) throw new Error('云端同步路径不存在');
    return deleteHistory(match[1], Number(match[2]));
  },
  async put(path, payload) {
    if (path === '/api/state') return writeSnapshot('state', payload.revision, payload.state);
    if (path === '/api/legacy') return writeSnapshot('legacy', payload.revision, payload.archive);
    const match = path.match(/^\/api\/history\/(state|legacy)\/([1-9]\d*)$/);
    if (!match) throw new Error('云端同步路径不存在');
    const kind = match[1], revision = Number(match[2]);
    const snapshot = await readHistory(kind, revision);
    const value = snapshot[fieldOf(kind)];
    const written = await writeSnapshot(kind, payload.revision, value);
    return { revision: written.revision, [fieldOf(kind)]: value };
  },
};
