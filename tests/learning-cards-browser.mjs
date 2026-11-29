import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium } from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import { createServer } from '../server.mjs';
import { LocalStore } from '../backend/local-store.mjs';

const directory=await mkdtemp('/tmp/zhijin-learning-test-'),store=new LocalStore(directory),server=createServer({dataDirectory:directory});
const q={id:'q1',module:'言语理解与表达',point:'逻辑填空',paper:'自选练习',sourceUrl:'',stem:'基层治理需要根据各地情况采取措施。',options:['因地制宜','因时制宜','循规蹈矩','墨守成规'],workbenchReview:{fields:{step_contrast:'因地制宜看当地条件；因时制宜看时间条件'}}};
await store.put('local-user','legacy',0,{wrongQuestions:[q],reviewRecords:[],_images:{},untouched:{old:true}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}),page=await browser.newPage({viewport:{width:1194,height:834}}),errors=[];
page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
const origin=`http://127.0.0.1:${server.address().port}`;
await page.route('**/learning-harness',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/learning-cards.css"><button id="capture">题目积累</button><button id="words">词语本</button><button id="knowledge">知识卡</button><dialog id="modal"></dialog><div id="notice"></div><script type="module">
import {createLearningCards} from '/learning-cards.mjs';const initial=await(await fetch('/api/legacy')).json();window.raw=initial.archive;let revision=initial.revision;
window.cards=createLearningCards({getArchive:()=>raw,saveArchive:async archive=>{const response=await fetch('/api/legacy',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({revision,archive})});const result=await response.json();if(!response.ok)throw Error(result.error);revision=result.revision;window.raw=archive;},openModal:(title,body)=>{const modal=document.querySelector('#modal');modal.innerHTML='<div class="modal-header"><h2>'+title+'</h2></div><div class="modal-body">'+body+'</div>';if(!modal.open)modal.showModal();},notify:text=>document.querySelector('#notice').textContent=text,onSaved:()=>{}});
document.querySelector('#capture').onclick=()=>cards.capture(raw.wrongQuestions[0]);document.querySelector('#words').onclick=()=>cards.open('words');document.querySelector('#knowledge').onclick=()=>cards.open('knowledge');window.ready=true;
</script>`}));
try{
  await page.goto(`${origin}/learning-harness`,{waitUntil:'networkidle'});await page.waitForFunction(()=>window.ready);
  await page.locator('#capture').click();assert.equal(await page.locator('[data-learning=use-word]').count(),4);await page.locator('[data-learning=use-word][data-term=因地制宜]').click();assert.equal(await page.locator('[name=term]').inputValue(),'因地制宜');assert.equal(await page.locator('[name=meaning]').inputValue(),'');await page.screenshot({path:'/tmp/zhijin491-word-candidates.png'});
  assert.equal(await page.locator('[name="context"]').inputValue(),q.stem);
  assert.equal(await page.locator('[name="contrast"]').inputValue(),q.workbenchReview.fields.step_contrast);
  assert.equal(await page.locator('[name="source"]').inputValue(),q.paper);
  assert.equal(await page.locator('[name="meaning"]').inputValue(),'');
  await page.locator('[name="term"]').fill('因地制宜');await page.locator('[name="meaning"]').fill('根据当地具体条件采取适当措施');
  await page.locator('#learning-card-form [type="submit"]').click();await page.waitForFunction(()=>raw.wordNotes?.length===1);
  await page.locator('[data-learning="review"]').click();
  assert.equal(await page.locator('#modal').getByText('根据当地具体条件采取适当措施',{exact:true}).count(),0);
  await page.locator('[data-learning="reveal"]').click();
  assert.equal(await page.locator('[data-recalled="true"]').isDisabled(),true);
  await page.locator('[data-recalled="false"]').click();await page.waitForFunction(()=>raw.wordNoteReviews?.length===1);
  assert.equal(await page.evaluate(()=>raw.wordNoteReviews[0].passed),false);
  await page.locator('[data-learning="review"]').click();await page.locator('[name="recallResponse"]').fill('根据地点情况采取措施，时制宜看时间');
  await page.locator('[data-learning="reveal"]').click();assert.equal(await page.locator('[name="recallResponse"]').isVisible(),false);
  await page.locator('[data-recalled="true"]').click();await page.waitForFunction(()=>raw.wordNoteReviews?.length===2);
  assert.equal(await page.evaluate(()=>raw.wordNotes[0].stage),0,'同日练习不能提前跳过下次回忆间隔');
  await page.evaluate(()=>cards.open('knowledge'));await page.locator('[data-learning="new"]').click();
  await page.locator('[name="prompt"]').fill('这条知识的适用条件是什么？');await page.locator('[name="answer"]').fill('已核对的条件，保留主体和范围');
  await page.locator('[name="source"]').fill('https://example.com/source');await page.locator('[name="sourceDate"]').fill('2026-11-28');
  await page.locator('#learning-card-form [type="submit"]').click();await page.waitForFunction(()=>raw.knowledgeCards?.length===1);
  await page.locator('[data-learning="review"]').click();assert.equal(await page.locator('#modal').getByText('已核对的条件，保留主体和范围',{exact:true}).count(),0);
  await page.locator('[name="spoken"]').check();await page.locator('[data-learning="reveal"]').click();
  assert.equal(await page.locator('a').getAttribute('href'),'https://example.com/source');
  await page.locator('[data-recalled="true"]').click();await page.waitForFunction(()=>raw.knowledgeCardReviews?.length===1);
  assert.equal(await page.evaluate(()=>raw.knowledgeCards[0].stage),1);
  for(const width of [1194,834,768,430,390]){await page.setViewportSize({width,height:900});const box=await page.locator('.lc-panel').evaluate(el=>({w:el.clientWidth,scroll:el.scrollWidth}));assert.ok(box.scroll<=box.w+1,`${width}px layout overflow ${JSON.stringify(box)}`);}
  await page.reload({waitUntil:'networkidle'});await page.waitForFunction(()=>window.ready);await page.locator('#words').click();
  assert.equal(await page.locator('.lc-card').count(),1);
  const persisted=await store.get('local-user','legacy');assert.deepEqual(persisted.archive.wordNotes[0].questionIds,['q1']);assert.equal(persisted.archive.wordNoteReviews.length,2);assert.equal(persisted.archive.knowledgeCardReviews.length,1);assert.deepEqual(persisted.archive.untouched,{old:true});
  assert.deepEqual(errors,[]);console.log('PASS 原题带入个人词语、遮答案回忆、缺证据阻止通过、知识卡来源日期、五尺寸布局、后端持久化后刷新恢复');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));await rm(directory,{recursive:true,force:true});}
