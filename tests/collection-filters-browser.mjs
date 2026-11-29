import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {chromium} from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import {createServer} from '../server.mjs';
import {LocalStore} from '../backend/local-store.mjs';
import {DEFAULT_PROFILE,migrateState,validateBackup} from '../dist/engine.mjs';
const directory=await mkdtemp('/tmp/zhijin-collection-test-'),store=new LocalStore(directory),server=createServer({dataDirectory:directory});
const state=migrateState({version:1,exam:'hainan',profile:structuredClone(DEFAULT_PROFILE),completed:{},verified:{},records:Array.from({length:25},(_,i)=>({id:`r${i}`,exam:'hainan',module:i%2?'言语理解':'资料分析',source:`筛选验收训练 ${i}`,topic:'基期比重',date:'2026-11-28',correct:17,total:20,unanswered:0,minutes:25,difficulty:'常规',reason:'单位未看',note:'题源甲',familiarity:i%2?'repeat':'unseen'})),reviews:Array.from({length:25},(_,i)=>({id:`a${i}`,exam:'hainan',recordId:null,legacyId:null,module:i%2?'言语理解':'资料分析',question:String(i),topic:`验收考点 ${i}`,cause:'单位未看',evidence:'材料单位万元',action:'先圈单位',condition:'同类新题',originalMethod:'',alternativeMethod:'',trigger:'wrong',status:i%2?'diagnose':'corrected',createdAt:'2026-11-27',dueDate:'2026-11-28',evaluationIds:[]}))});
assert.deepEqual(validateBackup(state),[]);
const raw={wrongQuestions:Array.from({length:25},(_,i)=>({id:`q${i}`,module:i%2?'判断推理':'资料分析',point:i%2?'类比推理':'基期比重',cause:i%2?'二级关系遗漏':'单位未看',stem:`验收原题 ${i}`,material:'材料保留万元',options:['甲','乙','丙','丁'],correctAnswer:'A',myAnswer:'B',paper:'验收用样卷',qno:String(i+1),status:i%2?'复习中':'待复盘',notes:[]})),reviewRecords:[],_images:{},wordNotes:Array.from({length:25},(_,i)=>({id:`w${i}`,term:`验收词语 ${i}`,meaning:'已经核对的词义',context:'完整语境',contrast:'完整易混项',category:i%2?'实词·程度':'成语·条件变化',module:'言语理解',stage:0,nextReview:'2026-11-28',questionIds:[]})),knowledgeCards:[{id:'k1',prompt:'验收知识问题',answer:'核对答案',category:'科技',module:'常识判断',stage:0,questionIds:[]}]};
await store.put('local-user','state',0,state);await store.put('local-user','legacy',0,raw);
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}),page=await browser.newPage({viewport:{width:1194,height:900},reducedMotion:'reduce'}),errors=[];
page.on('pageerror',error=>errors.push(error.message));
const base=`http://127.0.0.1:${server.address().port}`;
async function route(name){await page.goto(`${base}/#${name}`,{waitUntil:'networkidle'});await page.locator('#content h1').waitFor();}
async function search(selector,value){await page.locator(selector).fill(value);await page.waitForTimeout(250);}
async function noOverflow(){await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));const dimensions=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,wide:[...document.querySelectorAll('body *')].filter(el=>{const r=el.getBoundingClientRect();return r.width&&r.right>innerWidth+1;}).slice(0,8).map(el=>({tag:el.tagName,cls:el.className,width:el.getBoundingClientRect().width}))}));assert.ok(dimensions.scroll<=dimensions.width+1,JSON.stringify(dimensions));}
try{
  await route('records');assert.equal(await page.locator('tbody tr').count(),12);
  await page.locator('[data-action="records-page"]').last().click();await page.locator('[data-action="records-page"]').last().click();assert.equal(await page.locator('tbody tr').count(),1);
  await page.locator('#record-filter').selectOption('资料分析');assert.equal(await page.locator('tbody tr').count(),12);
  await page.locator('[data-record-filter="familiarity"]').selectOption('repeat');await page.getByText('没有符合条件的训练',{exact:true}).waitFor();
  await page.locator('[data-action="records-reset"]').first().click();await search('#record-query','训练 24');assert.equal(await page.locator('tbody tr').count(),1);
  await page.locator('[data-record-filter="from"]').fill('2026-11-29');await page.getByText('没有符合条件的训练',{exact:true}).waitFor();
  await page.locator('[data-action="records-reset"]').first().click();
  await route('review');await page.locator('[data-action="review-tab"][data-tab="legacy"]').click();assert.equal(await page.locator('[data-action="select-legacy"]').count(),12);
  await page.locator('[data-action="legacy-page"]').last().click();await page.locator('[data-action="select-legacy"]').last().click();
  await page.locator('[data-original-filter="module"]').selectOption('判断推理');assert.equal(await page.locator('[data-action="select-legacy"]').count(),12);assert.doesNotMatch(await page.locator('.review-detail').innerText(),/验收原题 24/);
  await page.locator('[data-original-filter="status"]').selectOption('待复盘');await page.getByText('没有符合条件的原题',{exact:true}).waitFor();
  assert.equal(await page.locator('.review-detail [data-action="study:original"]').count(),0);
  await page.locator('[data-action="originals-reset"]').first().click();await search('#review-query','万元 25');assert.equal(await page.locator('[data-action="select-legacy"]').count(),1);
  await page.locator('[data-action="review-tab"][data-tab="actions"]').click();assert.equal(await page.locator('[data-action="edit-review"]').count(),12);
  await page.locator('[data-action="actions-page"]').last().click();await page.locator('[data-action="actions-page"]').last().click();assert.equal(await page.locator('[data-action="edit-review"]').count(),1);
  await page.locator('[data-action-filter="module"]').selectOption('资料分析');await page.locator('[data-action-filter="status"]').selectOption('diagnose');await page.getByText('没有符合条件的动作',{exact:true}).waitFor();
  await page.locator('[data-action="actions-reset"]').first().click();await search('#action-query','考点 24');assert.equal(await page.locator('[data-action="edit-review"]').count(),1);
  await page.locator('[data-action="study:personal-words"]').click();assert.equal(await page.locator('.lc-card').count(),12);
  await page.locator('[data-learning="page"]').last().click();await page.locator('[data-learning="page"]').last().click();assert.equal(await page.locator('.lc-card').count(),1);
  await page.locator('[data-lc-category]').selectOption('实词·程度');assert.equal(await page.locator('.lc-card').count(),12);
  await page.locator('[data-lc-scope]').selectOption('remembered');assert.match(await page.locator('[data-lc-list]').innerText(),/没有符合条件/);
  await page.locator('[data-learning="reset"]').click();await search('[data-lc-search]','词语 24');assert.equal(await page.locator('.lc-card').count(),1);
  await page.locator('[data-learning="edit"]').click();await page.locator('[name="category"]').fill('成语·地方条件');await page.locator('#learning-card-form [type="submit"]').click();await page.locator('[data-lc-search]').waitFor();assert.equal(await page.locator('[data-lc-search]').inputValue(),'词语 24');assert.match(await page.locator('.lc-card').innerText(),/成语·地方条件/);
  await page.locator('[data-learning="switch"]').click();await page.locator('[data-lc-category]').selectOption('科技');assert.equal(await page.locator('.lc-card').count(),1);
  await page.setViewportSize({width:390,height:844});await noOverflow();assert.ok(await page.locator('#modal').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.locator('#modal [data-action="close"]').first().click();
  for(const name of ['records','review']){await route(name);await noOverflow();}
  assert.deepEqual(errors,[]);console.log('PASS 25条训练/原题/动作/积累卡分页、组合筛选、空结果、重置、材料搜索、分类保存与返回状态，iPad/iPhone 无溢出。');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));await rm(directory,{recursive:true,force:true});}
