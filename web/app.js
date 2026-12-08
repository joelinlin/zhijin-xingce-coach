import {saveLocalImages,loadLocalImages,localImageService} from './local-images.mjs';
import { prepareLegacyImport } from './legacy-adapter.mjs';
import { openReminders } from './reminders.mjs';
import { collectionValues, collectionPage, filterTrainingRecords, filterOriginalQuestions, filterReviewActions, PAGE_SIZES, normalizePageSize, pageSizeSelect } from './collection-filters.mjs';
import { EXAMS, MODULES, DEFAULT_PROFILE, todayKey, validateRecord, validateProfile, validateBackup, validateReview, assessment, moduleAssessment, paperAssessment, weeklySummary, migrateState } from './engine.mjs';
import { parseLegacy, loadLegacy, saveLegacy, clearLegacy } from './legacy.mjs';
import { createStudyFeatures, capabilityMatrixPanel } from './features.mjs';
import { resolveQuestionContent, materialLikely } from './question-content.mjs';
import { splitQuestionText } from './question-files.mjs';
import { detectModuleFromText, detectPointFromText } from './import-legacy/parsers.mjs';
import { recognizeScreenshots } from './ocr.mjs';
import { topicsForModule, topicGroupsForModule, moduleOfTopic } from './module-topics.mjs';
import { topicGuideFor } from './topic-review-steps.mjs';
import { mockDayTasks, comparePaperModules } from './paper-feedback.mjs';
import { evaluateAction } from './study.mjs';
import { readHistory, historyStatus, restoreArchiveHistory, createSync, loadArchive, pushArchive, acceptArchiveRemote, setCloudTransport, setCloudActive, fieldDiff, mergeFieldDiff, externalizeImages, hydrateImages, createDebouncedSaver } from './sync.mjs';

const KEY='zhijin.study.v1', TIMER_KEY='zhijin.timer.v1';
const $=selector=>document.querySelector(selector);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=value=>value==null?'—':Number(Number(value).toFixed(1));
const uuid=()=>crypto.randomUUID?.()||`local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const familiarityLabels={unseen:'全部未见',repeat:'熟题复做',mixed:'新旧混合',unknown:'熟悉度未知'};
const triggerLabels={wrong:'错题',slow:'慢题',guess:'猜答',uncertain:'方法不稳',fluent:'正确流畅'};
const statusLabels={diagnose:'待诊断',corrected:'方法已修正','original-pass':'原题复习通过'};
const coreModules=['资料分析','言语理解','判断推理','政治理论与常识'];
const paperModuleNames=['政治理论','常识判断','言语理解','数量关系','判断推理','资料分析','综合分析'];
// cloud-bundle.js 是登录后的大件：首屏不静态引入，只有本机存在登录标记时才加载。
const CLOUD_LOGIN_KEY='zhijin.cloud.login.v1';
let cloudBundlePromise=null,cloudTransport=null;
let restoreCloudAuth=async()=>({session:null,error:null});
let startOAuth=async()=>{throw Error('云登录组件尚未加载，请重试');};
let sendPhoneCode=async()=>{throw Error('云登录组件尚未加载，请重试');};
let verifyPhoneCode=async()=>{throw Error('云登录组件尚未加载，请重试');};
let signOutCloud=async()=>{throw Error('云登录组件尚未加载，请重试');};
let currentSession=()=>null;
function ensureCloudBundle(){
  if(!cloudBundlePromise)cloudBundlePromise=import('./cloud-bundle.js').then(module=>{
    ({cloudTransport,restoreCloudAuth,startOAuth,sendPhoneCode,verifyPhoneCode,signOutCloud,currentSession}=module);
    return module;
  }).catch(error=>{cloudBundlePromise=null;throw error;});
  return cloudBundlePromise;
}
function cloudLoginMarked(){try{return localStorage.getItem(CLOUD_LOGIN_KEY)==='1';}catch{return false;}}
function markCloudLogin(signedIn){try{signedIn?localStorage.setItem(CLOUD_LOGIN_KEY,'1'):localStorage.removeItem(CLOUD_LOGIN_KEY);}catch{}}
let storageError='', storageBlocked=false;
let state=migrateState({version:1,profile:{...DEFAULT_PROFILE},records:[],completed:{},verified:{},exam:'hainan'});
const STATE_SHARDS=['profile','records','reviews','reviewDrafts','completed','verified','exam'];
try {
  const shardRaw=localStorage.getItem(`${KEY}.profile`);
  if(shardRaw){
    const restored={version:1,profile:{...DEFAULT_PROFILE},records:[],completed:{},verified:{},exam:'hainan'};
    for(const shard of STATE_SHARDS){const value=localStorage.getItem(`${KEY}.${shard}`);if(value!=null)restored[shard]=JSON.parse(value);}
    const errors=validateBackup(restored);if(errors.length)throw Error(errors[0]);state=migrateState(restored);
  } else {
    const raw=localStorage.getItem(KEY);
    if(raw){ const parsed=JSON.parse(raw); const errors=validateBackup(parsed); if(errors.length)throw Error(errors[0]); state=migrateState(parsed); }
  }
} catch { storageBlocked=true; storageError='现有学习数据无法读取。请先导出原始数据，再恢复有效备份；当前记录不会覆盖原数据。'; }
let timer=null;
try { timer=JSON.parse(localStorage.getItem(TIMER_KEY)||'null'); if(timer&&(!Number.isFinite(timer.elapsed)||!Number.isFinite(timer.startedAt)))timer=null; }catch{}
let legacy=null, legacyLoading=true, legacyError='';
let history=null, historyError=false, historyPage=1, historyPageSize=10, historyQuery='', historyFilter='all', historyModule='all', historyPaper='all';
let historySelection=new Set();
let recordFilter='all', reviewTab='legacy', reviewQuery='', selectedLegacy=null, legacyPage=1, legacyPageSize=10;
let recordPage=1, recordPageSize=10, actionPage=1, actionPageSize=10;
const recordFilters={query:'',familiarity:'all',validity:'all',from:'',to:''};
const originalFilters={module:'all',topic:'all',cause:'all',status:'all',priority:'all'};
const actionFilters={query:'',module:'all',status:'all',due:'all'};
try{if(localStorage.getItem('zhijin.review.tab')==='actions')reviewTab='actions';}catch{}
function rememberReviewTab(tab){reviewTab=tab;try{localStorage.setItem('zhijin.review.tab',tab);}catch{}}
let modalContext={}, toastTimeout;
const routes=[['today','今日训练','home'],['records','训练记录','chart'],['review','全题复盘','book'],['practice','练习室','play'],['causes','错因与训练统计','chart'],['tactics','模考战术','clock'],['report','周验收','spark'],['history','历史线索','calendar'],['plan','学习设置','target']];
const auxRoutes=Object.fromEntries(routes.map(([id,label])=>[id,label]));
// 侧栏二级入口：方法库/词库/统计导出/学习提醒，均一次点击可达。
const toolRoutes=[['study:methods','方法库'],['study:words','词库'],['study:insights','统计导出'],['reminder-settings','学习提醒']];
const icons = {
  home:'M3 11 12 3l9 8M5 10v10h5v-6h4v6h5V10',
  chart:'M5 20V10m7 10V4m7 16v-7M3 20h18',
  book:'M12 5c-3-2-6-2-9-1v15c3-1 6-1 9 1m0-15c3-2 6-2 9-1v15c-3-1-6-1-9 1V5',
  calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2-3v6m10-6v6M3 11h18',
  spark:'m12 3 2.8 6.2L21 12l-6.2 2.8L12 21l-2.8-6.2L3 12l6.2-2.8L12 3Z',
  clock:'M12 8v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  check:'m5 12 4 4L19 6',
  plus:'M12 5v14M5 12h14',
  close:'m6 6 12 12M18 6 6 18',
  target:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
  play:'m9 5 11 7-11 7V5Z',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${(icons[name] || icons.book).split('||').map(d=>`<path d="${d}"/>`).join('')}</svg>`;
