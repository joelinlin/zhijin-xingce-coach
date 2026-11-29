import { HttpError } from './api.mjs';

export class CloudStore {
  constructor(db, bucket) { this.db = db; this.bucket = bucket; }

  async reminderOwners(){const rows=await this.db.prepare("SELECT user_id FROM sync_heads WHERE kind = 'reminders'").all();return rows.results.map(r=>r.user_id);}

  async head(userId, kind) {
    return await this.db.prepare('SELECT revision, snapshot FROM sync_heads WHERE user_id = ? AND kind = ?').bind(userId, kind).first();
  }

  async get(userId, kind) {
    const head = await this.head(userId, kind);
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

  async put(userId, kind, revision, value) {
    const oldHead = await this.head(userId, kind);
    if ((oldHead?.revision || 0) !== revision) throw new HttpError(409, '另一台设备已更新，请先查看云端版本再选择合并方式');
    const snapshot = `${kind}/${encodeURIComponent(userId)}/${crypto.randomUUID()}`;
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
    const update = revision === 0
      ? this.db.prepare('INSERT INTO sync_heads (user_id, kind, revision, snapshot) VALUES (?, ?, 1, ?) ON CONFLICT (user_id, kind) DO NOTHING').bind(userId, kind, snapshot)
      : this.db.prepare('UPDATE sync_heads SET revision = ?, snapshot = ? WHERE user_id = ? AND kind = ? AND revision = ?').bind(revision + 1, snapshot, userId, kind, revision);
    statements.push(update);
    let committed = false;
    try {
      const result = await this.db.batch(statements);
      if (result.at(-1).meta.changes !== 1) throw new HttpError(409, '另一台设备已更新，请先查看云端版本再选择合并方式');
      committed = true;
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
    }
  }
}
