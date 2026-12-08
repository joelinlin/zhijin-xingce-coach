import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import { chromium, browserExecutable } from './browser-runtime.mjs';
import {createServer} from '../server.mjs';
import {LocalStore} from '../backend/local-store.mjs';
import { topicMatches } from '../web/topic-library-view.mjs';

// 考点索引交互重构 v1 · 18 条 Playwright 验收（交互定义：许可研定稿）。
const dir=await mkdtemp('/tmp/zhijin-topic-ux-'),out=fileURLToPath(new URL('../test-results/topic-index-ux/',import.meta.url));await mkdir(out,{recursive:true});
const store=new LocalStore(dir);
await store.put('local-user','legacy',0,{wrongQuestions:[{id:'topic-fixture',module:'资料分析',point:'两期比重',examProfile:'职测A',paper:'验收构造卷',stem:'本年比上年提高几个百分点？',options:['1','2','3','4'],correctAnswer:'A',material:'今年部分100，总体200，增速分别20%、10%。',materialRequired:true,contentConfirmed:true,status:'待复盘',stage:0,notes:['验收笔记']}],reviewRecords:[],_images:{}});
const server=createServer({dataDirectory:dir});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:browserExecutable()}),page=await browser.newPage({viewport:{width:1194,height:834},reducedMotion:'reduce'}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
const step=async(name,fn)=>{await fn();console.log('PASS '+name);};
const tree=page.locator('[data-kb-tree]');
const inViewport=loc=>loc.evaluate(e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.left>=0&&r.bottom<=window.innerHeight&&r.right<=window.innerWidth;});
try{
 await page.goto(`http://127.0.0.1:${server.address().port}/#practice`,{waitUntil:'networkidle'});
 await page.locator('[data-action="study:methods"]').click();
 const countA=topicMatches('资料分析','两期比重').length;

 await step('#11 搜索框为空时「仅看考点」开关不可见；#3 全部模块目录无分组层且 small 含组名',async()=>{
  assert.equal(await page.locator('[data-kb-search-topic-wrap]').isVisible(),false);
  assert.equal(await page.locator('[data-kb-tree] .kb-topic-directory details details').count(),0);
  await page.locator('[data-kb-tree] .kb-topic-directory details>summary').filter({hasText:'资料分析'}).click();
  const small=await page.locator('[data-kb-tree] .kb-topic-directory .kb-leaf small').first().innerText();
  assert.match(small,/ · (题型或领域|细分考点)$/);
  await page.screenshot({path:out+'01-overview-directory.png'});
 });

 await step('场景① 全部模块 2 步到考点详情；#1/#2 aria-current 与父级展开并可视；#5 详情直出',async()=>{
  const summary=page.locator('[data-kb-tree] .kb-topic-directory details>summary').filter({hasText:'资料分析'});
  if(!await summary.evaluate(e=>e.parentElement.open))await summary.click();
  await page.locator('[data-kb-tree] [data-topic-open]').filter({hasText:'两期比重'}).first().click();
  const btn=page.locator(`[data-kb-tree] button[data-topic-open][aria-current="true"]`);
  assert.equal(await btn.count(),1);
  assert.equal(await btn.getAttribute('data-topic-open'),(topicMatches('资料分析','两期比重')[0].id));
  assert.equal(await btn.evaluate(e=>{let p=e.closest('details');let open=false;while(p){if(p.open)open=true;p=p.parentElement?p.parentElement.closest('details'):null;}return open;}),true);
  assert.equal(await inViewport(btn),true);
  assert.equal(await page.locator('[data-kb-reader] h3').innerText(),'两期比重');
  const practice=page.locator('[data-topic-practice]');
  assert.equal(await practice.count(),1);
  assert.ok(await practice.isVisible());
  assert.match(await page.locator('[data-kb-overview]').innerText(),/返回知识全貌/);
 });

 await step('#14 概览来源返回：回概览且模块 tab 状态保持',async()=>{
  await page.locator('[data-kb-overview]').click();
  assert.equal(await page.locator('.kb-map').count(),1);
  assert.equal(await page.locator('[data-method-module=""]').getAttribute('aria-pressed'),'true','当前模块 tab（全部模块）aria-pressed 保持');
 });

 await step('#4 选中模块 tab 后目录呈现分组→考点两层；#10 无命中时空态与目录占位',async()=>{
  await page.locator('[data-method-module="资料分析"]').click();
  assert.ok(await page.locator('[data-kb-tree] .kb-topic-directory details details').count()>0);
  await page.locator('[data-rw-method-search]').fill('无匹配xyzqq');
  assert.ok(await page.locator('[data-method-empty]').isVisible());
  assert.match(await page.locator('[data-kb-tree] .kb-topic-directory').innerText(),/无匹配考点/);
  await page.locator('[data-rw-method-search]').fill('两期比重');
 });

 await step('#6/#7 考点结果块置顶且命中计数与 topicMatches 一致',async()=>{
  const block=page.locator('[data-kb-topic-results]');
  const order=await page.evaluate(()=>{const t=document.querySelector('[data-kb-topic-results]'),s=document.querySelector('.kb-search-results');return !!(t&&s&&(t.compareDocumentPosition(s)&Node.DOCUMENT_POSITION_FOLLOWING));});
  assert.equal(order,true,'考点结果块 DOM 顺序先于原文结果块');
  assert.match(await block.locator('.kb-topic-results-head span').innerText(),new RegExp(`${countA} 项考点命中`));
  const firstBlock=await page.evaluate(()=>[...document.querySelector('[data-kb-reader]').children].find(c=>c.classList.contains('kb-topic-results')||c.classList.contains('kb-search-results')||c.classList.contains('word-pagination'))?.className||'');
  assert.match(firstBlock,/kb-topic-results/,'结果块中考点块最前');
  await page.screenshot({path:out+'02-search-results.png'});
 });

 await step('#8/#9 「仅看考点」开关：激活隐藏原文区，关闭恢复且关键词不受影响',async()=>{
  const keyword='两期比重';
  await page.locator('[data-kb-search-topic]').check();
  assert.equal(await page.locator('.kb-search-results').evaluate(e=>e.hidden),true);
  assert.equal(await page.locator('.kb-reader .word-pagination').evaluate(e=>e.hidden),true);
  assert.ok(await page.locator('.kb-reader [data-topic-open]').first().isVisible());
  await page.screenshot({path:out+'03-topic-only.png'});
  await page.locator('[data-kb-search-topic]').uncheck();
  assert.equal(await page.locator('.kb-search-results').evaluate(e=>e.hidden),false);
  assert.equal(await page.locator('[data-rw-method-search]').inputValue(),keyword);
 });

 await step('#13 进入考点前记录搜索分页状态',async()=>{
  await page.locator('.kb-search-results [data-kb-entry]').first().waitFor({state:'visible'});
  globalThis.pageSnapshot={query:await page.locator('[data-rw-method-search]').inputValue(),pageText:await page.locator('.kb-page-current').innerText()};
 });

 await step('#12 搜索结果进考点：返回按钮含「返回搜索结果」；#1/#2 目录定位；#5 详情直出',async()=>{
  await page.locator('[data-kb-topic-results] [data-topic-open]').first().click();
  assert.match(await page.locator('[data-kb-reader] [data-kb-overview]').innerText(),/返回搜索结果/);
  const btn=page.locator('[data-kb-tree] button[data-topic-open][aria-current="true"]');
  assert.equal(await btn.count(),1);
  assert.equal(await btn.evaluate(e=>{let p=e.closest('details');let open=false;while(p){if(p.open)open=true;p=p.parentElement?p.parentElement.closest('details'):null;}return open;}),true);
  assert.equal(await inViewport(btn),true);
  assert.equal(await page.locator('[data-kb-reader] h3').innerText(),'两期比重');
 });

 await step('#13 返回搜索结果：视图、关键词与页码原样保留',async()=>{
  await page.locator('[data-kb-reader] [data-kb-overview]').click();
  assert.ok(await page.locator('.kb-search-results').first().isVisible());
  assert.equal(await page.locator('[data-rw-method-search]').inputValue(),globalThis.pageSnapshot.query);
  assert.equal(await page.locator('.kb-page-current').innerText(),globalThis.pageSnapshot.pageText);
 });

 await step('#16 考点 A→考点 B→返回回 A→再返回回来源视图',async()=>{
  await page.locator('[data-rw-method-search]').fill('');
  assert.equal(await page.locator('.kb-map').count(),1,'清空搜索回到概览，模块 tab 保持');
  const groups=page.locator('[data-kb-tree] .kb-topic-directory details details[data-kb-folder] > summary');
  for(const g of await groups.all()){if(!await g.evaluate(e=>e.parentElement.open))await g.click();}
  await page.locator('[data-kb-tree] [data-topic-open]').filter({hasText:'两期比重'}).first().click();
  assert.equal(await page.locator('[data-kb-reader] h3').innerText(),'两期比重');
  // 从目录树进入考点 B（另一考点）
  await page.locator('[data-kb-tree] [data-topic-open]').filter({hasText:'基期量计算'}).first().click();
  assert.equal(await page.locator('[data-kb-reader] h3').innerText(),'基期量计算');
  assert.match(await page.locator('[data-kb-reader] [data-kb-overview]').innerText(),/返回上一考点/);
  await page.locator('[data-kb-reader] [data-kb-overview]').click();
  assert.equal(await page.locator('[data-kb-reader] h3').innerText(),'两期比重');
  assert.match(await page.locator('[data-kb-reader] [data-kb-overview]').innerText(),/返回知识全貌/);
  await page.locator('[data-kb-reader] [data-kb-overview]').click();
  assert.equal(await page.locator('.kb-map').count(),1);
  assert.equal(await page.locator('[data-method-module="资料分析"]').getAttribute('aria-pressed'),'true');
 });

 await step('#15 原文条目进考点：返回「返回原文条目」并恢复条目；#18 条目 aria-current 契约',async()=>{
  await page.locator('.kb-filters>summary').click();
  await page.locator('[data-kb-kind]').selectOption('formula');
  await page.locator('[data-rw-method-search]').fill('基期 平均数');
  await page.locator('.kb-search-results [data-kb-entry="method-pjs_jiqi"]').click();
  assert.equal(await page.locator('.kb-reader [data-method-entry]').count(),1);
  await page.locator('.kb-reader [data-topic-open]').first().click();
  assert.match(await page.locator('[data-kb-reader] [data-kb-overview]').innerText(),/返回原文条目/);
  await page.locator('[data-kb-reader] [data-kb-overview]').click();
  assert.equal(await page.locator('.kb-reader [data-method-entry]').count(),1);
  assert.equal(await page.locator('.kb-reader .kb-reader-heading h3').innerText(),'基期平均数');
  assert.equal(await page.locator('[data-kb-tree] [data-kb-entry="method-pjs_jiqi"]').getAttribute('aria-current'),'true');
  await page.screenshot({path:out+'04-entry-restored.png'});
 });

 await step('#17 原文条目 [data-kb-overview] 现有行为不回归',async()=>{
  await page.locator('[data-kb-reader] [data-kb-overview]').click();
  assert.match(await page.locator('.kb-reader .kb-reader-heading h3').innerText(),/基期 平均数/);
  assert.ok(await page.locator('.kb-search-results').first().isVisible());
 });

 await step('#18 data-topic-practice 仍触发练习回调且为唯一 primary 练习入口',async()=>{
  await page.locator('[data-rw-method-search]').fill('两期比重');
  await page.locator('[data-kb-topic-results] [data-topic-open]').first().click();
  const practice=page.locator('[data-kb-reader] [data-topic-practice]');
  assert.equal(await practice.count(),1);
  assert.equal(await page.locator('[data-kb-reader] .btn.primary[data-topic-practice]').count(),1);
  await practice.click();
  assert.equal(await page.locator('.kb-library').count(),0);
  assert.equal(await page.locator('[data-redo=answer][data-answer=B]').count(),1);
  await page.screenshot({path:out+'05-practice-entry.png'});
 });

 assert.deepEqual(errors,[]);
 console.log('Evidence: '+out);
}catch(error){await page.screenshot({path:out+'failure.png',fullPage:true});throw error;}finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
