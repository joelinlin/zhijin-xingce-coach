import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { corrections, termCorrections, unreadableFragments, teachingNote } from '../dist/teaching-notes.mjs';

const correction=(key)=>{
 const found=corrections.find(item=>item.from===key);
 assert.ok(found,`Missing correction: ${key}`);
 return found.to;
};

test('修订记录均有具体替换与原因，且不删整章',()=>{
 assert.equal(new Set(corrections.map(c=>c.from)).size,corrections.length);
 for(const c of corrections){
  assert.ok(c.from&&c.to&&c.reason);
  assert.notEqual(c.from,c.to);
  assert.ok(!/^#+\s/.test(c.from));
 }
 for(const f of unreadableFragments) assert.ok(f.text&&f.reason&&!f.text.startsWith('#'));
});

test('实际10份源笔记的每条精确替换与OCR排除均能命中',{},()=>{
 const files=fs.readdirSync(new URL('../scripts/reference/',import.meta.url)).filter(x=>x.endsWith('.md'));
 assert.equal(files.length,10);
 const content=files.map(x=>fs.readFileSync(new URL(`../scripts/reference/${x}`,import.meta.url),'utf8')).join('\n');
 for(const c of corrections) assert.ok(content.includes(c.from),`未命中：${c.from}`);
 for(const f of unreadableFragments) assert.ok(content.includes(f.text),`未命中残片：${f.text}`);
});

test('整除追赶边界：达到与严格超过的最小整年不同',()=>{
 const result=correction('保持增长量不变：所需年份数 = 差距 ÷ 增长量差；所求年份 = 基期年份 + 所需年份数；不整就往大取整');
 assert.match(result,/⌊D\/v⌋\+1/);
 assert.match(result,/v≤0/);
 for(const [gap,speed] of [[20,5],[21,5],[1,3]]){
  const reach=Math.ceil(gap/speed),exceed=Math.floor(gap/speed)+1;
  assert.ok(reach*speed>=gap&&(reach-1)*speed<gap);
  assert.ok(exceed*speed>gap&&(exceed-1)*speed<=gap);
 }
});

test('增长与下降幅度估大的误差方向均为偏大',()=>{
 const result=correction('误差方向：百分数比真值大 → 化出的分数偏大（n 偏小）→ 求增长量结果偏大，求减少量结果偏小；拿不准就选误差方向有利的选项');
 assert.match(result,/两种量都会偏大/);
 for(const rate of [.01,.05,.2,.5]){
  const rounded=rate+.001,A=100;
  assert.ok(A*rounded/(1+rounded)>A*rate/(1+rate));
  assert.ok(A*rounded/(1-rounded)>A*rate/(1-rate));
 }
 // This is different from dropping the denominator: that approximation
 // overstates positive growth, but understates the magnitude of a decline.
 assert.ok(100*.1>100*.1/1.1);
 assert.ok(100*.1<100*.1/.9);
});

test('省略基期比值修正分母的误差公式与直接计算一致',()=>{
 const result=correction('第 3 招 省除法：|b−a|＜5 个百分点 且 选项差距＞0.5 个点 → 修正量 ≈ 现期×（b−a），误差仅 0.1~0.3 个点；选项贴身时必须老实除');
 assert.match(result,/\|p\(b−a\)a\/\(1\+a\)\|/);
 for(const [p,a,b] of [[.8,-.8,-.76],[.241,.645,.916],[.5,.03,.07]]){
  const exact=p*(b-a)/(1+a),approx=p*(b-a);
  assert.ok(Math.abs(Math.abs(approx-exact)-Math.abs(p*(b-a)*a/(1+a)))<1e-12);
 }
});

test('除非、德摩根、归谬和二难规则通过全真值表',()=>{
 assert.match(correction('除非A否则B → B→A'),/¬A→B/);
 assert.match(correction('假设推出 A→¬A ⇒ A 一定成立'),/结论为¬A/);
 assert.match(correction('A→B 或 A→¬B ⇒ B 一定成立'),/A→B 且 ¬A→B/);
 const implies=(a,b)=>!a||b;
 for(const a of [false,true])for(const b of [false,true]){
  assert.equal(implies(!a,b),implies(!b,a));
  assert.equal(!(a&&b),!a||!b);
  assert.equal(!(a||b),!a&&!b);
  assert.equal(implies(a,b),implies(!b,!a));
  if(implies(a,b)&&implies(!a,b)) assert.ok(b);
  if(implies(a,b)&&implies(a,!b)) assert.equal(a,false);
  if(implies(a,!a)) assert.equal(a,false);
 }
});

test('空集合反例防止全称命题凭空推出存在',()=>{
 const result=correction('所有A都是B ⟹ 有的B是A');
 assert.match(result,/A确实有成员/);
 const A=[];
 assert.equal(A.every(x=>x>0),true);
 assert.equal(A.some(x=>x>0),false);
 const disjoint=correction('所有A都不是B 无法直接换位');
 assert.match(disjoint,/可换位为所有B都不是A/);
});

test('三集合容斥公式与枚举人数一致，含都不属于成员',()=>{
 const result=correction('三集合标准型：ABC-AB-AC-BC+ABC，先背熟再套');
 assert.match(result,/\|A\|\+\|B\|\+\|C\|/);
 const A=new Set([1,2,3]),B=new Set([2,3,4]),C=new Set([3,4,5]);
 const overlap=(...sets)=>[...sets[0]].filter(x=>sets.every(s=>s.has(x))).length;
 const count=A.size+B.size+C.size-overlap(A,B)-overlap(A,C)-overlap(B,C)+overlap(A,B,C);
 assert.equal(count,new Set([...A,...B,...C]).size);
 assert.equal(6-count,1);
});

test('断行词语修订不串词，均保留权威来源',()=>{
 assert.deepEqual(termCorrections.map(x=>x.term),['肇始','发轫','开端','滥觞','孕育','式微']);
 for(const c of termCorrections){assert.ok(c.notes.length>=2);assert.match(c.source,/^https:\/\/dict\.(?:revised|concised)\.moe\.edu\.tw\//);}
 assert.match(termCorrections.find(x=>x.term==='发轫').notes[0],/车轮/);
 assert.match(termCorrections.find(x=>x.term==='孕育').notes[0],/怀胎/);
});

test('六模块都返回完整教学结构；特定题型有对应条件',()=>{
 for(const [module,title] of [['资料分析','年均增长率'],['判断推理','翻译推理'],['言语理解与表达','逻辑填空'],['数量关系','概率问题'],['常识判断','物理常识'],['政治理论','文件表述']]){
  const note=teachingNote(module,title);
  for(const key of ['identify','steps','conditions','pitfalls','verify']) assert.ok(Array.isArray(note[key])&&note[key].length);
 }
 assert.match(teachingNote('资料分析','年均增长率').conditions.join(''),/n为间隔数/);
 assert.match(teachingNote('数量关系','概率问题').conditions.join(''),/等可能/);
 assert.match(teachingNote('言语理解','逻辑填空').conditions.join(''),/回读全段/);
});

test('源个人案例及不完整真题摘要不被当成当前用户掌握证据',()=>{
 const note=teachingNote('言语理解','实战总结','原笔记21/25。真题示例：答案：B。');
 assert.match(note.verify.join(''),/不是当前用户事实/);
 assert.match(note.verify.join(''),/回原卷核对完整材料/);
 assert.match(note.verify.join(''),/先独立作答再揭示方法/);
});
