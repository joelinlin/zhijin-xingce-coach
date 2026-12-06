import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {chromium,browserExecutable} from './browser-runtime.mjs';
import {createServer} from '../server.mjs';
const dataDirectory=await mkdtemp('/tmp/zhijin-classification-'),artifacts=await mkdtemp('/tmp/zhijin-classification-evidence-');
const server=createServer({dataDirectory});await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const browser=await chromium.launch({headless:true,executablePath:browserExecutable()}),page=await browser.newPage({viewport:{width:1194,height:834},hasTouch:true});const errors=[];page.on('pageerror',e=>errors.push(e.message));
const origin=`http://127.0.0.1:${server.address().port}`;
try{
 await page.route('**/classification-harness',r=>r.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/question-capture.css"><button id="batch">导入</button><dialog id="modal"></dialog><p id="notice"></p><script type="module">import {createQuestionCapture} from '/question-capture.mjs';window.raw={wrongQuestions:[],reviewRecords:[],_images:{}};window.capture=createQuestionCapture({getArchive:()=>raw,saveArchive:async x=>window.raw=x,openModal:(title,body)=>{let d=document.querySelector('#modal');d.innerHTML='<h2>'+title+'</h2><div class="modal-body">'+body+'</div>';if(!d.open)d.showModal()},notify:s=>document.querySelector('#notice').textContent=s});document.querySelector('#batch').onclick=()=>capture.openImport();</script>`}));
 await page.goto(origin+'/classification-harness',{waitUntil:'networkidle'});await page.locator('#batch').click();
 await page.locator('#capture-import-source textarea').fill('一、判断推理\n1. 以下哪项最能削弱上述观点？\nA.甲 B.乙 C.丙 D.丁\n正确答案：A\n你的答案：B');
 await page.locator('#capture-import-source [type="submit"]').click();await page.locator('#capture-import-preview').waitFor();
 assert.equal(await page.locator('[name="0:point"]').inputValue(),'削弱论证');
 assert.equal(await page.locator('[name="0:classificationConfirmed"]').isChecked(),false);
 await page.locator('[name="0:classificationConfirmed"]').check();await page.locator('[name="0:stem"]').fill('以下哪项最能加强上述观点？');
 assert.equal(await page.locator('[name="0:classificationConfirmed"]').isChecked(),false);
 await page.locator('[data-batch-classify="0"]').click();assert.equal(await page.locator('[name="0:point"]').inputValue(),'加强论证');
 await page.locator('[name="0:classificationConfirmed"]').check();await page.screenshot({path:artifacts+'/ipad.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});assert.equal(await page.locator('.question-capture').evaluate(el=>el.scrollWidth>el.clientWidth+1),false);await page.screenshot({path:artifacts+'/phone.png',fullPage:true});
 await page.locator('[name="confirmed"]').check();await page.locator('#capture-import-preview [type="submit"]').click();
 await page.waitForFunction(()=>raw.wrongQuestions.length===1);const saved=await page.evaluate(()=>raw.wrongQuestions[0]);assert.equal(saved.point,'加强论证');assert.equal(saved.originalModule,'判断推理');assert.equal(saved.classificationConfirmed,true);assert.equal(saved.classification.reviewRequired,false);
 await page.evaluate(()=>capture.open(raw.wrongQuestions[0].id));await page.locator('#question-capture-form').waitFor();assert.equal(await page.locator('[name="classificationConfirmed"]').isChecked(),true);
 await page.locator('[name="stem"]').fill('以下哪项最能削弱上述观点？');assert.equal(await page.locator('[name="classificationConfirmed"]').isChecked(),false);
 if(process.env.ZHIJIN_CLASSIFICATION_PDF){await page.goto(origin+'/classification-harness',{waitUntil:'networkidle'});await page.locator('#batch').click();await page.locator('[name=autoPrepare]').uncheck();await page.locator('[name="files"]').setInputFiles(process.env.ZHIJIN_CLASSIFICATION_PDF);await page.locator('#capture-import-source [type="submit"]').click();await page.locator('#capture-import-preview').waitFor({timeout:180000});const candidates=await page.locator('.capture-candidate').count();assert.ok(candidates>0);await writeFile(artifacts+'/real-pdf.txt',await page.locator('#capture-import-preview').innerText());console.log('REAL PDF candidates',candidates);await page.screenshot({path:artifacts+'/real-pdf.png'});}
 assert.deepEqual(errors,[]);console.log('PASS 分类候选→人工确认→改题撤销确认→重新识别→批量保存→旧题编辑；iPad/手机无横向溢出。');
 await page.goto(origin+'/#practice',{waitUntil:'networkidle'});await page.getByRole('button',{name:'新增题目',exact:true}).click();await page.locator('#question-capture-form').waitFor();assert.equal(await page.locator('[name="classificationConfirmed"]').isChecked(),false);await writeFile(artifacts+'/app-state.txt',await page.locator('body').innerText());await page.screenshot({path:artifacts+'/app-entry.png'});console.log('APP ERRORS',JSON.stringify(errors));console.log('EVIDENCE',artifacts);
}finally{await browser.close();await new Promise(r=>server.close(r));await rm(dataDirectory,{recursive:true,force:true});}
