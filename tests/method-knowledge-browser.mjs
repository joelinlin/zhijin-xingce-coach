import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import {createServer} from '../server.mjs';
import {LocalStore} from '../backend/local-store.mjs';
const dir=await mkdtemp('/tmp/zhijin-knowledge-'),out=fileURLToPath(new URL('../test-results/knowledge493/',import.meta.url));await mkdir(out,{recursive:true});
const store=new LocalStore(dir);await store.put('local-user','legacy',0,{wrongQuestions:[{id:'linked',module:'资料分析',point:'基期平均数',methodCardKey:'pjs_jiqi',stem:'验收构造题：平均数为多少？',options:['10','20','30','40'],correctAnswer:'A',materialRequired:false,stage:1,status:'待复盘'}],reviewRecords:[],_images:{}});
const server=createServer({dataDirectory:dir});await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch({headless:true,executablePath:browserExecutable()}),page=await browser.newPage({viewport:{width:1194,height:834},hasTouch:true,reducedMotion:'reduce'}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
const step=async(name,fn)=>{await fn();console.log('PASS '+name);};
try{
 await page.goto(url+'/#practice',{waitUntil:'networkidle'});await page.locator('[data-action="study:methods"]').click();
 await step('知识全貌代替卡片墙，425条内容保留且无学习写入',async()=>{
  assert.match(await page.locator('[data-rw-search-status]').innerText(),/425 条内容/);assert.equal(await page.locator('.rw-guide-card').count(),0);assert.equal(await page.locator('[data-method-use]').count(),0);
  await page.locator('[data-kb-path="判断推理"]').click();assert.equal(await page.locator('[data-method-module="判断推理"]').getAttribute('aria-pressed'),'true');await page.locator('[data-kb-path="图形推理 · 3+3"]').click();assert.match(await page.locator('[data-kb-branch-content]').innerText(),/有一样的图案/);await page.screenshot({path:out+'ipad-graph-map.png'});
  const raw=(await store.get('local-user','legacy')).archive;assert.equal(raw.reviewRecords.length,0);assert.equal(raw.wrongQuestions[0].stage,1);
 });
 await step('3+3原始五个分支、逐层展开、面包屑和同专题跳转',async()=>{
  await page.locator('.kb-filters>summary').click();await page.locator('[data-rw-method-source]').selectOption('图形推理 · 刘义恒「3+3」');assert.match(await page.locator('[data-rw-search-status]').innerText(),/15 条内容/);
  if(!await page.locator('.kb-source-directory').evaluate(e=>e.open))await page.locator('.kb-source-directory>summary').click();
  if(!await page.locator('.kb-family').evaluate(e=>e.open))await page.locator('.kb-family>summary').click();assert.equal(await page.locator('.kb-chapter').count(),5);await page.locator('.kb-chapter>summary').filter({hasText:/^一、有一样的图案/}).click();await page.locator('[data-kb-tree] [data-kb-entry="reference-04图形推理-0"]').click();assert.match(await page.locator('.kb-breadcrumb').innerText(),/判断推理.*图形推理.*有一样的图案/);assert.ok(await page.locator('.kb-outline li').count()>2);await page.screenshot({path:out+'ipad-outline-reading.png'});
  await page.locator('[data-kb-fold]').click();assert.equal(await page.locator('.kb-content details[open]').count(),0);await page.locator('[data-kb-unfold]').click();assert.ok(await page.locator('.kb-content details[open]').count()>0);await page.locator('[data-kb-related]').first().click();assert.match(await page.locator('.kb-breadcrumb').innerText(),/图形推理/);
 });
 await step('来源、章节、关键词组合搜索保留路径；搜索分页与空结果',async()=>{
  await page.locator('[data-method-reset]').click();await page.locator('[data-rw-method-search]').fill('复盘');assert.equal(await page.locator('.kb-search-results>div').count(),10);await page.locator('[data-kb-page="1"]').click();assert.match(await page.locator('.word-pagination').innerText(),/第 2/);
  await page.locator('[data-method-module="资料分析"]').click();await page.locator('[data-kb-kind]').selectOption('formula');await page.locator('[data-rw-method-search]').fill('基期 平均数');assert.ok(await page.locator('.kb-search-results [data-kb-entry="method-pjs_jiqi"]').count());await page.locator('.kb-search-results [data-kb-entry="method-pjs_jiqi"]').click();assert.match(await page.locator('.kb-content').innerText(),/识别信号/);assert.ok(await page.locator('[data-method-question="linked"]').count());
  await page.locator('[data-rw-method-search]').fill('无匹配xyz');assert.equal(await page.locator('[data-method-entry]').count(),0);assert.ok(await page.locator('[data-method-empty]').isVisible());await page.locator('[data-method-reset]').click();assert.match(await page.locator('[data-rw-search-status]').innerText(),/425 条内容/);
 });
 await step('手机和iPad竖屏保留可用目录，搜索考点后阅读无横向溢出',async()=>{
  for(const width of [768,390]){await page.setViewportSize({width,height:844});await page.locator('[data-rw-method-search]').fill('基期平均数');await page.locator('.kb-search-results [data-kb-entry="method-pjs_jiqi"]').click();assert.match(await page.locator('.kb-reader-heading h3').innerText(),/基期平均数/);assert.equal(await page.locator('#modal .modal-body').evaluate(e=>e.scrollWidth>e.clientWidth+1),false);await page.screenshot({path:out+`reading-${width}.png`});await page.locator('[data-kb-overview]').click();}
 });
 await step('关联原题仍先独立作答，提交后方法可带回复盘且草稿保留',async()=>{
  await page.setViewportSize({width:1194,height:834});await page.locator('.kb-search-results [data-kb-entry="method-pjs_jiqi"]').click();await page.locator('[data-method-question="linked"]').click();assert.equal(await page.locator('.kb-library').count(),0);await page.locator('[data-redo="answer"][data-answer="B"]').click();await page.locator('[name=mode]').selectOption('independent');await page.locator('[name=reason]').fill('验收：先判断平均数的分子分母，再换回基期。');await page.locator('[data-redo=commit]').click();await page.locator('.rw-method-compare>summary').click();await page.locator('[data-redo=methods-inline]').click();await page.locator('[data-rw-method-search]').fill('基期平均数');await page.locator('.kb-search-results [data-kb-entry="method-pjs_jiqi"]').click();await page.locator('[data-method-use="基期平均数"]').click();assert.equal(await page.locator('[name=chosenMethod]').inputValue(),'基期平均数');assert.equal(await page.locator('[name=methodCardKey]').inputValue(),'pjs_jiqi');await page.locator('[data-redo=pause]').first().click();
  const metadata=await page.evaluate(()=>JSON.parse(localStorage.getItem('zhijin.redo.draft.v1:linked')));assert.ok(JSON.stringify(metadata).includes('先判断平均数'));assert.equal((await store.get('local-user','legacy')).archive.reviewRecords.length,0);
 });
 assert.deepEqual(errors,[]);console.log('Evidence: '+out);
}catch(error){await page.screenshot({path:out+'failure.png',fullPage:true});throw error;}finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
