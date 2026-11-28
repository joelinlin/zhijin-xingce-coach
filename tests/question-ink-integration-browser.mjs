import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { chromium } from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import { createServer } from '../server.mjs';
import { LocalStore } from '../backend/local-store.mjs';
import { DEFAULT_PROFILE, migrateState } from '../dist/engine.mjs';

const directory=await mkdtemp('/tmp/zhijin-direct-ink-data-'),artifacts=await mkdtemp('/tmp/zhijin-direct-ink-results-');
const store=new LocalStore(directory),id='direct-ink-full-question';
const fixture={version:'4.1.3',wrongQuestions:[{id,paper:'题面批注验收构造题',qno:1,module:'资料分析',point:'基期量',
 material:'2025年甲市收入120亿元，同比增长20%；乙市收入80亿元，同比增长10%。这是检验题面笔迹位置的构造材料。',
 stem:'根据材料，2024年甲市收入约为多少亿元？请注意时间范围与统计主体。',options:['100亿元','110亿元','120亿元','144亿元'],correctAnswer:'A',myAnswer:'D',notes:['旧答案提示应隐藏'],stage:2,status:'复习中',nextReview:'2020-01-01'}],reviewRecords:[],_images:{}};
await store.put('local-user','state',0,migrateState({version:1,profile:structuredClone(DEFAULT_PROFILE),records:[],completed:{},verified:{},exam:'hainan'}));
await store.put('local-user','legacy',0,fixture);
const server=createServer({dataDirectory:directory});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,executablePath:existsSync(chromium.executablePath())?chromium.executablePath():'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
let context,page;const errors=[];let attemptId,snapshot;
const main='[data-rw-question-surface]';
async function device(viewport){context=await browser.newContext({viewport,hasTouch:true,reducedMotion:'reduce'});page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));await page.goto(url+'/#practice',{waitUntil:'networkidle'});await page.waitForFunction(()=>document.querySelector('.queue-list')?.textContent.includes('题面批注验收构造题')||document.querySelector('#sync-indicator')?.textContent.includes('已与服务器同步'));await page.locator('[name="queue-mode"]').selectOption('all');}
async function open(){await page.locator(`[data-action="study:original"][data-id="${id}"]`).click();await page.locator('.rw-workbench').waitFor();await page.locator('[data-question-ink="mode"]').first().waitFor();}
const api=async kind=>{const r=await fetch(url+'/api/'+kind);return r.json();};
const current=()=>page.evaluate(id=>{const draft=JSON.parse(localStorage.getItem('zhijin.redo.draft.v1:'+id));return {draft,ink:JSON.parse(localStorage.getItem('zhijin.question-ink.v1:'+encodeURIComponent(id+':'+draft.attemptId))) };},id);
async function until(check,message){const end=Date.now()+15000;while(Date.now()<end){if(await check())return;await new Promise(r=>setTimeout(r,100));}throw Error(message);}
async function pane(name){const p=page.locator(`[data-redo="pane"][data-pane="${name}"]`);if(await p.isVisible())await p.click();}
async function drawOn(selector){const target=page.locator(main+' '+selector).first();await target.scrollIntoViewIfNeeded();const box=await target.boundingBox();const x=box.x+Math.min(20,box.width*.15),y=box.y+box.height*.55;await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+60,y,{steps:8});await page.mouse.up();await until(async()=>Boolean((await current()).ink?.strokes?.length),'笔迹未保存');return {selector,offset:Math.min(20,box.width*.15),fraction:.55};}
async function geometry(anchor,index){return page.evaluate(({anchor,index,main})=>{const paper=document.querySelector(main+' .qi-paper'),el=document.querySelector(main+' '+anchor.selector),p=paper.getBoundingClientRect(),b=el.getBoundingClientRect();const d=JSON.parse(localStorage.getItem('zhijin.redo.draft.v1:direct-ink-full-question')),s=JSON.parse(localStorage.getItem('zhijin.question-ink.v1:'+encodeURIComponent('direct-ink-full-question:'+d.attemptId))),point=s.strokes[index].points[0];const scale=p.width/s.layoutWidth;return {dx:Math.abs((p.x+point.x*s.layoutWidth*scale)-(b.x+anchor.offset*scale)),dy:Math.abs((p.y+point.y*s.layoutHeight*scale)-(b.y+b.height*anchor.fraction)),width:p.width,height:p.height};},{anchor,index,main});}
async function step(name,run){await run();console.log('PASS '+name);}
try{
 await device({width:1194,height:834});await open();
 const anchors=[];
 await step('材料、题干、选项直接书写，作答前没有答案和旧归因',async()=>{
  assert.doesNotMatch(await page.locator('.rw-workbench').innerText(),/旧答案提示应隐藏|正确答案 A/);
  assert.equal(await page.locator('.rw-ink-details').evaluate(el=>el.open),false);
  await page.locator('[data-question-ink="mode"]').first().click();
  for(const selector of ['.rw-material','.rw-stem','[data-answer="B"]'])anchors.push(await drawOn(selector));
  const c=await current();assert.equal(c.ink.strokes.length,3);attemptId=c.draft.attemptId;snapshot=c.ink;
  await page.locator('[data-question-ink="mode"]').first().click();await page.locator(main+' [data-answer="A"]').click();
  await page.screenshot({path:artifacts+'/ipad-direct-on-options.png'});
 });
 await step('横竖屏及手机缩放保持三处笔迹与题文位置一致',async()=>{
  for(const [width,height]of [[834,1194],[390,844],[1194,834]]){
   await page.setViewportSize({width,height});await pane('question');await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   for(let i=0;i<anchors.length;i++){const g=await geometry(anchors[i],i);assert.ok(g.dx<2&&g.dy<2,`${width} ${anchors[i].selector}漂移 ${JSON.stringify(g)}`);}
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  }
 });
 await step('刷新保留本轮题面笔迹，另一设备通过真实API恢复',async()=>{
  await page.locator('[data-redo="pause"]').first().click();await until(async()=>(await api('state')).state.reviewDrafts?.[id]?.questionInk?.strokes?.length===3,'题面批注未进入服务端草稿');
  await page.reload({waitUntil:'networkidle'});await page.locator('[data-action="study:drafts"]').click();await page.locator('[data-action="study:resume-draft"]').click();assert.deepEqual((await current()).ink.strokes,snapshot.strokes);await page.locator('[data-redo="pause"]').first().click();await context.close();
  await device({width:390,height:844});assert.equal(await page.evaluate(id=>localStorage.getItem('zhijin.redo.draft.v1:'+id),id),null);await open();
  const restored=await current();assert.equal(restored.draft.attemptId,attemptId);assert.deepEqual(restored.ink.strokes,snapshot.strokes);
  for(let i=0;i<anchors.length;i++){const g=await geometry(anchors[i],i);assert.ok(g.dx<2&&g.dy<2,'跨设备题面笔迹错位 '+JSON.stringify(g));}
  await page.screenshot({path:artifacts+'/iphone-restored-question-ink.png'});
 });
 await step('题面推导可作为提交前证据；保存后新轮不展示旧笔迹',async()=>{
  await pane('working');await page.locator('[name="mode"]').selectOption('independent');await page.locator('[data-redo="commit"]').click();await page.locator('.rw-result').waitFor();
  assert.equal((await current()).draft.committed.hasInk,true);assert.equal((await current()).draft.committed.reason,'');await page.locator('[name="canExplain"]').check();await page.locator('[data-redo="save"]').click();
  await until(async()=>(await api('legacy')).archive.reviewRecords?.some(r=>r.attemptId===attemptId),'本题批注复盘没有保存');
  const log=(await api('legacy')).archive.reviewRecords.find(r=>r.attemptId===attemptId);assert.equal(log.passed,true);assert.equal(log.questionInk.strokes.length,3);
  await until(async()=>!(await api('state')).state.reviewDrafts?.[id],'已完成草稿未清理');await page.locator('[name="queue-mode"]').selectOption('all');await open();
  assert.notEqual((await current()).draft.attemptId,attemptId);assert.equal(await page.locator(main+' .qi-overlay path').count(),0);assert.equal(await page.locator('[data-rw-previous-question-ink]').count(),0);
 });
 await step('旧题面批注仅在本轮提交后提供只读回看',async()=>{
  await pane('question');await page.locator(main+' [data-answer="A"]').click();await pane('working');await page.locator('[name="mode"]').selectOption('remembered');await page.locator('[data-redo="commit"]').click();await page.locator('.rw-result').waitFor();
  await page.locator('.rw-old-notes > summary').click();await page.getByText('查看上一次题面批注（只读）',{exact:true}).click();
  const preview=page.locator('[data-rw-previous-question-ink]');await preview.scrollIntoViewIfNeeded();await until(async()=>await preview.locator('.qi-overlay path').count()===3,'旧题面批注未渲染');
  assert.equal(await preview.locator('.qi-annotating').count(),0);await page.screenshot({path:artifacts+'/readonly-previous-question-ink.png'});
 });
 assert.deepEqual(errors,[]);await writeFile(artifacts+'/result.json',JSON.stringify({passed:true,steps:5,errors},null,2));console.log('Artifacts: '+artifacts);
}catch(error){console.log('Browser errors:',errors);console.log((await page.locator('body').innerText()).slice(-2500));throw error;}finally{await browser.close();await new Promise(r=>server.close(r));await rm(directory,{recursive:true,force:true});}
