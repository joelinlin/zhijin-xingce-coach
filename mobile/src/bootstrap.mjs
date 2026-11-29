import { createApiHandler } from '../../backend/api.mjs';
import { DeviceStore } from './device-store.mjs';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

// WKWebView custom origins may omit randomUUID even when getRandomValues is available.
if(!crypto.randomUUID)crypto.randomUUID=()=>{const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const h=[...b].map(v=>v.toString(16).padStart(2,'0')).join('');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;};
const originalFetch=globalThis.fetch.bind(globalThis);
const api=createApiHandler(new DeviceStore(),()=> 'device-owner','device');
globalThis.fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url,location.href);
  if(url.origin===location.origin&&url.pathname.startsWith('/api/')){
    if(url.pathname==='/api/reminders')return new Response(JSON.stringify({error:'独立版不连接远程推送服务。每日首开提醒可用；定时提醒请使用系统提醒事项。'}),{status:503,headers:{'content-type':'application/json'}});
    const request=new Request('https://device.local'+url.pathname+url.search,init|| (input instanceof Request?input:undefined));
    const headers=new Headers(request.headers);
    if(!['GET','HEAD'].includes(request.method))headers.set('origin','https://device.local');
    return api({url:request.url,method:request.method,headers,body:request.body});
  }
  return originalFetch(input,init);
};

async function shareFile(anchor){
  const blob=await originalFetch(anchor.href).then(r=>r.blob());
  const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(r.error);r.readAsDataURL(blob);});
  const name=(anchor.download||'知进导出文件').replace(/[\\/\u0000-\u001f]/g,'_');
  const path=`exports/${Date.now()}-${name}`;
  const file=await Filesystem.writeFile({path,data:base64,directory:Directory.Cache,recursive:true});
  await Share.share({title:name,files:[file.uri],dialogTitle:'存储到文件或发送到另一台设备'});
}
if(Capacitor.isNativePlatform()){
  const click=HTMLAnchorElement.prototype.click;
  const exportFile=a=>{void shareFile(a).catch(error=>alert('文件分享未完成，请重试：'+error.message));};
  HTMLAnchorElement.prototype.click=function(){if(this.download){exportFile(this);return;}return click.call(this);};
  document.addEventListener('click',event=>{const a=event.target.closest('a[download]');if(a){event.preventDefault();exportFile(a);}},true);
  // The existing printable report is also an offline HTML export; retain all images.
  const open=window.open.bind(window);
  window.open=(url,...args)=>{
    if(url===''){let html='';return {document:{write:text=>{html+=text;},close:()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([html],{type:'text/html'}));a.download='知进打印复盘.html';void shareFile(a).catch(error=>alert(error.message)).finally(()=>URL.revokeObjectURL(a.href));}}};}
    return open(url,...args);
  };
}
try{await new DeviceStore().open();await import('./app.js');}
catch(error){document.querySelector('#content').textContent='本机存储暂不可用，未覆盖任何记录。请重新打开应用：'+error.message;}
