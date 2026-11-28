import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { chromium } from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import { createServer } from '../server.mjs';
import { LocalStore } from '../backend/local-store.mjs';
import { todayKey } from '../dist/engine.mjs';

const dir=await mkdtemp('/tmp/zhijin-insights-data-'), output=await mkdtemp('/tmp/zhijin-insights-qa-');
const store=new LocalStore(dir), server=createServer({dataDirectory:dir});
const raw={wrongQuestions:[{id:'q1',module:'资料分析',point:'基期',stem:'现期120，同比增长20%，基期是多少？',options:['100','110','120','144'],correctAnswer:'A',myAnswer:'B',paper:'构造样例',qno:'1',cause:'计算关',calcCause:'除法商位错误',notes:['120÷1.2=100'],createdAt:todayKey(),status:'待复盘',stage:0}],reviewRecords:[],daily:{},_images:{}};
await store.put('local-user','legacy',0,raw);
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}),page=await browser.newPage({viewport:{width:1194,height:834}}),errors=[];
page.on('pageerror',e=>errors.push(e.message));
const xlsx=await readFile('/tmp/zhijin-old-inspect/xlsx-0.20.3.cjs');
await page.route('https://cdn.sheetjs.com/**',r=>r.fulfill({status:200,contentType:'text/javascript',body:xlsx}));
try{
  await page.goto(`${base}/#review`,{waitUntil:'networkidle'});
  await page.locator('[data-action="study:insights"]').click();await page.locator('#insight-filter').waitFor();
  assert.ok((await page.locator('#modal').innerText()).includes('原题闭环率'));
  for(const width of [1194,834,768,430,390]){
    await page.setViewportSize({width,height:900});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const size=await page.evaluate(()=>{const m=document.querySelector('#modal'),b=m.getBoundingClientRect();return {width:innerWidth,body:document.documentElement.scrollWidth,modal:m.clientWidth,scroll:m.scrollWidth,left:b.left,right:b.right};});
    assert.ok(size.body<=width+1&&size.scroll<=size.modal+1&&size.left>=-1&&size.right<=width+1,JSON.stringify(size));
  }
  let pending=page.waitForEvent('download');await page.locator('[data-insight="json"]').click();let file=await pending;
  await file.saveAs(`${output}/archive.json`);assert.deepEqual(JSON.parse(await readFile(`${output}/archive.json`,'utf8')),raw);
  pending=page.waitForEvent('download');await page.locator('[data-insight="xlsx"]').click();file=await pending;
  await file.saveAs(`${output}/review.xlsx`);assert.ok((await readFile(`${output}/review.xlsx`)).length>1000);
  const popupPromise=page.waitForEvent('popup');await page.locator('[data-insight="print"]').click();const popup=await popupPromise;await popup.waitForLoadState();
  assert.ok((await popup.locator('body').innerText()).includes('120÷1.2=100'));await popup.close();
  await page.locator('[data-insight="group"]').first().click();assert.ok((await page.locator('#modal').innerText()).includes('现期120'));
  await page.locator('[data-insight="redo"]').click();await page.locator('.rw-workbench').waitFor();
  assert.ok(!(await page.locator('#modal').innerText()).includes('120÷1.2=100'));
  await page.locator('#modal [data-action="close"]').click();
  await page.goto(`${base}/#report`,{waitUntil:'networkidle'});assert.ok((await page.locator('#content').innerText()).includes('原题复盘 · 近7天与前7天'));
  assert.deepEqual(errors,[]);await page.screenshot({path:`${output}/weekly-phone.png`,fullPage:true});
  console.log(`PASS five viewport statistics, original cause drilldown, JSON + real XLSX export, print preview, independent redo and separate weekly report. Artifacts: ${output}`);
}catch(error){await page.screenshot({path:`${output}/failure.png`,fullPage:true}).catch(()=>{});await writeFile(`${output}/failure.txt`,error.stack);throw error;}
finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
