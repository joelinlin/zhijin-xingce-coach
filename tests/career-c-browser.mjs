import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readFile,writeFile} from 'node:fs/promises';
import {chromium,browserExecutable} from './browser-runtime.mjs';
import {createServer} from '../server.mjs';
import {LocalStore} from '../backend/local-store.mjs';
const dir=await mkdtemp('/tmp/zhijin-c-profile-'),out='test-results/c410-navigation';await mkdir(out,{recursive:true});
const store=new LocalStore(dir),server=createServer({dataDirectory:dir});
const base={module:'综合分析',point:'变量控制与对照',stem:'隔离验收题，实验应控制哪些变量？',options:['甲','乙','丙','丁'],correctAnswer:'A',stage:2,status:'复习中',nextReview:'2026-12-09',notes:['原有笔记'],createdAt:'2026-12-07'};
const original={wrongQuestions:[{...base,id:'c-one',examProfile:'职测C',examId:'career-c',originalModule:'综合分析'},{...base,id:'a-one',examProfile:'职测A',examId:'career-a'}],reviewRecords:[],_images:{}};
await store.put('local-user','legacy',0,original);await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:browserExecutable()}),page=await browser.newPage({viewport:{width:1194,height:834},acceptDownloads:true,reducedMotion:'reduce'}),errors=[];page.on('pageerror',e=>errors.push(e.message));
const url=`http://127.0.0.1:${server.address().port}`;
try{
 await page.goto(url+'/#practice',{waitUntil:'networkidle'});await page.locator('[name=queue-mode]').selectOption('rescreen');await page.locator('[name=queue-exam]').selectOption('职测C');assert.equal(await page.locator('.queue-list .review-card').count(),1);assert.equal(await page.locator('[data-action="study:rescreen"][data-id="a-one"]').count(),0);
 await page.locator('[data-action="study:methods"]').click();await page.locator('[data-kb-exam]').selectOption('职测C');await page.locator('[data-rw-method-search]').fill('变量控制与对照');await page.locator('.kb-reader [data-topic-open]').first().click();assert.match(await page.locator('.kb-reader').innerText(),/自变量|因变量/);await page.locator('.kb-reader details').filter({has:page.locator('summary', {hasText:'个人笔记与待核线索'})}).locator('summary').click();assert.match(await page.locator('.kb-reader').innerText(),/原有笔记/);
 for(const width of [1440,1194,390]){await page.setViewportSize({width,height:844});assert.equal(await page.locator('#modal .modal-body').evaluate(e=>e.scrollWidth>e.clientWidth+1),false);await page.screenshot({path:`${out}/method-${width}.png`});}
 await page.keyboard.press('Escape');await page.setViewportSize({width:1194,height:834});await page.goto(url+'/#practice',{waitUntil:'networkidle'});await page.locator('[data-action="study:insights"]').first().click();await page.locator('#insight-filter [name=exam]').selectOption('职测C');await page.locator('#insight-filter [type=submit]').click();assert.match(await page.locator('#insight-exports').innerText(),/当前题目范围 1 道 · 职测C/);
 const download=page.waitForEvent('download');await page.locator('[data-insight=csv]').click();const csv=await download;const csvPath=out+'/c-only.csv';await csv.saveAs(csvPath);const contents=await readFile(csvPath,'utf8');assert.match(contents,/c-one/);assert.doesNotMatch(contents,/a-one/);assert.match(contents,/职测C/);
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:out+'/stats-phone.png'});await page.keyboard.press('Escape');await page.goto(url+'/#tactics',{waitUntil:'networkidle'});
 const select=page.locator('#exam-select');await select.selectOption('career-c');assert.equal(await page.locator('[name=totalMinutes]').inputValue(),'90');assert.equal(await page.locator('[name=cardMinutes]').inputValue(),'10');assert.deepEqual(await page.locator('#exam-form [name^=module]').evaluateAll(es=>es.map(e=>e.value)),['政治理论与常识','言语理解','数量分析','判断推理','综合分析','机动检查']);
 await page.reload({waitUntil:'networkidle'});assert.equal(await page.locator('[name=totalMinutes]').inputValue(),'90');
 // 隔离库模拟误改，再通过应用历史入口恢复C/A原记录；当前副本先下载。
 const beforeRecovery=await store.get('local-user','legacy');await store.put('local-user','legacy',beforeRecovery.revision,{...beforeRecovery.archive,wrongQuestions:[]});await page.reload({waitUntil:'networkidle'});await page.goto(url+'/#plan',{waitUntil:'networkidle'});
 await page.locator('[data-action=history-recovery]').click();await page.locator('#recovery-kind').selectOption('legacy');await page.locator('[data-recovery-version="1"]').click();assert.equal(await page.locator('[data-history-restore]').isDisabled(),true);
 const savedCopy=page.waitForEvent('download');await page.locator('[data-history-backup]').click();await (await savedCopy).saveAs(out+'/before-recovery.json');await page.locator('[data-history-confirm]').check();await page.locator('[data-history-restore]').click();await page.locator('[data-history-message]').filter({hasText:'已恢复。'}).waitFor();await page.reload({waitUntil:'networkidle'});
 const stored=(await store.get('local-user','legacy')).archive;assert.deepEqual(stored.wrongQuestions,original.wrongQuestions);assert.deepEqual(errors,[]);await writeFile(out+'/result.json',JSON.stringify({scope:'构造数据隔离验收；不访问个人库',checks:['C重刷筛选排除A','知识路径与原笔记','桌面/iPad/手机布局','C统计与CSV不混A','90分钟考试档案重载','隔离误改后预览、备份、确认恢复C/A原题三关与笔记'],errors},null,2));console.log('PASS C档案/重刷筛选/知识路径/统计导出/布局/重载；原历史未改');
}finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
