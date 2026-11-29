import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { HttpError } from './api.mjs';

export class LocalStore {
  constructor(directory) { this.directory = directory; this.pending = new Map(); }

  async reminderOwners(){return ['local-user'];}

  filename(userId, kind) {
    const owner = createHash('sha256').update(userId).digest('hex');
    return path.join(this.directory, `${owner}-${kind}.json`);
  }

  async get(userId, kind) {
    try { return JSON.parse(await fs.readFile(this.filename(userId, kind), 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return { revision: 0, [kind === 'state' ? 'state' : 'archive']: null };
      throw error;
    }
  }

  async put(userId, kind, revision, value) {
    const filename = this.filename(userId, kind);
    const previous = this.pending.get(filename) || Promise.resolve();
    const work = previous.catch(() => {}).then(async () => {
      const current = await this.get(userId, kind);
      if (current.revision !== revision) throw new HttpError(409, '另一台设备已更新，请先查看云端版本再选择合并方式');
      await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
      const temporary = `${filename}.${randomUUID()}.tmp`;
      const document = { revision: revision + 1, [kind === 'state' ? 'state' : 'archive']: value };
      try {
        await fs.writeFile(temporary, JSON.stringify(document), { mode: 0o600 });
        await fs.rename(temporary, filename);
      } finally { await fs.rm(temporary, { force: true }); }
      return document.revision;
    });
    this.pending.set(filename, work);
    try { return await work; }
    finally { if (this.pending.get(filename) === work) this.pending.delete(filename); }
  }
}