const examLabel=id=>EXAMS.find(e=>e.id===id)?.label||id;
const activeRoute=()=>[...routes.map(r=>r[0]),...Object.keys(auxRoutes)].includes(location.hash.slice(1))?location.hash.slice(1):'today';
const settings=(exam=state.exam)=>state.profile.examSettings[exam];
const rule=(module,exam=state.exam)=>state.profile.rules[exam]?.[module];
const pct=r=>r.correct/r.total*100;
const options=(items,selected)=>items.map(item=>{const [value,label]=Array.isArray(item)?item:[item,item];return `<option value="${esc(value)}" ${String(value)===String(selected)?'selected':''}>${esc(label)}</option>`;}).join('');
const button=(label,action,extra='',kind='secondary')=>`<button class="btn ${kind}" data-action="${action}" ${extra}>${label}</button>`;
const empty=(title,text,action='')=>`<div class="empty-state">${icon('chart')}<h3>${title}</h3><p>${text}</p>${action}</div>`;
const metric=(label,value,note)=>`<div class="metric"><span class="metric-label">${label}</span><strong class="metric-value">${value}</strong><span class="metric-note">${note}</span></div>`;
const header=(eyebrow,title,description,actions='')=>`<div class="page-header"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p class="page-description">${description}</p></div><div class="header-actions">${actions}</div></div>`;
const collectionPager=(result,action)=>`<div class="pagination">${button('上一页',action,`data-page="${result.page-1}" ${result.page===1?'disabled':''}`,'secondary small')}<span>第 ${result.page} / ${result.pages} 页 · 共 ${result.total} 条</span>${button('下一页',action,`data-page="${result.page+1}" ${result.page===result.pages?'disabled':''}`,'secondary small')}${pageSizeSelect(`data-page-size="${action}"`,result.size)}</div>`;
const addButton=button('批量导入报告','study:batch')+button(`${icon('plus')}记录训练`,'record','','primary');
const field=(label,name,value='',type='text',attrs='')=>`<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
const select=(label,name,items,value)=>`<label class="field"><span>${label}</span><select name="${name}">${options(items,value)}</select></label>`;
const area=(label,name,value='',placeholder='')=>`<label class="field full-width"><span>${label}</span><textarea name="${name}" rows="3" placeholder="${esc(placeholder)}">${esc(value)}</textarea></label>`;
const check=(label,name,checked=false)=>`<label class="checklist"><input type="checkbox" name="${name}" ${checked?'checked':''}><span>${label}</span></label>`;
const formEnd=label=>`<div class="form-error" role="alert"></div><div class="form-actions">${button('取消','close')}<button class="btn primary" type="submit">${label}</button></div>`;
function safeURL(value){try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)?u.href:'';}catch{return '';}}
function sourceLink(r){const url=safeURL(r.sourceUrl);return url?`<a class="btn secondary small" href="${esc(url)}" target="_blank" rel="noopener noreferrer">打开题源</a>`:'';}
function notify(message){if(storageError&&/已记录|已保存|已更新|已恢复/.test(message))message='改动尚未保存，请查看数据提示并导出备份。';$('#toast').textContent=message;$('#toast').classList.add('show');clearTimeout(toastTimeout);toastTimeout=setTimeout(()=>$('#toast').classList.remove('show'),4200);}
// state 单键保持兼容；另按模块分片写入，任一模块损坏不影响其他模块读取。
function storageSnapshot(){const snapshot={...state};delete snapshot._images;return snapshot;}
function persistState(notifySync=true){
  try{
    const snapshot=storageSnapshot();
    localStorage.setItem(KEY,JSON.stringify(snapshot));
    for(const shard of STATE_SHARDS)localStorage.setItem(`${KEY}.${shard}`,JSON.stringify(snapshot[shard]??null));
    storageError='';
    if(notifySync)Promise.resolve(sync?.push()).catch(error=>notify(`已暂存本机：${error.message}`));
    return true;
  }catch{storageError='浏览器保存失败，当前改动仅在本页，请立即导出学习备份。';showStorageNotice();notify(storageError);return false;}
}
const stateSaver=createDebouncedSaver({write:persistState,delay:250});
function save(){if(storageBlocked){showStorageNotice();return false;}stateSaver.save();return true;}
function flushSave(){stateSaver.flush();}
window.addEventListener('pagehide',()=>flushSave());

// 图片外置：base64 写 IndexedDB Blob，state/legacy 只保留 img-<hash> 引用。
const IMAGE_DB='zhijin.images.v1',IMAGE_STORE='blobs';
let imageDbPromise=null;
function openImageDb(){
  if(imageDbPromise)return imageDbPromise;
  imageDbPromise=new Promise((resolve,reject)=>{
    if(!globalThis.indexedDB){imageDbPromise=null;reject(Error('当前浏览器不支持图片外置存储'));return;}
    const request=indexedDB.open(IMAGE_DB,1);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(IMAGE_STORE))request.result.createObjectStore(IMAGE_STORE);};
    // 连接常驻复用：事务结束不 close，否则下一次事务会抛 "The database connection is closing"。
    request.onsuccess=()=>{
      const db=request.result;
      db.onversionchange=()=>{db.close();imageDbPromise=null;};
      db.onclose=()=>{imageDbPromise=null;};
      resolve(db);
    };
    request.onerror=()=>{imageDbPromise=null;reject(request.error||Error('无法打开图片存储'));};
  });
  return imageDbPromise;
}
async function imageTransaction(mode,action){
  const db=await openImageDb();
  return new Promise((resolve,reject)=>{
    let transaction,request;
    try{transaction=db.transaction(IMAGE_STORE,mode);request=action(transaction.objectStore(IMAGE_STORE));}
    catch(error){reject(error);return;}
    // 事务提交后把 action 的返回值原样交给调用方：写路径不依赖返回值，
    // 读路径（readImageBlobs）返回 [id, request] 配对数组，不能取 `.result`。
    transaction.oncomplete=()=>resolve(request);
    transaction.onabort=transaction.onerror=()=>reject(transaction.error||request?.error||Error('图片存储失败'));
  });
}
function dataUrlToBlob(dataUrl){
  const match=/^data:([^;,]+);base64,(.*)$/s.exec(dataUrl);if(!match)throw Error('图片格式无效');
  const binary=atob(match[2].replace(/\s/g,'')),bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i+=1)bytes[i]=binary.charCodeAt(i);
  return new Blob([bytes],{type:match[1]||'image/png'});
}
function blobToDataUrl(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});}
async function writeImageBlobs(images){
  const entries=Object.entries(images||{});if(!entries.length)return 0;
  await saveLocalImages(images);
  let written=0;
  await imageTransaction('readwrite',store=>{
    // 引用 ID 即内容哈希；重复写入同一 ID 覆盖同一条 Blob 记录，对象数始终为 1。
    for(const [id,dataUrl] of entries){store.put(dataUrlToBlob(dataUrl),id);written+=1;}
  });
  return written;
}
function idbResult(request){
  if(request.readyState==='done')return Promise.resolve(request.result);
  return new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
}
async function readImageBlobs(ids){
  const unique=[...new Set((ids||[]).filter(id=>typeof id==='string'&&id))];
  if(!unique.length)return {};
  const requests=await imageTransaction('readonly',store=>unique.map(id=>[id,store.get(id)]));
  const result={};
  for(const [id,request] of requests||[]){
    try{const blob=await idbResult(request);if(blob)result[id]=await blobToDataUrl(blob);}catch{}
  }
  const missing=unique.filter(id=>!result[id]&&/^img-[a-f0-9]{24}$/.test(id));
  const recovered=await loadLocalImages(missing);
  if(Object.keys(recovered).length){await imageTransaction('readwrite',store=>{for(const [id,data] of Object.entries(recovered))store.put(dataUrlToBlob(data),id);});Object.assign(result,recovered);}
  return result;
}
async function portableArchive(raw=legacy?.raw){
  if(!raw)return null;
  const refs=Object.values(raw._images||{}).filter(value=>typeof value==='string'&&value.startsWith('img-'));
  const result=hydrateImages(raw,await readImageBlobs(refs));
  const missing=Object.values(result._images||{}).filter(value=>typeof value!=='string'||!value.startsWith('data:image/')).length;
  if(missing)throw Error(`还有${missing}张原图未读回，未生成不完整备份；请补图或重新连接原存储后重试。`);
  return result;
}
async function externalizeArchive(raw){
  const {archive,images,count,deduped}=await externalizeImages(raw);
  if(count){try{await writeImageBlobs(images);}catch(error){if(error.code==='LOCAL_IMAGE_SAVE')throw error;notify(`图片外置暂不可用：${error.message}`);return {raw,count:0,deduped:0};}}
  return {raw:archive,count,deduped};
}
async function saveArchiveExternalized(parsed){
  if(!parsed)return;
  const result=await externalizeArchive(parsed.raw);
  parsed.raw=result.raw;
  await saveLegacy(parsed);
  // 读回 blob 后并入既有映射：保留 原引用ID→img-hash 与 img-hash→dataURL 两级，
  // 渲染按原 ID 查两级，导出按 hash 查一级，二者互不覆盖。
  const blobs=await readImageBlobs(Object.values(result.raw._images||{})).catch(()=>({}));
  parsed.images={...parsed.images,...blobs};
  parsed.summary.imageCount=Object.keys(result.raw._images||{}).length;
}
async function migrateLegacyImages(){
  if(!legacy)return;
  const result=await externalizeArchive(legacy.raw);
  if(result.count){
    legacy.raw=result.raw;
    try{await saveLegacy(legacy);}catch(error){notify(`旧图片迁移未保存：${error.message}`);}
    const blobs=await readImageBlobs(Object.values(result.raw._images||{})).catch(()=>({}));
    legacy.images={...legacy.images,...blobs};
  }
}
function showStorageNotice(){const el=$('#storage-notice');el.hidden=!storageError;el.className='notice amber';el.innerHTML=storageError?`${esc(storageError)} ${button('导出原始数据','raw-backup')} ${button('恢复备份','import')}`:'';}
function recordPass(r){const a=r.module==='整卷模考'?paperAssessment([r],state.profile,r.exam):moduleAssessment([r],state.profile,r.exam,r.module);return a.passCount===1;}
function dayMode(){return state.profile.dayModes?.[`${todayKey()}:${state.exam}`]||'practice';}
function moduleStats(module){
  const rows=state.records.filter(r=>r.exam===state.exam&&r.module===module&&r.validity==='valid'&&Number(r.total)>0);
  if(!rows.length)return null;
  const total=rows.reduce((n,r)=>n+Number(r.total),0),correct=rows.reduce((n,r)=>n+Number(r.correct),0);
  const timed=rows.filter(r=>Number.isFinite(Number(r.minutes))&&Number(r.minutes)>0);
  return {count:rows.length,accuracy:correct/total*100,timed:timed.length,minutes:timed.length?timed.reduce((n,r)=>n+Number(r.minutes),0)/timed.length:null};
}
function paperModuleStats(module){
  const rows=state.records.filter(r=>r.exam===state.exam&&r.module==='整卷模考').flatMap(r=>(r.paperModules||[]).filter(p=>p.module===module&&Number(p.total)>0));
  if(!rows.length)return null;
  const total=rows.reduce((n,p)=>n+Number(p.total),0),correct=rows.reduce((n,p)=>n+Number(p.correct),0);
  return {count:rows.length,correct,total};
}
function dynamicReason(id,ready){
  if(id==='data'){
    if(ready)return '已跨日达标，检查方法能否转移到整卷。';
    const s=moduleStats('资料分析');
    return s?`最近${s.count}组资料分析平均正确率${number(s.accuracy)}%${s.timed?`，平均用时${number(s.minutes)}分钟`:'，用时待补'}；按当前目标继续核对取数与列式。`:'先记录一组完整资料分析，再按真实结果判断准确率与用时。';
  }
  const module=id==='verbal'?'言语理解':'判断推理',s=paperModuleStats(module);
  return s?`最近${s.count}场整卷中${module}平均答对${number(s.correct)}/${number(s.total)}，先核对具体失分模块。`:`暂无同口径整卷的${module}模块数据，先记录一场完整整卷再判断失分分布。`;
}
function paperTimingHint(){
  const rows=state.records.filter(r=>r.exam===state.exam&&r.module==='整卷模考'&&Number.isFinite(Number(r.minutes))&&Number(r.minutes)>0).slice(-2);
  return rows.length?`最近${rows.length}场整卷记录用时：${rows.map(r=>`${number(r.minutes)} 分钟`).join('、')}。当前重点是重新分配模块用时、提升有效得分，并练习真实涂卡。`:'先记录一场完整整卷的真实用时，再重新分配模块用时、提升有效得分并练习真实涂卡。';
}
function dailyTasks(){
  const p=state.profile, ready=assessment(state.records,p,state.exam).status==='ready';
  const focus=p.weeklyFocus?.[state.exam]||'balanced';
  let base=[90,90,75,45,30,30];
  if(focus==='verbal')base=[60,120,75,45,30,30];
  if(focus==='reason')base=[60,90,105,45,30,30];
  const descriptions=[
    ['data','资料分析','准确率与速度',dynamicReason('data',ready),`${rule('资料分析')?.count||20}题，完整计时；逐题检查，异常题深入复盘。`],
    ['verbal','言语理解','依据与选项比较',dynamicReason('verbal',ready),'一组未见题，标出支持句与误选项理由。'],
    ['reason','判断推理','保分与补弱',dynamicReason('reason',ready),'混合新题，记录论点、条件及问法。'],
    ['knowledge','政治理论与常识','主动回忆','部分整卷投入极少，需区分知识缺口与猜答。','短组独立作答，知识卡写清依据与日期。'],
    ['review','复测与总结','落实一个改进动作','原题会做后，还需要未见题检验方法。','处理到期动作；为下一组新题登记验证条件。'],
    ['flex',p.quantityEnabled?'数量关系':'机动','保留调整空间',p.quantityEnabled?'已启用数量短诊断，检查可独立列式的题。':'数量专项当前关闭；用于未完成的核心任务。',p.quantityEnabled?'少量题记录独立完成与跳过原因。':'补齐记录、核对题号；不自动累积欠账。']
  ];
  if(dayMode()==='mock'){
    const e=settings(),plan=mockDayTasks(p.dailyMinutes,e.totalMinutes,e.cardMinutes);
    if(!plan.canStart)return [{id:'paper-setup',module:'模考设置',title:'先安排完整整卷时间',detail:plan.warning,reason:'整卷不能通过压缩时限来适应当天容量。',accept:'确认卷型时限和每日可用时间后再开始。',minutes:0,key:`${todayKey()}:${state.exam}:paper-setup`}];
    return plan.tasks.filter(t=>t.minutes>0).map(t=>({...t,detail:t.detail+(t.id==='paper'&&plan.warning?` ${plan.warning}`:''),key:`${todayKey()}:${state.exam}:${t.id}`}));
  }
  const amounts=base.map(n=>Math.floor(n/360*p.dailyMinutes));
  amounts[0]+=p.dailyMinutes-amounts.reduce((a,b)=>a+b,0);
  return descriptions.map(([id,module,title,reason,accept],i)=>({id,module,title:`${module} · ${title}`,reason,accept,minutes:amounts[i],key:`${todayKey()}:${state.exam}:${id}`})).filter(t=>t.minutes>0);
}
function taskButton(task){
  const destinations={'复测与总结':['去复盘','review'],'到期复习':['去复习','practice'],'重点问题练习':['选择具体问题','review'],'整理':['核对记录','records'],'模考设置':['确认时限','tactics']};
  const route=destinations[task.module];
  return route?button(route[0],'route',`data-route="${route[1]}"`,'secondary small'):task.module==='机动'?button('记录反馈','record','','secondary small'):button('开始','start',`data-module="${esc(task.module)}"`,'secondary small');
}
function renderToday(){
  const p=state.profile,e=settings(),a=paperAssessment(state.records,p,state.exam),tasks=dailyTasks(),done=tasks.filter(t=>state.completed[t.key]);
  const actual=state.records.filter(r=>r.exam===state.exam&&r.date===todayKey()).reduce((n,r)=>n+(r.minutes||0),0);
  const due=state.reviews.filter(r=>r.exam===state.exam&&r.dueDate<=todayKey()).length;
  return header('TODAY / 全科提分工作台','把练习，变成考场得分。',`${esc(p.name)}，今天围绕资料、言语与判断推进；用新题和整卷验证效果。`,button('批量导入报告','study:batch'))+`
  <div class="dashboard-grid"><section class="hero-card"><div class="hero-top"><span class="pill on-blue">${esc(examLabel(state.exam))}</span><span>${e.examDate?`计划考试 ${esc(e.examDate)}`:'3月上中旬备考窗口 · 日期待确认'}</span></div><h2 class="hero-title">全科协同，稳步接近目标。</h2><p class="hero-subtitle">${esc(a.label)} · 当前 ${a.sampleCount} 份同口径整卷证据</p><div class="hero-metrics"><div class="hero-metric"><span>整卷目标</span><strong class="value">${e.targetScore}<small>/ ${EXAMS.find(x=>x.id===state.exam).fullScore}</small></strong><span>连续3份同模板限时新卷验证</span></div><div class="hero-metric"><span>作答预算</span><strong class="value">${e.totalMinutes?e.totalMinutes-e.cardMinutes:'待定'}<small>${e.totalMinutes?'分钟':''}</small></strong><span>${e.totalMinutes?`另留 ${e.cardMinutes} 分钟涂卡核对`:'请确认对应卷型时限'}</span></div></div><div class="hero-footer">${button(`${icon('plus')}记录训练`,'record','','primary hero-primary')}<span>粉笔练题 · 知进反馈</span>${button('查看模考战术','route','data-route="tactics"','on-blue')}</div></section>
  <section class="card"><div class="card-header"><h2>今日容量</h2>${button('调整','settings','','ghost small')}</div><div class="card-body"><div class="daily-total"><strong>${done.length}<span> / ${tasks.length}</span></strong><span>项任务完成</span></div><div class="progress-track"><div class="progress-fill" style="width:${done.length/tasks.length*100}%"></div></div><div class="stat-pair"><span>计划用时</span><strong>${p.dailyMinutes} 分钟</strong></div><div class="stat-pair"><span>实际已记录</span><strong>${number(actual)} 分钟</strong></div><div class="stat-pair"><span>到期复盘动作</span><strong>${due} 条</strong></div><label class="field"><span>今日安排</span><select id="day-mode">${options([['practice','专项训练日'],['mock','整卷模考日']],dayMode())}</select></label><p class="hint">休息另行安排，模考日替换专项。</p></div></section></div>
  ${dailyReminder()}${features.priorityPanel()}<div class="section-heading"><div><h2>今天练什么，为什么练</h2><p>粉笔选题后练习；纸卷可配合计时。</p></div><a class="btn secondary" href="https://www.fenbi.com/spa/tiku" target="_blank" rel="noopener noreferrer">打开粉笔</a></div><div class="task-list">${tasks.map(t=>`<article class="task-row ${state.completed[t.key]?'completed':''}"><button class="task-check ${state.completed[t.key]?'checked':''}" data-action="complete" data-key="${t.key}" aria-label="${state.completed[t.key]?'取消完成':'标记完成'}：${esc(t.title)}" aria-pressed="${!!state.completed[t.key]}">${state.completed[t.key]?icon('check'):''}</button><div class="task-main"><h3>${esc(t.title)}</h3><p>${esc(t.reason)}</p>${t.detail&&t.detail!==t.reason?`<p>${esc(t.detail)}</p>`:""}<div class="task-meta">完成条件：${esc(t.accept)}</div></div><div class="task-actions"><span class="task-time">${t.minutes} 分钟</span>${taskButton(t)}</div></article>`).join('')}</div>`;
}
function dailyReminder(){
  let dismissed=false;try{dismissed=localStorage.getItem('zhijin.reminder.day')===todayKey();}catch{}
  if(dismissed)return '';
  const questions=legacy?.raw.wrongQuestions||[],due=questions.filter(q=>q.status==='待复盘'||q.status==='复习中'&&q.nextReview&&q.nextReview<=todayKey()).length;
  return `<section class="notice daily-reminder"><strong>今日复习提醒</strong><p>${due}道待复盘或到期原题。先独立做一小组，再记录具体问题；不要求一次清空。</p><div class="backup-actions reminder-actions">${button('→ 开始原题复习','study:practice','','ghost small')}${button('提醒已读','reminder-dismiss','','ghost small')}${button('提醒时间与设备','reminder-settings','','ghost small')}${button('试发系统通知','reminder-notify','','ghost small')}</div><p class="hint">首开提醒与后台推送分别设置。后台推送需服务配置、设备授权并实际试收。</p></section>`;
}
function renderRecords(){
  const result=collectionPage(filterTrainingRecords(state.records,{...recordFilters,exam:state.exam,module:recordFilter}),recordPage,recordPageSize);recordPage=result.page;
  const rows=result.items,hasRecords=state.records.some(r=>r.exam===state.exam);
  const filters=`<div class="filters"><div class="filter-group" data-filter-group="query"><input id="record-query" value="${esc(recordFilters.query)}" placeholder="搜索题源、考点或训练笔记" aria-label="搜索训练记录"></div><div class="filter-group" data-filter-group="conditions"><select id="record-filter" aria-label="筛选训练模块">${options([['all','全部模块'],...MODULES],recordFilter)}</select><select data-record-filter="familiarity" aria-label="筛选题目熟悉度">${options([['all','全部熟悉度'],...Object.entries(familiarityLabels)],recordFilters.familiarity)}</select><select data-record-filter="validity" aria-label="筛选作答有效性">${options([['all','全部记录'],['valid','有效作答'],['invalid','未有效作答']],recordFilters.validity)}</select></div><div class="filter-group" data-filter-group="dates"><label class="field"><span>开始日期</span><input type="date" lang="zh-CN" data-record-filter="from" value="${esc(recordFilters.from)}" aria-label="训练开始日期"></label><label class="field"><span>结束日期</span><input type="date" lang="zh-CN" data-record-filter="to" value="${esc(recordFilters.to)}" aria-label="训练结束日期"></label></div>${button('重置筛选','records-reset','','ghost small')}</div>`;
  return header('PRACTICE / 留下完整证据','每一组，都能回看。','全部未见、熟题、混合与未知分开保存；缺少的时间留空。',addButton)+`<section class="card"><div class="card-header"><h2>${result.total} 组训练</h2></div><div class="card-body">${filters}${rows.length?`<div class="table-wrap"><table><thead><tr><th>日期／题源</th><th>表现</th><th>时间与口径</th><th>下一步</th></tr></thead><tbody>${rows.map(r=>`<tr><td><strong>${esc(r.date)}</strong><small class="source-name">${esc(r.source)}</small><span class="record-module">${esc(r.module)}</span></td><td><strong class="score">${r.module==='整卷模考'?`${number(r.paperScore)} 分`:`${number(pct(r))}%`}</strong><small>${r.correct}/${r.total} · 未答 ${r.unanswered} · 猜答 ${r.guesses}</small></td><td><span>${r.minutes==null?'用时未知':`${number(r.minutes)} 分钟`}</span><small>${familiarityLabels[r.familiarity]} · ${esc(r.difficulty)}</small><span class="pill ${r.validity==='invalid'?'amber':recordPass(r)?'green':'muted'}">${r.validity==='invalid'?'未有效作答':recordPass(r)?'本组联合达标':'保留训练证据'}</span></td><td>${button('查看／编辑','edit-record',`data-id="${esc(r.id)}"`,'ghost small')}${button('全题复盘','review-record',`data-id="${esc(r.id)}"`,'secondary small')}${sourceLink(r)}${r.sourceReportId?button('查看导入原文','study:source-report',`data-id="${esc(r.id)}"`,'ghost small'):''}</td></tr>`).join('')}</tbody></table></div>${collectionPager(result,'records-page')}`:hasRecords?empty('没有符合条件的训练','尝试更换关键词、日期或模块。',button('重置筛选','records-reset')):empty('从第一组真实训练开始','选择粉笔的报告，简短回填即可。',button(`${icon('plus')}记录训练`,'record','','primary'))}</div></section>`;
}
function assessmentCard(module){
  const a=moduleAssessment(state.records,state.profile,state.exam,module),r=rule(module);
  return `<section class="card"><div class="card-header"><h2>${module}</h2><span class="pill ${a.status==='ready'?'green':'blue'}">${a.passCount} / 3 达标</span></div><div class="card-body"><h3>${esc(a.label)}</h3><p>${esc(a.advice)}</p><p class="hint">${r?`${r.count}题 · 至少${r.accuracy}% · ${r.minutes}分钟内 · 规则v${r.version}`:'请在训练前确定题量、准确率和时间。'}<br>完整未见题组，最近3组全部通过，跨至少2天。</p>${a.samples?.length?`<div class="evidence-list">${a.samples.map(s=>`<p><a href="#records">${esc(s.date)} · ${esc(s.source)}</a><br>${number(pct(s))}% · ${number(s.minutes)} 分钟</p>`).join('')}</div>`:''}${button(r?'修改后续标准':'确定验收标准','rule',`data-module="${module}"`,'secondary small')}</div></section>`;
}
function renderReport(){
  const w=weeklySummary(state.records,state.exam),a=paperAssessment(state.records,state.profile,state.exam);
  const reviews=state.reviews.filter(r=>r.exam===state.exam),verified=reviews.filter(r=>evaluateAction(r,state.records).status==='pass');
  const latestVerified=verified.find(r=>w.records.some(x=>x.id===evaluateAction(r,state.records).samples.at(-1)?.id));
  const main=assessment(state.records,state.profile,state.exam);
  const weeklyFocus=`<section class="card"><div class="card-header"><h2>本周只抓三件事</h2></div><div class="card-body"><p><strong>一项改善：</strong>${latestVerified?esc(`${latestVerified.topic}：本组新题验证通过；继续检查跨组保持。`):'本周尚无已确认的同考点新题改进证据，先保留真实结果。'}</p><p><strong>一项问题：</strong>${esc(main.status==='ready'?a.advice:main.advice)}</p><p><strong>一项调整：</strong>${main.status==='ready'?'资料跨日验收已达标，可在下方确认将30分钟转给言语或判断。':'先保持资料主线，下一组只验证一条具体改进动作；尚不自动改变投入。'}</p></div></section>`;
  return header('EVIDENCE / 周验收','方法有效，要看新题结果。',`最近7天 · ${esc(examLabel(state.exam))}。正确率以全部题量为分母；不同卷型不合并。`)+weeklyFocus+features.weekPanel()+`
  <div class="metric-grid">${metric('实际记录用时',`${number(w.minutes)}<small>分钟</small>`,`${w.count}组记录 · ${w.unknownMinutesCount||0}组用时未知`)}${metric('本组验证通过的动作',`${verified.length}<small>条</small>`,`${reviews.length}条动作；单组通过仍需保持`)}${metric('整卷阶段验收',`${a.passCount}<small>/ 3份</small>`,esc(a.label))}</div>
  <section class="card"><div class="card-header"><h2>四种题目口径，分别查看</h2></div><div class="card-body module-grid">${Object.entries(familiarityLabels).map(([key,label])=>{const list=w.records.filter(r=>r.familiarity===key&&r.validity==='valid'),total=list.reduce((n,r)=>n+r.total,0),right=list.reduce((n,r)=>n+r.correct,0);return `<div><h3>${label}</h3><strong>${total?number(right/total*100)+'%':'—'}</strong><p class="hint">${list.length}组 · ${total}题<br>模块与题源可能不同，仅作过程汇总。</p></div>`;}).join('')}</div></section>
  <div class="module-grid">${['资料分析','言语理解','判断推理','政治理论与常识'].map(assessmentCard).join('')}</div>
  ${paperReport()}
  <section class="card"><div class="card-header"><h2>下周投入建议</h2><span class="pill muted">确认后才改计划</span></div><div class="card-body"><p>先看新题证据，再调整时间。资料跨日达标后，可把每日30分钟转给言语或判断；尚未达标时保持主线，按错因修正方法。</p><div class="backup-actions">${button('保持均衡安排','focus','data-focus="balanced"')}${button('资料减30分，言语加30分','focus','data-focus="verbal"')}${button('资料减30分，判断加30分','focus','data-focus="reason"')}</div><p class="hint">仅调整当前考试；总时间随每日容量缩放。最近资料证据：${esc(assessment(state.records,state.profile,state.exam).label)}。</p></div></section>`;
}
function paperReport(){
  const a=paperAssessment(state.records,state.profile,state.exam),e=settings();
  const rows=state.records.filter(r=>r.exam===state.exam&&r.module==='整卷模考').slice().reverse().sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5);
  return `<section class="card paper-report"><div class="card-header"><h2>整卷成绩与涂卡</h2><span class="pill ${a.status==='ready'?'green':'blue'}">${esc(a.label)}</span></div><div class="card-body"><p>${esc(a.advice)}</p>${rows.length?rows.map(r=>`<div class="review-card"><div class="split"><strong>${number(r.paperScore)} / ${EXAMS.find(x=>x.id===r.exam).fullScore} 分</strong>${button('查看记录','edit-record',`data-id="${esc(r.id)}"`,'ghost small')}</div><p>${esc(r.date)} · ${esc(r.source)}<br>${esc(r.template||'模板未确认')} · ${familiarityLabels[r.familiarity]} · ${r.validity==='invalid'?'未有效作答':'有效作答'}<br>作答 ${number(r.minutes)} 分钟，涂卡 ${number(r.cardMinutes)} 分钟 · ${r.cardCompleted?'已完成涂卡核对':'未确认涂卡核对'}</p></div>`).join(''):empty('总分目标，用整卷来验证',`目标 ${e.targetScore} 分；先确认卷型、时限，再记录真实分数。`)}${button('记录整卷模考','paper-record')}${paperModuleComparison()}</div></section>`;
}
function paperModuleComparison(){
  const comparison=comparePaperModules(state.records,state.exam,settings().template),show=value=>value==null?'—':number(value),change=value=>value==null?'—':`${value>0?'+':''}${number(value)}`;
  const rate=row=>row?.total==null||row?.correct==null?'—':`${row.correct}/${row.total} · ${show(row.accuracy)}%`;
  return `<section id="paper-module-comparison"><h3>同卷型：模块时间与结果对照</h3>${comparison.previous?`<p>${esc(comparison.previous.date)} → ${esc(comparison.current.date)} · 报告总分 ${show(comparison.previous.paperScore)} → ${show(comparison.current.paperScore)}（${change(comparison.scoreDelta)}分）</p><div class="table-wrap"><table><thead><tr><th>模块</th><th>前次答对</th><th>本次答对</th><th>正确率变化</th><th>前次／本次分钟</th><th>用时变化</th></tr></thead><tbody>${comparison.modules.map(row=>`<tr><td>${esc(row.module)}${row.questionCountChanged?'<br><small>题量不同</small>':''}</td><td>${rate(row.previous)}</td><td>${rate(row.current)}</td><td>${change(row.accuracyDelta)}${row.accuracyDelta==null?'':'个百分点'}</td><td>${show(row.previous?.minutes)} / ${show(row.current?.minutes)}</td><td>${change(row.minutesDelta)}${row.minutesDelta==null?'':'分钟'}</td></tr>`).join('')}</tbody></table></div>`:''}${comparison.why?`<p class="hint">${esc(comparison.why)}</p>`:''}<p class="hint">${esc(comparison.notice)} 缺少模块数据时，打开“查看记录”补同场报告；不把省时直接换算提分。</p></section>`;
}
function renderTactics(){
  const e=settings(),full=EXAMS.find(x=>x.id===state.exam).fullScore,budget=e.budgets.reduce((n,b)=>n+b.minutes,0);
  return header('TACTICS / 作答、检查与涂卡',e.totalMinutes?`${e.totalMinutes-e.cardMinutes}分钟答完，留出涂卡时间。`:'先确认时限，再分配作答时间。',EXAMS.find(x=>x.id===state.exam).note+' 涂卡时间与模块预算为可调整训练安排；题量按具体题本。',button('开始纸卷模拟','start','data-module="整卷模考"','primary'))+`
  <div class="metric-grid">${metric('作答与检查',`${e.totalMinutes?e.totalMinutes-e.cardMinutes:'—'}<small>分钟</small>`,'包含机动检查时间')}${metric('涂卡与核对',`${number(e.cardMinutes)}<small>分钟</small>`,'通过纸笔演练确认是否足够')}${metric('当前目标',`${e.targetScore}<small>/ ${full}</small>`,esc(examLabel(state.exam)))}</div>
  <section class="card"><div class="card-header"><h2>当前考试档案</h2><span class="pill muted">独立保存</span></div><form id="exam-form" class="card-body"><div class="form-section"><div class="form-grid">${field('卷型模板名称','template',e.template,'text','required placeholder="如：海南省考行测·120分钟卷"')}${field('目标分数','targetScore',e.targetScore,'number',`required min="1" max="${full}"`)}${field('整卷总时限（分钟）','totalMinutes',e.totalMinutes,'number','required min="1" max="600" step="1"')}${field('预留涂卡核对（分钟）','cardMinutes',e.cardMinutes,'number','required min="1" step="1"')}${field('考试日期（待官方确认可留空）','examDate',e.examDate,'date')}${field('时限／卷型依据','source',e.source||'','text','placeholder="如：本次模考报告"')}</div></div><div class="form-section"><h3>模块预算与顺序</h3><p class="hint">按下面顺序模拟；总和应等于作答预算。修改标准后旧卷保留，后续按新版本验收。</p>${e.budgets.map((b,i)=>`<div class="budget-row">${field('内容',`module${i}`,b.module,'text','required')}${field('分钟',`budget${i}`,b.minutes,'number','required min="0" step="1"')}</div>`).join('')}<p>当前模块合计 <strong>${budget} 分钟</strong></p></div><div class="form-error" role="alert"></div><div class="form-actions"><button class="btn primary" type="submit">保存考试档案</button></div></form></section>
  <section class="card"><div class="card-header"><h2>复查只做有收益的动作</h2></div><div class="card-body"><p>先查漏答、题号对应、标记待定题及明显可纠正的问题。到了涂卡阶段先完成答题卡，最后核对卡面题号与漏涂。</p><p class="hint">${paperTimingHint()}</p></div></section>${paperReport()}`;
}
function renderPlan(){
  const p=state.profile;
  return header('SETTINGS / 我的备考空间','按你的时间，安排学习。','国考、海南与职测 A / C 独立验收；修改计划不会把旧记录自动算作新标准达标。')+capabilityMatrixPanel()+`
  <section class="card settings-card"><div class="card-header"><h2>每日学习设置</h2></div><form id="profile-form" class="card-body"><div class="form-section"><div class="form-grid">${field('称呼','name',p.name,'text','required maxlength="30"')}${field('每天可用时间（分钟）','dailyMinutes',p.dailyMinutes,'number','required min="1" max="960" step="1"')}${field('备考窗口开始','windowStart',p.windowStart,'date','required')}${field('备考窗口结束','windowEnd',p.windowEnd,'date','required')}</div>${check('启用数量关系专项训练（默认关闭，整卷仍可记录数量）','quantityEnabled',p.quantityEnabled)}</div><div class="form-error" role="alert"></div><div class="form-actions"><button class="btn primary" type="submit">保存学习设置</button></div></form></section>
  <section class="card"><div class="card-header"><h2>${localMode?'本机私人档案':'iPad 与 iPhone 云服务同步'}</h2><span id="sync-status" class="pill blue">${esc(syncLabel)}</span></div><div class="card-body"><p>${localMode?'当前使用本机服务，训练、复盘和原图保存在本机持久目录；没有上传云端。请定期导出完整学习备份。':'登录云端账号后，训练、复盘与计划保存在云数据库中；两台设备同时编辑时会提示冲突，先导出本机备份再选择云端版本。'}</p><p class="hint">${localMode?'本机档案：'+esc(p.name):'当前云端账号：'}${localMode?'':cloudSession?esc(cloudSession.user.name||cloudSession.user.id.slice(0,8)+'…'):'<strong>未登录，仅在本机暂存</strong>'}</p><div class="backup-actions">${localMode?'':cloudSession?button('退出云端登录','cloud-signout'):button('登录云端账号','cloud-login','','primary')}${button('立即同步','sync')}${button('导出学习备份','backup')}${button('恢复学习备份','import','','outline-danger')}${button('历史版本恢复','history-recovery','','outline-danger')}${button('导出旧复盘原始备份','legacy-export')}${button('上传本机旧复盘资料','legacy-upload')}</div><p class="hint">${localMode?'本机回环地址只能在运行服务的这台电脑访问；此模式不代表 iPad／iPhone 已安装独立离线应用。迁移前请导出包含原图的完整备份。':'Safari 中点击“分享”，再选“添加到主屏幕”，可像应用一样打开。未登录或网络异常时本机暂存，登录后自动补同步。'}</p></div></section>
  <section class="card"><div class="card-header"><h2>保留原有资料</h2></div><div class="card-body"><p>旧复盘 JSON 中的原题、材料图、笔记和复习日志可导入，旧题成绩不会进入新题验收。</p><div class="backup-actions">${button('导入旧复盘 JSON','legacy-import')}${button('查看旧复盘资料','route','data-route="review"')}${button('核对805条历史线索','route','data-route="history"')}${button('设置卷型与涂卡预算','route','data-route="tactics"')}</div></div></section>`;
}
const textValue=value=>typeof value==='string'?value:value==null?'':Array.isArray(value)?value.join('\n'):JSON.stringify(value,null,2);
// 解析图片显示源：state/_images 里可能是 dataURL（旧备份）或 img-<hash> 引用（外置后），
// 引用需再查一层 blob 读回映射；找不到时不编造内容，由调用方显示"图片缺失"。
function resolveImageSrc(id){
  const images=legacy?.images||{};
  const value=typeof id==='string'?images[id]:undefined;
  if(typeof value!=='string'||!value)return '';
  if(/^data:image\//i.test(value))return value;
  const nested=images[value];
  return typeof nested==='string'&&/^data:image\//i.test(nested)?nested:'';
}
function imageMarkup(id,label){const uri=resolveImageSrc(id);return uri?`<figure><img class="question-image" src="${esc(uri)}" alt="${esc(label)}" loading="lazy"><figcaption>${esc(label)}</figcaption></figure>`:id?`<p class="notice amber">${esc(label)}：备份中的图片缺失，原引用已保留。</p>`:'';}
function legacyDetail(q){
  if(!q)return empty('选择一道原题','原始笔记、图片和旧题复习日志均保留。');
  const original=legacy.raw.wrongQuestions.find(item=>String(item.id)===String(q.id))||q,content=resolveQuestionContent(legacy.raw,original);
  const images=(ids,label)=>ids.map(id=>imageMarkup(id,label)).join('');
  const noteEntries=typeof q.images.notes==='object'?Object.entries(q.images.notes):[];
  const logs=legacy.reviewRecords.filter(r=>String(r.wqid)===String(q.id));
  return `<section class="card"><div class="card-header"><h2>${esc(q.topic||q.module)}</h2><div class="backup-actions">${content.material.missing?button('补充材料','study:material-gap',`data-id="${esc(q.id)}"`,'outline-warning small'):''}${button('编辑原题','study:edit-question',`data-id="${esc(q.id)}"`,'secondary small')}${button('独立复习','study:original',`data-id="${esc(q.id)}"`,'secondary small')}${button('建立改进动作','review-legacy',`data-id="${esc(q.id)}"`,'primary small')}</div></div><div class="card-body"><p class="muted">${esc(q.paper)} · 原题号 ${esc(q.qno||'未知')}${content.material.missing?' <span class="pill warning">缺材料</span>':''}</p>${q.flags.map(f=>`<p class="notice amber">${esc(f)}</p>`).join('')}<h3>材料</h3><div class="original-stem">${esc(content.material.text||(!content.material.required?'本题无独立材料。':''))}</div>${images(content.material.imageIds,'材料图')}<h3>题干</h3><div class="original-stem">${esc(content.stem.text)}</div>${images(content.stem.imageIds,'题干图')}${images(content.wholeImageIds,'原题整图：材料、题干与选项请对照原图')}<h3>${original.responseType==='number'?'数值作答':'选项'}</h3>${original.responseType==='number'?'<p>此题为计算基本功短答题。</p>':content.options.map(o=>`<div class="original-stem"><strong>${o.letter}.</strong> ${esc(o.text||'请对照原题图')}</div>${images(o.imageIds,`选项 ${o.letter}`)}`).join('')}${content.missing.length?`<p class="notice amber">题面待核对：${content.missing.map(esc).join('；')}。点击“编辑原题”补齐。</p>`:''}<details><summary>查看原答案与复盘笔记</summary><p>原答案：${esc(q.correctAnswer)} · 原作答：${esc(q.myAnswer)}</p><p>错因：${esc(textValue(q.cause))}</p><pre class="note-text">${esc(textValue(q.steps))}</pre><pre class="note-text">${esc(textValue(q.notes))}</pre>${noteEntries.map(([key,id])=>imageMarkup(id,`笔记图 ${key}`)).join('')}<p class="hint">旧复习日志 ${logs.length} 条，均保留为原题记录；未知耗时不补造。</p>${(original.sourceAttempts||[]).length?`<h4>原卷作答来源（不计三关或新题验收）</h4>${original.sourceAttempts.map(a=>`<p>${esc(a.sourceFile||'历史来源')} · 第${esc(a.questionNumber)}题 · PDF第${esc(a.pdfPage)}页<br>${esc(a.result)}；原作答 ${esc(a.answer||'空白')}，原卷标准 ${esc(a.standardAnswer)}。用时与独立性未记录。</p>`).join('')}`:''}${(original.importEvidence||[]).length?`<h4>训练线索（待本人核对）</h4>${original.importEvidence.map(e=>`<p><strong>${esc(e.priority||'')}</strong> · ${esc((e.tags||[]).join(' / '))}<br>${esc(e.note||'')}</p>`).join('')}`:''}</details></div></section>`;
}
function renderReview(){
  const allActions=state.reviews.filter(r=>r.exam===state.exam),actionResult=collectionPage(filterReviewActions(allActions,actionFilters,todayKey()),actionPage,actionPageSize);actionPage=actionResult.page;
  const actions=actionResult.items;
  const actionControls=`<div class="filters"><input id="action-query" value="${esc(actionFilters.query)}" placeholder="搜索考点、错因或纠正动作" aria-label="搜索改进动作"><select data-action-filter="module" aria-label="筛选动作模块">${options([['all','全部模块'],...collectionValues(allActions,'module')],actionFilters.module)}</select><select data-action-filter="status" aria-label="筛选动作状态">${options([['all','全部原题状态'],...Object.entries(statusLabels)],actionFilters.status)}</select><select data-action-filter="due" aria-label="筛选动作复测日期">${options([['all','全部复测安排'],['due','已到期复测']],actionFilters.due)}</select>${button('重置筛选','actions-reset','','ghost small')}<span>${actionResult.total} 条动作</span></div>`;
  const tabs=`<div class="filters review-tabs-row" role="group" aria-label="复盘分区">${button(`改进动作 ${allActions.length}`,'review-tab','data-tab="actions" aria-pressed="'+(reviewTab==='actions')+'"',reviewTab==='actions'?'secondary':'ghost small')}${button(`旧复盘资料 ${legacy?.questions.length||0}`,'review-tab','data-tab="legacy" aria-pressed="'+(reviewTab==='legacy')+'"',reviewTab==='legacy'?'secondary':'ghost small')}</div><div class="toolbar-row review-l3">${button('805条线索','route','data-route="history"','ghost small')}${button('导入旧备份','legacy-import','','ghost small')}</div>`;
  let body='';
  if(reviewTab==='legacy'){
    if(!legacy)body=empty(legacyLoading?'正在读取旧复盘资料':'把原有复盘接进来',legacyError||'从“文件”选择旧应用导出的 JSON，保留原题、图片、笔记与关联。',button('选择旧复盘 JSON','legacy-import'));
    else{
      const scoped=legacy.questions.filter(q=>originalFilters.module==='all'||q.module===originalFilters.module);
      const result=collectionPage(filterOriginalQuestions(legacy.questions,{...originalFilters,query:reviewQuery}),legacyPage,legacyPageSize);legacyPage=result.page;
      const shown=result.items,selected=shown.find(q=>q.id===selectedLegacy)||shown[0];
      const originalControls=`<select data-original-filter="module" aria-label="筛选原题模块">${options([['all','全部模块'],...collectionValues(legacy.questions,'module')],originalFilters.module)}</select><select data-original-filter="topic" aria-label="筛选原题考点">${options([['all','全部考点'],...collectionValues(scoped,'topic')],originalFilters.topic)}</select><select data-original-filter="cause" aria-label="筛选原题错因">${options([['all','全部错因'],...collectionValues(scoped,'cause')],originalFilters.cause)}</select><select data-original-filter="status" aria-label="筛选原题状态">${options([['all','全部复习状态'],...collectionValues(legacy.questions.map(q=>({status:q.raw?.status||'待核对'})),'status')],originalFilters.status)}</select><select data-original-filter="priority" aria-label="筛选训练优先级">${options([['all','全部训练优先级'],...collectionValues(scoped.map(q=>({priority:q.raw?.trainingPriority||'未设定'})),'priority')],originalFilters.priority)}</select>${button('重置筛选','originals-reset','','ghost small')}`;
      body=`<div class="notice amber">旧资料不自动归入当前考试，也不参与新题验收。${legacy.summary.missingImageReferences.length}处图片引用缺失，${legacy.summary.orphanReviewCount}条日志暂未找到关联题目，原数据均保留。</div><div class="filters"><input id="review-query" value="${esc(reviewQuery)}" placeholder="搜索原题、考点或试卷" aria-label="搜索旧复盘">${originalControls}<span>${result.total}题</span></div>${!result.total?empty('没有符合条件的原题','尝试更换关键词、考点或错因。',button('重置筛选','originals-reset')):''}<div class="split-layout"><div class="review-list">${shown.map(q=>`<button class="review-card ${selected?.id===q.id?'selected':''}" data-action="select-legacy" data-id="${esc(q.id)}"><strong>${esc(q.topic||q.module)}</strong><small>${esc(q.paper)} · ${esc(q.qno)}</small><p>${esc(String(q.stem).slice(0,80))}</p></button>`).join('')}${collectionPager(result,'legacy-page')}</div><div class="review-detail">${legacyDetail(selected)}</div></div>`;
    }
  }else body=actionControls+(actions.length?`<div class="module-grid">${actions.map(r=>{const outcome=evaluateAction(r,state.records),evidence=[...new Set([...r.evaluationIds,...outcome.recordIds])].map(id=>state.records.find(t=>t.id===id)).filter(Boolean);return `<article class="card review-card"><div class="split"><span class="pill ${r.dueDate<=todayKey()?'amber':'blue'}">${r.dueDate<=todayKey()?'到期复测':esc(r.dueDate)}</span><span class="pill muted">${statusLabels[r.status]}</span></div><h3>${esc(r.module)} · ${esc(r.topic)}</h3><p class="hint">第 ${esc(r.question||'—')} 题 · ${triggerLabels[r.trigger]} · ${esc(r.cause)}</p><p><strong>下一次：</strong>${esc(r.action||'先复原过程，确认最早卡住的环节。')}</p><p><strong>验证条件：</strong>${esc(r.condition||'待确认')}</p><p class="notice ${outcome.status==='fail'?'amber':''}"><strong>${esc(outcome.label)}</strong><br>${esc(outcome.why)}</p>${evidence.length?`<div class="evidence-list">${evidence.map(t=>`<p>${esc(t.date)} · ${familiarityLabels[t.familiarity]}<br>${esc(t.source)} · ${number(pct(t))}% · ${number(t.minutes)}分钟</p>`).join('')}</div>`:'<p class="hint">尚未关联后续训练结果</p>'}<div class="backup-actions">${button('编辑动作','edit-review',`data-id="${esc(r.id)}"`,'secondary small')}${button('记录本次验证','record-action',`data-id="${esc(r.id)}"`,'primary small')}${button('关联其他证据','evaluate-review',`data-id="${esc(r.id)}"`,'primary small')}</div></article>`;}).join('')}</div>${collectionPager(actionResult,'actions-page')}`:allActions.length?empty('没有符合条件的动作','尝试更换关键词、模块或复测安排。',button('重置筛选','actions-reset')):empty('让复盘留下一次具体行动','从一组训练的错题、慢题、猜答开始，也可以关联已有旧题。',button('新建复盘动作','new-review','','primary')));
  return header('REVIEW / 每题都看，异常题深挖','找到问题，带着动作再练。','正确流畅题简要确认；错题、慢题、猜对题留下改进动作，再用未见题检验。',button('新建动作','new-review','','secondary'))+`<div class="review-toolbar">`+features.libraryToolbar()+`</div>`+tabs+body;
}
function openReview(id=null,defaults={}){
  const existing=state.reviews.find(r=>r.id===id),r=existing||{exam:state.exam,recordId:null,legacyId:null,question:'',module:'资料分析',topic:'',trigger:'wrong',cause:'',evidence:'',action:'',condition:'',originalMethod:'',alternativeMethod:'',createdAt:todayKey(),dueDate:todayKey(),status:'diagnose',evaluationIds:[],...defaults};
  const frozen=state.records.some(t=>t.actionValidation?.[r.id]);
  modalContext={type:'review',id:existing?.id,review:r,frozen};
  const prompts={'资料分析':'时间、题型、主体；材料结构／单位；列式、计算精度与选项差距。','言语理解':'原文支持句是什么？误选项在主体、范围、程度或关系上哪里不符？','判断推理':'明确问法、论点与论据／关系层级，检查必要条件和遗漏条件。','政治理论与常识':'记录知识依据与日期，区分独立回忆、猜对与不会。'};
  openModal('把问题变成改进动作',`<p class="notice">${esc(prompts[r.module]||'复原独立作答过程，再确定下一次可执行的动作。')}</p><form id="review-form"><div class="form-grid">${select('模块','module',MODULES.filter(m=>m!=='整卷模考'),r.module)}${field('考点','topic',r.topic,'text','required')}${field('原题号（可留空）','question',r.question)}${select('进入复盘的原因','trigger',Object.entries(triggerLabels),r.trigger)}${field('主要问题','cause',r.cause,'text','required placeholder="如：将超过150误读成100"')}${field('下次复测日期','dueDate',r.dueDate,'date','required')}${area('证据：哪一步出了问题','evidence',r.evidence,'写具体条件、原文或计算过程，缺少依据先保留待诊断。')}${area('下次动作：遇到什么情况，做什么','action',r.action,'如：取数前回看时间、主体和阈值，在原材料定位后再列式。')}${area('新题验证条件','condition',r.condition,'题型／题量／目标正确率与时间，在练习前写清。')}${field('验证题量','validationCount',r.validation?.count??'','number',`min="1" step="1" ${frozen?'readonly':''}`)}${field('验证正确率（%）','validationAccuracy',r.validation?.accuracy??'','number',`min="1" max="100" step="0.1" ${frozen?'readonly':''}`)}${field('验证用时上限（分钟）','validationMinutes',r.validation?.minutes??'','number',`min="0.01" step="0.01" ${frozen?'readonly':''}`)}${area('原解法与耗时依据（选填）','originalMethod',r.originalMethod)}${area('参考解法与适用条件（选填）','alternativeMethod',r.alternativeMethod)}${select('当前原题状态','status',Object.entries(statusLabels),r.status)}</div><p class="hint">${frozen?'已有训练按该标准验证，数值保留；需要更改时新建一个动作。':'验证题量、正确率和用时须三项一起填写；在训练前确定。'}原题复习通过不会直接变成新题达标。比较方法是否更快，要用后续真实计时。</p>${formEnd('保存复盘动作')}</form>`);
}
function openRecordReview(id){
  const r=state.records.find(x=>x.id===id);if(!r)return;
  const parse=value=>String(value||'').split(/[\s,，、;；]+/).filter(Boolean).map(Number);
  const wrong=parse(r.wrongQuestions),blank=parse(r.blankQuestions),guess=parse(r.guessQuestions),slow=parse(r.slowQuestions);
  const questions=r.listsConfirmed?Array.from({length:r.total},(_,i)=>i+1):[...new Set([...wrong,...blank,...guess,...slow])].sort((a,b)=>a-b);
  openModal('全题检查与复盘',`<p>${esc(r.source)} · ${r.correct}/${r.total} 正确 · ${number(r.minutes)} 分钟</p><p class="notice">${r.listsConfirmed?'题号清单已确认完整；其余题可标为正确。正确题仍需核对依据和是否流畅。':'当前清单未确认完整，未登记题号的结果保持未知。只有整组统计时，不推断每题对错。'}</p>${questions.length?`<div class="question-grid">${questions.map(n=>{const tags=[wrong.includes(n)?'错题':blank.includes(n)?'未答':r.listsConfirmed?'正确':'结果未知',guess.includes(n)?'猜答':'',slow.includes(n)?'慢题':''].filter(Boolean),trigger=wrong.includes(n)||blank.includes(n)?'wrong':guess.includes(n)?'guess':slow.includes(n)?'slow':'fluent';return `<div class="review-card"><strong>第${n}题</strong><p>${tags.join(' · ')}</p>${trigger==='fluent'?button((r.reviewedQuestions||[]).includes(n)?'已确认依据与方法':'确认依据与方法','quick-review',`data-id="${esc(id)}" data-question="${n}"`,'secondary small'):''}${button('收题并独立重做','study:training-question',`data-record="${esc(id)}" data-question="${n}"`,'primary small')}${button(trigger==='fluent'?'需要深入复盘':'建立动作','question-review',`data-record="${esc(id)}" data-question="${n}" data-trigger="${trigger}"`,'secondary small')}</div>`;}).join('')}</div>`:empty('只有整组报告','可以先补题号清单，或直接给主要问题建立复盘动作。')}<div class="backup-actions">${r.listsConfirmed?button('已逐题核对其余正确流畅题','quick-review-all',`data-id="${esc(id)}"`):''}${button('补充题号清单','edit-record',`data-id="${esc(id)}"`)}${button('建立本组动作','group-review',`data-id="${esc(id)}"`)}</div>`);
}
function openEvaluation(id){
  const r=state.reviews.find(x=>x.id===id);if(!r)return;
  const candidates=state.records.filter(t=>t.exam===r.exam&&t.module===r.module&&t.date>=r.createdAt&&t.validity==='valid');
  modalContext={type:'evaluate',id};
  openModal('关联实际复测结果',`<p>改进动作：${esc(r.action)}</p><p>验证条件：${esc(r.condition)}</p><form id="evaluation-form">${candidates.length?candidates.map(t=>check(`${esc(t.date)} · ${esc(t.source)} · ${familiarityLabels[t.familiarity]} · ${number(pct(t))}% / ${number(t.minutes)}分钟`,`evidence:${t.id}`,r.evaluationIds.includes(t.id))).join(''):empty('尚无同模块的后续练习','先在粉笔完成练习并记录结果，再回到这里关联。')}${formEnd('保存复测关联')}</form>`);
}
let modalTrigger=null,modalTriggerSelector='';
function triggerSelector(el){
  const action=el?.dataset?.action;if(!action)return '';
  const clean=value=>String(value||'').replace(/"/g,'\\"');
  return `[data-action="${clean(action)}"]${el.dataset.id?`[data-id="${clean(el.dataset.id)}"]`:''}${el.dataset.route?`[data-route="${clean(el.dataset.route)}"]`:''}`;
}
// ===== 全局导航内核：右上角 X / Esc 统一 back() =====
// modalStack 只装任务链帧（workbench/capture/batch_source/batch_review）；
// 信息、表单、确认类叶子弹窗不入栈，其 X 走 back() 无帧分支 = 原位关闭。
let modalStack=[],MAX_STACK=4,featuresRef=null;
const frameSignature=frame=>`${frame.kind}:${JSON.stringify(frame.snapshot||{})}`;
function pushContext(frame){
  if(!frame)return;
  const top=modalStack.at(-1);
  // 同一时刻只会显示一个任务帧：同 kind 重复入栈直接替换，防循环/栈膨胀。
  if(top&&(frameSignature(top)===frameSignature(frame)||top.kind===frame.kind)){modalStack[modalStack.length-1]=frame;return;}
  modalStack.push(frame);
  if(modalStack.length>MAX_STACK)modalStack.splice(0,modalStack.length-MAX_STACK);
}
function clearContext(){modalStack.length=0;}
function closeModal(){const el=$('#modal');if(el?.open)el.close();}
// 防御：模块直接 close() / openModal 覆盖内容后遗留的旧帧，按帧标记自动出栈，
// 避免"弹窗已关、栈里还有帧"导致下一次 X 被旧帧劫持。
function dropStaleFrames(){
  const el=$('#modal');
  while(modalStack.length){
    const frame=modalStack.at(-1);
    if(frame.marker&&!el.querySelector(frame.marker)){modalStack.pop();continue;}
    break;
  }
}
async function back(){
  const el=$('#modal');
  if(!el?.open){modalStack.length=0;return;}
  dropStaleFrames();
  const frame=modalStack.at(-1);
  if(!frame){clearContext();closeModal();return;}
  if(frame.kind==='workbench'){
    // 根任务帧：等同"暂存，稍后继续"，不弹二次确认。
    try{featuresRef?.pauseWorkbench?.();}catch{}
    modalStack.length=0;closeModal();notify('本轮已暂存，下次可继续');return;
  }
  if(frame.kind==='capture'||frame.kind==='batch_review'){
    // 任务链回退不调 dialog.close()：从根本规避异步 close 事件清掉新会话的竞态。
    modalStack.pop();
    // 显式清理 capture 的控制器/裁切，并先 stash 批次勾选进度。
    try{featuresRef?.disposeCapture?.();}catch{}
    try{await frame.restore?.();}catch(error){notify(`返回上一步失败：${error.message}`);closeModal();}
    return;
  }
  clearContext();closeModal();
}
function openModal(title,body,footer=''){
  const el=$('#modal');
  if(!el.open&&document.activeElement&&document.activeElement!==document.body){
    modalTrigger=document.activeElement;modalTriggerSelector=triggerSelector(modalTrigger);
  }
  el.setAttribute('role','dialog');el.setAttribute('aria-modal','true');
  // 右上角 X = 返回上一步；footer「取消/关闭」保持 data-action="close"（破坏性确认=关闭，不导航）。
  el.innerHTML=`<div class="modal-header"><div><span class="eyebrow">知进 · 学习工作台</span><h2 id="modal-title">${title}</h2></div><button class="icon-btn" data-action="back" aria-label="返回上一步" title="返回上一步">${icon('close')}</button></div><div class="modal-body" role="document">${body}</div>${footer?`<div class="modal-footer">${footer}</div>`:''}`;
  if(!el.open)el.showModal();
  const first=el.querySelector('[autofocus]')||el.querySelector('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])')||el.querySelector('.modal-body');
  first?.focus?.();
}
$('#modal').addEventListener('close',()=>{
  const trigger=modalTrigger,selector=modalTriggerSelector;modalTrigger=null;modalTriggerSelector='';
  const restore=()=>{
    let target=trigger;
    if(!target?.isConnected&&selector){try{target=$(`#content ${selector}`)||$(selector);}catch{target=null;}}
    if(target?.isConnected&&typeof target.focus==='function')target.focus();
  };
  restore();
  // 关闭事件后其他模块会重绘内容；下一帧按稳定选择器再找一次触发元素。
  requestAnimationFrame(restore);
});
// Esc 与右上角 X 完全同一 back() 路径：拦截 <dialog> 原生 cancel 的默认关闭。
$('#modal').addEventListener('cancel',event=>{event.preventDefault();back();});
// 键盘替代路径：模态内 Ctrl/⌘+Enter 触发主操作，画布/重做工作台的按钮本身均可 Tab 到达。
document.addEventListener('keydown',event=>{
  const el=$('#modal');if(!el?.open||!(event.ctrlKey||event.metaKey)||event.key!=='Enter')return;
  const primary=el.querySelector('.modal-footer .btn.primary')||el.querySelector('.modal-footer [type="submit"]');
  if(primary&&!primary.disabled){event.preventDefault();primary.click();}
});
function paperModulesForm(record){
  return `<details id="paper-modules-fields"><summary>同场模块结果与用时（选填）</summary><p class="hint">从同一场报告填入明确数据。未知留空，不平均分摊整卷时间；模块时间不含最后涂卡。</p><div class="paper-module-inputs">${paperModuleNames.map(module=>{const row=record.paperModules?.find(r=>r.module===module)||{};return `<section class="paper-module-row"><h4>${module}</h4><div class="form-grid">${field('题量',`paper:${module}:total`,row.total,'number','min="0" step="1"')}${field('答对',`paper:${module}:correct`,row.correct,'number','min="0" step="1"')}${field('分钟',`paper:${module}:minutes`,row.minutes,'number','min="0" step="0.01"')}</div></section>`;}).join('')}</div></details>`;
}
function openRecord(id=null,defaults={}){
  const existing=state.records.find(x=>x.id===id),r=existing||{date:todayKey(),exam:state.exam,module:'资料分析',source:'',sourceUrl:'',total:rule('资料分析')?.count||20,correct:'',unanswered:0,guesses:0,minutes:null,difficulty:'常规',familiarity:'unknown',reason:'',note:'',validity:'valid',mode:'fenbi',complete:false,listsConfirmed:false,wrongQuestions:'',blankQuestions:'',guessQuestions:'',slowQuestions:'',template:settings().template,paperScore:'',scoreSource:'',cardMinutes:null,cardCompleted:false,...defaults};
  modalContext={type:'record',id:existing?.id,timer:!!defaults.fromTimer,existing:r};
  openModal(existing?'查看与编辑训练':'记录一次真实训练',`<form id="record-form"><div class="form-grid">${field('训练日期','date',r.date,'date',`required max="${todayKey()}"`)}${select('考试类型','exam',EXAMS.map(e=>[e.id,e.label]),r.exam)}${select('训练模块','module',MODULES,r.module)}${select('熟悉度','familiarity',Object.entries(familiarityLabels),r.familiarity)}${field('本组具体考点（选填）','topic',r.topic||'','text','placeholder="如：基期平均数；混合训练请写混合"')}${field('题目来源','source',r.source,'text','required placeholder="试卷／练习名称与题组"')}${field('解析链接（选填）','sourceUrl',r.sourceUrl,'url','placeholder="粘贴粉笔分享链接"')}${field('总题量','total',r.total,'number','required min="1" step="1"')}${field('答对数','correct',r.correct,'number','required min="0" step="1"')}${field('未答数','unanswered',r.unanswered,'number','required min="0" step="1"')}${field('猜答题数（含猜对）','guesses',r.guesses,'number','required min="0" step="1"')}${field('真实作答用时（分钟，未知留空）','minutes',r.minutes,'number','min="0.01" step="0.01"')}${select('作答方式','mode',[['fenbi','粉笔 App／报告回填'],['paper','纸卷独立计时']],r.mode)}${select('难度口径','difficulty',['常规','较难','较易'],r.difficulty)}${select('作答有效性','validity',[['valid','有效作答（真实0分也保留）'],['invalid','未有效作答／中断场次']],r.validity)}${field('主要问题（选填）','reason',r.reason)}${area('本组笔记（选填）','note',r.note)}</div>
  <details id="action-validation-fields" ${r.actionIds?.length?'open':''}><summary>验证一次改进动作（选填）</summary><p class="hint">选同考点的一条动作，记录是否执行、原问题是否复发。报告回填时须如实说明是否事先确定标准。</p><div class="form-grid">${select('本次验证动作','targetActionId',[['','不关联动作'],...state.reviews.filter(x=>x.exam===r.exam&&x.module===r.module).map(x=>[x.id,`${x.topic} · ${x.action}`])],r.actionIds?.[0]||'')}${select('实际执行该动作','appliedAction',[['','尚未确认'],['true','已执行'],['false','未执行']],r.appliedAction==null?'':String(r.appliedAction))}${select('原问题是否再次发生','repeatedIssue',[['','尚未确认'],['false','没有复发'],['true','仍有复发']],r.repeatedIssue==null?'':String(r.repeatedIssue))}</div>${check('本组练习前已确认这个动作的题量、正确率和用时条件','actionPreconfirmed',!!r.actionValidation?.[r.actionIds?.[0]])}<p id="action-validation-hint" class="hint"></p></details>
  ${check('确认这是完整题组／整卷，未答题已计入总题量','complete',r.complete)}${check('本次练习开始前已确定当前验收标准','ruleConfirmed',r.ruleVersion!=null)}<p id="record-rule-hint" class="hint"></p>
  <details ${existing?'open':''}><summary>题号清单与全题复盘</summary><p class="hint">用逗号或空格分隔题号，例如 2, 7, 12；没有逐题结果时可不填。资料超过90秒的题可记为慢题。</p><div class="form-grid">${field('错题题号（不含未答）','wrongQuestions',r.wrongQuestions)}${field('未答题号','blankQuestions',r.blankQuestions)}${field('猜答题号','guessQuestions',r.guessQuestions)}${field('慢题题号','slowQuestions',r.slowQuestions)}</div>${check('确认错题、未答、猜答清单完整，已逐题核对结果','listsConfirmed',r.listsConfirmed)}</details>
  <div id="paper-score-field"><h3>整卷专用信息</h3><div class="form-grid">${field('整卷报告实际分数','paperScore',r.paperScore,'number','min="0" step="0.1"')}${field('成绩依据','scoreSource',r.scoreSource,'text','placeholder="如：粉笔本场完整成绩报告"')}${field('卷型模板','template',r.template)}${field('实际涂卡核对用时（分钟）','cardMinutes',r.cardMinutes,'number','min="0.01" step="0.01"')}</div>${check('已实际完成答题卡填涂与题号核对','cardCompleted',r.cardCompleted)}${paperModulesForm(r)}<p class="hint">平台作答而未练涂卡，可保留分数；不能作为完成涂卡的限时整卷证据。</p></div>
  <p class="hint">看过答案／解析按熟题；新旧混合题组不能拆凑成验收题量。题源链接仅打开来源，不自动读取成绩。</p>${existing?button('删除记录','delete-record',`data-id="${esc(id)}"`,'outline-danger'):''}${formEnd('保存训练记录')}</form>`);syncRecordFields();
}
function syncRecordFields(){
  const f=$('#record-form');if(!f)return;const whole=f.elements.module.value==='整卷模考',e=settings(f.elements.exam.value),r=rule(f.elements.module.value,f.elements.exam.value);
  $('#paper-score-field').hidden=!whole;
  const target=f.elements.targetActionId,selected=target.value;target.innerHTML=options([['','不关联动作'],...state.reviews.filter(x=>x.exam===f.elements.exam.value&&x.module===f.elements.module.value).map(x=>[x.id,`${x.topic} · ${x.action}`])],selected);syncActionHint();
  for(const name of ['paperScore','scoreSource','template','cardMinutes','cardCompleted'])f.elements[name].disabled=!whole;
  f.querySelectorAll('#paper-modules-fields input').forEach(input=>{input.disabled=!whole;});
  f.elements.paperScore.required=whole;f.elements.paperScore.max=EXAMS.find(e=>e.id===f.elements.exam.value).fullScore;
  $('#record-rule-hint').textContent=whole?`当前整卷规则 v${e.version}：${e.targetScore}分，${e.totalMinutes?`作答${e.totalMinutes-e.cardMinutes}＋涂卡预算${e.cardMinutes}分钟`:'时限待确认'}。`:r?`当前标准 v${r.version}：${r.count}题，至少${r.accuracy}%，${r.minutes}分钟内。`:'本模块尚未确定验收标准；记录可用于诊断。';
}
function syncActionHint(){
  const f=$('#record-form');if(!f)return;const action=state.reviews.find(r=>r.id===f.elements.targetActionId.value),v=action?.validation;
  $('#action-validation-hint').textContent=action?`${action.topic}：${v?`${v.count}题，至少${v.accuracy}%，${v.minutes}分钟内`:'尚未确定数值条件，暂不能通过验证'}。与本组考点一致才可验证。`:'';
}
function openRule(module){const r=rule(module)||{count:'',accuracy:'',minutes:''};modalContext={type:'rule',module};openModal(`${module} · 后续验收标准`,`<p>请在下一组练习前确定标准；调整后保留旧记录，使用新版本重新积累3组跨日证据。</p><form id="rule-form"><div class="form-grid">${field('完整题组题量','count',r.count,'number','required min="1" step="1"')}${field('目标正确率（%）','accuracy',r.accuracy,'number','required min="1" max="100" step="0.1"')}${field('总用时上限（分钟）','minutes',r.minutes,'number','required min="0.1" step="0.1"')}</div>${formEnd('保存后续标准')}</form>`);}
function timerElapsed(){return timer?timer.elapsed+(timer.running?Math.max(0,Date.now()-timer.startedAt):0):0;}
function clockText(ms){const seconds=Math.floor(ms/1000);return `${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;}
function persistTimer(){try{timer?localStorage.setItem(TIMER_KEY,JSON.stringify(timer)):localStorage.removeItem(TIMER_KEY);}catch{notify('计时状态未能保存，请保持页面打开。');}}
function openTimer(module='资料分析'){
  if(!MODULES.includes(module))module='资料分析';
  if(!timer){const e=settings();timer={module,exam:state.exam,elapsed:0,running:false,startedAt:Date.now(),phase:'answer',answerElapsed:null,mode:'paper',budget:e.totalMinutes?e.totalMinutes-e.cardMinutes:null,totalBudget:e.totalMinutes,ruleVersion:module==='整卷模考'?e.version:rule(module)?.version??null};persistTimer();}
  const whole=timer.module==='整卷模考';
  openModal(`${esc(timer.module)} · 纸卷计时`,`<div class="timer-panel"><span class="pill blue">${esc(examLabel(timer.exam))} · <span id="timer-phase">${timer.phase==='card'?'涂卡与核对':'作答与检查'}</span></span><div class="timer-value" id="timer-display">${clockText(timerElapsed())}</div><p id="timer-guidance">${whole?(timer.budget?`作答预算${timer.budget}分钟，总限时${timer.totalBudget}分钟。`:'该卷时限尚未确认，可计时但不授予限时达标。'):'完整题组包含材料阅读、作答与检查。'}</p><div class="timer-controls">${button(timer.running?'暂停计时':'开始计时','timer-toggle','id="timer-toggle"','primary')}${whole?button('转入涂卡核对','timer-card','id="timer-card"'):''}${button('结束并记录','timer-finish')}</div><p class="hint">此计时用于纸卷。切换到粉笔作答时，请以粉笔报告的真实用时回填，不能把后台经过的时间当作有效作答时间。</p>${button('放弃本次计时','timer-discard','','ghost small')}</div>`);updateTimer();
}
function updateTimer(){
  let badge=$('#active-timer');if(!badge){badge=document.createElement('button');badge.id='active-timer';badge.className='btn small secondary';badge.dataset.action='timer';$('.top-actions').prepend(badge);}badge.hidden=!timer;
  if(!timer)return;const elapsed=timerElapsed();badge.textContent=`${timer.running?'计时中':'已暂停'} ${clockText(elapsed)}`;
  if($('#timer-display'))$('#timer-display').textContent=clockText(timer.phase==='card'?elapsed-timer.answerElapsed:elapsed);
  if($('#timer-toggle'))$('#timer-toggle').textContent=timer.running?'暂停计时':'开始计时';
  if($('#timer-phase'))$('#timer-phase').textContent=timer.phase==='card'?'涂卡与核对':'作答与检查';
  if($('#timer-card'))$('#timer-card').disabled=timer.phase==='card';
  if($('#timer-guidance')&&timer.module==='整卷模考'&&timer.budget&&elapsed>=timer.budget*60000){$('#timer-guidance').textContent=elapsed>=timer.totalBudget*60000?'已到总时限，请结束并如实记录。':timer.phase==='card'?'核对答题卡题号、漏涂与修改痕迹。':'已到作答预算，请转入涂卡核对。';}
}
function download(data,name){const url=URL.createObjectURL(new Blob([typeof data==='string'?data:JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);}
function showConfirm(title,text,action,id=''){openModal(title,`<p>${esc(text)}</p>`,button('取消','close')+button('确认',action,`data-id="${esc(id)}"`,'primary'));}
function renderHistory() {
  if(!history) return header('REVIEW / 历史题目线索','先核对，再诊断。','导入的历史标签保留原样，帮助你回到具体题目。')+empty(historyError?'历史数据暂时无法加载':'正在读取历史记录',historyError?'请刷新页面重新加载本地题目文件。':'稍等片刻。');
  const removed=state.historyRemoved||{};
  const query=historyQuery.trim().toLowerCase();
  const filtered=history.records.filter(r=>{if(removed[r.id])return false;if(historyPaper!=='all'&&r.paper!==historyPaper)return false;if(!(historyFilter==='all'||historyFilter==='flagged'&&r.flags.length||historyFilter==='noted'&&state.verified[r.id]||historyFilter==='pending'&&!state.verified[r.id]))return false;const shown=displayClassify(r);if(historyModule!=='all'&&shown.module!==historyModule)return false;return !query||`${r.paper} ${r.module} ${r.topic} ${shown.module} ${shown.topic} ${r.stem}`.toLowerCase().includes(query);});
  const pages=Math.max(1,Math.ceil(filtered.length/historyPageSize)); historyPage=Math.min(historyPage,pages);
  const shown=filtered.slice((historyPage-1)*historyPageSize,historyPage*historyPageSize);
  const verifiedCount=filtered.filter(r=>state.verified[r.id]).length;
  const removedCount=Object.keys(removed).length;
  const totalLeft=history.records.filter(r=>!removed[r.id]).length;
  const selectedShown=shown.filter(r=>historySelection.has(r.id)).length;
  const orderNotice=verifiedCount<filtered.length?`<div class="notice amber"><strong>固定流程：第 1 步核对 → 第 2 步诊断。</strong>当前范围还有 <b>${filtered.length-verifiedCount}</b> 题未核对；全部核对完成后，诊断才会基于核对结果展开。</div>`:`<div class="notice green"><strong>核对已完成。</strong>当前范围全部题目已核对，可进入第 2 步问题诊断。</div>`;
  return header('REVIEW / 历史题目线索','先核对，再诊断。','处理顺序固定：先逐题核对（模块/考点为程序初步判定，可修正），核对完成后基于核对结果进行问题诊断。')+`
    <div class="metric-grid">${metric('待处理记录',`${totalLeft}<small>条</small>`,`${history.summary.papers} 套卷 · 已删除 ${removedCount} 条`)}${metric('题号冲突',`${history.summary.duplicateGroups}<small>组</small>`,'相同套卷与题号，需要对照原卷')}${metric('核对进度',`${verifiedCount}<small>/${filtered.length}</small>`,'已核对题数 / 当前筛选范围')}${metric('已选择',`${historySelection.size}<small>条</small>`,'勾选后可批量删除')}</div>
    ${orderNotice}
    <div class="filters"><label class="search-input"><span class="screen-reader-only">搜索历史题目</span><input id="history-query" placeholder="搜索套卷、考点或题干关键词" value="${esc(historyQuery)}"></label><label><span class="screen-reader-only">筛选历史记录</span><select id="history-filter">${options([['all','全部线索'],['flagged','存在核对提示'],['pending','待核对'],['noted','已核对']],historyFilter)}</select></label><label><span class="screen-reader-only">按模块筛选</span><select id="history-module">${options([['all','全部模块'],...[...new Set(history.records.map(r=>displayClassify(r).module).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN')).map(m=>[m,m])],historyModule)}</select></label><label><span class="screen-reader-only">按套卷筛选</span><select id="history-paper">${options([['all','全部套卷'],...[...new Set(history.records.map(r=>r.paper).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN')).map(p=>[p,p])],historyPaper)}</select></label><span class="muted">${filtered.length} 条</span><span class="filters-actions"><button class="btn secondary small" data-action="history-select-all">全选本页</button><button class="btn secondary small" data-action="history-clear-selection" ${historySelection.size?'':'disabled'}>清除选择</button><button class="btn danger small" data-action="history-delete-selected" ${historySelection.size?`data-count="${historySelection.size}"`:'disabled'}>删除所选${historySelection.size?`（${historySelection.size}）`:''}</button><button class="btn primary small" data-action="history-diagnose" data-pending="${filtered.length-verifiedCount}">问题诊断（第 2 步）</button></span></div>
    <div class="history-list">${shown.map(r=>{const v=state.verified[r.id];const dc=displayClassify(r);const initMod=dc.module;const initTopic=dc.topic;
      return `<article class="history-card"><div class="history-head"><label class="history-check"><input type="checkbox" class="history-select" data-select-id="${esc(r.id)}" ${historySelection.has(r.id)?'checked':''}><span class="screen-reader-only">选择本题</span></label><span>${esc(r.paper)} · 第 ${r.question} 题</span><span class="pill ${v?'green':'muted'}">${v?'已核对':'待核对'}</span></div><h3>${esc(initMod)} <span>/ ${esc(initTopic)}</span>${v?`<span class="pill green">错因：${esc(v.cause?.first||'未选择')}</span>`:` <span class="pill amber">程序识别 · 可修正</span>`}</h3><div class="flag-list">${materialLikely(r.module,r.stem)?'<span class="pill amber">程序判断：需补材料</span>':''}${r.flags.map(flag=>`<span class="pill amber">${flag}</span>`).join('')}</div><p class="history-stem">${esc(v?.stem||r.stem)}</p><div class="history-footer"><span>原记录：答案 ${esc(r.correctAnswer)} · 作答 ${esc(r.userAnswer)||'未作答'}</span><button class="btn secondary small" data-action="verify" data-id="${r.id}">${v?'查看核对内容':'第 1 步 · 核对'}</button>${v?`<button class="btn secondary small" data-action="diagnose" data-id="${r.id}">问题诊断</button>`:''}</div></article>`;}).join('')}</div>
    ${!shown.length?empty('没有符合条件的题目','换一个关键词或筛选条件。'):''}<div class="pagination"><button class="btn secondary small" data-action="history-page" data-page="${historyPage-1}" ${historyPage===1?'disabled':''}>上一页</button><span>第 ${historyPage} / ${pages} 页 · 共 ${filtered.length} 条</span><button class="btn secondary small" data-action="history-page" data-page="${historyPage+1}" ${historyPage===pages?'disabled':''}>下一页</button>${pageSizeSelect('data-page-size="history"',historyPageSize)}</div>`;
}
const classifyCache=new Map();
function parsePastedQuestion(text){
  const split=splitQuestionText(text);
  if(split.options.some(Boolean))return split;
  const splitOptionLine=line=>{
    const re=/[\uFF21-\uFF24A-D]\s*(?:[\uff0e.\u3001\uff1a:]|\s)\s*/g;
    const marks=[];let m;
    while((m=re.exec(line))){const i=m.index,letter=m[0].trim()[0];
      if(i>0&&!/[\s\uff0e.\u3001\uff1a:]/.test(line[i-1]))continue;
      if(i>0&&/[A-Za-z0-9_]/.test(line[i-1]))continue;
      marks.push({i,end:re.lastIndex,letter});}
    if(marks.length<2)return null;
    const parts=[];
    if(marks[0].i>0){const head=line.slice(0,marks[0].i).trim();if(head)parts.push({letter:null,body:head});}
    for(let k=0;k<marks.length;k++){const stop=k+1<marks.length?marks[k+1].i:line.length;parts.push({letter:marks[k].letter,body:line.slice(marks[k].end,stop).trim()});}
    return parts;
  };
  const body=text.replace(/\r/g,'').split(/(?:正确答案|参考答案|你的答案|我的答案|答案解析|【解析】)\s*[：:]?/)[0];
  const lines=body.split('\n');const options=['','','',''];const stemLines=[];
  for(const line of lines){
    const inline=splitOptionLine(line.trim());
    if(inline){for(const p of inline){if(!p.letter){stemLines.push(p.body);continue;}const idx='ABCD'.indexOf(p.letter.normalize('NFKC').toUpperCase());if(idx>=0&&!options[idx]&&p.body)options[idx]=p.body;}continue;}
    const m=line.trim().match(/^([A-D\uFF21-\uFF24])\s*[\uff0e.\u3001\uff1a:]?\s+(\S.*)$/)||line.trim().match(/^([A-D\uFF21-\uFF24])[\uff0e.\u3001\uff1a:]\s*(\S.*)$/);
    if(m&&/[\uFF21-\uFF24A-D]/.test(m[1])&&m[2]){const idx='ABCD'.indexOf(m[1].normalize('NFKC').toUpperCase());if(idx>=0&&!options[idx]){options[idx]=m[2].trim();continue;}}
    stemLines.push(line);
  }
  return options.some(Boolean)?{...split,stem:stemLines.join('\n').trim()||split.stem,options}:split;
}
function programClassify(r){
  if(!classifyCache.has(r.id)){
    const text=`${r.paper||''} ${r.stem||''}`;
    const module=detectModuleFromText(text)||'';
    const topic=module?detectPointFromText(r.stem||'',module)||'':'';
    classifyCache.set(r.id,{module,topic});
  }
  return classifyCache.get(r.id);
}
function displayClassify(r){
  const v=state.verified[r.id];
  const prog=programClassify(r);
  return {module:v?.module||prog.module||r.module||'',topic:v?.topic||prog.topic||r.topic||'',byProgram:!v};
}
function historyInScope(r){
  const removed=state.historyRemoved||{};
  if(removed[r.id])return false;
  if(historyPaper!=='all'&&r.paper!==historyPaper)return false;
  if(!(historyFilter==='all'||historyFilter==='flagged'&&r.flags.length||historyFilter==='noted'&&state.verified[r.id]||historyFilter==='pending'&&!state.verified[r.id]))return false;
  const shown=displayClassify(r);
  if(historyModule!=='all'&&shown.module!==historyModule)return false;
  const query=historyQuery.trim().toLowerCase();
  return !query||`${r.paper} ${r.module} ${r.topic} ${shown.module} ${shown.topic} ${r.stem}`.toLowerCase().includes(query);
}
function shownHistoryIds(){
  return history.records.filter(historyInScope).slice((historyPage-1)*historyPageSize,historyPage*historyPageSize).map(r=>r.id);
}
function verifyLabel(r){const v=state.verified[r.id]||{};return `${v.module||r.module||'未归类'} / ${v.topic||r.topic||'未归类'}${v.module||v.topic?'（已核对）':'（程序初步判定，可修正）'}`;}
function openDiagnose(id){
  const r=history?.records.find(x=>x.id===id); if(!r) return;
  const v=state.verified[id]||{},opts=v.options||{};
  const missingOptions=['A','B','C','D'].filter(k=>!opts[k]);
  const items=[];
  if(v.module||v.topic)items.push(['归类核对结果',`${v.module||'未选择'} / ${v.topic||'未选择'}${(v.module&&v.module!==r.module)||(v.topic&&v.topic!==r.topic)?`（原导入：${r.module} / ${r.topic}，已按人工核对修正）`:'（与原导入一致）'}`]);
  if(materialLikely(r.module,r.stem)&&!v.material)items.push(['材料缺口','程序判定本题需要材料原文，但尚未补充；建议先对照原卷补齐材料，再做诊断。']);
  if(missingOptions.length===4)items.push(['选项缺口','四个选项均未补充；基于核对结果的判断会缺选项维度。']);
  else if(missingOptions.length)items.push(['选项缺口',`选项 ${missingOptions.join('、')} 未补充。`]);
  const answered=r.userAnswer?`${r.userAnswer}（原记录答案 ${r.correctAnswer}，${r.userAnswer===r.correctAnswer?'作答正确':'作答与正确答案不一致'}）`:'未作答';
  items.push(['作答情况',answered]);
  if(v.cause?.first)items.push(['错因核对结果',`${v.cause.first}${v.cause.second?` · ${v.cause.second}`:''}${v.cause.note?`（${v.cause.note}）`:''}`]);
  else items.push(['错因核对结果','第 2 步错因尚未核对：打开本题核对，在第 2 步确认一级/二级错因。']);
  items.push(['建议动作',r.userAnswer&&r.userAnswer!==r.correctAnswer?'进入错题重做与复盘，按核对后的模块/考点定位断点。':r.userAnswer?'作答正确：核对耗时，答对但慢的题保留复盘，快题可从核对列表删除。':'先补齐题干/选项/材料，再安排独立作答。']);
  openModal('问题诊断 · 基于核对结果',`<p class="muted">${esc(r.paper)} · 第 ${r.question} 题</p><div class="notice green">本题已完成核对（第 1 步），以下诊断基于核对结果。</div><div class="original-stem">${esc(v.stem||r.stem)}</div><ul class="diag-list">${items.map(([k,t])=>`<li><b>${k}</b><span>${esc(t)}</span></li>`).join('')}</ul>`,button('关闭','close','')+'');
}
function openHistoryDiagnosis(pending){
  if(pending>0){showConfirm('先完成核对，再进入诊断',`固定流程要求先核对、后诊断。当前筛选范围还有 ${pending} 题未核对。建议先用筛选器切到“待核对”，逐题核对完成后再回到这一步。`,'close');
    openModal('问题诊断 · 基于核对结果',`<div class="notice amber"><strong>第 1 步尚未完成。</strong>当前筛选范围还有 ${pending} 题未核对。处理顺序固定为“先核对，后诊断”：请先逐题核对（补充题干/选项/材料、确认模块与考点），全部核对完成后再进入诊断。</div><p class="muted">提示：用“待核对”筛选器快速定位未核对题目；也可勾选已补齐原题的记录并删除，缩小核对范围。</p>`,button('我知道了，先去核对','close',''));
    return;}
  const inRange=history.records.filter(historyInScope);
  const verified=inRange.filter(r=>state.verified[r.id]);
  const byModule={},byTopic=[],noMaterial=[],noOptions=[],corrected=[];
  for(const r of verified){const v=state.verified[r.id];byModule[v.module||r.module]=(byModule[v.module||r.module]||0)+1;
    if(v.topic)byTopic.push(v.topic);
    if(materialLikely(r.module,r.stem)&&!v.material)noMaterial.push(r);
    if(!['A','B','C','D'].some(k=>v.options?.[k]))noOptions.push(r);
    if((v.module&&v.module!==r.module)||(v.topic&&v.topic!==r.topic))corrected.push(r);}
  const top=n=>n.length?n.slice(0,5).map(r=>`<li>${esc(r.paper)} · 第 ${r.question} 题</li>`).join(''):'<li>无</li>';
  const uniqTopics=[...new Set(byTopic)].slice(0,12);
  openModal('问题诊断 · 基于核对结果',`<p class="muted">当前范围 ${inRange.length} 题，已全部核对完成。</p><div class="notice green">第 1 步核对已完成，以下为基于核对结果的诊断。</div><ul class="diag-list">
  <li><b>核对后模块分布</b><span>${Object.entries(byModule).map(([k,n])=>`${esc(k)} ${n} 题`).join('；')||'无'}</span></li>
  <li><b>核对后考点（前 ${uniqTopics.length} 个）</b><span>${uniqTopics.map(esc).join('、')||'未归类'}</span></li>
  <li><b>归类被人工修正</b><span>${corrected.length} 题</span></li>
  <li><b>仍缺材料原文</b><span>${noMaterial.length} 题<ul>${top(noMaterial)}</ul></span></li>
  <li><b>仍缺选项</b><span>${noOptions.length} 题<ul>${top(noOptions)}</ul></span></li>
  <li><b>下一步</b><span>缺材料/缺选项的题先补齐；归类修正过的题以核对结果为准，进入对应模块的错题重做与复盘。</span></li>
  </ul>`,button('关闭','close',''));
}
async function openVerify(id) {
  // 错因选项来自重做工作台，按需加载，避免首屏拉入方法库大件。
  const { reviewCauseOptions } = await import('./redo-workbench.mjs');
  const r=history?.records.find(r=>r.id===id); if(!r) return;
  modalContext={type:'verify',id};
  const v=state.verified[id]||{},opts=v.options||{};
  const prog=programClassify(r);
  const progSplit=v.stem?null:parsePastedQuestion(r.stem||'');
  const progOptions=v.options||progSplit?.options||{};
  const progStem=v.stem??(progSplit?.options.some(Boolean)&&progSplit.stem?progSplit.stem:r.stem);
  const progOptionCount=['A','B','C','D'].filter(k=>progOptions[k]).length;
  const optionInput=letter=>`<label class="field"><span>选项 ${letter}</span><input name="option${letter}" value="${esc(progOptions[letter]||'')}" placeholder="程序未识别出该选项，可对照原卷补充"></label>`;
  const needsMaterial=materialLikely(r.module,r.stem);
  const mod0=v.module||prog.module||r.module||'';
  let topic0=v.topic||prog.topic||r.topic||'';
  const topicGroupsHtml=mod=>{const groups=topicGroupsForModule(mod);const extra=topic0&&!groups.some(({topics})=>topics.includes(topic0))&&moduleOfTopic(topic0)!==mod?[topic0]:[];
    return `<option value="">未选择</option>${groups.filter(({topics})=>topics.length).map(({group,topics})=>`<optgroup label="${esc(group)}">${topics.map(t=>`<option value="${esc(t)}" ${topic0===t?'selected':''}>${esc(t)}</option>`).join('')}</optgroup>`).join('')}${extra.length?`<optgroup label="其他（未归类）">${extra.map(t=>`<option value="${esc(t)}" selected>${esc(t)}</option>`).join('')}</optgroup>`:''}`;};
  const topicStepsHtml=(mod,topic)=>{const guide=topic?topicGuideFor(mod,topic):'';if(!guide)return '<p class="hint">选择考点后，这里显示该考点的复盘步骤（随考点动态切换）。</p>';
    return `<div class="rw-teaching-heading"><small>${esc(guide.title)}</small></div><ol class="rw-step-list">${guide.steps.map((step,i)=>`<li><span class="rw-step-number">${i+1}</span><div><h4>${esc(step.title.replace(/^[①②③④⑤⑥]\s*/,''))}</h4><p>${esc(step.ask)}</p></div></li>`).join('')}</ol><p class="hint"><b>防坑</b> ${esc(guide.pitfall)}　<b>合格线</b> ${esc(guide.pass)}</p>`;};
  openModal('核对历史题目',`<p class="muted">${esc(r.paper)} · 原题号 ${r.question}</p><div class="notice amber"><strong>固定流程：程序识别 → 第 1 步核对题面与归类 → 第 2 步核对错因。</strong>程序已针对题目内容初步归类（${esc(mod0||'未识别')}${prog.topic?` / ${esc(prog.topic)}`:''}${state.verified[id]?'，本题为已核对结果':'，为程序识别结果，可修正'}）${progOptionCount?`，并从题目文本识别出 ${progOptionCount} 个选项预填到下方`:'，未识别出选项结构'}。原导入内容保留不动，核对结果不参与新题验收。</div>${needsMaterial?`<div class="material-judge warning verify-form-judge"><span class="pill warning">需补材料</span>程序初步判断：本题需要阅读材料，当前未导入材料原文，建议对照原卷补充。</div>`:''}<div class="original-stem">${esc(r.stem)}</div><p>原记录答案：${esc(r.correctAnswer)} · 你的作答：${esc(r.userAnswer)}</p><div class="verify-ocr" data-verify-ocr><b>粘贴识别与图片识别</b><p class="muted">两种补全方式：① 把题目文本直接粘贴到“核对后的题干”输入框，会动态识别并自动补全题干与选项；② 把单题截图（原卷或粉笔报告均可）直接粘贴到本弹窗，或选择图片文件，识别后自动填入。识别结果仍需人工核对。</p><input type="file" id="verify-ocr-input" accept="image/png,image/jpeg,image/webp"><span class="muted" data-verify-ocr-status></span></div><form id="verify-form"><div class="form-grid"><label class="field"><span>模块归类（程序初步判定 · 可修正）</span><select name="module">${options([['','未选择'],...MODULES.filter(m=>m!=='整卷模考').map(m=>[m,m])],mod0)}</select></label><label class="field"><span>考点归类（初步判定 · 可修正，随模块联动）</span><select name="topic">${topicGroupsHtml(mod0)}</select><span class="point-reset-hint" data-verify-point-hint hidden>考点已随模块切换清空，请重新选择</span></label><div class="field full-width verify-topic-steps" data-topic-steps>${topicStepsHtml(mod0,mod0&&moduleOfTopic(topic0)===mod0?topic0:'')}</div><label class="field full-width"><span>核对后的题干（缺原题或题干截断时，在此补齐完整题干）</span><textarea name="stem" rows="6" required placeholder="把题目文本粘贴或输入到这里，点下方「识别题干与选项」自动拆分填入；与原导入一致时保留原文即可。">${esc(progStem)}</textarea></label><div class="field full-width field-actions"><button type="button" class="btn secondary small" data-verify-parse>识别题干与选项</button><span class="muted">把题目文本粘贴或输入到题干框后点此识别：自动拆出题干、填入选项 A–D，供校正核对。</span></div><label class="field full-width"><span>补充材料原文${needsMaterial?'（程序判断本题需要材料）':'（选填）'}</span><textarea name="material" rows="4" placeholder="${needsMaterial?'建议对照原卷粘贴本题材料，供后续复盘使用。':'资料分析等需要材料的题在此补充原文。'}">${esc(v.material||'')}</textarea></label>${['A','B','C','D'].map(optionInput).join('')}<div class="field full-width verify-step-title"><b>第 2 步 · 核对错因</b><span class="muted">基于核对后的题面与归类，确认本题真正的卡点；选填，随模块与考点联动。</span></div><label class="field"><span>一级错因</span><select name="causeFirst">${options([['','未选择'],...topicGuideFor(mod0,topic0)&&reviewCauseOptions(mod0,topic0).first.map(c=>[c,c])],v.cause?.first)}</select></label><label class="field"><span>二级错因 / 具体哪一步</span><select name="causeSecond">${options([['','未选择'],...((mod0&&reviewCauseOptions(mod0,topic0,v.cause?.first).second)||[]).map(c=>[c,c])],v.cause?.second)}</select></label><label class="field full-width"><span>错因说明（具体到本题卡住的一步）</span><textarea name="causeNote" rows="3" placeholder="如：单位是亿元看成万元，换算时方向搞反。">${esc(v.cause?.note||'')}</textarea></label></div><div class="form-error" role="alert"></div><div class="form-actions"><button type="button" class="btn secondary" data-action="close">取消</button><button type="submit" class="btn primary">保存核对与错因</button></div></form>`);
  const moduleSel=$('#verify-form [name="module"]'),topicSel=$('#verify-form [name="topic"]');
  const refreshTopicSteps=()=>{$('#modal [data-topic-steps]').innerHTML=topicStepsHtml(moduleSel.value,topicSel.value);};
  moduleSel.addEventListener('change',()=>{const mod=moduleSel.value,prev=topicSel.value;topic0=prev&&moduleOfTopic(prev)===mod?prev:'';topicSel.innerHTML=topicGroupsHtml(mod);const resetHint=$('#modal [data-verify-point-hint]');if(prev&&!topic0){topicSel.setAttribute('data-reset','true');if(resetHint)resetHint.hidden=false;}else{topicSel.removeAttribute('data-reset');if(resetHint)resetHint.hidden=true;}refreshTopicSteps();refreshCauseOptions();});
  const causeFirstSel=$('#verify-form [name="causeFirst"]'),causeSecondSel=$('#verify-form [name="causeSecond"]');
  const refreshCauseOptions=()=>{const mod=moduleSel.value,second=mod?reviewCauseOptions(mod,topicSel.value,causeFirstSel.value).second:[];const keep=causeFirstSel.value&&second.includes(causeSecondSel.value)?causeSecondSel.value:'';causeSecondSel.innerHTML=options([['','未选择'],...second.map(c=>[c,c])],keep);};
  causeFirstSel.addEventListener('change',refreshCauseOptions);
  topicSel.addEventListener('change',()=>{topicSel.removeAttribute('data-reset');const resetHint=$('#modal [data-verify-point-hint]');if(resetHint)resetHint.hidden=true;refreshTopicSteps();});
  const status=$('#modal [data-verify-ocr-status]');
  const recognize=async file=>{
    if(!file)return;
    status.textContent='准备识别组件…';
    try{
      const [result]=await recognizeScreenshots([file],p=>{status.textContent=p.phase==='recognizing text'?`识别中 ${Math.round((p.progress||0)*100)}%`:'准备识别组件…';});
      const split=parsePastedQuestion(result.text||'');
      if(!split.stem&&!split.options.some(Boolean))throw Error('没有识别出题干或选项，请换一张更清晰的整题截图，或手动填写。');
      if(split.stem)$('#modal [name="stem"]').value=split.stem;
      'ABCD'.split('').forEach((letter,i)=>{const el=$(`#modal [name="option${letter}"]`);if(el&&split.options[i])el.value=split.options[i];});
      status.textContent=split.correctAnswer?`识别完成，检测到参考答案 ${split.correctAnswer}（仅供参考，原记录不改动）。`:'识别完成，已填入题干与选项，请核对后保存。';
    }catch(error){status.textContent=error.message;}
  };
  const input=$('#verify-ocr-input');
  input.addEventListener('change',()=>{recognize(input.files[0]);input.value='';});
  $('#modal').addEventListener('paste',event=>{
    const file=[...(event.clipboardData?.files||[])].find(f=>f.type.startsWith('image/'));
    if(file){event.preventDefault();recognize(file);return;}
    const text=event.clipboardData?.getData('text/plain')||'';
    if(!text.trim())return;
    const target=event.target,split=parsePastedQuestion(text);
    const hasOptions=split.options.some(Boolean);
    if(!hasOptions&&target.closest?.('#verify-form')&&(target.name==='material'||/^option[A-D]$/.test(target.name||'')))return;
    event.preventDefault();
    const stemArea=$('#modal [name="stem"]');
    if(!hasOptions){stemArea.value=split.stem||text.trim();status.textContent='粘贴内容里没有识别出选项结构，已按原文填入题干框，请手动整理。';return;}
    stemArea.value=split.stem||text.trim();
    let filled=0;'ABCD'.split('').forEach((letter,i)=>{const el=$(`#modal [name="option${letter}"]`);if(el&&split.options[i]){el.value=split.options[i];filled++;}});
    status.textContent=`已从粘贴内容识别：题干${split.stem?'已补全':'未识别'}，自动填入 ${filled} 个选项${split.correctAnswer?`，检测到参考答案 ${split.correctAnswer}（仅供参考）`:''}。请人工核对后保存。`;
  });
  $('#modal [data-verify-parse]').addEventListener('click',()=>{
    const stemArea=$('#modal [name="stem"]');
    const text=stemArea.value.trim();
    if(!text){status.textContent='题干框为空：先把题目文本粘贴或输入到题干框，再点识别。';return;}
    const split=parsePastedQuestion(text);
    if(!split.options.some(Boolean)){stemArea.value=split.stem||text;status.textContent='未识别出选项结构：已把内容整理为题干原文，可对照原卷手动补充选项。';return;}
    stemArea.value=split.stem||text;
    let filled=0;'ABCD'.split('').forEach((letter,i)=>{const el=$(`#modal [name="option${letter}"]`);if(el&&split.options[i]){el.value=split.options[i];filled++;}});
    status.textContent=`识别完成：题干已整理，自动填入 ${filled} 个选项${split.correctAnswer?`，检测到参考答案 ${split.correctAnswer}（仅供参考）`:''}。请校正核对后保存。`;
  });
}
function render(){
  // M1/M2：侧边栏三段分组（每日闭环 / 每周节奏 / 档案与设置），移动端折叠为 6 项单行 + “更多”模态。
  // routes 数组内容与顺序保持不动，分组仅由渲染层表达；折叠项用 data-nav-secondary 包裹层隐藏而非删节点。
  const route=activeRoute();
  const navLink=([id,label,ic])=>`<a href="#${id}" class="nav-link ${route===id?'active':''}" ${route===id?'aria-current="page"':''}>${icon(ic)}<span>${label}</span></a>`;
  const navGroup=(label,items)=>`<div class="sidebar-label nav-group-label" role="presentation" data-nav-secondary>${label}</div><span class="nav-group-items" data-nav-secondary>${items.map(navLink).join('')}</span>`;
  $('#navigation').innerHTML=routes.slice(0,5).map(navLink).join('')
    +navGroup('每周节奏',routes.slice(5,7))
    +navGroup('档案与设置',routes.slice(7))
    +`<div class="sidebar-label nav-group-label" role="presentation" data-nav-secondary>常用工具</div><span class="nav-group-items" data-nav-secondary>${toolRoutes.map(([action,label])=>`<button type="button" class="nav-link nav-tool" data-action="${action}" aria-label="打开${label}">${icon('spark')}<span>${label}</span></button>`).join('')}</span>`
    +`<button type="button" class="nav-link nav-more" data-action="study:tools-menu" aria-haspopup="dialog" aria-label="更多导航">${icon('plus')}<span>更多</span></button>`;
  $('#page-title').textContent=routes.find(r=>r[0]===route)?.[1]||auxRoutes[route];$('#sidebar-name').textContent=state.profile.name;
  $('#exam-select').innerHTML=options(EXAMS.map(e=>[e.id,e.label]),state.exam);$('#today-label').textContent=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'long',day:'numeric'}).format(new Date());
  $('#content').innerHTML=({today:renderToday,records:renderRecords,review:renderReview,tactics:renderTactics,report:renderReport,plan:renderPlan,history:renderHistory,practice:features.renderPractice,causes:features.renderCauses})[route]();
  if(identityConflict)$('#content').innerHTML=empty('当前登录账号已变化','本机数据保留。先导出备份，再明确切换到当前账号的服务端数据。',button('处理账号切换','sync-conflict'));
  showStorageNotice();updateTimer();
}
async function performAction(b){
  const action=b.dataset.action,id=b.dataset.id;
  if(action==='reminder-settings')await openReminders({openModal,notify});
  if(action==='reminder-dismiss'){try{localStorage.setItem('zhijin.reminder.day',todayKey());}catch{}render();}
  if(action==='reminder-notify'){
    if(!('Notification' in window)){notify('此浏览器不支持系统通知，今日提醒保留在页面内。');return;}
    try{const permission=await Notification.requestPermission();if(permission==='granted'){new Notification('知进 · 今日复习',{body:'先独立重做，再归因；到期题目已在练习室。'});notify('已发送本次通知。');}else notify('未授权通知，继续使用页内提醒。');}
    catch{notify('此设备无法发送网页系统通知，继续使用页内提醒。');}
  }
  if(action==='back')back();
  if(action==='close'){clearContext();$('#modal').close();}
  if(action==='route'){clearContext();$('#modal').close();location.hash=b.dataset.route;}
  if(action==='settings'){location.hash='plan';render();}
  if(action==='record')openRecord();
  if(action==='paper-record')openRecord(null,{module:'整卷模考',total:'',minutes:null});
  if(action==='edit-record')openRecord(id);
  if(action==='complete'){state.completed[b.dataset.key]=!state.completed[b.dataset.key];save();render();}
  if(action==='start')openTimer(b.dataset.module);
  if(action==='timer')openTimer();
  if(action==='timer-toggle'&&timer){if(timer.running)timer.elapsed=timerElapsed();timer.running=!timer.running;timer.startedAt=Date.now();persistTimer();updateTimer();}
  if(action==='timer-card'&&timer&&timer.phase!=='card'){timer.answerElapsed=timerElapsed();timer.phase='card';persistTimer();updateTimer();}
  if(action==='timer-finish'&&timer){timer.elapsed=timerElapsed();timer.running=false;persistTimer();const mins=ms=>ms>0?Math.round(ms/600)/100:null;openRecord(null,{exam:timer.exam,module:timer.module,total:rule(timer.module,timer.exam)?.count||'',mode:'paper',minutes:mins(timer.answerElapsed??timer.elapsed),cardMinutes:timer.phase==='card'?mins(timer.elapsed-timer.answerElapsed):null,ruleVersion:timer.ruleVersion,fromTimer:true});}
  if(action==='timer-discard')showConfirm('放弃本次计时？','计时不会生成训练记录。','confirm-discard');
  if(action==='confirm-discard'){timer=null;persistTimer();$('#modal').close();updateTimer();}
  if(action==='delete-record')showConfirm('删除这条训练记录？','删除后验收重新计算。关联复盘动作保留，移除这条训练证据。','confirm-delete',id);
  if(action==='confirm-delete'){state.records=state.records.filter(r=>r.id!==id);state.reviews=state.reviews.map(r=>({...r,recordId:r.recordId===id?null:r.recordId,evaluationIds:r.evaluationIds.filter(x=>x!==id)}));save();$('#modal').close();render();notify('训练记录已删除，复盘动作保留。');}
  if(action==='review-record')openRecordReview(id);
  if(action==='record-action'){const r=state.reviews.find(x=>x.id===id);openRecord(null,{exam:r.exam,module:r.module,topic:r.topic,actionIds:[id],total:r.validation?.count||''});}
  if(action==='quick-review-all'){const r=state.records.find(x=>x.id===id),abnormal=new Set([r.wrongQuestions,r.blankQuestions,r.guessQuestions,r.slowQuestions].join(',').split(/[\s,，、;；]+/).map(Number));r.reviewedQuestions=[...new Set([...(r.reviewedQuestions||[]),...Array.from({length:r.total},(_,i)=>i+1).filter(n=>!abnormal.has(n))])];save();openRecordReview(id);notify('已保存其余正确流畅题的核对结果。');}
  if(action==='quick-review'){const r=state.records.find(r=>r.id===id);r.reviewedQuestions=[...new Set([...(r.reviewedQuestions||[]),Number(b.dataset.question)])];save();openRecordReview(id);}
  if(action==='new-review')openReview();
  if(action==='edit-review')openReview(id);
  if(action==='question-review'){const r=state.records.find(r=>r.id===b.dataset.record);openReview(null,{recordId:r.id,exam:r.exam,module:r.module==='整卷模考'?'资料分析':r.module,question:b.dataset.question,trigger:b.dataset.trigger});}
  if(action==='group-review'){const r=state.records.find(r=>r.id===id);openReview(null,{recordId:id,exam:r.exam,module:r.module==='整卷模考'?'资料分析':r.module,cause:r.reason});}
  if(action==='review-legacy'){const q=legacy.questions.find(q=>q.id===id);openReview(null,{legacyId:id,module:MODULES.includes(q.module)?q.module:'资料分析',question:String(q.qno||''),topic:q.topic,cause:textValue(q.cause),evidence:textValue(q.notes)});}
  if(action==='evaluate-review')openEvaluation(id);
  if(action==='review-tab'){rememberReviewTab(b.dataset.tab);render();}
  if(action==='select-legacy'){selectedLegacy=id;render();if(innerWidth<761)$('.review-detail')?.scrollIntoView({behavior:'smooth'});}
  if(action==='legacy-page'){legacyPage=Number(b.dataset.page);selectedLegacy=null;render();}
  if(action==='records-page'){recordPage=Number(b.dataset.page);render();}
  if(action==='actions-page'){actionPage=Number(b.dataset.page);render();}
  if(action==='records-reset'){recordFilter='all';Object.assign(recordFilters,{query:'',familiarity:'all',validity:'all',from:'',to:''});recordPage=1;render();}
  if(action==='actions-reset'){Object.assign(actionFilters,{query:'',module:'all',status:'all',due:'all'});actionPage=1;render();}
  if(action==='originals-reset'){reviewQuery='';Object.assign(originalFilters,{module:'all',topic:'all',cause:'all',status:'all',priority:'all'});legacyPage=1;selectedLegacy=null;render();}
  if(action==='rule')openRule(b.dataset.module);
  if(action==='focus')showConfirm('确认下周投入调整？',`仅调整 ${examLabel(state.exam)}。依据当前周验收记录，采用${b.dataset.focus==='balanced'?'资料90、言语90、判断75':b.dataset.focus==='verbal'?'资料60、言语120、判断75':'资料60、言语90、判断105'}分钟的六小时比例；总量随每日容量缩放。`,'confirm-focus',b.dataset.focus);
  if(action==='confirm-focus'){state.profile.weeklyFocus={...state.profile.weeklyFocus,[state.exam]:id};save();$('#modal').close();render();notify('已采用这项周计划安排。');}
  if(action==='verify')openVerify(id);
  if(action==='diagnose')openDiagnose(id);
  if(action==='history-diagnose')openHistoryDiagnosis(Number(b.dataset.pending));
  if(action==='history-select-all'){shownHistoryIds().forEach(x=>historySelection.add(x));render();}
  if(action==='history-clear-selection'){historySelection.clear();render();}
  if(action==='history-delete-selected'){const ids=[...historySelection],vCount=ids.filter(x=>state.verified[x]).length;showConfirm('确认删除所选题目？',`将把 ${ids.length} 道历史题目从核对列表中删除${vCount?`，并同步清除 ${vCount} 条已核对结果（归类、题干、选项、错因）`:''}。原始导入数据保留在备份中，可随时恢复；清除的核对结果需要重新核对。相关筛选、计数与诊断会同步更新。此操作需要再次确认。`,'confirm-history-delete');}
  if(action==='confirm-history-delete'){
    let removedCount=0,clearedVerified=0;
    for(const x of historySelection){state.historyRemoved[x]=new Date().toISOString();removedCount++;if(state.verified[x]){delete state.verified[x];clearedVerified++;}}
    historySelection.clear();save();$('#modal').close();render();
    notify(`已删除 ${removedCount} 题，并同步清除 ${clearedVerified} 条核对结果；相关筛选、计数与诊断已更新。`);
  }
  if(action==='history-page'){historyPage=Number(b.dataset.page);render();}
  if(action==='history-recovery')await openHistoryRecovery();
  if(action==='confirm-revision-delete'){
    const target=modalContext.revisionDelete;
    try{
      await sync.deleteRevision(target.kind,target.revision);
      $('#modal').close();notify('历史版本已删除。');await target.refresh();
    }catch(error){$('#modal').close();notify(`删除历史版本失败：${error.message}`);await target.refresh();}
  }
  if(action==='backup'){
    flushSave();
    download({kind:'zhijin-complete',version:1,state:storageSnapshot(),legacyArchive:await portableArchive()},`知进完整备份_${todayKey()}.json`);
    notify('已导出学习数据、原题与全部原图，可用于迁移恢复。');
  }
  if(action==='raw-backup'){flushSave();download(localStorage.getItem(KEY)||'{}',`知进本机原始数据_${todayKey()}.json`);}
  if(action==='import')$('#backup-input').click();
  if(action==='confirm-import'){
    const next=modalContext.importData,archive=modalContext.archive;state=next;storageBlocked=false;save();
    if(archive){legacy=parseLegacy(archive);await saveArchiveExternalized(legacy);await pushArchive(legacy.raw);}
    $('#modal').close();render();notify('备份已恢复，正在同步。');
  }
  if(action==='legacy-import')$('#legacy-input').click();
  if(action==='legacy-audit')download(modalContext.adaptation.report,`旧备份匹配报告_${todayKey()}.json`);
  if(action==='legacy-excluded')download(modalContext.adaptation.skipped,`旧备份排除原值_${todayKey()}.json`);
  if(action==='evidence-backup'){download({kind:'zhijin-complete',version:1,state:storageSnapshot(),legacyArchive:await portableArchive()},`知进历史作答合并前备份_${todayKey()}.json`);modalContext.evidenceBackedUp=true;notify('已导出包含原图的合并前备份。');}
  if(action==='confirm-legacy'){
    if(modalContext.adaptation?.archive.kind==='zhijin-evidence-import'&&!modalContext.evidenceBackedUp){notify('请先下载合并前备份，再确认导入。');return;}
    const incoming=modalContext.legacy,merged=features.mergeArchives(legacy?.raw||{wrongQuestions:[],reviewRecords:[],_images:{}},incoming.raw),parsed=parseLegacy(merged.archive);await saveArchiveExternalized(parsed);legacy=parsed;legacyError='';reviewTab='legacy';selectedLegacy=null;$('#modal').close();location.hash='review';render();
    try{await pushArchive(parsed.raw);notify(`已新增${merged.summary.addedQuestions}道原题，已有进度保留。${merged.summary.conflicts.length?'部分冲突保留本机版本，请查看原备份。':''}`);}catch(error){handleSyncError(error);}
  }
  if(action==='legacy-upload'){if(legacy){try{await pushArchive(legacy.raw);notify('旧复盘资料已上传。');}catch(error){handleSyncError(error);}}else notify('尚未导入旧复盘资料。');}
  if(action==='legacy-export'){if(legacy)download(await portableArchive(),`旧复盘原始备份_${todayKey()}.json`);else notify('尚未导入旧复盘资料。');}
  if(action==='cloud-login')openCloudLogin();
  if(action==='cloud-signout'){
    if(cloudSession)await ensureCloudBundle();
    await signOutCloud();markCloudLogin(false);cloudSession=null;setCloudTransport(null);setCloudActive(false);syncLabel='已退出云端，正在连接本机服务';render();notify('已退出云端账号，本机数据仍保留。');await startSyncPipeline('服务端');
  }
  if(action==='cloud-workbuddy'||action==='cloud-wechat'){await ensureCloudBundle();await startOAuth(action==='cloud-workbuddy'?'workbuddy':'wechat');}
  if(action==='cloud-phone-send'){
    await ensureCloudBundle();
    const phone=$('#cloud-phone')?.value.trim()||'';
    const result=await sendPhoneCode(phone);
    notify(result.isExistingUser?'验证码已发送，请查收短信后登录。':'验证码已发送，完成后将创建新账号。');
    $('#cloud-code')?.focus();
  }
  if(action==='cloud-phone-verify'){
    await ensureCloudBundle();
    const phone=$('#cloud-phone')?.value.trim()||'',code=$('#cloud-code')?.value.trim()||'';
    cloudSession=await verifyPhoneCode(phone,code);
    await afterCloudLogin();
  }
  if(action==='sync'){await synchronizeAll();features.refreshDraftList();}
  if(action==='sync-conflict')await openSyncConflict();
  if(action==='sync-merge'){
    const choices={},itemChoices={};
    $('#modal [data-conflict-field]')?.forEach(el=>{choices[el.dataset.conflictField]=el.value;});
    $('#modal [data-conflict-item]')?.forEach(el=>{itemChoices[el.dataset.conflictItem]=el.value;});
    const detail=await sync.getConflictDetail();
    const merged=mergeFieldDiff(detail.local,detail.remote,choices,itemChoices);
    await sync.resolveConflict(merged);
    archiveConflict=null;identityConflict=false;$('#modal').close();render();notify('已按选择合并并上传为新版本，旧版本仍可在历史中查看。');
  }
  if(action==='sync-use-remote'){await sync.useRemote();const remote=await acceptArchiveRemote();legacy=remote.archive?parseLegacy(remote.archive):null;if(legacy)await saveArchiveExternalized(legacy);else await clearLegacy();archiveConflict=null;$('#modal').close();render();}
}
document.addEventListener('click',event=>{const b=event.target.closest('[data-action]');if(b&&!b.disabled)performAction(b).catch(error=>notify(`操作未完成：${error.message}`));});
document.addEventListener('change',event=>{
  const el=event.target;
  if(el.closest('#record-form')&&['module','exam'].includes(el.name))syncRecordFields();
  if(el.closest('#record-form')&&el.name==='targetActionId'){syncActionHint();const r=state.reviews.find(x=>x.id===el.value),f=$('#record-form');if(r&&!f.elements.topic.value)f.elements.topic.value=r.topic;f.elements.actionPreconfirmed.checked=false;}
  if(el.id==='exam-select'){state.exam=el.value;save();render();}
  if(el.id==='record-filter'){recordFilter=el.value;recordPage=1;render();}
  if(el.dataset.recordFilter){recordFilters[el.dataset.recordFilter]=el.value;recordPage=1;render();}
  if(el.dataset.actionFilter){actionFilters[el.dataset.actionFilter]=el.value;actionPage=1;render();}
  if(el.dataset.originalFilter){originalFilters[el.dataset.originalFilter]=el.value;if(el.dataset.originalFilter==='module'){originalFilters.topic='all';originalFilters.cause='all';}legacyPage=1;selectedLegacy=null;render();}
  if(el.classList?.contains('history-select')){const x=el.dataset.selectId;if(el.checked)historySelection.add(x);else historySelection.delete(x);render();}
  if(el.id==='history-filter'){historyFilter=el.value;historyPage=1;render();}   if(el.id==='history-module'){historyModule=el.value;historyPage=1;render();}   if(el.id==='history-paper'){historyPaper=el.value;historyPage=1;render();}
  if(el.dataset.pageSize){const size=normalizePageSize(el.value);if(el.dataset.pageSize==='history'){historyPageSize=size;historyPage=1;}else if(el.dataset.pageSize==='records-page'){recordPageSize=size;recordPage=1;}else if(el.dataset.pageSize==='actions-page'){actionPageSize=size;actionPage=1;}else if(el.dataset.pageSize==='legacy-page'){legacyPageSize=size;legacyPage=1;selectedLegacy=null;}render();}
  if(el.id==='day-mode'){state.profile.dayModes={...state.profile.dayModes,[`${todayKey()}:${state.exam}`]:el.value};save();render();}
});
let searchTimeout;
document.addEventListener('input',event=>{const el=event.target;if(['history-query','review-query','record-query','action-query'].includes(el.id)){const id=el.id,value=el.value,position=el.selectionStart;if(id==='history-query'){historyQuery=value;historyPage=1;}else if(id==='record-query'){recordFilters.query=value;recordPage=1;}else if(id==='action-query'){actionFilters.query=value;actionPage=1;}else{reviewQuery=value;legacyPage=1;selectedLegacy=null;}clearTimeout(searchTimeout);searchTimeout=setTimeout(()=>{render();const next=$(`#${id}`);next?.focus();next?.setSelectionRange(position,position);},180);}});
document.addEventListener('submit',event=>{
  const f=event.target;if(!['record-form','review-form','evaluation-form','profile-form','exam-form','rule-form','verify-form'].includes(f.id))return;event.preventDefault();
  const data=Object.fromEntries(new FormData(f));let errors=[];
  if(f.id==='record-form'){
    const old=modalContext.existing,currentRule=data.module==='整卷模考'?settings(data.exam):rule(data.module,data.exam);
    const r={...old,...data,id:modalContext.id||uuid(),total:Number(data.total),correct:Number(data.correct),unanswered:Number(data.unanswered),guesses:Number(data.guesses),minutes:data.minutes===''?null:Number(data.minutes),complete:!!data.complete,listsConfirmed:!!data.listsConfirmed,isNew:data.familiarity==='unseen',source:data.source.trim(),sourceUrl:data.sourceUrl.trim(),note:data.note.trim(),ruleVersion:data.ruleConfirmed?(modalContext.id?old.ruleVersion:old.ruleVersion??currentRule?.version??null):null,cardCompleted:!!data.cardCompleted};
    delete r.ruleConfirmed;delete r.fromTimer;
    r.topic=(data.topic||'').trim();r.actionIds=data.targetActionId?[data.targetActionId]:[];
    r.appliedAction=data.appliedAction===''?null:data.appliedAction==='true';r.repeatedIssue=data.repeatedIssue===''?null:data.repeatedIssue==='true';
    const chosen=state.reviews.find(x=>x.id===data.targetActionId);
    r.actionValidation=data.actionPreconfirmed&&chosen?.validation?{[chosen.id]:old.actionValidation?.[chosen.id]||{...chosen.validation}}:{};
    delete r.targetActionId;delete r.actionPreconfirmed;
    if(r.module==='整卷模考'){r.paperScore=Number(data.paperScore);r.cardMinutes=data.cardMinutes===''?null:Number(data.cardMinutes);}else{delete r.paperScore;delete r.cardMinutes;delete r.cardCompleted;}
    if(r.module==='整卷模考')r.paperModules=paperModuleNames.map(module=>({module,...Object.fromEntries(['total','correct','minutes'].map(key=>[key,data[`paper:${module}:${key}`]===''||data[`paper:${module}:${key}`]==null?null:Number(data[`paper:${module}:${key}`])]))})).filter(row=>[row.total,row.correct,row.minutes].some(value=>value!==null));else delete r.paperModules;
    for(const key of Object.keys(r))if(key.startsWith('paper:'))delete r[key];
    errors=validateRecord(r);if(r.date>todayKey())errors.push('训练日期不能晚于今天');
    const nextRecords=modalContext.id?state.records.map(t=>t.id===r.id?r:t):[...state.records,r];
    if(!errors.length)errors=validateBackup({...state,records:nextRecords});
    if(!errors.length){state.records=nextRecords;state.exam=r.exam;save();if(modalContext.timer){timer=null;persistTimer();}$('#modal').close();render();notify('已记录真实结果，可继续全题复盘。');}
  }
  if(f.id==='review-form'){
    const r={...modalContext.review,...data,id:modalContext.id||uuid()};
    const values=[data.validationCount,data.validationAccuracy,data.validationMinutes];
    if(values.some(Boolean))r.validation=modalContext.frozen?modalContext.review.validation:{count:Number(values[0]),accuracy:Number(values[1]),minutes:Number(values[2]),frozenAt:new Date().toISOString()};else delete r.validation;
    for(const key of ['validationCount','validationAccuracy','validationMinutes'])delete r[key];
    errors=validateReview(r,state.records);
    if(!errors.length){if(modalContext.id)state.reviews=state.reviews.map(t=>t.id===r.id?r:t);else state.reviews.push(r);save();rememberReviewTab('actions');$('#modal').close();location.hash='review';render();notify('复盘动作已保存，按约定条件安排新题验证。');}
  }
  if(f.id==='evaluation-form'){const r=state.reviews.find(r=>r.id===modalContext.id);r.evaluationIds=Object.keys(data).filter(k=>k.startsWith('evidence:')).map(k=>k.slice(9));save();$('#modal').close();render();notify('已关联实际复测记录。');}
  if(f.id==='profile-form'){
    const p={...state.profile,...data,dailyMinutes:Number(data.dailyMinutes),quantityEnabled:!!data.quantityEnabled};errors=validateProfile(p);
    if(!errors.length){state.profile=p;save();render();notify('每日容量与任务已更新。');}
  }
  if(f.id==='exam-form'){
    const previous=settings(),next={...previous,targetScore:Number(data.targetScore),totalMinutes:Number(data.totalMinutes),cardMinutes:Number(data.cardMinutes),examDate:data.examDate,source:data.source.trim(),template:data.template.trim(),budgets:previous.budgets.map((_,i)=>({module:data[`module${i}`].trim(),minutes:Number(data[`budget${i}`])}))};
    const changed=['targetScore','totalMinutes','cardMinutes','template'].some(k=>next[k]!==previous[k]);next.version=previous.version+(changed?1:0);
    const p={...state.profile,examSettings:{...state.profile.examSettings,[state.exam]:next}};errors=validateProfile(p);
    if(next.budgets.reduce((s,b)=>s+b.minutes,0)!==next.totalMinutes-next.cardMinutes)errors.push('模块预算合计必须等于总时限减去涂卡核对时间');
    if(!errors.length){state.profile=p;save();render();notify('当前考试档案已保存。');}
  }
  if(f.id==='rule-form'){
    const module=modalContext.module,previous=rule(module),next={count:Number(data.count),accuracy:Number(data.accuracy),minutes:Number(data.minutes),version:(previous?.version||0)+1};
    const p={...state.profile,rules:{...state.profile.rules,[state.exam]:{...state.profile.rules[state.exam],[module]:next}}};errors=validateProfile(p);
    if(!errors.length){state.profile=p;save();$('#modal').close();render();notify('后续验收标准已保存，旧记录仍按原版本保留。');}
  }
  if(f.id==='verify-form'){
    const entry={stem:data.stem.trim(),module:data.module,topic:(data.topic||'').trim(),material:(data.material||'').trim(),note:'',options:{A:(data.optionA||'').trim(),B:(data.optionB||'').trim(),C:(data.optionC||'').trim(),D:(data.optionD||'').trim()},cause:{first:(data.causeFirst||'').trim(),second:(data.causeSecond||'').trim(),note:(data.causeNote||'').trim()},verifiedAt:new Date().toISOString()};if(!entry.stem)errors.push('请填写核对后的题干信息');
    if(!errors.length){state.verified[modalContext.id]=entry;save();$('#modal').close();render();notify('核对内容已保存。');}
  }
  if(errors.length)f.querySelector('.form-error').textContent=errors.join('；');
});
$('#backup-input').addEventListener('change',async event=>{
  const file=event.target.files[0];if(!file)return;
  try{const raw=JSON.parse(await file.text()),data=raw.kind==='zhijin-complete'?raw.state:raw,archive=raw.kind==='zhijin-complete'?raw.legacyArchive:null;const errors=validateBackup(data);if(errors.length)throw Error(errors.slice(0,3).join('；'));if(archive)parseLegacy(archive);modalContext={importData:migrateState(data),archive};showConfirm('恢复学习备份？',`包含${data.records.length}条训练记录。恢复会替换当前学习数据并同步，建议先导出本机备份。`,'confirm-import');}catch(error){notify(`无法恢复：${error.message}`);}event.target.value='';
});
function bindLegacyAudit(adaptation){
  const panel=$('[data-legacy-audit-results]'),query=$('[data-legacy-audit-query]'),status=$('[data-legacy-audit-status]');let page=1,size=10;
  const labels={converted:'已转换',warning:'待核对','removed-field':'已清除字段',skipped:'已排除记录'};
  function draw(){const keys=query.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean),rows=adaptation.report.filter(r=>(!status.value||r.status===status.value)&&keys.every(k=>[r.id,r.collection,r.reason].join(' ').toLocaleLowerCase().includes(k))),result=collectionPage(rows,page,size);page=result.page;size=result.size;panel.innerHTML=result.items.map(r=>`<p><b>${esc(labels[r.status]||r.status)}</b> · ${esc(r.id||r.collection)}<br>${esc(r.reason)}</p>`).join('')||'<p class="hint">没有匹配的处理记录。</p>';panel.insertAdjacentHTML('beforeend',`<div class="pagination"><button type="button" class="btn secondary" data-legacy-audit-page="-1" ${page===1?'disabled':''}>上一页</button><span>第 ${page} / ${result.pages} 页 · 共 ${result.total} 项</span><button type="button" class="btn secondary" data-legacy-audit-page="1" ${page===result.pages?'disabled':''}>下一页</button>${pageSizeSelect('data-legacy-audit-size',size)}</div>`);}
  query.oninput=()=>{page=1;draw();};status.onchange=()=>{page=1;draw();};panel.onclick=event=>{const b=event.target.closest('[data-legacy-audit-page]');if(b&&!b.disabled){page+=Number(b.dataset.legacyAuditPage);draw();}};panel.addEventListener('change',event=>{if(event.target.matches('[data-legacy-audit-size]')){size=normalizePageSize(event.target.value);page=1;draw();}});draw();
}
const legacyInput=document.createElement('input');legacyInput.type='file';legacyInput.accept='application/json,.json';legacyInput.id='legacy-input';legacyInput.hidden=true;document.body.append(legacyInput);
legacyInput.addEventListener('change',async event=>{
  const file=event.target.files[0];if(!file)return;
  try{if(file.size>40*1024*1024)throw Error('请选择40MB以内的旧备份');const adaptation=prepareLegacyImport(JSON.parse(await file.text())),parsed=parseLegacy(adaptation.archive),c=adaptation.counts;modalContext={legacy:parsed,adaptation};const evidence=adaptation.archive.kind==='zhijin-evidence-import',preview=evidence?features.mergeArchives(legacy?.raw||{wrongQuestions:[],reviewRecords:[],_images:{}},adaptation.archive).summary:null;openModal(evidence?'历史作答 · 合并预览':'旧备份 · 匹配预检',`${evidence?`<p class="notice">预计新增 ${preview.addedQuestions} 题、已有 ${preview.retainedQuestions} 题、跳过 ${preview.skippedQuestions} 题；新增 ${preview.addedSourceAttempts} 条历史作答，新增题分类待核 ${preview.pendingClassification} 条。冲突 ${preview.conflicts.length} 条。</p><p>历史结果不算独立新题或三关通过。已有分类、错因、笔记和进度保持不变；请确认当前是自己的学习空间。</p>${button('下载合并前备份','evidence-backup')}${preview.conflicts.length?`<details><summary>查看待核冲突</summary>${preview.conflicts.map(x=>`<p>${esc(x.id)}：${esc(x.message)}</p>`).join('')}</details>`:''}`:''}<p>保留 ${c.keptQuestions} / ${c.inputQuestions} 道题、${c.keptLogs} 条日志、${c.keptImages} 张图片。</p><p>转换 ${c.convertedQuestions} 道题；排除 ${c.skippedQuestions} 道无法使用的题、${c.skippedLogs} 条无效日志；清除 ${c.removedFields} 个无法匹配的字段。</p><p class="notice">${c.warnings} 处需要核对。材料或选项待补的题仍保留，不自动判为掌握；原备份文件不变。</p><p>合并保留本机最新进度，不新增新题验收成绩。可下载匹配报告和排除原值后再确认。</p><div class="backup-actions">${button('下载匹配报告','legacy-audit')}${button('下载排除原值','legacy-excluded')}</div><details><summary>查看全部处理说明</summary><div class="filters"><input data-legacy-audit-query placeholder="搜索题目编号或处理原因" aria-label="搜索匹配报告"><select data-legacy-audit-status aria-label="处理类型"><option value="">全部处理类型</option><option value="converted">已转换</option><option value="warning">待核对</option><option value="removed-field">已清除字段</option><option value="skipped">已排除记录</option></select></div><div data-legacy-audit-results></div></details>`,button('取消','close')+button('确认合并可用数据','confirm-legacy','','primary'));bindLegacyAudit(adaptation);}catch(error){notify(`无法导入：${error.message}`);}event.target.value='';
});
$('#modal').addEventListener('click',event=>{if(event.target===$('#modal')){const r=$('#modal').getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom){clearContext();$('#modal').close();}}});
window.addEventListener('hashchange',()=>{clearContext();historyPage=1;render();window.scrollTo({top:0});});
setInterval(updateTimer,1000);

