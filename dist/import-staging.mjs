// 本机暂存、解析缓存与导入恢复副本；不上传原文件。
const DB = 'zhijin.import-staging.v1';
function owner() {
  const meta = JSON.parse(localStorage.getItem('zhijin.sync.v1') || '{}');
  return meta.userId || meta.archiveUserId || 'this-device';
}
async function transact(mode, operation) {
  const key = owner();
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('pending');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(Error('暂存空间无法打开，请保留原文件后重试'));
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('pending', mode), request = operation(tx.objectStore('pending'), key);
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(Error('原文件未能暂存，请保留原文件；清理空间后重试'));
    });
  } finally { db.close(); }
}
export async function stageImport(files, text = '', paper = '') {
  if (!files.length && !text.trim()) throw Error('未选择原文件或文字，上次待导入副本保持不变');
  if (files.reduce((sum, file) => sum + file.size, 0) > 60 * 1024 * 1024) throw Error('这批原文件超过60MB，未暂存。请拆分批次或保留原文件后继续');
  return transact('readwrite', (store, key) => store.put({ files: files.map(file => ({ blob: file, name: file.name, type: file.type, lastModified: file.lastModified })), text, paper, savedAt: new Date().toISOString() }, key));
}
export async function pendingImport() {
  const batch = await transact('readonly', (store, key) => store.get(key));
  return batch ? { ...batch, files: batch.files.map(file => new File([file.blob], file.name, { type: file.type, lastModified: file.lastModified })) } : null;
}
export async function clearPendingImport() { return transact('readwrite', (store, key) => {const request=store.openCursor();request.onsuccess=()=>{const cursor=request.result;if(!cursor)return;if(cursor.key===key||String(cursor.key).startsWith(`${key}:parsed:`))cursor.delete();cursor.continue();};return request;}); }
export function downloadOriginal(file) {
  const url = URL.createObjectURL(file), link = document.createElement('a');
  link.href = url; link.download = file.name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export const importResultCache={
 get:key=>transact('readonly',(store,who)=>store.get(`${who}:parsed:${key}`)),
 put:(key,result)=>transact('readwrite',(store,who)=>store.put(result,`${who}:parsed:${key}`))
};
export async function saveImportBackup(archive){return transact('readwrite',(store,who)=>store.put({archive,savedAt:new Date().toISOString()},`${who}:before-import`));}
export async function getImportBackup(){return transact('readonly',(store,who)=>store.get(`${who}:before-import`));}
export async function getImportUndoCopy(){return transact('readonly',(store,who)=>store.get(`${who}:undo-copy`));}
async function archiveDigest(archive){const bytes=new TextEncoder().encode(JSON.stringify(archive));return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');}
export async function finishImportBackup(archive){const digest=await archiveDigest(archive);return transact('readwrite',(store,who)=>{const key=`${who}:before-import`,request=store.get(key);request.onsuccess=()=>{if(request.result)store.put({...request.result,afterDigest:digest},key);};return request;});}
export async function undoImport(current){const backup=await getImportBackup();if(!backup?.afterDigest)throw Error('没有可撤销的已完成导入；可下载导入前备份');if(await archiveDigest(current)!==backup.afterDigest)throw Error('导入后已有其他学习或同步修改，不能直接撤销。请下载导入前备份核对，当前记录保持不变');await transact('readwrite',(store,who)=>store.put({archive:current,savedAt:new Date().toISOString()},`${who}:undo-copy`));return backup.archive;}
