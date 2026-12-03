import { HttpError } from './api.mjs';

// 快照 GC 的窗口必须与 cloud-runtime.mjs:12 导出的 HISTORY_LIMIT 相同。
// scripts/build.mjs 的 wrap() 会剥离单行 import，所以这里不直接 import 该常量；
// tests/backend.test.mjs 断言 SNAPSHOT_KEEP_WINDOW === HISTORY_LIMIT，防止两处漂移。
// cloud-runtime.mjs 的 SNAPSHOT_TABLE/HISTORY_TABLE（study_*）是另一条云端数据路径，
// 本类管理的是 sync_heads / state_chunks / sync_history（D1）与对应 R2 对象。
export const SNAPSHOT_KEEP_WINDOW = 20;
const DEFAULT_KEEP_WINDOW = SNAPSHOT_KEEP_WINDOW;
const GC_LIST_LIMIT = 1000;

export class CloudStore {
  constructor(db, bucket, options = {}) {
    this.db = db;
    this.bucket = bucket;
    this.keepWindow = Number.isSafeInteger(options.keepWindow) && options.keepWindow > 0
      ? options.keepWindow : DEFAULT_KEEP_WINDOW;
    // 已写入 R2 但尚未提交 D1 指针的快照：GC 必须跳过，否则会删掉正在写的对象。
    this.pendingSnapshots = new Set();
    this.gcRunning = null;
    // 最近一次排队的 GC promise。主写路径不等待它；测试可 await 以做确定性断言。
    this.gcTask = null;
  }

  async reminderOwners(){const rows=await this.db.prepare("SELECT user_id FROM sync_heads WHERE kind = 'reminders'").all();return rows.results.map(r=>r.user_id);}

  async head(userId, kind) {
    return await this.db.prepare('SELECT revision, snapshot FROM sync_heads WHERE user_id = ? AND kind = ?').bind(userId, kind).first();
  }

  async get(userId, kind) {
    const head = await this.head(userId, kind);
    return this.readSnapshot(userId, kind, head);
  }

  async readSnapshot(userId, kind, head) {
    const field = kind === 'state' ? 'state' : 'archive';
    if (!head) return { revision: 0, [field]: null };
    let source;
    if (kind === 'state') {
      const rows = await this.db.prepare('SELECT payload FROM state_chunks WHERE user_id = ? AND snapshot = ? ORDER BY part').bind(userId, head.snapshot).all();
      source = rows.results.map(row => row.payload).join('');
    } else {
      const object = await this.bucket.get(head.snapshot);
      if (!object) throw new Error('Archive object unavailable');
      source = await object.text();
    }
    return { revision: head.revision, [field]: JSON.parse(source) };
  }

  async history(userId, kind, revision) {
    if (revision === undefined) {
      const rows = await this.db.prepare('SELECT revision, captured_at AS capturedAt FROM sync_history WHERE user_id = ? AND kind = ? ORDER BY revision DESC LIMIT ?').bind(userId, kind, this.keepWindow).all();
      return rows.results;
    }
    const head = await this.db.prepare('SELECT revision, snapshot FROM sync_history WHERE user_id = ? AND kind = ? AND revision = ?').bind(userId, kind, revision).first();
    if (!head) throw new HttpError(404, '历史版本不存在或已超过保留范围');
    return this.readSnapshot(userId, kind, head);
  }

  async put(userId, kind, revision, value) {
    const oldHead = await this.head(userId, kind);
    if ((oldHead?.revision || 0) !== revision) throw new HttpError(409, '另一台设备已更新，请先查看云端版本再选择合并方式');
    const snapshot = `${kind}/${encodeURIComponent(userId)}/${crypto.randomUUID()}`;
    this.pendingSnapshots.add(snapshot);
    let committed = false;
    try {
      const source = JSON.stringify(value);
      const statements = [];
      if (kind === 'state') {
        // A D1 row is limited to 2 MB; these chunks stay below 800 KB in UTF-8.
        for (let offset = 0, part = 0; offset < source.length; part++) {
          let end = Math.min(offset + 200000, source.length);
          if (end < source.length && /[\uD800-\uDBFF]/.test(source[end - 1])) end--;
          statements.push(this.db.prepare('INSERT INTO state_chunks (user_id, snapshot, part, payload) VALUES (?, ?, ?, ?)').bind(userId, snapshot, part, source.slice(offset, end)));
          offset = end;
        }
      } else await this.bucket.put(snapshot, source, { httpMetadata: { contentType: 'application/json' } });
      if (oldHead && ['state', 'legacy'].includes(kind)) {
        statements.push(this.db.prepare('INSERT OR IGNORE INTO sync_history (user_id, kind, revision, snapshot, captured_at) SELECT user_id, kind, revision, snapshot, ? FROM sync_heads WHERE user_id = ? AND kind = ? AND revision = ?').bind(new Date().toISOString(), userId, kind, revision));
        statements.push(this.db.prepare('DELETE FROM sync_history WHERE user_id = ? AND kind = ? AND revision NOT IN (SELECT revision FROM sync_history WHERE user_id = ? AND kind = ? ORDER BY revision DESC LIMIT ?)').bind(userId, kind, userId, kind, this.keepWindow));
      }
      const update = revision === 0
        ? this.db.prepare('INSERT INTO sync_heads (user_id, kind, revision, snapshot) VALUES (?, ?, 1, ?) ON CONFLICT (user_id, kind) DO NOTHING').bind(userId, kind, snapshot)
        : this.db.prepare('UPDATE sync_heads SET revision = ?, snapshot = ? WHERE user_id = ? AND kind = ? AND revision = ?').bind(revision + 1, snapshot, userId, kind, revision);
      statements.push(update);
      const result = await this.db.batch(statements);
      if (result.at(-1).meta.changes !== 1) throw new HttpError(409, '另一台设备已更新，请先查看云端版本再选择合并方式');
      committed = true;
      // 成功提交后才清理；GC 排队异步执行，失败只记日志，不影响本次 PUT 的返回。
      this._scheduleGc();
      return revision + 1;
    } finally {
      // An interrupted D1 response can follow a committed write; confirm its pointer before cleanup.
      if (!committed) {
        const current = await this.head(userId, kind).catch(() => undefined);
        if (current !== undefined && current?.snapshot !== snapshot) {
          if (kind !== 'state') await this.bucket.delete(snapshot);
          else await this.db.prepare('DELETE FROM state_chunks WHERE user_id = ? AND snapshot = ?').bind(userId, snapshot).run();
        }
      }
      this.pendingSnapshots.delete(snapshot);
    }
  }

