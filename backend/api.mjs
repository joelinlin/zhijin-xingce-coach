import { validateBackup } from '../dist/engine.mjs';
import { parseLegacy } from '../dist/legacy.mjs';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});

async function readJson(request, limit) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || ''))
    throw new HttpError(415, '请使用 JSON 格式提交');
  if (Number(request.headers.get('content-length')) > limit) throw new HttpError(413, '上传内容超过容量限制');
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, '请求内容不能为空');
  let size = 0, source = '';
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new HttpError(413, '上传内容超过容量限制'); }
    source += decoder.decode(value, { stream: true });
  }
  source += decoder.decode();
  try { return JSON.parse(source); }
  catch { throw new HttpError(400, 'JSON 格式不正确'); }
}

export function createApiHandler(store, identify, mode = 'cloud', reminders = null) {
  return async request => {
    try {
      const url = new URL(request.url);
      const userId = identify(request);
      if (typeof userId !== 'string' || !userId.trim()) throw new HttpError(401, '请先登录后再同步');
      if (url.pathname === '/api/reminders' && reminders) return reminders.handle(request,userId);
      if (url.pathname === '/api/session') {
        if (request.method !== 'GET') throw new HttpError(405, '不支持此请求方式');
        return json({ authenticated: true, mode, userId, ...(mode==='local'?{images:true}: {}) });
      }
      if(url.pathname==='/api/images'&&mode==='local'){
        if(request.method==='GET'){
          const ids=(url.searchParams.get('ids')||'').split(',').filter(Boolean);
          if(ids.length>100)throw new HttpError(400,'请分批读取图片');
          return json({images:await store.getImages(ids)});
        }
        if(request.method!=='PUT')throw new HttpError(405,'不支持此请求方式');
        if(request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')==='cross-site')throw new HttpError(403,'请从当前应用内保存图片');
        const body=await readJson(request,16*1024*1024);
        if(!body?.images||typeof body.images!=='object'||Array.isArray(body.images)||Object.keys(body.images).length>100)throw new HttpError(400,'图片批次无效');
        return json({saved:await store.putImages(body.images)});
      }
      const history = url.pathname.match(/^\/api\/history\/(state|legacy)(?:\/([1-9]\d*))?$/);
      const kind = history?.[1] || (url.pathname === '/api/state' ? 'state' : url.pathname === '/api/legacy' ? 'legacy' : null);
      if (!kind) throw new HttpError(404, '接口不存在');
      const historicalRevision = history?.[2] ? Number(history[2]) : undefined;
      if (historicalRevision !== undefined && !Number.isSafeInteger(historicalRevision)) throw new HttpError(400, '历史版本无效');
      if (request.method === 'GET') return json(history ? await store.history(userId, kind, historicalRevision) : await store.get(userId, kind));
      if (request.method === 'DELETE' && history && historicalRevision !== undefined) {
        if (request.headers.get('origin') !== url.origin || request.headers.get('sec-fetch-site') === 'cross-site')
          throw new HttpError(403, '请从当前应用内删除历史版本');
        if (typeof store.deleteHistory !== 'function') throw new HttpError(405, '当前存储不支持删除历史版本');
        const deleted = await store.deleteHistory(userId, kind, historicalRevision);
        return json({ deleted, revision: historicalRevision });
      }
      if (history && historicalRevision === undefined) throw new HttpError(405, '请先选择历史版本');
      if (request.method !== 'PUT') throw new HttpError(405, '不支持此请求方式');
      if (request.headers.get('origin') !== url.origin || request.headers.get('sec-fetch-site') === 'cross-site')
        throw new HttpError(403, '请从当前应用内保存数据');
      if (request.headers.has('x-sync-user-id') && request.headers.get('x-sync-user-id') !== userId)
        throw new HttpError(409, '登录身份已变化，请确认当前账号后再同步');
      // 容量单一口径见 docs/容量对照表.md：state=4MB、legacy=40MB、state 分片 ≤200000 字符。
      const body = await readJson(request, (kind === 'state' ? 4 : 40) * 1024 * 1024);
      if (!body || !Number.isSafeInteger(body.revision) || body.revision < 0)
        throw new HttpError(400, '同步版本无效，请先读取最新数据');
      const field = kind === 'state' ? 'state' : 'archive';
      const value = history ? (await store.history(userId, kind, historicalRevision))[field] : body[field];
      if (kind === 'state') {
        const errors = validateBackup(value);
        if (errors.length) throw new HttpError(400, errors.slice(0, 3).join('；'));
      } else {
        try { parseLegacy(value); }
        catch (error) { throw new HttpError(400, error.message); }
      }
      const revision = await store.put(userId, kind, body.revision, value);
      return json(history ? { revision, [field]: value } : { revision });
    } catch (error) {
      return json({ error: error instanceof HttpError ? error.message : '同步服务暂时不可用，请保留本机数据后重试' }, error instanceof HttpError ? error.status : 500);
    }
  };
}
