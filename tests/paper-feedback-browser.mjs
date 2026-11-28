import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { chromium } from '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
import { createServer } from '../server.mjs';

const directory=await mkdtemp('/tmp/zhijin-paper-feedback-'),server=createServer({dataDirectory:directory});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:existsSync(chromium.executablePath())?chromium.executablePath():'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const page=await browser.newPage({viewport:{width:834,height:1112},hasTouch:true}),baseURL=`http://127.0.0.1:${server.address().port}`,errors=[];
page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('zhijin.study.v1')));
async function navigate(route){await page.goto(`${baseURL}/#${route}`,{waitUntil:'networkidle'});await page.locator('#content h1').waitFor();}
async function fill(form,values){for(const [name,value]of Object.entries(values)){const el=page.locator(`#${form} [name="${name}"]`),type=await el.evaluate(e=>e.type);if(type==='checkbox')await el.setChecked(value);else if(await el.evaluate(e=>e.tagName)==='SELECT')await el.selectOption(String(value));else await el.fill(String(value));}}
async function openPaper(source,extras={}){await page.locator('[data-action="record"]').first().click();await fill('record-form',{module:'整卷模考',source,total:130,correct:90,unanswered:0,guesses:0,minutes:110,familiarity:'unseen',complete:true,ruleConfirmed:true,paperScore:70,scoreSource:'测试完整报告',template:'海南省考·120分钟卷',cardMinutes:10,cardCompleted:true,...extras});const summary=page.locator('#record-form summary').filter({hasText:'同场模块结果与用时（选填）'});if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();}
async function submit(){await page.locator('#record-form button[type="submit"]').click();}
async function noOverflow(label){const dimensions=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));assert.ok(dimensions.scroll<=dimensions.width+1,`${label}: ${JSON.stringify(dimensions)}`);}
try{
  await page.goto(baseURL,{waitUntil:'networkidle'});await page.locator('#sync-indicator').waitFor();await navigate('tactics');await fill('exam-form',{template:'海南省考·120分钟卷',source:'测试完整报告'});await page.locator('#exam-form [type="submit"]').click();await page.waitForFunction(()=>JSON.parse(localStorage.getItem('zhijin.study.v1')).profile.examSettings.hainan.template==='海南省考·120分钟卷');await navigate('records');
  await openPaper('同模板前次整卷');
  for(const module of ['政治理论','常识判断','言语理解','数量关系','判断推理','资料分析','综合分析'])assert.equal(await page.locator(`#record-form [name="paper:${module}:total"]`).count(),1);
  await fill('record-form',{'paper:资料分析:total':20,'paper:资料分析:correct':14,'paper:资料分析:minutes':35,'paper:判断推理:total':35});await submit();await page.locator('#modal').waitFor({state:'hidden'});
  let state=await saved(),first=state.records.at(-1);
  assert.deepEqual(first.paperModules,[{module:'判断推理',total:35,correct:null,minutes:null},{module:'资料分析',total:20,correct:14,minutes:35}]);
  assert.equal(first.minutes,110);assert.equal(first.cardMinutes,10);assert.ok(!first.paperModules.some(row=>row.module==='政治理论'));
  console.log('PASS all-module paper form preserves partial evidence as null, omits empty rows and keeps card time separate');

  await openPaper('无效分项不应保存');const countBefore=(await saved()).records.length;
  await fill('record-form',{'paper:资料分析:total':80,'paper:资料分析:correct':60,'paper:资料分析:minutes':35,'paper:判断推理:total':60,'paper:判断推理:correct':20,'paper:判断推理:minutes':40});await submit();
  assert.match(await page.locator('#record-form .form-error').innerText(),/题量|总题/);assert.equal((await saved()).records.length,countBefore);
  await fill('record-form',{'paper:资料分析:total':20,'paper:资料分析:correct':17,'paper:资料分析:minutes':30,'paper:判断推理:total':35,'paper:判断推理:correct':22,'paper:判断推理:minutes':90});await submit();
  assert.match(await page.locator('#record-form .form-error').innerText(),/时间|用时|分钟/);assert.equal((await saved()).records.length,countBefore);await page.locator('#modal [data-action="close"]').first().click();
  console.log('PASS paper module totals and summed module time cannot exceed the same paper totals');

  await openPaper('同模板后次整卷',{correct:96,paperScore:74,minutes:108});await fill('record-form',{'paper:资料分析:total':20,'paper:资料分析:correct':17,'paper:资料分析:minutes':25,'paper:判断推理:total':35,'paper:判断推理:correct':25});await submit();await page.locator('#modal').waitFor({state:'hidden'});
  state=await saved();const second=state.records.at(-1);assert.equal(second.paperModules.find(row=>row.module==='判断推理').minutes,null);
  await page.locator(`[data-action="edit-record"][data-id="${second.id}"]`).click();assert.equal(await page.locator('[name="paper:资料分析:correct"]').inputValue(),'17');assert.equal(await page.locator('[name="paper:判断推理:minutes"]').inputValue(),'');await page.locator('#modal [data-action="close"]').first().click();
  await navigate('tactics');const comparison=page.locator('#paper-module-comparison');await comparison.waitFor();const text=await comparison.innerText();assert.match(text,/资料分析/);assert.match(text,/14\s*\/\s*20|70(?:\.0)?\s*%/);assert.match(text,/17\s*\/\s*20|85(?:\.0)?\s*%/);assert.match(text,/35/);assert.match(text,/25/);
  console.log('PASS saved module evidence reopens unchanged and comparable papers show accuracy and time together');

  await navigate('plan');await fill('profile-form',{dailyMinutes:360});await page.locator('#profile-form button[type="submit"]').click();await navigate('today');await page.locator('#day-mode').selectOption('mock');
  const minutes=(await page.locator('.task-time').allTextContents()).map(text=>Number.parseInt(text));assert.deepEqual(minutes,[120,90,60,45,30,15]);assert.equal(minutes.reduce((sum,n)=>sum+n,0),360);assert.equal(await page.locator('.task-row').count(),6);assert.match(await page.locator('.task-list').innerText(),/110[\s\S]*10\s*分钟/);
  console.log('PASS six-hour mock day has six concrete blocks without adding time beyond the daily budget');

  await page.setViewportSize({width:390,height:844});for(const route of ['today','tactics','report']){await navigate(route);await noOverflow(`390px ${route}`);}
  await navigate('records');await openPaper('手机分项核对');await noOverflow('390px record form');const dims=await page.locator('#modal').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));assert.ok(dims.scroll<=dims.width+1);assert.ok(Number.parseFloat(await page.locator('[name="paper:资料分析:total"]').evaluate(el=>getComputedStyle(el).fontSize))>=16);await page.locator('#modal [data-action="close"]').first().click();
  console.log('PASS 390px phone paper feedback, six-part plan and input form have no horizontal overflow');assert.deepEqual(errors,[]);
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));await rm(directory,{recursive:true,force:true});}