  /** 排入串行 GC 队列；吞掉所有错误，主写路径永不因 GC 失败而失败。 */
  _scheduleGc() {
    const task = (this.gcRunning || Promise.resolve())
      .then(() => this.gcSnapshots())
      .catch(error => {
        console.error('[CloudStore] 快照 GC 失败（主写已提交，不影响同步结果）：', error?.message || error);
      });
    this.gcRunning = task;
    this.gcTask = task;
    return task;
  }

  /** 计算仍被引用的快照：sync_heads 当前指针 ∪ sync_history 保留中的版本。 */
  async _snapshotRefs() {
    const [heads, history] = await Promise.all([
      this.db.prepare('SELECT snapshot FROM sync_heads').bind().all(),
      this.db.prepare('SELECT snapshot FROM sync_history').bind().all(),
    ]);
    const refs = new Set();
    for (const row of heads.results || []) if (row?.snapshot) refs.add(row.snapshot);
    for (const row of history.results || []) if (row?.snapshot) refs.add(row.snapshot);
    return refs;
  }

  /**
   * 回收孤儿快照：D1 分片行 + R2 对象。
   * 安全约束：任何被 sync_heads 或 sync_history 引用的快照绝不删除；
   * D1 侧用 NOT IN 子查询在语句执行时读取最新已提交状态，R2 侧删除前重读引用集合。
   */
  async gcSnapshots(userId = null, kind = null) {
    const result = { userId, kind, refs: 0, deletedChunks: 0, deletedObjects: 0 };
    const initial = await this._snapshotRefs();
    result.refs = initial.size;
    const removed = await this.db.prepare(
      'DELETE FROM state_chunks WHERE snapshot NOT IN (SELECT snapshot FROM sync_heads) AND snapshot NOT IN (SELECT snapshot FROM sync_history)'
    ).bind().run();
    result.deletedChunks = Number(removed?.meta?.changes || 0);
    if (!this.bucket || typeof this.bucket.list !== 'function') return result;
    const keys = [];
    let cursor;
    do {
      const page = await this.bucket.list(cursor ? { cursor, limit: GC_LIST_LIMIT } : { limit: GC_LIST_LIMIT });
      for (const object of page?.objects || []) if (object?.key) keys.push(object.key);
      cursor = page?.truncated && page?.cursor && keys.length < GC_LIST_LIMIT * 2 ? page.cursor : undefined;
    } while (cursor);
    // R2 列表与 D1 写入之间可能有并发提交，删除前再读一次引用集合。
    const latest = await this._snapshotRefs();
    for (const key of keys) {
      if (latest.has(key) || this.pendingSnapshots.has(key)) continue;
      await this.bucket.delete(key);
      result.deletedObjects++;
    }
    return result;
  }

  /** 删除指定历史版本；当前有效版本（sync_heads 指针）不可删除。 */
  async deleteHistory(userId, kind, revision) {
    if (!Number.isSafeInteger(revision) || revision < 1) throw new HttpError(400, '历史版本无效');
    if (!['state', 'legacy'].includes(kind)) throw new HttpError(404, '历史版本不存在或已超过保留范围');
    const head = await this.head(userId, kind);
    if (head && head.revision === revision) throw new HttpError(409, '当前有效版本不能删除，请先恢复到其他版本');
    const row = await this.db.prepare('SELECT revision FROM sync_history WHERE user_id = ? AND kind = ? AND revision = ?').bind(userId, kind, revision).first();
    if (!row) throw new HttpError(404, '历史版本不存在或已超过保留范围');
    const removed = await this.db.prepare('DELETE FROM sync_history WHERE user_id = ? AND kind = ? AND revision = ?').bind(userId, kind, revision).run();
    if (!Number(removed?.meta?.changes || 0)) throw new HttpError(404, '历史版本不存在或已超过保留范围');
    // 删除后该快照可能成为孤儿；GC 异步回收，失败不影响删除结果。
    this._scheduleGc();
    return true;
  }
}
