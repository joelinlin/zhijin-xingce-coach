import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const root=fileURLToPath(new URL('../mobile/ios/App/App/public/',import.meta.url)),out=fileURLToPath(new URL('../test-results/device-offline/',import.meta.url));await fs.mkdir(out,{recursive:true});
const server=http.createServer(async(req,res)=>{try{const name=new URL(req.url,'http://local').pathname;if(name.startsWith('/api/'))throw Error('No backend');const file=path.resolve(root,'.'+(name==='/'?'/index.html':name));if(!file.startsWith(root))throw Error();const ext=path.extname(file);res.setHeader('Content-Type',({'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.wasm':'application/wasm','.json':'application/json'})[ext]||'application/octet-stream');res.end(await fs.readFile(file));}catch{res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}),context=await browser.newContext({viewport:{width:1194,height:834},hasTouch:true}),page=await context.newPage(),external=[],apiNetwork=[],errors=[];
await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin)){if(url.includes('/api/'))apiNetwork.push(url);return route.continue();}external.push(url);return route.abort();});
await context.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}));page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(15000);
try{
 await page.goto(origin+'/#review',{waitUntil:'networkidle'});await page.locator('.app-footer').waitFor();assert.match(await page.locator('.app-footer').innerText(),/独立版/);
 const result=await page.evaluate(async()=>{
  const call=async(method,path,body)=>{const r=await fetch(path,{method,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};};
  const archive={wrongQuestions:[{id:'offline-q',module:'资料分析',stem:'离线保存验收题',options:['1','2','3','4'],correctAnswer:'A',stage:1}],reviewRecords:[],_images:{}};
  const start=(await call('GET','/api/legacy')).data.revision;
  const concurrent=await Promise.all([call('PUT','/api/legacy',{revision:start,archive}),call('PUT','/api/legacy',{revision:start,archive})]);
  let revision=(await call('GET','/api/legacy')).data.revision;
  for(let i=0;i<22;i++){await call('PUT','/api/legacy',{revision,archive:{...archive,label:i}});revision++;}
  const history=await call('GET','/api/history/legacy');const old=await call('GET','/api/history/legacy/'+(revision-1));
  const restored=await call('PUT','/api/history/legacy/'+(revision-1),{revision});
  return {statuses:concurrent.map(x=>x.status).sort(),history:history.data,old:old.data,restored};
 });
 assert.deepEqual(result.statuses,[200,409]);assert.equal(result.history.length,20);assert.equal(result.restored.status,200);assert.equal(result.restored.data.archive.label,result.old.archive.label);console.log('PASS device store: atomic writes, conflict, 20 histories and explicit restore without backend');
 await page.reload({waitUntil:'networkidle'});assert.match(await page.locator('#content').innerText(),/离线保存验收题/);console.log('PASS device data survives application reload');
 await page.goto(origin+'/#practice',{waitUntil:'networkidle'});await page.locator('[data-action="study:methods"]').click();assert.match(await page.locator('[data-rw-search-status]').innerText(),/400 条内容/);await page.locator('[data-rw-method-search]').fill('基期平均数');await page.locator('.kb-search-results [data-kb-entry="method-pjs_jiqi"]').click();await page.screenshot({path:out+'ipad.png'});await page.setViewportSize({width:390,height:844});assert.equal(await page.locator('#modal .modal-body').evaluate(e=>e.scrollWidth>e.clientWidth+1),false);await page.screenshot({path:out+'iphone.png'});await page.locator('#modal [data-action=close]').first().click();console.log('PASS offline knowledge and responsive iPad/iPhone layouts');
 const pdf=await fs.readFile('/Users/jens/Documents/行测/图形高分训练第三场课前练习.pdf');
 const parsed=await page.evaluate(async base64=>{const {readQuestionOriginalPage}=await import('./question-files.mjs');const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));const result=await readQuestionOriginalPage(new File([bytes],'图形.pdf',{type:'application/pdf'}),2);return JSON.stringify(result).length;},pdf.toString('base64'));assert.ok(parsed>1000);console.log('PASS real PDF page renders with local worker/fonts while offline');
 const ocr=await page.evaluate(async()=>{const {recognizeScreenshots}=await import('./ocr.mjs');const canvas=document.createElement('canvas');canvas.width=700;canvas.height=160;const c=canvas.getContext('2d');c.fillStyle='white';c.fillRect(0,0,700,160);c.fillStyle='black';c.font='48px Arial';c.fillText('2026 100 200',30,90);const blob=await new Promise(r=>canvas.toBlob(r));return await recognizeScreenshots([new File([blob],'test.png',{type:'image/png'})]);});assert.match(ocr[0].text,/100/);console.log('PASS first-run OCR uses bundled engine, WASM, Chinese/English languages');
 const xlsx=await page.evaluate(async()=>{const {readStudyFiles}=await import('./import-files.mjs');await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='./vendor/xlsx.full.min.js';s.onload=resolve;s.onerror=reject;document.head.append(s);});const b=XLSX.utils.book_new();XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([['题干','选项A'],['本地Excel验收','甲']]),'题目');const bytes=XLSX.write(b,{type:'array',bookType:'xlsx'});return JSON.stringify(await readStudyFiles([new File([bytes],'test.xlsx')]))});assert.match(xlsx,/本地Excel验收/);console.log('PASS Excel import from bundled component');
 await page.setViewportSize({width:1194,height:834});const download=page.waitForEvent('download');await page.locator('[data-action=backup]').first().click();const file=await download;const backup=JSON.parse(await fs.readFile(await file.path(),'utf8'));assert.equal(backup.legacyArchive.wrongQuestions[0].id,'offline-q');console.log('PASS complete backup contains persisted offline original question');
 assert.deepEqual(external,[]);assert.deepEqual(apiNetwork,[]);assert.deepEqual(errors,[]);console.log('PASS zero external requests and zero server API requests');
}finally{await browser.close();await new Promise(r=>server.close(r));}
