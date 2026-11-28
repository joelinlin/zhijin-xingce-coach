import test from 'node:test';
import assert from 'node:assert/strict';
import { mockDayTasks, validatePaperModules, comparePaperModules } from '../dist/paper-feedback.mjs';

const record = (extra={}) => ({id:'r1',date:'2026-11-20',exam:'hainan',module:'整卷模考',template:'海南120分钟',validity:'valid',complete:true,familiarity:'unseen',difficulty:'常规',ruleVersion:1,total:110,correct:70,minutes:105,paperScore:60,paperModules:[{module:'资料分析',total:20,correct:14,minutes:30}],...extra});
const now = new Date('2026-11-28T04:00:00Z');

test('六小时整卷日按120/90/60/45/30/15安排，整卷含涂卡',()=>{
  const result=mockDayTasks(360,120,10);assert.deepEqual(result.tasks.map(task=>task.minutes),[120,90,60,45,30,15]);assert.equal(result.canStart,true);assert.equal(result.totalPlannedMinutes,360);assert.match(result.tasks[0].detail,/110分钟.*10分钟/);
});
test('缩放只调整整卷外时间，容量不足和未知职测时限不会假造短卷',()=>{
  const scaled=mockDayTasks(240,120,10);assert.deepEqual(scaled.tasks.map(task=>task.minutes),[120,45,30,22,15,8]);assert.equal(scaled.tasks.reduce((sum,task)=>sum+task.minutes,0),240);
  const short=mockDayTasks(90,120,10);assert.equal(short.canStart,false);assert.equal(short.requiredMinutes,120);assert.deepEqual(short.tasks,[]);assert.match(short.warning,/不能压缩/);
  assert.deepEqual(mockDayTasks(360,null,10).tasks,[]);assert.equal(mockDayTasks(360,null,10).requiredMinutes,null);
  assert.equal(mockDayTasks(120,120,10).tasks[0].minutes,120);assert.match(mockDayTasks(120,120,10).warning,/仅够/);
  assert.equal(mockDayTasks(360,90,90).canStart,false);
});
test('模块明细可不存在或部分未知，不补造数值、不改原对象',()=>{
  assert.deepEqual(validatePaperModules(record({paperModules:null})),[]);assert.deepEqual(validatePaperModules(record({paperModules:undefined})),[]);
  const r=record({paperModules:[{module:'资料分析',total:20,correct:null,minutes:''},{module:'言语理解',total:null,correct:12,minutes:undefined}]});const before=structuredClone(r);assert.deepEqual(validatePaperModules(r),[]);assert.deepEqual(r,before);
});
test('校验分项整数与唯一模块，已知部分合计也不能超过整卷',()=>{
  assert.match(validatePaperModules(record({paperModules:[{module:'资料分析',total:20,correct:21,minutes:-1}]})).join('；'),/不能超过题量/);
  assert.match(validatePaperModules(record({paperModules:[{module:'资料分析',total:1.5,correct:0},{module:' 资料分析 ',total:2,correct:0}]})).join('；'),/重复/);
  assert.match(validatePaperModules(record({paperModules:[{module:'言语理解',total:111,correct:null,minutes:0}]})).join('；'),/题量合计/);
  assert.match(validatePaperModules(record({paperModules:[{module:'言语理解',total:null,correct:71,minutes:null}]})).join('；'),/答对数合计/);
  assert.match(validatePaperModules(record({cardMinutes:10,paperModules:[{module:'言语理解',total:30,correct:20,minutes:106}]})).join('；'),/不含涂卡/);
});
test('用时允许小数及浮点加总误差，非法数字和字符串不自动转型',()=>{
  assert.deepEqual(validatePaperModules(record({minutes:0.3,paperModules:[{module:'甲',total:0,correct:0,minutes:0.1},{module:'乙',minutes:0.2}]})),[]);
  assert.match(validatePaperModules(record({paperModules:[{module:'甲',total:'20',correct:NaN,minutes:Infinity}]})).join('；'),/非负整数/);
  assert.match(validatePaperModules(record({paperModules:{}})).join('；'),/数组/);
});
test('只取同考试模板版本难度的最近两份有效完整新卷，排除未来及其他口径',()=>{
  const first=record(),current=record({id:'r2',date:'2026-11-27',paperScore:68,paperModules:[{module:'资料分析',total:20,correct:17,minutes:25}]});
  const noise=[record({id:'hard',date:'2026-11-26',difficulty:'较难'}),record({id:'v2',date:'2026-11-26',ruleVersion:2}),record({id:'future',date:'2026-11-29'}),record({id:'repeat',date:'2026-11-28',familiarity:'repeat'}),record({id:'partial',date:'2026-11-28',complete:false}),record({id:'invalid',date:'2026-11-28',validity:'invalid'}),record({id:'national',date:'2026-11-28',exam:'national'}),record({id:'template',date:'2026-11-28',template:'另一模板'})];
  const result=comparePaperModules([current,...noise,first],'hainan','海南120分钟',now);assert.equal(result.previous.id,'r1');assert.equal(result.current.id,'r2');assert.equal(result.scoreDelta,8);assert.equal(result.modules[0].accuracyDelta,15);assert.equal(result.modules[0].minutesDelta,-5);assert.equal(result.modules[0].questionCountChanged,false);assert.equal(result.limited,false);assert.match(result.notice,/不代表.*因果/);
});
test('未知字段差值为null，题量不同显式标记，不按正确率算总分',()=>{
  const before=record({paperScore:null,paperModules:[{module:'资料分析',total:20,correct:14,minutes:null}]}),current=record({id:'r2',date:'2026-11-27',paperModules:[{module:'资料分析',total:15,correct:12,minutes:25},{module:'判断推理',total:25,correct:null,minutes:20}]});
  const result=comparePaperModules([before,current],'hainan','海南120分钟',now);assert.equal(result.modules[0].questionCountChanged,true);assert.equal(result.modules[0].accuracyDelta,10);assert.equal(result.modules[0].minutesDelta,null);assert.equal(result.modules[1].previous,null);assert.equal(result.modules[1].accuracyDelta,null);assert.equal(result.scoreDelta,null);assert.equal(result.limited,true);
});
test('缺少同口径前卷或规则未知不强行比较，坏模块数据不输出差值',()=>{
  const one=comparePaperModules([record()],'hainan','海南120分钟',now);assert.equal(one.previous,null);assert.equal(one.scoreDelta,null);assert.equal(one.limited,true);
  const unknown=comparePaperModules([record(),record({id:'r2',date:'2026-11-27',ruleVersion:null})],'hainan','海南120分钟',now);assert.equal(unknown.previous,null);assert.match(unknown.why,/缺少明确/);
  const broken=comparePaperModules([record(),record({id:'r2',date:'2026-11-27',paperModules:[{module:'资料分析',total:10,correct:20,minutes:25}]})],'hainan','海南120分钟',now);assert.deepEqual(broken.modules,[]);assert.match(broken.why,/校验问题/);
});
