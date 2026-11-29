import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import {createServer} from '../server.mjs';
import {LocalStore} from '../backend/local-store.mjs';
const dir=await mkdtemp('/tmp/zhijin49-rescreen-'),out=fileURLToPath(new URL('../test-results/rescreen49/',import.meta.url));await mkdir(out,{recursive:true});
const q={id:'closed',module:'判断推理',point:'类比推理',cause:'关系判断',calcCause:'工具关系',stem:'验收构造题：医生：听诊器，与哪组关系相似？',materialRequired:false,options:['木匠：锯子','医院：医生','教师：学校','水果：苹果'],correctAnswer:'A',myAnswer:'B',stage:3,status:'复习中',nextReview:'2026-12-20',notes:['不可提前暴露的旧笔记'],workbenchReview:{attemptId:'old-attribution',fields:{module:'判断推理',point:'类比推理',cause:'关系判断',calcCause:'工具关系',nextAction:'先造使用关系句'}}};
const store=new LocalStore(dir);await store.put('local-user','legacy',0,{wrongQuestions:[q,{...q,id:'pending',stage:0,status:'待复盘'},{...q,id:'other',workbenchReview:undefined,module:'言语理解',point:'中心理解',cause:'范围扩大',calcCause:'主体',stage:5,status:'已掌握'},{...q,id:'invalid',status:'未知'},...['guess-wrong','memory-wrong','guess-hit','memory-hit','unknown-answer','unfinished','incomplete'].map(id=>({...q,id,correctAnswer:id==='unknown-answer'?'':q.correctAnswer,materialRequired:id==='incomplete'}))],reviewRecords:[],rescreenRecords:[],_images:{}});
const server=createServer({dataDirectory:dir});await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}),page=await browser.newPage({viewport:{width:1194,height:834},reducedMotion:'reduce'});page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',e=>errors.push(e.message));const archive=async()=>(await store.get('local-user','legacy')).archive,redo=n=>page.locator(`[data-redo="${n}"]`),action=(kind,id)=>page.locator(`[data-action="study:${kind}"][data-id="${id}"]`),step=async(n,fn)=>{await fn();console.log('PASS '+n);};
async function waitCount(kind,n){for(let i=0;i<100;i++){if((await archive())[kind].length===n)return;await page.waitForTimeout(50);}throw Error('未保存 '+kind);}
async function answer(letter,mode='independent'){await redo('answer').filter({hasText:new RegExp('^'+letter)}).click();await page.locator('[name=mode]').selectOption(mode);await page.locator('[name=reason]').fill('职业使用工具，木匠使用锯子，与医生使用听诊器一致。');await redo('commit').click();}
async function deep(){await page.locator('[name=cause]').selectOption({index:1});await page.locator('[name=calcCause]').selectOption({index:1});await page.locator('[name=fault]').fill('把工具对应误判为机构包含');await page.locator('[name=nextAction]').fill('先造使用关系句，再比较工具与机构');}
try{
 await page.goto(url+'/#practice',{waitUntil:'networkidle'});
 await step('有效闭环资格和模块考点两级错因联动筛选',async()=>{
  await page.locator('[name=queue-mode]').selectOption('rescreen');assert.equal(await action('rescreen','pending').count(),0);assert.equal(await action('rescreen','invalid').count(),0);assert.equal(await action('rescreen','other').count(),1);
  await page.locator('[name=queue-module]').selectOption('判断推理');await page.locator('[name=queue-point]').selectOption('类比推理');await page.locator('[name=queue-cause]').selectOption('关系判断');await page.locator('[name=queue-detail]').selectOption('工具关系');assert.equal(await action('rescreen','closed').count(),1);assert.equal(await action('rescreen','other').count(),0);await page.screenshot({path:out+'ipad-filters.png'});
 });
 await step('先独立作答，材料题干选项画布齐备，旧笔记归因隐藏',async()=>{
  await action('rescreen','closed').click();assert.match(await page.locator('#modal').innerText(),/错题重刷/);assert.doesNotMatch(await page.locator('#modal').innerText(),/不可提前暴露的旧笔记|工具关系|先造使用关系句/);for(const section of ['material','stem','options'])assert.equal(await page.locator(`[data-rw-section=${section}]`).count(),1);assert.ok(await page.locator('canvas').count()>0);await answer('A');await page.locator('[name=canExplain]').check();await redo('save').click();await waitCount('rescreenRecords',1);
  const a=await archive();assert.equal(a.reviewRecords.length,0);assert.equal(a.rescreenRecords[0].passed,true);assert.equal(a.wrongQuestions[0].stage,3);assert.equal(a.wrongQuestions[0].nextReview,'2026-12-20');assert.equal(a.wrongQuestions[0].workbenchReview.attemptId,'old-attribution');assert.equal(await action('rescreen','closed').count(),1);
 });
 await step('第二次独立重刷答错，保存归因后打回，移出闭环队列',async()=>{
  await action('rescreen','closed').click();assert.equal(await page.locator('[name=reason]').inputValue(),'');await answer('B');await deep();await redo('save').click();await waitCount('rescreenRecords',2);const a=await archive();assert.equal(a.rescreenRecords[1].result,'reset');assert.equal(a.rescreenRecords[1].beforeStage,3);assert.equal(a.rescreenRecords[1].afterStage,0);assert.equal(a.wrongQuestions[0].stage,0);assert.equal(a.wrongQuestions[0].status,'待复盘');assert.equal(await action('rescreen','closed').count(),0);
 });
 await step('重刷打回后重新走第一关；原题草稿不会因入口变化改记',async()=>{
  await page.locator('[name=queue-mode]').selectOption('all');await page.locator('[name=queue-module]').selectOption('all');await action('original','closed').click();await answer('A');await page.locator('[name=canExplain]').check();await redo('save').click();await waitCount('reviewRecords',1);assert.equal((await archive()).wrongQuestions[0].stage,2);
  await action('original','closed').click();await page.locator('[name=reason]').fill('尚未完成的原题复习草稿');await redo('pause').first().click();await action('rescreen','closed').click();assert.match(await page.locator('[name=reason]').inputValue(),/尚未完成/);assert.doesNotMatch(await page.locator('#modal h2').innerText(),/错题重刷/);await redo('pause').first().click();
 });
 await step('手机筛选和独立重刷题面无横向溢出',async()=>{
  await page.setViewportSize({width:390,height:844});await page.locator('[name=queue-mode]').selectOption('rescreen');await page.waitForTimeout(300);await page.screenshot({path:out+'phone-filters.png'});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);await action('rescreen','other').click();await page.screenshot({path:out+'phone-redo.png'});assert.equal(await page.locator('#modal .modal-body').evaluate(e=>e.scrollWidth>e.clientWidth+1),false);
 });
 await step('猜错和记忆错打回；命中、未作答、未核实不冒充独立通过或错答',async()=>{
  await redo('pause').first().click();await page.setViewportSize({width:1194,height:834});await page.locator('[name=queue-mode]').selectOption('rescreen');let count=2;
  for(const [id,mode,letter,reset] of [['guess-wrong','guess','B',true],['memory-wrong','remembered','B',true],['guess-hit','guess','A',false],['memory-hit','remembered','A',false],['unknown-answer','guess','B',false],['unfinished','unfinished',null,false],['incomplete','guess','B',false]]){
   await action('rescreen',id).click();if(letter)await answer(letter,mode);else{await page.locator('[name=mode]').selectOption(mode);await redo('commit').click();}
   assert.equal(await page.locator('[name=canExplain]').isDisabled(),true);if(id==='guess-wrong'){assert.match(await page.locator('#modal').innerText(),/包括猜错或记忆错误/);await page.screenshot({path:out+'guess-wrong-reset.png'});}
   await redo('save').click();await waitCount('rescreenRecords',++count);const a=await archive(),saved=a.wrongQuestions.find(q=>q.id===id),r=a.rescreenRecords.at(-1);assert.equal(saved.stage,reset?0:3);assert.equal(r.result,reset?'reset':'unverified');assert.equal(r.passed,false);assert.equal(r.independent,false);assert.equal(r.correct,['unknown-answer','unfinished','incomplete'].includes(id)?null:letter==='A');assert.equal(r.answer,letter||'');assert.equal(r.answerMode,mode);if(!reset)assert.equal(saved.nextReview,'2026-12-20');
  }
 });assert.deepEqual(errors,[]);console.log('Screenshots: '+out);
}finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
