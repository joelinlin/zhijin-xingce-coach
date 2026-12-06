import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readdir,readFile,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {chromium,browserExecutable} from './browser-runtime.mjs';
import {createServer} from '../server.mjs';
import {LocalStore} from '../backend/local-store.mjs';
// 私人材料仅由环境变量提供，测试不写真实账户，输出不进入版本库。
const input=process.env.ZHIJIN_EVIDENCE_DIR;
if(!input)throw Error('请设置 ZHIJIN_EVIDENCE_DIR 指向私人的历史作答包目录');
const files=(await readdir(input)).filter(n=>/^[AXM]\d\d_.*\.json$/.test(n)).sort().map(n=>path.resolve(input,n));
const expected=(await Promise.all(files.map(async f=>JSON.parse(await readFile(f,'utf8'))))).flatMap(a=>a.wrongQuestions);
assert.ok(files.length&&expected.length);
const out=path.resolve('test-results/private-import-e2e');await mkdir(out,{recursive:true});
const dir=await mkdtemp('/tmp/zhijin-real-isolated-'),store=new LocalStore(dir),server=createServer({dataDirectory:dir});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:browserExecutable()}),page=await browser.newPage({viewport:{width:1194,height:834},acceptDownloads:true});
page.setDefaultTimeout(180000);const errors=[],results=[],blockedModules=[];page.on('pageerror',e=>errors.push(e.message));
async function archive(){return (await store.get('local-user','legacy')).archive;}
async function open(){console.log('OPEN batch');await page.locator('[data-action="study:tools-menu"]').click();await page.locator('[data-action="study:question-batch"]').click();}
try{
 await page.goto(`http://127.0.0.1:${server.address().port}/#review`,{waitUntil:'networkidle'});
 for(const label of ['first','duplicate']){
  await open();await page.evaluate(()=>{window.importActions=[];document.addEventListener('change',e=>{if(e.target.name==='files')importActions.push('files');if(e.target.name==='confirmed')importActions.push('confirmed');});document.addEventListener('click',e=>{if(e.target.closest('#capture-import-source [type=submit]'))importActions.push('manual-parse');if(e.target.closest('#capture-import-preview [type=submit]'))importActions.push('save');});});const start=Date.now();await page.locator('[name=files]').setInputFiles(files);
  await page.locator('#capture-import-preview').waitFor();
  const previewMs=Date.now()-start;const previewText=await page.locator('#modal').innerText();assert.match(previewText,/冲突 0 项/);assert.match(previewText,new RegExp('核对历史备份 · '+expected.length+' 题'));console.log('PREVIEW',label,previewMs);await page.screenshot({path:out+'/'+label+'-preview.png'});
  await page.locator('[name=confirmed]').check();const save=Date.now();await page.locator('#capture-import-preview [type=submit]').click();await page.getByRole('heading',{name:'导入完成',exact:true}).waitFor();
  const actions=await page.evaluate(()=>importActions);assert.deepEqual(actions,['files','confirmed','save']);const summary=await page.locator('#modal').innerText();results.push({label,actions,requiredActions:actions.length,manualParseClicks:actions.filter(x=>x==='manual-parse').length,previewMs,saveMs:Date.now()-save,summary});assert.match(summary,new RegExp('分类待核 '+expected.filter(q=>!q.classificationConfirmed).length+' 题'));const batchLink=page.locator('[data-action="study:import-result-original"]');assert.equal((await batchLink.getAttribute('data-ids')).split(',').length,expected.length);if(label==='duplicate')assert.match(summary,new RegExp('历史关联 '+expected.length+' 题'));
  await page.screenshot({path:out+'/'+label+'-saved.png'});await page.reload({waitUntil:'networkidle'});
  const saved=await archive();assert.equal(saved.wrongQuestions.length,expected.length);assert.equal(saved.reviewRecords.length,0);
  for(const original of expected){const q=saved.wrongQuestions.find(q=>q.id===original.id);assert.ok(q,original.id);for(const key of ['stage','status','classificationConfirmed','point','notes','sourceAttempts','trainingPriority'])assert.deepEqual(q[key],original[key],key+':'+q.id);}
  results.at(-1).questions=saved.wrongQuestions.length;results.at(-1).attempts=saved.wrongQuestions.reduce((n,q)=>n+(q.sourceAttempts?.length||0),0);
  console.log('PASS',label,results.at(-1).questions,'questions',previewMs,'ms preview',results.at(-1).saveMs,'ms save');
 }
 // 构造第二份来源仅用于隔离验收，不是新增真实作答记录。
 const base=(await archive()).wrongQuestions.find(q=>q.sourceAttempts?.length),second=structuredClone(base),prior=structuredClone(base);
 second.sourceAttempts=[{...base.sourceAttempts[0],id:'isolated-second-source',sourceHash:'isolated-second-file',sourceFile:'第二来源隔离验收',questionNumber:base.qno}];
 const secondFile={name:'第二来源_隔离验收.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({kind:'zhijin-evidence-import',wrongQuestions:[second],reviewRecords:[],_images:{}}))};
 for(let i=0;i<2;i++){
  await open();await page.locator('[name=files]').setInputFiles(secondFile);await page.locator('#capture-import-preview').waitFor();await page.locator('[name=confirmed]').check();await page.locator('#capture-import-preview [type=submit]').click();await page.getByRole('heading',{name:'导入完成',exact:true}).waitFor();await page.reload({waitUntil:'networkidle'});
  const a=await archive(),q=a.wrongQuestions.find(q=>q.id===base.id);assert.equal(a.wrongQuestions.length,expected.length);assert.equal(q.sourceAttempts.length,prior.sourceAttempts.length+1);for(const field of ['stage','status','classificationConfirmed','point','notes'])assert.deepEqual(q[field],prior[field]);assert.equal(a.reviewRecords.length,0);
 }
 console.log('PASS isolated second-source history retained once; original gates and confirmed fields unchanged');
 // 真实包题面均保留待核状态：逐模块验证不被导入成功误当作独立通过。
 await page.goto(`http://127.0.0.1:${server.address().port}/#practice`,{waitUntil:'networkidle'});
 await page.locator('[name=queue-mode]').selectOption('all');
 for(const module of [...new Set(expected.map(q=>q.module))]){
  await page.locator('[name=queue-module]').selectOption(module);
  const start=page.locator('[data-action="study:original"]').first(),id=await start.getAttribute('data-id');
  const before=(await archive()).wrongQuestions.find(q=>q.id===id);
  await start.click();await page.locator('.rw-workbench').waitFor();
  for(const name of ['material','stem','options'])assert.equal(await page.locator(`[data-rw-section=${name}]`).count(),1);
  assert.equal(await page.locator('[name=cause]').count(),0);assert.equal(await page.locator('.rw-old-notes').count(),0);
  await page.locator('[data-redo=answer]').first().click();await page.locator('[name=mode]').selectOption('independent');
  await page.locator('[name=reason]').fill('隔离验收：题面待核状态不得计为独立通过。');await page.locator('[data-redo=commit]').click();
  await page.getByText(/题面尚未完整/).waitFor();assert.equal((await archive()).reviewRecords.length,0);
  await page.screenshot({path:out+'/'+module+'-blocked.png'});await page.locator('[data-redo=pause]').first().click();
  assert.deepEqual((await archive()).wrongQuestions.find(q=>q.id===id),before);blockedModules.push(module);
 }
 assert.deepEqual(errors,[]);await writeFile(out+'/result.json',JSON.stringify({scope:'真实历史作答包，经生产应用入口与真实本地API保存；临时隔离数据库，非本人账户',files:files.length,results,blockedModules,errors},null,2));
} catch(error){await page.screenshot({path:out+'/failure.png'});await writeFile(out+'/failure.txt',await page.locator('body').innerText());throw error;}
finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
