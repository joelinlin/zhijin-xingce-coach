import { HttpError } from '../../backend/api.mjs';

// One transaction owns current value and retained versions: a failed save changes neither.
export class DeviceStore {
  constructor(name='zhijin.device.v1') { this.name=name; this.opening=null; }
  open() {
    if(!this.opening)this.opening=new Promise((resolve,reject)=>{
      const request=indexedDB.open(this.name,1);
      request.onupgradeneeded=()=>request.result.createObjectStore('documents');
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    }).catch(error=>{this.opening=null;throw error;});
    return this.opening;
  }
  async get(user,kind) {
    const db=await this.open();return new Promise((resolve,reject)=>{
      const request=db.transaction('documents').objectStore('documents').get(kind);
      request.onsuccess=()=>resolve(request.result||{revision:0,[kind==='state'?'state':'archive']:null});request.onerror=()=>reject(request.error);
    });
  }
  async history(user,kind,revision) {
    const db=await this.open();return new Promise((resolve,reject)=>{
      const request=db.transaction('documents').objectStore('documents').get(kind+'-history');
      request.onsuccess=()=>{const rows=request.result||[];if(revision===undefined)resolve(rows.map(({revision,capturedAt})=>({revision,capturedAt})));else{const row=rows.find(r=>r.revision===revision);row?resolve(row):reject(new HttpError(404,'本机历史版本不存在或已超过保留范围'));}};request.onerror=()=>reject(request.error);
    });
  }
  async put(user,kind,revision,value) {
    const db=await this.open();return new Promise((resolve,reject)=>{
      const tx=db.transaction('documents','readwrite'),store=tx.objectStore('documents');let error;
      const request=store.get(kind);
      request.onsuccess=()=>{
        const current=request.result||{revision:0};
        if(current.revision!==revision){error=new HttpError(409,'本机记录已有更新，请重新读取后保存');tx.abort();return;}
        if(revision>0){const history=store.get(kind+'-history');history.onsuccess=()=>store.put([{...current,capturedAt:new Date().toISOString()},...(history.result||[])].slice(0,20),kind+'-history');}
        store.put({revision:revision+1,[kind==='state'?'state':'archive']:value},kind);
      };
      tx.oncomplete=()=>resolve(revision+1);tx.onabort=()=>reject(error||tx.error||Error('本机保存中断'));tx.onerror=()=>reject(tx.error);
    });
  }
}
