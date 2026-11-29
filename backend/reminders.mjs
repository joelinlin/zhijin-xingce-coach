import { buildPushPayload } from '@block65/webcrypto-web-push';
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
export function validPushSubscription(s){
 try{const u=new URL(s?.endpoint);return u.protocol==='https:'&&!u.username&&!u.password&&u.port===''&&['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com'].some(h=>u.hostname===h||u.hostname.endsWith('.'+h))&&/^[A-Za-z0-9_-]{80,100}$/.test(s.keys?.p256dh||'')&&/^[A-Za-z0-9_-]{20,30}$/.test(s.keys?.auth||'');}catch{return false;}
}
export function reminderDate(now=new Date()){const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,p.value]));return {date:`${parts.year}-${parts.month}-${parts.day}`,minute:Number(parts.hour)*60+Number(parts.minute)};}
export function isReminderDue(device,now=new Date()){
 const {date,minute}=reminderDate(now),[h,m]=String(device.time||'').split(':').map(Number),target=h*60+m;
 return device.enabled&&device.lastDate!==date&&minute>=target&&minute<target+30;
}
export function createReminderService(store,env={},send=fetch){
 const configured=!!(env.VAPID_PUBLIC_KEY&&env.VAPID_PRIVATE_KEY&&env.VAPID_SUBJECT),scheduled=env.PUSH_SCHEDULER_ENABLED==='true';
 const vapid={subject:env.VAPID_SUBJECT,publicKey:env.VAPID_PUBLIC_KEY,privateKey:env.VAPID_PRIVATE_KEY};
 async function deliver(subscription){const payload=await buildPushPayload({data:JSON.stringify({title:'知进 · 今日复习',body:'到时间了，先独立重做一小组，再复盘具体问题。',url:'/#practice'}),options:{ttl:1800}},subscription,vapid);return send(subscription.endpoint,{...payload,redirect:'error',signal:AbortSignal.timeout(15000)});}
 async function handle(request,userId){
  try{const url=new URL(request.url),snapshot=await store.get(userId,'reminders'),state=snapshot.archive||{devices:[]};
   if(request.method==='GET')return reply({configured,scheduled,publicKey:configured?env.VAPID_PUBLIC_KEY:null,devices:state.devices.map(({subscription,...d})=>d)});
   if(request.headers.get('origin')!==url.origin)return reply({error:'请在当前应用内设置提醒'},403);
   if(!['PUT','DELETE','POST'].includes(request.method))return reply({error:'不支持的操作'},405);
   const source=await request.text();if(source.length>10000)return reply({error:'订阅内容过大'},413);const body=JSON.parse(source);
   if(request.method==='POST'){const d=state.devices.find(d=>d.id===body.id);if(!configured)return reply({error:'推送服务尚未配置'},503);if(!d)return reply({error:'请先订阅当前设备'},400);if(d.lastTest&&Date.now()-new Date(d.lastTest).getTime()<60000)return reply({error:'请一分钟后再试发'},429);d.lastTest=new Date().toISOString();await store.put(userId,'reminders',snapshot.revision,state);const result=await deliver(d.subscription);return reply(result.ok?{sent:true}:{error:'推送服务未接受本次通知，请重试或重新订阅'},result.ok?200:502);}
   if(request.method==='DELETE'){state.devices=state.devices.filter(d=>d.id!==body.id);}
   else{if(!configured)return reply({error:'推送服务尚未配置，未保存为已启用'},503);if(!validPushSubscription(body.subscription)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(body.time)||typeof body.enabled!=='boolean')return reply({error:'订阅或提醒时间无效'},400);
    const bytes=new TextEncoder().encode(body.subscription.endpoint),id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');const old=state.devices.find(d=>d.id===id);if(!old&&state.devices.length>=10)return reply({error:'最多保留10台设备，请先取消旧设备订阅'},400);const next={...old,id,subscription:body.subscription,time:body.time,enabled:body.enabled,label:String(body.label||'我的设备').slice(0,60)};state.devices=state.devices.filter(d=>d.id!==id).concat(next);await store.put(userId,'reminders',snapshot.revision,state);return reply({saved:true,id,scheduled});}
   await store.put(userId,'reminders',snapshot.revision,state);return reply({saved:true});
  }catch(error){return reply({error:error.status===409?'另一台设备刚更新提醒，请刷新重试':'提醒操作未完成，请保留当前设置后重试'},error.status===409?409:400);}
 }
 async function run(now=new Date()){
  if(!configured||!scheduled)return {enabled:false,sent:0};let sent=0,failed=0;
  for(const userId of await store.reminderOwners()){
   const snapshot=await store.get(userId,'reminders'),state=snapshot.archive;if(!state)continue;const due=state.devices.filter(d=>isReminderDue(d,now));if(!due.length)continue;
   for(const d of due){d.lastDate=reminderDate(now).date;d.lastStatus='sending';}
   try{await store.put(userId,'reminders',snapshot.revision,state);}catch{continue;}
   for(const d of due){let status;try{const r=await deliver(d.subscription);status=r.ok?'accepted':[404,410].includes(r.status)?'expired':'failed';}catch{status='failed';}if(status==='accepted')sent++;else failed++;
    const latest=await store.get(userId,'reminders');const current=latest.archive?.devices.find(x=>x.id===d.id);if(current&&current.lastDate===d.lastDate){current.lastStatus=status;if(status==='expired')current.enabled=false;await store.put(userId,'reminders',latest.revision,latest.archive).catch(()=>{});}
   }
  }return {enabled:true,sent,failed};
 }
 return {handle,run};
}
