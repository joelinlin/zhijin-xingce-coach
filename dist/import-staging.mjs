// Only pending source files; never writes learning records or uploads originals.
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
export async function clearPendingImport() { return transact('readwrite', (store, key) => store.delete(key)); }
export function downloadOriginal(file) {
  const url = URL.createObjectURL(file), link = document.createElement('a');
  link.href = url; link.download = file.name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
