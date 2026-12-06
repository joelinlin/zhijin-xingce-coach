// 本机服务的图片副本，云站与独立离线包继续使用原有存储。
let capability;
export async function localImageService() {
  if(!['127.0.0.1','localhost','[::1]'].includes(globalThis.location?.hostname))return false;
  if(!capability)capability=fetch('/api/session').then(r=>r.ok?r.json():null).then(s=>s?.mode==='local'&&s?.images===true).catch(()=>{capability=null;return false;});
  return capability;
}
export async function saveLocalImages(images) {
  if(!await localImageService())return;
  let batch={},size=0;
  async function flush(){if(!size)return;const r=await fetch('/api/images',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({images:batch})}).catch(()=>{throw Object.assign(Error('本机连接中断，原图尚未保存，请重新连接后重试'),{code:'LOCAL_IMAGE_SAVE'});});if(!r.ok)throw Object.assign(Error('原图尚未保存到本机服务，请保留备份后重试'),{code:'LOCAL_IMAGE_SAVE'});batch={};size=0;}
  for(const [id,data] of Object.entries(images)){if(size&&(size+data.length>4*1024*1024||Object.keys(batch).length>=100))await flush();batch[id]=data;size+=data.length;}
  await flush();
}
export async function loadLocalImages(ids) {
  if(!ids.length||!await localImageService())return {};
  const result={};for(let i=0;i<ids.length;i+=40){const r=await fetch('/api/images?ids='+encodeURIComponent(ids.slice(i,i+40).join(',')));if(!r.ok)throw Error('本机原图读取失败，请重试');Object.assign(result,(await r.json()).images);}
  return result;
}