let localMode=false;
let syncLabel='正在连接云服务',sync=null,archiveConflict=null,identityConflict=false,cloudSession=null;
function persistRemote(remote){
  const next=remote?migrateState(remote):migrateState({version:1,profile:{...DEFAULT_PROFILE},records:[],completed:{},verified:{},exam:'hainan'});
  const errors=validateBackup(next);if(errors.length)throw Error(`服务端数据校验失败：${errors[0]}`);
  state=next;storageBlocked=false;identityConflict=false;
  // 远端数据同样写分片，避免下次打开时旧分片覆盖刚同步下来的状态。
  if(!persistState(false))storageError='服务端数据已读取，本机缓存未能保存。';
  render();
}
function handleSyncError(error){if(error.code==='conflict'){archiveConflict=error;updateSyncStatus({message:error.message,conflict:error.conflict});}notify(error.message);}
async function synchronizeAll(){
  await sync.pull();if(sync.getStatus().conflict)return;
  try{const remote=await loadArchive();if(remote.archive){legacy=parseLegacy(remote.archive);await saveArchiveExternalized(legacy);}}
  catch(error){if(error.code==='pending'&&legacy){await pushArchive(legacy.raw);notify('旧复盘资料已同步。');}else{handleSyncError(error);return;}}
  if(['review','practice','causes','today'].includes(activeRoute()))render();
}
function updateSyncStatus(status){
  syncLabel=status.message;
  let el=$('#sync-indicator');if(!el){el=document.createElement('button');el.id='sync-indicator';el.className='btn ghost small';$('.app-footer').append(el);}
  el.textContent=syncLabel;el.dataset.action=status.conflict||archiveConflict?'sync-conflict':'sync';
  if($('#sync-status'))$('#sync-status').textContent=syncLabel;
}
function openCloudLogin(){
  openModal('登录云端账号',`<div class="card-body"><p>登录后学习记录、复盘与旧题资料会保存到这个账号的云空间；未登录时仍可本机暂存。</p><div class="backup-actions">${button('使用 WorkBuddy 登录','cloud-workbuddy','','primary')}${button('微信登录','cloud-wechat')}</div><hr><h3>手机号验证码</h3><label class="field"><span>手机号</span><input id="cloud-phone" inputmode="numeric" autocomplete="tel" maxlength="11" placeholder="11 位手机号"></label><label class="field"><span>验证码</span><input id="cloud-code" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="短信验证码"></label><div class="backup-actions">${button('获取验证码','cloud-phone-send')}${button('登录 / 注册','cloud-phone-verify','','primary')}</div><p class="hint">验证码由云服务中心发送；手机号只用于本次登录，不写入学习数据。</p></div>`);
}
/** 409 冲突：按六类生成字段级差异清单，逐条选择本机/云端/合并。 */
async function openSyncConflict(){
  const message=archiveConflict?.message||sync?.getStatus().message||'同步存在另一份更新';
  let detail=null,diffs=[];
  try{detail=await sync.getConflictDetail();diffs=detail.remote?fieldDiff(detail.local,detail.remote):[];}
  catch(error){diffs=[];notify(`读取云端差异失败：${error.message}`);}
  const rows=diffs.map(d=>`<tr><td>${esc(d.label)}</td><td>${d.localCount}</td><td>${d.remoteCount}</td><td>${d.added.length} / ${d.removed.length} / ${d.changed.length}</td><td><label class="screen-reader-only" for="conflict-${d.field}">${esc(d.label)}保留方式</label><select id="conflict-${d.field}" data-conflict-field="${d.field}"><option value="merge">合并（推荐）</option><option value="local">保留本机</option><option value="remote">保留云端</option></select></td></tr>`).join('');
  const items=diffs.flatMap(d=>d.changed.map(key=>`<label class="checklist"><span>${esc(d.label)} · ${esc(key)}</span><select data-conflict-item="${esc(d.field)}:${esc(key)}" aria-label="${esc(d.label)} ${esc(key)} 保留侧"><option value="local">本机</option><option value="remote">云端</option></select></label>`)).join('');
  openModal('同步冲突 · 逐条合并',`<p>${esc(message)}</p><p class="hint">六类差异逐条选择；合并不会覆盖另一份数据，生成新版本后旧版本仍可在历史中找回。</p><div class="table-wrap"><table><thead><tr><th>内容</th><th>本机</th><th>云端</th><th>新增/删除/变更</th><th>保留方式</th></tr></thead><tbody>${rows||`<tr><td colspan="5">${detail?'六类内容当前没有差异':'无法读取云端版本，请先导出本机备份再加载云端版本。'}</td></tr>`}</tbody></table></div><details><summary>同名条目逐条选择（合并时生效）</summary>${items||'<p class="hint">没有同名但内容不同的条目。</p>'}</details><div class="backup-actions">${button('导出本机完整备份','backup')}${button('加载云端版本','sync-use-remote')}${button('合并为新快照','sync-merge','','primary')}</div>`);
}
async function afterCloudLogin(){
  $('#modal').close();
  await ensureCloudBundle();
  cloudSession=currentSession();
  markCloudLogin(Boolean(cloudSession));
  setCloudTransport(cloudTransport);
  setCloudActive(true);
  render();
  updateSyncStatus({message:'已连接云服务'});
  await startSyncPipeline('云服务');
  notify('已登录，正在同步云端学习数据。');
}
const features=createStudyFeatures({portableArchive,state:()=>state,legacy:()=>legacy,syncStatus:()=>syncLabel,saveState:save,saveArchive:async raw=>{const parsed=parseLegacy(raw);legacy=parsed;await saveArchiveExternalized(parsed);try{await pushArchive(legacy.raw);}catch(error){handleSyncError(error);}},render,openRecord,openReview,imageMarkup,esc,button,field,select,area,check,options,empty,header,openModal,notify,uuid,pushContext,back,clearContext,closeModal});
featuresRef=features;
render();
fetch('./data/history.json').then(r=>{if(!r.ok)throw Error();return r.json();}).then(data=>{history=data;if(activeRoute()==='history')render();}).catch(()=>{historyError=true;if(activeRoute()==='history')render();});
loadLegacy().then(async data=>{
  legacy=data;
  if(legacy?.images){const blobs=await readImageBlobs(Object.values(legacy.images).filter(value=>typeof value==='string'&&value.startsWith('img-'))).catch(()=>({}));legacy.images={...legacy.images,...blobs};}
  await migrateLegacyImages();
}).catch(error=>{legacyError=error.message;}).finally(()=>{legacyLoading=false;if(['review','practice','causes','today'].includes(activeRoute()))render();});
let authBoot={session:null,error:null};
if(cloudLoginMarked()){
  try{
    await ensureCloudBundle();
    authBoot=await restoreCloudAuth();
    cloudSession=authBoot.session;
    if(cloudSession)setCloudTransport(cloudTransport);else markCloudLogin(false);
  }catch(error){authBoot={session:null,error};markCloudLogin(false);}
}
setCloudActive(Boolean(cloudSession));
localMode=!cloudSession&&await localImageService();
if(localMode)$('#storage-mode-label').textContent='本机私人档案 · 原图持久保存';
render();
sync=createSync({getState:()=>state,onRemoteState:persistRemote,onStatus:updateSyncStatus,onConflict:detail=>{if(detail.kind==='identity'){identityConflict=true;render();}notify('同步存在另一份更新，请查看页面底部同步状态。');}});
if(authBoot.error)notify(`云端登录状态未恢复：${authBoot.error.message}`);
const startSyncPipeline=async label=>{if(storageBlocked)return;try{await sync.start();if(sync.getStatus().conflict)return;const remote=await loadArchive();if(remote.archive){legacy=parseLegacy(remote.archive);await saveArchiveExternalized(legacy);if(['review','practice','causes','today'].includes(activeRoute()))render();}}catch(error){notify(`${label}暂不可用，本机数据保留：${error.message}`);}};
if(cloudSession){startSyncPipeline('云服务');}
else{syncLabel='正在连接服务端';startSyncPipeline('服务端');}
window.addEventListener('online',()=>synchronizeAll().catch(handleSyncError));
window.addEventListener('focus',()=>{if(!$('#modal').open)synchronizeAll().catch(handleSyncError);});

