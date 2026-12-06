import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { HttpError } from './api.mjs';

export class LocalStore {
  constructor(directory) { this.directory = directory; this.pending = new Map(); }

  async getImages(ids) {
    const images={};
    for(const id of ids){
      if(!/^img-[a-f0-9]{24}$/.test(id))throw new HttpError(400,'图片编号无效');
      try{images[id]=await fs.readFile(path.join(this.directory,'images',id),'utf8');}
      catch(error){if(error.code!=='ENOENT')throw error;}
    }
    return images;
  }

  async putImages(images) {
    const entries=Object.entries(images);
    // 整批先验证，再写入不可变的内容哈希文件；不覆盖已有原图。
    for(const [id,data] of entries){
      if(typeof data!=='string'||!/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(data)||id!=='img-'+createHash('sha256').update(data).digest('hex').slice(0,24))throw new HttpError(400,'图片内容与编号不一致');
    }
    await fs.mkdir(path.join(this.directory,'images'),{recursive:true,mode:0o700});
    for(const [id,data] of entries){
      const filename=path.join(this.directory,'images',id);
      try{const existing=await fs.readFile(filename,'utf8');if(existing!==data)throw new HttpError(409,'图片编号冲突，原图已保留');continue;}catch(error){if(error.code!=='ENOENT')throw error;}
      const temporary=filename+'.'+randomUUID()+'.tmp';
      try{await fs.writeFile(temporary,data,{mode:0o600});await fs.rename(temporary,filename);}finally{await fs.rm(temporary,{force:true});}
    }
    return entries.length;
  }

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

  async history(userId, kind, revision) {
    let rows;
    try { rows = JSON.parse(await fs.readFile(this.filename(userId, `${kind}-history`), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; rows = []; }
    if (revision === undefined) return rows.map(({ revision, capturedAt }) => ({ revision, capturedAt }));
    const row = rows.find(row => row.revision === revision);
    if (!row) throw new HttpError(404, '历史版本不存在或已超过保留范围');
    try { return JSON.parse(await fs.readFile(this.filename(userId, `${kind}-version-${revision}`), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') throw new HttpError(404, '历史版本已超过保留范围'); throw error; }
  }

  /** 与 CloudStore.deleteHistory 对齐：当前有效版本 409、不存在 404、无效版本 400。 */
  async deleteHistory(userId, kind, revision) {
    if (!Number.isSafeInteger(revision) || revision < 1) throw new HttpError(400, '历史版本无效');
    if (!['state', 'legacy'].includes(kind)) throw new HttpError(404, '历史版本不存在或已超过保留范围');
    const current = await this.get(userId, kind);
    if (current.revision === revision) throw new HttpError(409, '当前有效版本不能删除，请先恢复到其他版本');
    let rows;
    try { rows = JSON.parse(await fs.readFile(this.filename(userId, `${kind}-history`), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') throw new HttpError(404, '历史版本不存在或已超过保留范围'); throw error; }
    if (!rows.some(row => row.revision === revision)) throw new HttpError(404, '历史版本不存在或已超过保留范围');
    const historyFile = this.filename(userId, `${kind}-history`);
    const temporary = `${historyFile}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, JSON.stringify(rows.filter(row => row.revision !== revision)), { mode: 0o600 });
      await fs.rename(temporary, historyFile);
    } finally { await fs.rm(temporary, { force: true }); }
    await fs.rm(this.filename(userId, `${kind}-version-${revision}`), { force: true });
    return true;
  }

  async put(userId, kind, revision, value) {
    const filename = this.filename(userId, kind);
    const previous = this.pending.get(filename) || Promise.resolve();
    const work = previous.catch(() => {}).then(async () => {
      const current = await this.get(userId, kind);
      if (current.revision !== revision) throw new HttpError(409, '另一台设备已更新，请先查看云端版本再选择合并方式');
      await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
      if (revision > 0 && ['state', 'legacy'].includes(kind)) {
        const historyFile = this.filename(userId, `${kind}-history`);
        let rows;
        try { rows = JSON.parse(await fs.readFile(historyFile, 'utf8')); }
        catch (error) { if (error.code !== 'ENOENT') throw error; rows = []; }
        const historyTemp = `${historyFile}.${randomUUID()}.tmp`;
        try {
          await fs.copyFile(filename, this.filename(userId, `${kind}-version-${revision}`));
          rows = [{ revision, capturedAt: new Date().toISOString() }, ...rows.filter(row => row.revision !== revision)].slice(0, 20);
          await fs.writeFile(historyTemp, JSON.stringify(rows), { mode: 0o600 });
          await fs.rename(historyTemp, historyFile);
        } finally { await fs.rm(historyTemp, { force: true }); }
        if (revision > 20) await fs.rm(this.filename(userId, `${kind}-version-${revision - 20}`), { force: true }).catch(() => {});
      }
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
