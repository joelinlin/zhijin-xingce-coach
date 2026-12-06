import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { chromium, browserExecutable } from './browser-runtime.mjs';import { ensureVendorFile } from './vendor-runtime.mjs';
import { createServer } from '../server.mjs';
const directory = await mkdtemp('/tmp/zhijin-capture-test-'), server = createServer({dataDirectory:directory});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const browser = await chromium.launch({headless:true,executablePath:browserExecutable()});
const page = await browser.newPage({viewport:{width:834,height:1112}}), origin = `http://127.0.0.1:${server.address().port}`;
const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=';
await page.route('**/capture-harness',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/question-capture.css"><button id="new">收题</button><button id="batch">批量</button><dialog id="modal"></dialog><div id="result"></div><script type="module">import {createQuestionCapture} from '/question-capture.mjs';window.raw={wrongQuestions:[],reviewRecords:[],_images:{}};window.capture=createQuestionCapture({getArchive:()=>raw,saveArchive:async value=>{window.raw=value},imageMarkup:()=>'',openModal:(title,body)=>{const dialog=document.querySelector('#modal');dialog.innerHTML='<h2>'+title+'</h2><div class="modal-body">'+body+'</div>';if(!dialog.open)dialog.showModal()},notify:text=>document.querySelector('#result').textContent=text,onSaved:()=>{}});document.querySelector('#new').onclick=()=>capture.open();document.querySelector('#batch').onclick=()=>capture.openImport();</script>`}));
try {
  await page.goto(`${origin}/capture-harness`,{waitUntil:'networkidle'});
  await page.locator('#new').click();
  await page.locator('[name="whole"]').fill('这道题应该选哪一项？\nA.甲 B.乙 C.丙 D.丁\n正确答案：B\n你的答案：C');
  await page.locator('#question-capture-form [type="submit"]').click();
  await page.waitForFunction(()=>window.raw.wrongQuestions.length===1);
  let q=await page.evaluate(()=>raw.wrongQuestions[0]);
  assert.equal(q.correctAnswer,'B');assert.equal(q.myAnswer,'C');assert.equal(q.stem,'这道题应该选哪一项？');assert.equal(q.module,'');assert.equal(q.point,'');
  console.log('PASS pasted full question saves without required classification or extra split click');

  await page.evaluate(pixel=>{const q=raw.wrongQuestions[0];q.module='言语理解与表达';q.noteImageIds={custom:'old-note',5:'second-note'};q.notes=['原笔记'];q.stage=2;q.status='复习中';q.nextReview='2026-12-01';raw._images['old-note']=pixel;raw._images['second-note']=pixel;capture.open(q.id)},pixel);
  await page.locator('summary').filter({hasText:'原复盘笔记与笔记图'}).click();
  await page.locator('[name="noteImages"]').setInputFiles({name:'note.png',mimeType:'image/png',buffer:Buffer.from(pixel.split(',')[1],'base64')});
  await page.locator('#question-capture-form [type="submit"]').click();
  await page.waitForFunction(()=>Object.keys(raw.wrongQuestions[0].noteImageIds).length===3);
  q=await page.evaluate(()=>raw.wrongQuestions[0]);
  assert.equal(q.module,'言语理解与表达');assert.equal(q.noteImageIds.custom,'old-note');assert.equal(q.noteImageIds[5],'second-note');assert.ok(q.noteImageIds[6]);assert.deepEqual(q.notes,['原笔记']);assert.equal(q.stage,2);assert.equal(q.nextReview,'2026-12-01');
  console.log('PASS editing retains legacy module, image map keys, review notes and progression');

  await page.locator('#new').click();
  await page.locator('[name="stemImage"]').setInputFiles({name:'question.png',mimeType:'image/png',buffer:Buffer.from(pixel.split(',')[1],'base64')});
  await page.locator('[data-capture-images] img').waitFor();
  await page.locator('#question-capture-form [type="submit"]').click();
  await page.waitForFunction(()=>raw.wrongQuestions.length===2);
  q=await page.evaluate(()=>raw.wrongQuestions[1]);assert.equal(q.stem,'');assert.ok(q.questionImageId);assert.equal(q.imageAnswerSafe,false);
  console.log('PASS image-only capture retained with pending safety check and no fabricated text');

  await page.locator('#batch').click();
  await page.locator('[name="text"]').fill('题干\t材料\t模块\tA\tB\tC\tD\t正确答案\t我的答案\n第一道慢题\t共用材料\t资料分析\t甲\t乙\t丙\t丁\tB\tB\n第二道题\t共用材料\t资料分析\t甲\t乙\t丙\t丁\tC\tB');
  await page.locator('#capture-import-source [type="submit"]').click();
  await page.locator('#capture-import-preview').waitFor();
  assert.equal(await page.locator('textarea[name^="material:"]').count(),1);
  await page.locator('summary').filter({hasText:'共享材料：'}).click();await page.locator('[name="material:0"]').fill('统一修正的材料');
  // 导入复盘过滤默认开启：答对且无用时记录的题会被过滤，这里取消勾选以验证不过滤路径
  await page.locator('[name="filterAnswered"]').uncheck();
  await page.locator('[name="confirmed"]').check();await page.locator('#capture-import-preview [type="submit"]').click();
  await page.waitForFunction(()=>raw.wrongQuestions.length===4);
  const added=await page.evaluate(()=>raw.wrongQuestions.slice(2));assert.ok(added.every(q=>q.material==='统一修正的材料'));assert.equal(added[0].myAnswer,added[0].correctAnswer);
  console.log('PASS batch capture edits shared material once and retains slow correct questions');

  // The actual pinned PDF.js runs against a generated two-page PDF; CDN requests use cached bundles.
  await page.route('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs', async route => route.fulfill({contentType:'text/javascript',headers:{'access-control-allow-origin':'*'},body:await readFile(await ensureVendorFile('pdf-4.10.38.mjs'),'utf8')}));
  await page.route('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs', async route => route.fulfill({contentType:'text/javascript',headers:{'access-control-allow-origin':'*'},body:await readFile(await ensureVendorFile('pdf-worker-4.10.38.mjs'),'utf8')}));
  await page.route('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/standard_fonts/**', route => route.abort());
  const streams=[
    'BT /F1 12 Tf 50 250 Td (1. Select the matching graph shown here.) Tj 0 -50 Td (A. Alpha) Tj 0 -50 Td (B. Beta) Tj ET',
    'BT /F1 12 Tf 50 750 Td (C. Gamma) Tj 0 -50 Td (D. Delta) Tj 0 -100 Td (2. Select another option.) Tj 0 -40 Td (A. First B. Second C. Third D. Fourth) Tj ET'
  ];
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>'];
  streams.forEach((content,i)=>{objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 7 0 R >> >> /Contents ${4+i*2} 0 R >>`);objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)});
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');let pdf='%PDF-1.4\n',offsets=[0];
  objects.forEach((object,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${i+1} 0 obj\n${object}\nendobj\n`});const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;for(const n of offsets.slice(1))pdf+=`${String(n).padStart(10,'0')} 00000 n \n`;pdf+=`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  await page.locator('#batch').click();await page.locator('[name=autoPrepare]').uncheck();await page.locator('[name="files"]').setInputFiles({name:'资料分析跨页测试.pdf',mimeType:'application/pdf',buffer:Buffer.from(pdf)});
  await page.locator('#capture-import-source [type="submit"]').click();await page.locator('#capture-import-preview').waitFor({timeout:30000});
  assert.equal(await page.locator('.capture-candidate').count(),2);
  assert.equal(await page.locator('.capture-candidate:not([hidden]) img').count(),6); // 当前候选懒加载，不预渲染隐藏题图
  assert.equal(await page.locator('.capture-candidate:not([hidden])').count(),1);
  assert.equal(await page.locator('[name="0:option2"]').inputValue(),'Gamma');
  assert.equal(await page.locator('[name="0:option3"]').inputValue(),'Delta');
  await page.locator('[name="confirmed"]').check();await page.locator('#capture-import-preview [type="submit"]').click();await page.waitForFunction(()=>raw.wrongQuestions.length===6);
  const pdfQuestions=await page.evaluate(()=>raw.wrongQuestions.slice(4));assert.equal(pdfQuestions[0].captureMode,'stacked');assert.ok(pdfQuestions.every(q=>q.questionImageId));assert.ok(pdfQuestions.every(q=>q.imageAnswerSafe===false));assert.ok(pdfQuestions.every(q=>Object.keys(q.optionImageIds||{}).length===4));
  assert.ok(await page.evaluate(()=>raw.wrongQuestions.slice(4).every(q=>raw._images[q.questionImageId]?.startsWith('data:image/'))));
  console.log('PASS actual PDF.js parses two pages, stitches cross-page ABCD, saves intact image references');

  await page.setViewportSize({width:390,height:844});await page.locator('#new').click();
  assert.ok(await page.evaluate(()=>document.querySelector('#modal').getBoundingClientRect().width<=390));
  const overflow=await page.locator('.question-capture').evaluate(el=>el.scrollWidth>el.clientWidth+2);assert.equal(overflow,false);
  await page.screenshot({path:'/tmp/zhijin-capture-test-phone.png'});
  assert.deepEqual(errors,[]);
  console.log('PASS phone capture layout has no horizontal overflow or JavaScript errors');
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));await rm(directory,{recursive:true,force:true});}
