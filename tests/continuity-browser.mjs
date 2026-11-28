import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium } from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import { createServer } from '../server.mjs';
import { LocalStore } from '../backend/local-store.mjs';
import { DEFAULT_PROFILE, migrateState, validateRecord } from '../dist/engine.mjs';

const directory=await mkdtemp('/tmp/zhijin-continuity-data-'),artifacts=await mkdtemp('/tmp/zhijin-continuity-results-');
const store=new LocalStore(directory),server=createServer({dataDirectory:directory});
const record={id:'training-external',date:'2026-11-28',exam:'hainan',module:'言语理解',source:'验收用训练报告',total:3,correct:1,unanswered:0,minutes:3,difficulty:'常规',reason:'',note:'',familiarity:'unseen',validity:'valid',guesses:0,complete:true,ruleVersion:null,mode:'fenbi',sourceUrl:'',listsConfirmed:true,wrongQuestions:'1,2',blankQuestions:'',guessQuestions:'',slowQuestions:''};
assert.deepEqual(validateRecord(record),[]);
const state=migrateState({version:1,profile:structuredClone(DEFAULT_PROFILE),records:[record],completed:{},verified:{},exam:'hainan'});
const question={id:'continuity-q',createdAt:'2026-11-28',module:'言语理解',point:'逻辑填空',paper:'已收原题',qno:'1',stem:'评价要以事实为依据，不能凭空____。',options:['臆断','推敲','论证','说明'],correctAnswer:'A',materialRequired:false,contentConfirmed:true,status:'待复盘',stage:1};
await store.put('local-user','state',0,state);await store.put('local-user','legacy',0,{version:'4.1.3',wrongQuestions:[question],reviewRecords:[],rescreenRecords:[],_images:{}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}),contexts=[],errors=[];
let page;
async function device(width){const c=await browser.newContext({viewport:{width,height:900},hasTouch:true,reducedMotion:'reduce'});contexts.push(c);page=await c.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));await page.goto(`${origin}/#review`,{waitUntil:'networkidle'});}
const action=(name,extra='')=>page.locator(`[data-action="study:${name}"]${extra}`);
const redo=(name,extra='')=>page.locator(`[data-redo="${name}"]${extra}`);
const archive=async()=>(await(await fetch(`${origin}/api/legacy`)).json()).archive;
const remote=async()=>(await(await fetch(`${origin}/api/state`)).json()).state;
async function until(fn){const end=Date.now()+15000;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error('Expected persisted result was not observed');}
async function close(){if(await page.locator('#modal').evaluate(e=>e.open))await page.locator('#modal [data-action="close"]').first().click();}
try{
  await device(1194);await action('drafts').click();const waitingDevice=page;await device(1194);
  assert.equal(await page.locator('.study-continuity').count(),1);await action('drafts').click();assert.match(await page.locator('#modal').innerText(),/当前没有未完成/);await close();
  await action('training-inbox').click();await action('training-question','[data-question="1"]').click();await page.locator('#training-return-existing').selectOption(question.id);await action('training-link').click();await page.locator('.rw-workbench').waitFor();
  await until(async()=>!!(await archive()).wrongQuestions[0].trainingLinks?.length);assert.equal((await archive()).wrongQuestions.length,1);
  await redo('answer','[data-answer="B"]').click();await page.locator('[name="mode"]').selectOption('independent');await page.locator('[name="reason"]').fill('先核对凭空的语义，再比较四个动词。');await redo('pause').first().click();
  await action('drafts').click();assert.equal(await action('resume-draft').count(),1);await until(async()=>!!(await remote()).reviewDrafts?.[question.id]?.draft.fields.reason);
  await close();await page.screenshot({path:`${artifacts}/review-entry-ipad.png`});
  console.log('PASS 复盘页可见功能入口；训练报告明确关联已有原题；保存后可见草稿');
  const currentDevice=page;page=waitingDevice;
  assert.equal(await action('resume-draft').count(),0);
  await page.locator('#modal [data-action="sync"]').click();
  await action('resume-draft').waitFor();assert.equal(await action('resume-draft').count(),1);
  assert.doesNotMatch(await page.locator('[data-draft-sync]').innerText(),/冲突|另一份/);
  await close();page=currentDevice;
  console.log('PASS already-open draft list refreshes immediately after syncing another device without a read-only write conflict');


  await device(390);await action('drafts').click();await action('resume-draft').click();await page.locator('.rw-workbench').waitFor();
  assert.equal(await redo('answer','[data-answer="B"]').getAttribute('aria-pressed'),'true');await redo('pane','[data-pane="working"]').click();assert.match(await page.locator('[name="reason"]').inputValue(),/凭空/);
  await redo('commit').click();await page.locator('[name="step_contrast"]').fill('臆断缺少依据；推敲表示反复斟酌。');await redo('capture-learning').click();await page.locator('[name="term"]').fill('臆断／推敲');await page.locator('[name="meaning"]').fill('臆断无根据；推敲反复考虑。');await page.locator('#learning-card-form [type="submit"]').click();await page.locator('[data-learning="resume-question"]').click();await page.locator('.rw-result').waitFor();
  assert.equal(await page.locator('[name="step_contrast"]').inputValue(),'臆断缺少依据；推敲表示反复斟酌。');assert.equal((await archive()).reviewRecords.length,0);await redo('pause').first().click();
  await page.screenshot({path:`${artifacts}/review-entry-iphone.png`});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  console.log('PASS 独立 iPhone 上通过草稿列表恢复答案和依据；沉淀个人卡后返回同轮归因');

  await page.setViewportSize({width:1194,height:900});await action('training-inbox').click();await action('training-question','[data-question="2"]').click();await action('training-capture').click();
  assert.equal(await page.locator('#question-capture-form [name="paper"]').inputValue(),record.source);assert.equal(await page.locator('#question-capture-form [name="qno"]').inputValue(),'2');assert.equal(await page.locator('#question-capture-form [name="stem"]').inputValue(),'');
  await page.locator('#question-capture-form [name="stem"]').fill('第二道训练构造题：这项措施应当因地____。');
  await page.locator('[data-capture-section="options"] > summary').click();
  for(const [i,value]of ['制宜','制时','制造','制约'].entries())await page.locator(`#question-capture-form [name="option${i}"]`).fill(value);
  await page.locator('#question-capture-form [name="correctAnswer"]').selectOption('A');await page.locator('#question-capture-form [name="point"]').fill('逻辑填空');
  await page.locator('#question-capture-form [type="submit"]').click();await page.locator('.rw-workbench').waitFor();await until(async()=>(await archive()).wrongQuestions.length===2);
  const captured=(await archive()).wrongQuestions.find(q=>q.id!==question.id);assert.equal(captured.sourceTrainingId,record.id);assert.equal(captured.sourceTrainingQuestion,2);
  await redo('pause').first().click();await action('training-inbox').click();await action('training-question','[data-question="2"]').click();await page.locator('.rw-workbench').waitFor();assert.equal((await archive()).wrongQuestions.length,2);
  console.log('PASS 外部训练缺题面时预填来源题号，补齐后自动回独立重做，再次进入不重复收题');

  await redo('pause').first().click();await action('training-inbox').click();await action('training-question').filter({hasText:'补录其他题号'}).click();
  await page.locator('#training-return-number').fill('3');await action('training-capture').click();await page.locator('[data-capture="cancel"]').click();
  await action('question-batch').click();await page.locator('#capture-import-source [name="text"]').fill('1. 与刚取消的训练无关的构造题？\nA. 甲\nB. 乙\nC. 丙\nD. 丁');
  await page.locator('#capture-import-source [type="submit"]').click();await page.locator('#capture-import-preview [name="confirmed"]').check();await page.locator('#capture-import-preview [type="submit"]').click();
  await until(async()=>(await archive()).wrongQuestions.length===3);
  const unrelated=(await archive()).wrongQuestions.find(q=>q.stem.includes('与刚取消'));assert.ok(unrelated);assert.ok(!unrelated.trainingLinks?.length);assert.ok(!unrelated.sourceTrainingId);
  console.log('PASS canceled training capture cannot attach an unrelated later batch import');
  assert.deepEqual(errors,[]);console.log(`Artifacts: ${artifacts}`);
}finally{await Promise.all(contexts.map(c=>c.close()));await browser.close();await new Promise(r=>server.close(r));await rm(directory,{recursive:true,force:true});}
