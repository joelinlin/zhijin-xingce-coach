import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {chromium} from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import {createServer} from '../server.mjs';
import {LocalStore} from '../backend/local-store.mjs';
import {todayKey} from '../dist/engine.mjs';
const dir=await mkdtemp('/tmp/zhijin47-data-'),output=await mkdtemp('/tmp/zhijin47-ui-'),store=new LocalStore(dir),server=createServer({dataDirectory:dir});
const specs=[['资料分析','基期比重','单位看错'],['资料分析','年均增长率','公式错用'],['言语理解与表达','逻辑填空','提示词没看到'],['判断推理','类比推理','二级辨析缺位'],['数量关系','工程问题','模型错误'],['常识判断','科技常识','概念记混'],['政治理论','重要会议','会议时间记混'],['资料分析','自定义考点','计算关']];
const raw={wrongQuestions:specs.map(([module,point,cause],i)=>({id:`q${i}`,module,point,cause,stem:`验收题${i}`,options:['甲','乙','丙','丁'],correctAnswer:'A',myAnswer:'B',paper:'统计验收样例',qno:String(i+1),createdAt:todayKey(),status:'待复盘',notes:[],stage:0,...(i===0?{workbenchReview:{fields:{cause:'单位看错',nextAction:'先圈材料单位'}}}:{} )})),reviewRecords:[{wqid:'q0',date:todayKey(),correct:false,process:{cause:'单位看错'}},{wqid:'q0',date:todayKey(),correct:false,process:{cause:'单位看错'}}],daily:{},_images:{}};
await store.put('local-user','legacy',0,raw);await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}),page=await browser.newPage({viewport:{width:1194,height:900},reducedMotion:'reduce'}),errors=[];page.on('pageerror',e=>errors.push(e.message));
const sheetjs=await readFile('/tmp/zhijin-old-inspect/xlsx-0.20.3.cjs');await page.route('https://cdn.sheetjs.com/**',r=>r.fulfill({status:200,contentType:'text/javascript',body:sheetjs}));
try{
 const base=`http://127.0.0.1:${server.address().port}`;
 for(const route of ['today','plan','records','review','practice','causes','report','tactics','history']){
  await page.goto(`${base}/#${route}`,{waitUntil:'networkidle'});
  for(const width of [1194,390]){await page.setViewportSize({width,height:900});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),route+width);}
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--blue').trim()),'#2d614b');
 }
 await page.setViewportSize({width:1194,height:900});await page.goto(`${base}/#review`,{waitUntil:'networkidle'});await page.locator('[data-action="study:insights"]').click();
 assert.equal(await page.locator('.insight-module').count(),6);assert.equal(await page.locator('.insight-point').count(),8);assert.equal(await page.locator('.insight-habit').count(),8);
 assert.match(await page.locator('#insight-habits').innerText(),/2 次明确同类失败 · 1 道题重复出现/);
 await page.locator('#insight-causes').evaluate(el=>el.scrollIntoView({block:'start'}));await page.screenshot({path:`${output}/ipad-statistics.png`});
 const download=page.waitForEvent('download');await page.locator('[data-insight="xlsx"]').click();const file=await download;const bytes=await readFile(await file.path());
 const workbook=await page.evaluate(data=>{const w=XLSX.read(new Uint8Array(data));return Object.fromEntries(w.SheetNames.map(n=>[n,XLSX.utils.sheet_to_json(w.Sheets[n],{header:1})]));},Array.from(bytes));
 assert.equal(workbook['模块汇总'].slice(1).reduce((n,r)=>n+r[1],0),8);assert.equal(workbook['考点汇总'].length,9);assert.equal(workbook['1_资料分析'].length,4);assert.equal(workbook['纠正进展'].length,9);
 await page.locator('.insight-module[data-module="资料分析"]').click();assert.equal(await page.locator('.insight-point').count(),3);
 await page.locator('[data-insight="habit"]').first().click();assert.equal(await page.locator('[data-insight="redo"]').count(),1);await page.locator('[data-insight="open"]').click();
 await page.setViewportSize({width:390,height:844});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await page.locator('#insight-habits').evaluate(el=>el.scrollIntoView({block:'start'}));assert.ok(await page.evaluate(()=>{const m=document.querySelector('#modal');return m.scrollWidth<=m.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1;}));await page.screenshot({path:`${output}/phone-habits.png`});
 await page.locator('#modal [data-action="close"]').click();await page.locator('[data-action="study:methods"]').click();assert.equal(await page.locator('.rw-method-archive').count(),0);await page.locator('.kb-filters>summary').click();await page.locator('[data-kb-kind]').selectOption('formula');assert.match(await page.locator('[data-rw-search-status]').innerText(),/41 条内容/);
 assert.deepEqual(errors,[]);console.log('PASS all routes at iPad/phone, module counts, repeat evidence, filtered drilldown, actual XLSX sheets, archive removal. '+output);
}catch(error){await page.screenshot({path:`${output}/failure.png`,fullPage:true});console.log('Failure screenshot: '+output,await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,modal:[document.querySelector('#modal')?.clientWidth,document.querySelector('#modal')?.scrollWidth],wide:[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.right>innerWidth+1&&r.width>0}).slice(0,12).map(e=>({tag:e.tagName,cls:e.className,width:e.getBoundingClientRect().width,right:e.getBoundingClientRect().right}))})));throw error;}finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
