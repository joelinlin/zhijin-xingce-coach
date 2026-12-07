import assert from 'node:assert/strict';
import {readFile,mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {chromium,browserExecutable} from './browser-runtime.mjs';
import {createServer} from '../server.mjs';
import {LocalStore} from '../backend/local-store.mjs';
import {reviewQueueTags} from '../web/repetition.mjs';
const manifest=JSON.parse(await readFile(process.env.ZHIJIN_VERIFIED_MANIFEST,'utf8'));
const out=path.resolve(process.env.ZHIJIN_FLOW_OUTPUT||'test-results/private-real-flow');await mkdir(out,{recursive:true});
const dir=await mkdtemp('/tmp/zhijin-real-flow-'),store=new LocalStore(dir),server=createServer({dataDirectory:dir});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,executablePath:browserExecutable()}),page=await browser.newPage({viewport:{width:1194,height:834},acceptDownloads:true,reducedMotion:'reduce'});page.setDefaultTimeout(60000);
const errors=[],evidence=[];page.on('pageerror',e=>errors.push(e.message));page.on('response',async r=>{if(r.url().includes('/api/')&&!r.ok())console.log('HTTP',r.status(),r.url(),await r.text().catch(()=>'(navigation)'));});const archive=async()=>(await store.get('local-user','legacy')).archive;
const action=(kind,id)=>page.locator(`[data-action="study:${kind}"][data-id="${id}"]`),redo=key=>page.locator(`[data-redo="${key}"]`);
async function field(name){const el=page.locator(`[name="${name}"]`);for(const d of await el.locator('xpath=ancestor::details').all())if(await d.getAttribute('open')===null)await d.locator(':scope > summary').click();return el;}
async function check(name){await(await field(name)).check();}
async function waitSaved(n,kind='reviewRecords'){for(let i=0;i<100;i++){if((await archive())[kind]?.length===n)return;await page.waitForTimeout(100);}throw Error('未保存 '+kind+' '+n);}
async function submitAnswer(letter,mode='independent'){
 if(letter)await page.locator(`[data-redo=answer][data-answer="${letter}"]`).click();
 await page.locator('[name=mode]').selectOption(mode);await page.locator('[name=reason]').fill('隔离功能验收：按原页核对所求对象、关系与条件，记录本次独立演算。');await redo('commit').click();
}
try{
 await page.goto(url+'/#review',{waitUntil:'networkidle'});await page.locator('[data-action="study:tools-menu"]').click();await page.locator('[data-action="study:question-batch"]').click();await page.locator('[name=files]').setInputFiles(manifest.input);await page.locator('#capture-import-preview').waitFor();await page.locator('[name=confirmed]').check();await page.locator('#capture-import-preview [type=submit]').click();await page.getByRole('heading',{name:'导入完成',exact:true}).waitFor();await page.reload({waitUntil:'networkidle'});await page.goto(url+'/#practice',{waitUntil:'networkidle'});await page.locator('[name=queue-mode]').selectOption('all');
 let reviews=0;
 for(const sample of manifest.samples){
  const {id,label}=sample;await action('edit-question',id).click();await page.locator('#question-capture-form').waitFor();
  await(await field('module')).selectOption(sample.module);await(await field('point')).selectOption(sample.point);
  if(sample.stem)await(await field('stem')).fill(sample.stem);
  await(await field('materialRequired')).selectOption(sample.materialRequired?'需要材料':'不需要，题干已完整');
  if(!sample.materialRequired)await(await field('material')).fill('');
  if(sample.crops){
   await page.locator('[data-capture=crop]').click();await page.locator('.crop-editor').waitFor();
   for(const crop of sample.crops){
    await page.locator('[data-crop-target]').selectOption(crop.target);await page.locator('[data-crop-source]').selectOption(String(crop.source));
    await page.waitForTimeout(120);for(const [key,value] of Object.entries(crop.rect)){await page.locator(`[data-crop-number=${key}]`).fill(String(value));await page.locator(`[data-crop-number=${key}]`).blur();}
    await page.locator('[data-crop-apply]').click();await page.locator('[data-crop-error]').filter({hasText:'裁剪已加入'}).waitFor();
   }
   // 已人工核对文字选项，删除旧分图的题面引用，原图仍在档案中。
   const old=sample.original;for(const imageId of [old.stemImageId,...Object.values(old.optionImageIds||{})].filter(Boolean)){const b=page.locator(`[data-capture=detach-image][data-image-id="${imageId}"]`);if(await b.count())await b.click();}
   await page.locator('[data-crop-close]').click();await(await field('material')).fill('');
  }
  await check('materialVerified');await check('imageAnswerSafe');await check('contentConfirmed');await check('classificationConfirmed');
  await check('coverage:stem');if(!sample.crops)await check('coverage:options');
  await (await page.locator('[data-capture-images]').isVisible()?page.locator('[data-capture-images]'):page.locator('#question-capture-form')).screenshot({path:out+'/'+label+'-verified-images.png'});
  // 来自单独逐页人工核验清单，不对整批760条作批量确认。
  for(const checkbox of await page.locator('[data-region-review]').all())await checkbox.check();
  await page.locator('#question-capture-form [type=submit]').click();await page.waitForFunction(()=>!document.querySelector('#modal').open);
  const confirmed=(await archive()).wrongQuestions.find(q=>q.id===id);assert.notEqual(confirmed.regionReviewRequired,true);assert.equal(confirmed.classificationConfirmed,true);assert.equal(confirmed.point,sample.point);assert.ok(confirmed.topicId);assert.deepEqual(confirmed.sourceAttempts,sample.original.sourceAttempts);assert.deepEqual(confirmed.notes,sample.original.notes);
  await page.reload({waitUntil:'networkidle'});await page.locator('[name=queue-mode]').selectOption('all');await action('original',id).click();await page.locator('.rw-workbench').waitFor();assert.equal(await page.locator('[name=cause]').count(),0);assert.equal(await page.locator('.rw-old-notes').count(),0);for(const section of ['material','stem','options'])assert.equal(await page.locator(`[data-rw-section=${section}]`).count(),1);
  assert.ok(await page.locator('canvas').count());await page.waitForTimeout(300);await page.screenshot({path:out+'/'+label+'-independent.png'});
  await submitAnswer(sample.answer);await check('canExplain');await redo('save').click();await waitSaved(++reviews);const after=(await archive()).wrongQuestions.find(q=>q.id===id);assert.ok(after.topicId,`${label}: 保存后考点ID不能为空`);assert.equal(after.point,sample.point,`${label}: 保存不能擅自改变已确认考点`);assert.equal(after.originalModule,sample.original.originalModule);assert.equal(after.stage,2);assert.notEqual(after.status,'已掌握');assert.deepEqual(after.sourceAttempts,sample.original.sourceAttempts);
  await action('rescreen',id).click();await submitAnswer(sample.answer==='A'?'B':'A');
  await page.locator('[name=cause]').selectOption({index:1});await page.locator('[name=calcCause]').selectOption({index:1});await page.locator('[name=fault]').fill(sample.fault);await page.locator('[name=nextAction]').fill(sample.action);
  const cause=await page.locator('[name=cause]').inputValue(),detail=await page.locator('[name=calcCause]').inputValue(),rescreenCount=(await archive()).rescreenRecords?.length||0;
  await page.screenshot({path:out+'/'+label+'-attribution.png'});await redo('save').click();await waitSaved(rescreenCount+1,'rescreenRecords');
  const reset=(await archive()).wrongQuestions.find(q=>q.id===id);assert.equal(reset.stage,0);assert.equal(reset.cause,cause);assert.equal(reset.calcCause,detail);assert.equal(reset.workbenchReview.fields.nextAction,sample.action);assert.ok(reset.topicId);assert.equal((await archive()).rescreenRecords.at(-1).review.topicId,reset.topicId);
  await action('original',id).click();await submitAnswer(sample.answer);await check('canExplain');await redo('save').click();await waitSaved(++reviews);
  await page.locator('[name=queue-mode]').selectOption('rescreen');await page.locator('[name=queue-module]').selectOption(sample.module);await page.locator('[name=queue-point]').selectOption(reviewQueueTags(reset).point);await page.locator('[name=queue-cause]').selectOption(cause);await page.locator('[name=queue-detail]').selectOption(detail);assert.equal(await action('rescreen',id).count(),1);await page.screenshot({path:out+'/'+label+'-cause-filter.png'});
  await page.locator('[name=queue-mode]').selectOption('all');await page.locator('[name=queue-module]').selectOption('all');
  evidence.push({label,id,module:after.module,point:after.point,topicId:after.topicId,stage:after.stage,sourcePreserved:true});console.log('PASS verified original',label);
 }
 const targets=manifest.rescreenAll?manifest.samples:[manifest.samples.find(s=>s.id===manifest.rescreenSampleId)||manifest.samples.find(s=>s.module==='资料分析')||manifest.samples[0]];
 for(const chosen of targets){const id=chosen.id;
 await page.locator('[name=queue-module]').selectOption('all');
 await page.locator('[name=queue-mode]').selectOption('rescreen');await page.locator('[name=queue-module]').selectOption(chosen.module);await page.locator('[name=queue-point]').selectOption(reviewQueueTags((await archive()).wrongQuestions.find(q=>q.id===chosen.id)).point);
 let count=(await archive()).rescreenRecords.length;
 for(const [mode,letter,result] of [['independent',chosen.answer,'pass'],['independent',chosen.answer==='A'?'B':'A','reset'],['guess',chosen.answer,'reset'],['remembered',chosen.answer,'reset'],['unfinished',null,'unverified']]){
  if(!await action('rescreen',id).count()){
   await page.locator('[name=queue-mode]').selectOption('all');await action('original',id).click();await submitAnswer(chosen.answer);await check('canExplain');await redo('save').click();await waitSaved(++reviews);await page.locator('[name=queue-mode]').selectOption('rescreen');
  }
  const before=(await archive()).wrongQuestions.find(q=>q.id===id);await action('rescreen',id).click();await submitAnswer(letter,mode);
  if(result==='pass')await check('canExplain');
  if(mode==='independent'&&result==='reset'){
   await page.locator('[name=cause]').selectOption({index:1});await page.locator('[name=calcCause]').selectOption({index:1});await page.locator('[name=fault]').fill(chosen.fault);await page.locator('[name=nextAction]').fill(chosen.action);
  }
  await page.screenshot({path:out+'/'+chosen.label+'-rescreen-'+mode+'-'+result+'.png'});await redo('save').click();await waitSaved(++count,'rescreenRecords');const a=await archive(),q=a.wrongQuestions.find(q=>q.id===id),r=a.rescreenRecords.at(-1);
  assert.equal(r.result,result==='pass'?'passed':result);assert.equal(q.stage,result==='reset'?0:before.stage);assert.equal(a.reviewRecords.length,reviews);assert.deepEqual(q.sourceAttempts,chosen.original.sourceAttempts);if(result==='reset')assert.equal(q.status,'待复盘');else assert.equal(q.nextReview,before.nextReview);
  await page.reload({waitUntil:'networkidle'});assert.deepEqual((await archive()).rescreenRecords.at(-1),r);await page.locator('[name=queue-mode]').selectOption('rescreen');evidence.push({label:chosen.label,mode,result,stage:q.stage,reviewId:r.id});
 }
 }
 for(const viewport of [{width:1440,height:900},{width:1194,height:834},{width:390,height:844}]){await page.setViewportSize(viewport);await page.goto(url+'/#practice',{waitUntil:'networkidle'});await page.evaluate(()=>scrollTo(0,0));const overflow=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,nodes:[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>innerWidth+1).map(e=>({tag:e.tagName,cls:e.className,width:e.getBoundingClientRect().width,text:e.textContent.slice(0,100)})).slice(0,15)}));assert.ok(overflow.scroll<=overflow.width+1,JSON.stringify(overflow));await page.screenshot({path:out+'/layout-'+viewport.width+'.png'});}
 const syncEvidence={meta:await page.evaluate(()=>JSON.parse(localStorage.getItem('zhijin.sync.v1'))),local:await page.evaluate(()=>JSON.parse(localStorage.getItem('zhijin.study.v1'))),remote:await store.get('local-user','state'),label:await page.locator('#sync-indicator').innerText()};await writeFile(out+'/sync-evidence.json',JSON.stringify(syncEvidence,null,2));assert.doesNotMatch(syncEvidence.label,/冲突|其他设备/);assert.deepEqual(syncEvidence.local,syncEvidence.remote.state);
 assert.deepEqual(errors,[]);await writeFile(out+'/result.json',JSON.stringify({scope:'真实题人工核对后的隔离功能验收；所有模拟答题均不写个人库，不作为学习成绩',evidence,errors},null,2));
}catch(error){await page.screenshot({path:out+'/failure.png'});await writeFile(out+'/failure.txt',await page.locator('body').innerText());throw error;}
finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
