import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium } from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import { createServer } from '../server.mjs';
import { LocalStore } from '../backend/local-store.mjs';
import { DEFAULT_PROFILE, migrateState } from '../dist/engine.mjs';
import { REVIEW_GUIDES } from '../dist/review-guides.mjs';
const directory=await mkdtemp('/tmp/zhijin-teaching-data-'),artifacts=await mkdtemp('/tmp/zhijin-teaching-results-');
const store=new LocalStore(directory);
await store.put('local-user','state',0,migrateState({version:1,profile:structuredClone(DEFAULT_PROFILE),records:[],completed:{},verified:{},exam:'hainan'}));
const q={id:'teaching-analogy',module:'判断推理',point:'类比推理',stem:'验收构造题：医生：听诊器，与下面哪一组关系相似？',options:['木匠：锯子','医院：医生','教师：学校','水果：苹果'],correctAnswer:'A',materialRequired:false,myAnswer:'B',stage:1,status:'待复盘',paper:'功能验收构造题'};
await store.put('local-user','legacy',0,{wrongQuestions:[q],reviewRecords:[],rescreenRecords:[],_images:{}});
const server=createServer({dataDirectory:directory});await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,executablePath:existsSync(chromium.executablePath())?chromium.executablePath():'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const context=await browser.newContext({viewport:{width:1194,height:834},hasTouch:true,reducedMotion:'reduce'}),page=await context.newPage();page.setDefaultTimeout(12000);
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const redo=a=>page.locator(`[data-redo="${a}"]`);
async function step(name,run){await run();console.log(`PASS ${name}`);}
async function until(check){for(let i=0;i<100;i++){if(await check())return;await new Promise(r=>setTimeout(r,100));}throw Error('Expected data not persisted');}
const open=async()=>{await page.locator('[data-action="study:original"][data-id="teaching-analogy"]').click();await page.locator('.rw-workbench').waitFor();};
try{
 await page.goto(`${url}/#practice`,{waitUntil:'networkidle'});await page.locator('[name="queue-mode"]').selectOption('all');await open();
 await step('no teaching answers or traps appear before independent submission',async()=>{
  assert.equal(await page.locator('.rw-module-steps').count(),0);assert.equal(await page.locator('.rw-method-explorer').count(),0);
  await page.locator('[data-redo="answer"][data-answer="B"]').click();await page.locator('[name="mode"]').selectOption('independent');await page.locator('[name="reason"]').fill('我误把主体与所属机构当作相同关系。');await redo('commit').click();
  await page.locator('[data-guide="analogy"]').waitFor();assert.equal(await page.locator('.rw-step-list > li').count(),4);
  assert.match(await page.locator('.rw-guide-standard').innerText(),/一级关系.*二级辨析/s);assert.ok(await page.locator('[name="step_relation2"]').isVisible());
 });
 await step('subtype switching restores evidence and does not reuse argument requirements for translation',async()=>{
  await page.locator('[name="step_sentence"]').fill('医生使用听诊器开展工作。');
  await page.locator('[data-redo="topic"][data-topic="翻译推理与集合"]').click();await page.locator('[data-guide="translate"]').waitFor();
  assert.match(await page.locator('.rw-step-list').innerText(),/逆否关系/);assert.equal(await page.locator('[name="step_claim"]').count(),0);
  await page.locator('[data-redo="topic"][data-topic="类比推理"]').click();assert.equal(await page.locator('[name="step_sentence"]').inputValue(),'医生使用听诊器开展工作。');
  await page.locator('[name="step_relation2"]').fill('对应关系中，题干为职业使用工具，不是机构包含人员。');
  await page.locator('[data-guide="analogy"]').scrollIntoViewIfNeeded();await page.screenshot({path:`${artifacts}/ipad-review.png`});
  await redo('pause').first().click();await open();assert.match(await page.locator('[name="step_relation2"]').inputValue(),/职业使用工具/);
 });
 await step('inline method handbook filters, opens steps and carries a method into the review',async()=>{
  await page.locator('.rw-method-compare > summary').click();await redo('methods-inline').click();
  const explorer=page.locator('.rw-method-explorer');assert.equal(await explorer.locator('[data-method-entry]:visible').count(),9);
  await explorer.locator('[data-rw-method-search]').fill('二级辨析');assert.equal(await explorer.locator('[data-method-entry]:visible').count(),1);
  await explorer.locator('[data-guide-card="analogy"] summary').click();await explorer.locator('[data-method-use="类比推理"]').click();
  assert.equal(await page.locator('[name="chosenMethod"]').inputValue(),'类比推理');
  await page.locator('[name="alternativeMethod"]').fill('先完整造句，再对比职业使用工具与机构包含人员，不能只找有关联的词。');
  await page.locator('.rw-external-ai > summary').click();await redo('comparison-prompt').click();assert.match(await page.locator('[data-comparison-prompt] textarea').inputValue(),/最多两种候选/);await page.locator('[name="aiCandidate"]').fill('外部候选：先明确使用关系。');await page.locator('[name="methodConditions"]').fill('适用于工具对应关系');
 });
 await step('saving keeps the subtype evidence and method while frozen pre-answer evidence stays unchanged',async()=>{
  await page.locator('[name="cause"]').selectOption({index:1});await page.locator('[name="calcCause"]').selectOption({index:1});
  await page.locator('[name="fault"]').fill('将工具对应关系误判成机构包含关系。');await page.locator('[name="nextAction"]').fill('看到职业与器物，先造使用关系句，再比较工具与机构两个维度。');await redo('save').click();
  await until(async()=>(await store.get('local-user','legacy')).archive.reviewRecords.length===1);
  const saved=(await store.get('local-user','legacy')).archive;assert.equal(saved.wrongQuestions[0].workbenchReview.fields.chosenMethod,'类比推理');assert.match(saved.reviewRecords[0].process.step_relation2,/职业使用工具/);assert.equal(saved.reviewRecords[0].preAnswerEvidence.reason,'我误把主体与所属机构当作相同关系。');
 });
 await step('standalone handbook preserves all legacy methods, filters modules and handles empty search',async()=>{
  await page.locator('[data-action="study:methods"]').click();const explorer=page.locator('.rw-method-explorer');
  assert.equal(await explorer.locator('[data-method-entry]:visible').count(),REVIEW_GUIDES.length);
  assert.equal(await explorer.locator('[data-method-use]').count(),0);
  await explorer.locator('[data-method-kind-filter="steps"]').click();assert.equal(await explorer.locator('[data-method-entry]:visible').count(),REVIEW_GUIDES.length);await explorer.locator('[data-method-kind-filter="formula"]').click();assert.equal(await explorer.locator('[data-method-entry]:visible').count(),41);await explorer.locator('[data-method-kind-filter="topic"]').click();assert.ok(await explorer.locator('[data-method-entry]:visible').count()>40);await explorer.locator('[data-method-kind-filter="steps"]').click();
  await explorer.locator('[data-method-module="言语理解"]').click();assert.equal(await explorer.locator('[data-method-entry]:visible').count(),7);
  assert.equal(await explorer.locator('[data-method-module="言语理解"]').getAttribute('aria-pressed'),'true');
  await page.screenshot({path:`${artifacts}/ipad-methods.png`,animations:'disabled'});
  await explorer.locator('[data-rw-method-search]').fill('不存在的题型xyz');assert.ok(await explorer.locator('[data-method-empty]').isVisible());
  await explorer.locator('[data-rw-method-search]').fill('');await explorer.locator('[data-method-module="资料分析"]').click();await explorer.locator('[data-method-kind-filter="formula"]').click();assert.equal(await explorer.locator('[data-method-card]:visible').count(),41);
  await explorer.locator('.rw-method-archive > summary').click();assert.equal(await explorer.locator('[data-method-archive] .rw-method').count(),41);
 });
 await step('phone method navigation and cards remain within viewport',async()=>{
  await page.setViewportSize({width:390,height:844});const explorer=page.locator('.rw-method-explorer');await explorer.locator('[data-method-module="判断推理"]').click();await explorer.locator('[data-method-kind-filter="steps"]').click();
  await page.locator('#modal .modal-body').evaluate(el=>el.scrollTop=0);await page.screenshot({path:`${artifacts}/phone-methods.png`});
  const overflow=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('#modal,.rw-method-grid,.rw-guide-card:not([hidden])')].some(el=>el.scrollWidth>el.clientWidth+1));assert.equal(overflow,false);
 });
 assert.deepEqual(errors,[]);console.log(`Screenshots: ${artifacts}`);
}finally{await browser.close();await new Promise(r=>server.close(r));await rm(directory,{recursive:true,force:true});}