async function openHistoryRecovery() {
  openModal('历史版本恢复', `<p>分别查看学习记录与原题资料最近20个被替换的版本。仅记录本功能启用后的更新；频繁同步会推进版本，不按天保留。其他类别不会随本次恢复回退。</p><label class="field"><span>选择资料类别</span><select id="recovery-kind"><option value="state">学习记录 · 计划 · 草稿</option><option value="legacy">原题 · 图片 · 复盘笔记</option></select></label><div id="recovery-list" role="status"></div><div id="recovery-preview"></div>`);
  const kindInput=$('#recovery-kind'), list=$('#recovery-list'), preview=$('#recovery-preview');
  const showList=async()=>{
    const kind=kindInput.value;preview.innerHTML='';list.textContent='正在读取历史版本…';
    try {
      const rows=await readHistory(kind);if(kindInput.value!==kind||!list.isConnected)return;
      const saved=historyStatus(),currentRevision=kind==='state'?saved.revision:saved.archiveRevision;
      list.innerHTML=rows.length?`<ol class="history-timeline" role="list">${rows.map(row=>`<li><time datetime="${esc(row.capturedAt)}">${esc(new Date(row.capturedAt).toLocaleString())}</time><div class="history-timeline-actions"><button type="button" class="btn secondary small" data-recovery-version="${row.revision}" aria-label="查看版本 ${row.revision}">版本 ${row.revision}</button>${row.revision===currentRevision?'<span class="pill muted">当前有效版本</span>':`<button type="button" class="btn ghost small danger" data-recovery-delete="${row.revision}" aria-label="删除版本 ${row.revision}">删除此版</button>`}</div></li>`).join('')}</ol>`:'<p class="empty-state">还没有可恢复的历史版本。首次同步仅建立当前版本，再次保存后开始留存。</p>';
    } catch(error){list.textContent=error.message;}
  };
  kindInput.onchange=showList;
  list.onclick=async event=>{
    const remove=event.target.closest('[data-recovery-delete]');
    if(remove){
      const kinds=kindInput.value,revision=Number(remove.dataset.recoveryDelete);
      modalContext.revisionDelete={kind:kinds,revision,refresh:()=>openHistoryRecovery()};
      showConfirm('删除历史版本？',`将删除版本 ${revision} 及其快照；当前有效版本不可删除，删除后无法恢复该版本。`,'confirm-revision-delete');
      return;
    }
    const button=event.target.closest('[data-recovery-version]');if(!button)return;
    const kind=kindInput.value, revision=Number(button.dataset.recoveryVersion), saved=historyStatus();
    preview.textContent='正在预览…';
    try {
      const snapshot=await readHistory(kind,revision);if(kindInput.value!==kind||!preview.isConnected)return;
      const field=kind==='state'?'state':'archive', next=snapshot[field], current=kind==='state'?state:legacy?.raw;
      const expectedRevision=kind==='state'?saved.revision:saved.archiveRevision;
      const diffs=fieldDiff(current||{},next||{});
      const count=value=>value&&typeof value==='object'?Object.keys(value).length:0;
      preview.innerHTML=`<section class="card"><div class="card-body"><h3>版本 ${revision} · 恢复预览</h3><p>数量为当前与选中版本的对比；差异列显示选中版本相对本机的新增／删除／变更条数。恢复会替换所选类别，不合并；关联到另一类别的记录也请核对。</p><table><thead><tr><th>内容</th><th>本机当前</th><th>选中版本</th><th>新增</th><th>删除</th><th>变更</th></tr></thead><tbody>${kind==='state'?`<tr><td>学习名称</td><td>${esc(current?.profile?.name)}</td><td>${esc(next?.profile?.name)}</td><td>—</td><td>—</td><td>—</td></tr>`:''}${diffs.map(d=>`<tr><td>${esc(d.label)}</td><td>${d.localCount}</td><td>${d.remoteCount}</td><td>${d.added.length}</td><td>${d.removed.length}</td><td>${d.changed.length}</td></tr>`).join('')}</tbody></table><div class="backup-actions"><button class="btn secondary" data-history-download>下载选中版本</button><button class="btn secondary" data-history-backup>下载恢复前完整副本</button></div><label class="checklist"><input type="checkbox" data-history-confirm><span>我已保存恢复前副本、核对版本，并确认替换这一类资料</span></label><button class="btn primary" data-history-restore disabled>确认恢复</button><p role="status" data-history-message>先下载恢复前副本，再确认恢复。服务端也会保留被替换版本。</p></div></section>`;
      let backedUp=false;
      const confirm=preview.querySelector('[data-history-confirm]'),restore=preview.querySelector('[data-history-restore]'),message=preview.querySelector('[data-history-message]');
      const update=()=>{restore.disabled=!(backedUp&&confirm.checked);};
      preview.querySelector('[data-history-download]').onclick=async()=>{try{download(kind==='legacy'?await portableArchive(next):next,`知进历史_${kind}_版本${revision}.json`);}catch(error){message.textContent=error.message;}};
      preview.querySelector('[data-history-backup]').onclick=async()=>{try{download({kind:'zhijin-complete',version:1,state,legacyArchive:await portableArchive()},`知进恢复前完整副本_${Date.now()}.json`);backedUp=true;update();}catch(error){message.textContent=error.message;}};confirm.onchange=update;
      restore.onclick=async()=>{
        restore.disabled=true;kindInput.disabled=true;message.textContent='正在恢复，请稍候…';
        try {
          if(historyStatus().dirty||historyStatus().archiveDirty)throw Error('本机还有未上传改动，请先同步，再重新预览和备份');
          if(kind==='state')await sync.restoreHistory(revision,expectedRevision);
          else { const remote=await restoreArchiveHistory(revision,expectedRevision);legacy=parseLegacy(remote.archive);await saveArchiveExternalized(legacy); }
          render();message.textContent='已恢复。恢复前的版本仍可在历史列表中找回。';confirm.disabled=true;
        } catch(error){message.textContent=error.message+'；请关闭后重新预览。';}
        finally {kindInput.disabled=false;}
      };
    } catch(error){preview.textContent=error.message;}
  };
  await showList();
}
