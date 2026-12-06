import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import { createServer } from '../server.mjs';
import { LocalStore } from '../backend/local-store.mjs';
import { DEFAULT_PROFILE, migrateState } from '../dist/engine.mjs';
const dir=await mkdtemp('/tmp/zhijin492-'),out=fileURLToPath(new URL('../test-results/recovery492/',import.meta.url));await mkdir(out,{recursive:true});
const store=new LocalStore(dir),base=migrateState({version:1,profile:structuredClone(DEFAULT_PROFILE),records:[],completed:{},verified:{},exam:'hainan'});
base.profile.name='恢复前的正确名字';await store.put('local-user','state',0,base);await store.put('local-user','state',1,{...base,profile:{...base.profile,name:'误改后的名字'}});
const archive={wrongQuestions:[{id:'q1',stem:'验收原题',module:'判断推理',point:'类比推理',options:['甲','乙','丙','丁'],correctAnswer:'A',notes:['原始笔记']}],reviewRecords:[],_images:{}};
await store.put('local-user','legacy',0,archive);await store.put('local-user','legacy',1,{...archive,wrongQuestions:[]});
const server=createServer({dataDirectory:dir});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch({headless:true,executablePath:browserExecutable()}),context=await browser.newContext({viewport:{width:1194,height:834},acceptDownloads:true}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
const step=async(name,fn)=>{await fn();console.log('PASS '+name);};
try {
 await page.goto(url+'/#plan');await page.waitForFunction(()=>JSON.parse(localStorage.getItem('zhijin.sync.v1')||'{}').archiveRevision===2);
 await step('iPad历史预览只读，先备份确认，再恢复和撤回',async()=>{
  await page.locator('[data-action=history-recovery]').click();await page.locator('[data-recovery-version="1"]').click();assert.equal(await page.locator('[data-history-restore]').isDisabled(),true);
  assert.equal((await store.get('local-user','state')).revision,2);await page.screenshot({path:out+'ipad-history-preview.png'});
  const downloaded=page.waitForEvent('download');await page.locator('[data-history-backup]').click();const backup=JSON.parse(await readFile(await (await downloaded).path(),'utf8'));assert.equal(backup.state.profile.name,'误改后的名字');
  await page.locator('[data-history-confirm]').check();await page.locator('[data-history-restore]').click();await page.locator('[data-history-message]').filter({hasText:'已恢复。'}).waitFor();assert.equal((await store.get('local-user','state')).state.profile.name,'恢复前的正确名字');
  await page.locator('[data-action=close]').first().click();await page.locator('[data-action=history-recovery]').click();await page.locator('[data-recovery-version="2"]').click();await page.locator('[data-history-backup]').click();await page.locator('[data-history-confirm]').check();await page.locator('[data-history-restore]').click();await page.locator('[data-history-message]').filter({hasText:'已恢复。'}).waitFor();assert.equal((await store.get('local-user','state')).state.profile.name,'误改后的名字');
 });
 await step('原题恢复保留笔记，手机历史页无横向溢出',async()=>{
  await page.locator('#recovery-kind').selectOption('legacy');await page.locator('[data-recovery-version="1"]').click();await page.setViewportSize({width:390,height:844});await page.screenshot({path:out+'phone-history-preview.png'});assert.equal(await page.locator('#modal .modal-body').evaluate(e=>e.scrollWidth>e.clientWidth+1),false);
  await page.locator('[data-history-backup]').click();await page.locator('[data-history-confirm]').check();await page.locator('[data-history-restore]').click();await page.locator('[data-history-message]').filter({hasText:'已恢复。'}).waitFor();assert.equal((await store.get('local-user','legacy')).archive.wrongQuestions[0].notes[0],'原始笔记');
  await page.locator('[data-action=close]').first().click();
 });
 await step('首次离线PDF失败后，重载仍保留原文件字节并可下载',async()=>{
  await page.setViewportSize({width:1194,height:834});await page.goto(url+'/#review');
  await page.evaluate(async()=>{window.captureModule=await import('/question-capture.mjs');});
  await page.locator('[data-action="study:tools-menu"]').click();await page.locator('[data-action="study:question-batch"]').click();
  const bytes=Buffer.from('%PDF-1.4\nISOLATED OFFLINE TEST ORIGINAL\n%%EOF');
  await page.locator('[name=autoPrepare]').uncheck();await page.locator('#capture-import-source [name=files]').setInputFiles({name:'待导入测试.pdf',mimeType:'application/pdf',buffer:bytes});
  await context.setOffline(true);await page.locator('#capture-import-source [type=submit]').click();await page.locator('#capture-import-source .form-error').filter({hasText:'离线'}).waitFor();
  const staged=await page.evaluate(async()=>{const s=await import('/import-staging.mjs');const b=await s.pendingImport();return {name:b.files[0].name,text:await b.files[0].text()};});assert.equal(staged.text,bytes.toString());
  await page.screenshot({path:out+'offline-original-retained.png'});await context.setOffline(false);await page.reload();await page.locator('[data-action="study:tools-menu"]').click();await page.locator('[data-action="study:question-batch"]').click();await page.locator('[data-resume-import]').click();await page.getByText('待导入测试.pdf',{exact:false}).first().waitFor();
  const downloaded=page.waitForEvent('download');await page.locator('[data-file-download="0"]').click();assert.deepEqual(await readFile(await (await downloaded).path()),bytes);
 });
 await step('联网重试入口、粘贴补题和暂存账户隔离',async()=>{
  // Mock only the PDF engine: exercise retry routing; this is not an OCR accuracy claim.
  await page.evaluate(()=>{globalThis.pdfjsLib={GlobalWorkerOptions:{},getDocument(){throw Error('验收模拟：已进入PDF解析');}};});
  await page.locator('#capture-import-source [type=submit]').click();await page.locator('.form-error').filter({hasText:'已进入PDF解析'}).waitFor();
  await page.locator('[data-file-remove="0"]').click();await page.locator('#capture-import-source [name=text]').fill('1. 医生：听诊器\nA. 木匠：锯子\nB. 医院：医生\nC. 教师：学校\nD. 水果：苹果\n正确答案：A');
  await page.locator('#capture-import-source [type=submit]').click();await page.locator('#capture-import-preview').waitFor();
  const isolation=await page.evaluate(async()=>{const m=await import('/import-staging.mjs'),key='zhijin.sync.v1',old=localStorage.getItem(key);localStorage.setItem(key,JSON.stringify({userId:'other-test-user'}));const other=await m.pendingImport();localStorage.setItem(key,old);const own=await m.pendingImport();return {other,ownText:own.text};});assert.equal(isolation.other,null);assert.match(isolation.ownText,/医生/);
 });
 await step('空提交和超量批次不覆盖上次副本，主动清除不动学习记录',async()=>{
  const before=(await store.get('local-user','legacy')).archive;
  const result=await page.evaluate(async()=>{
    const m=await import('/import-staging.mjs'),before=await m.pendingImport();let empty='',large='';
    try{await m.stageImport([]);}catch(error){empty=error.message;}
    try{await m.stageImport([{size:61*1024*1024}]);}catch(error){large=error.message;}
    const after=await m.pendingImport();await m.clearPendingImport();return {empty,large,preserved:before.text===after.text,cleared:await m.pendingImport()};
  });assert.match(result.empty,/保持不变/);assert.match(result.large,/60MB/);assert.equal(result.preserved,true);assert.equal(result.cleared,null);assert.deepEqual((await store.get('local-user','legacy')).archive,before);
 });
 await step('OCR组件下载失败保留原图并允许人工补题，不生成虚假文字',async()=>{
  await page.route('**/tesseract.min.js',route=>route.abort());
  const result=await page.evaluate(async()=>{
    const canvas=document.createElement('canvas');canvas.width=20;canvas.height=20;const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,20,20);
    const original=canvas.toDataURL('image/png'),blob=await (await fetch(original)).blob();
    const {readQuestionFiles}=await import('/question-files.mjs');const batch=await readQuestionFiles([new File([blob],'下载失败原图.png',{type:'image/png'})]);
    return {original,images:Object.values(batch.images),stem:batch.candidates[0]?.stem,confirmed:batch.candidates[0]?.contentConfirmed,warnings:batch.warnings};
  });
  assert.ok(result.images.includes(result.original));assert.equal(result.stem,'');assert.equal(result.confirmed,false);assert.match(result.warnings.join(' '),/组件下载失败/);
 });
 assert.deepEqual(errors,[]);console.log('Evidence: '+out);
}finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
