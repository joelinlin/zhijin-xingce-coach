import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import { chromium, browserExecutable } from './browser-runtime.mjs';import { ensureVendorFile } from './vendor-runtime.mjs';import { existsSync } from 'node:fs';
import {createServer} from '../server.mjs';
const dir=await mkdtemp('/tmp/fenbi-real-'),server=createServer({dataDirectory:dir});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:browserExecutable()}),page=await browser.newPage();
for(const [url,file]of [['pdf.min.mjs','pdf-4.10.38.mjs'],['pdf.worker.min.mjs','pdf-worker-4.10.38.mjs']])await page.route(`**/pdfjs-dist@4.10.38/build/${url}`,async r=>r.fulfill({contentType:'text/javascript',headers:{'access-control-allow-origin':'*'},body:await readFile(await ensureVendorFile(file),'utf8')}));
try{await page.goto(`http://127.0.0.1:${server.address().port}`);await page.evaluate(()=>{const i=document.createElement('input');i.type='file';i.id='real-file';document.body.append(i)});
const pdfDir=process.env.ZHIJIN_REAL_PDF_DIR||'/Users/jens/Documents/行测';
const missing=['图形高分训练第三场课前练习','每日演练','2027年国考第四十二季行测模考大赛（行政执法类）'].filter(n=>!existsSync(`${pdfDir}/${n}.pdf`));
if(missing.length===3){console.log('SKIP three real PDFs not available on this machine (set ZHIJIN_REAL_PDF_DIR to run)');process.exit(0);}
if(missing.length)console.warn('缺少真实PDF，跳过：'+missing.join('、'));
for(const name of ['图形高分训练第三场课前练习','每日演练','2027年国考第四十二季行测模考大赛（行政执法类）']){
if(missing.includes(name))continue;
await page.locator('#real-file').setInputFiles(`${pdfDir}/${name}.pdf`);
const result=await page.evaluate(async()=>{const {readQuestionFiles}=await import('/question-files.mjs');const r=await readQuestionFiles(document.querySelector('#real-file').files);window.result=r;return {questions:r.candidates.map(q=>({no:q.qno,module:q.module,point:q.point,stem:q.stem,material:q.material?.slice(0,90),options:q.options,answer:q.correctAnswer,sourcePages:q.sourcePageNumbers,whole:!!q.questionImageId,stemImage:!!q.stemImageId,materialImage:!!q.materialImageId,optionImages:Object.keys(q.optionImageIds||{}),edits:q.imageEdits})),warnings:r.warnings,images:Object.keys(r.images).length,bytes:Object.values(r.images).reduce((n,s)=>n+s.length,0)}});
assert.equal(result.questions.length, name==='每日演练'?25:name.startsWith('2027')?130:20);assert.ok(result.questions.every(q=>q.whole&&q.answer));if(name==='每日演练')assert.ok(result.questions.every(q=>q.module==='言语理解'));if(name.startsWith('2027')){assert.equal(result.questions.filter(q=>q.module==='资料分析').length,20);assert.match(result.questions[2].options[2],/宜、错位发展/);assert.ok(result.questions.filter(q=>q.module==='资料分析').every(q=>q.material));}assert.ok(result.bytes<40*1024*1024);
if(name.startsWith('图形')){const sizes=await page.evaluate(async()=>Promise.all(result.candidates.slice(0,2).flatMap(q=>Object.values(q.optionImageIds||{})).map(async id=>{const img=new Image();img.src=result.images[id];await img.decode();return [img.naturalWidth,img.naturalHeight];})));assert.equal(sizes.length,8);assert.ok(sizes.every(([w,h])=>w>50&&h>40),'图形选项应保留图案而非只截取字母');}
await writeFile(`/tmp/${name}-识别.json`,JSON.stringify(result,null,2));console.log(name,JSON.stringify({count:result.questions.length,modules:result.questions.reduce((o,q)=>(o[q.module]=(o[q.module]||0)+1,o),{}),missing:result.questions.filter(q=>!q.whole||!q.answer).map(q=>q.no),options:result.questions.slice(0,3).map(q=>[q.no,q.options,q.optionImages]),warnings:result.warnings}));
await page.evaluate(()=>{document.body.innerHTML='<div id="samples"></div>';const qs=result.candidates.filter(q=>q.point==='图形推理'||q.module==='资料分析').slice(0,2);for(const q of qs.length?qs:result.candidates.slice(0,2)){const a=document.createElement('article');a.innerHTML=`<h2>第${q.qno}题 整题</h2><img width="550" src="${result.images[q.questionImageId]}"><h3>选项图</h3>`+Object.entries(q.optionImageIds||{}).map(([k,id])=>`<span>${k}</span><img width="180" src="${result.images[id]}">`).join('');document.body.append(a)}});
await page.screenshot({path:`/tmp/${name}-识别.png`,fullPage:true});await page.goto(`http://127.0.0.1:${server.address().port}`);await page.evaluate(()=>{const i=document.createElement('input');i.type='file';i.id='real-file';document.body.append(i)});
}
}finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
