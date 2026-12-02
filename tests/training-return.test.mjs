import test from 'node:test';
import assert from 'node:assert/strict';
import { returnTrainingMistakes, findTrainingQuestion, linkTrainingQuestion } from '../dist/training-return.mjs';
import { resolveQuestionContent } from '../dist/question-content.mjs';
import { recordOriginalReview } from '../dist/repetition.mjs';
test('找数错题携带原材料选项回到待复盘，重复回流不新增题',()=>{
  const s={id:'s',type:'find',items:[{material:'2025年为12。',q:'2025年是多少？',options:['10','11','12','13'],answer:2,explain:'对应时间取数。'}],results:[{index:0,correct:false,answer:0}]};
  const first=returnTrainingMistakes({wrongQuestions:[]},s,'2026-11-28',()=> 'q');
  assert.equal(first.added,1);assert.equal(first.archive.wrongQuestions[0].correctAnswer,'C');
  assert.equal(resolveQuestionContent(first.archive,first.archive.wrongQuestions[0]).complete,true);
  assert.equal(returnTrainingMistakes(first.archive,s,'2026-11-28',()=> 'q2').added,0);
});
test('计算错题保留短答形式，不伪造四个原题选项，走原题间隔关卡',()=>{
  const s={id:'s',type:'calculate',kind:'multiply',items:[{prompt:'20 × 30',answer:600}],results:[{index:0,correct:false,answer:'60'}]};
  const result=returnTrainingMistakes({wrongQuestions:[]},s,'2026-11-28',()=> 'q');
  const q=result.archive.wrongQuestions[0];assert.equal(q.responseType,'number');assert.equal(resolveQuestionContent(result.archive,q).complete,true);
  const updated=recordOriginalReview(result.archive,'q',{attemptId:'a',date:'2026-11-28',correct:true,independent:true,explained:true,explanation:'2×3=6，再补两个0。',seconds:8});
  assert.equal(updated.wrongQuestions[0].stage,2);
});
test('外部训练仅在明确确认同题后关联，不从同来源同题号猜测且关联幂等',()=>{
  const archive={wrongQuestions:[{id:'q',paper:'同名试卷',qno:1,stem:'原题'},{id:'other',paper:'同名试卷',qno:1,stem:'另一题'}]};
  assert.equal(findTrainingQuestion(archive,'record',1),undefined);
  const next=linkTrainingQuestion(archive,'q','record',1);
  assert.equal(findTrainingQuestion(next,'record','1').id,'q');
  assert.equal(linkTrainingQuestion(next,'q','record',1).wrongQuestions[0].trainingLinks.length,1);
  assert.throws(()=>linkTrainingQuestion(next,'other','record',1),/已关联/);
  assert.throws(()=>linkTrainingQuestion(next,'q','record',0),/原题号/);
  assert.equal(archive.wrongQuestions[0].trainingLinks,undefined);
});
test('选项计算与定位未达标题保留题面回流，已导入原题复用而不复制或改变关卡',()=>{
 const s={id:'s',type:'calculate',kind:'base',items:[{q:'基期量？',material:'本期120，增长20%',topic:'基期量',options:['80','100','120','140'],answer:1,responseType:'choice',sourceKind:'simulated'}],results:[{index:0,correct:true,qualified:false,answer:1}]};
 const out=returnTrainingMistakes({wrongQuestions:[]},s,'2026-11-29',()=> 'new');assert.equal(out.added,1);assert.equal(out.archive.wrongQuestions[0].responseType,'choice');assert.equal(out.archive.wrongQuestions[0].correctAnswer,'B');assert.equal(out.archive.wrongQuestions[0].sourceKind,'simulated');assert.equal(resolveQuestionContent(out.archive,out.archive.wrongQuestions[0]).complete,true);
 const original={id:'old',stage:5,status:'已掌握',stem:'原题'},imported={...s,items:[{...s.items[0],sourceQuestionId:'old'}]};const reused=returnTrainingMistakes({wrongQuestions:[original]},imported,'2026-11-29',()=> 'dup');assert.equal(reused.added,0);assert.equal(reused.changed,true);assert.equal(returnTrainingMistakes(reused.archive,imported,'2026-11-29',()=> 'dup').changed,false);assert.deepEqual(reused.ids,['old']);assert.equal(reused.archive.wrongQuestions.length,1);assert.equal(reused.archive.wrongQuestions[0].stage,5);assert.equal(reused.archive.wrongQuestions[0].trainingLinks[0].recordId,'s');
});

test('同一轮两条同指纹错题只新增一题且两个题号都保留关联',()=>{
  const item={q:'同一道题',prompt:'同一道题',options:['A','B','C','D'],answer:1,responseType:'choice',material:''};
  const session={id:'session-dup',type:'basic',items:[item,{...item}],results:[{index:0,correct:false,answer:0},{index:1,correct:false,answer:0}]};
  let serial=0;
  const out=returnTrainingMistakes({wrongQuestions:[],reviewRecords:[],_images:{}},session,'2026-12-02',()=>`q-${++serial}`);
  assert.equal(out.added,1);
  assert.equal(out.ids.length,2);
  assert.equal(out.ids[0],out.ids[1]);
  assert.equal(out.archive.wrongQuestions.length,1);
  const question=out.archive.wrongQuestions[0];
  const links=question.trainingLinks.filter(link=>link.recordId==='session-dup').map(link=>Number(link.question));
  assert.deepEqual(links.sort((a,b)=>a-b),[1,2]);
  assert.equal(findTrainingQuestion(out.archive,'session-dup',1).id,out.ids[0]);
  assert.equal(findTrainingQuestion(out.archive,'session-dup',2).id,out.ids[1]);
  const again=returnTrainingMistakes(out.archive,session,'2026-12-02',()=> 'dup');
  assert.equal(again.added,0);
  assert.equal(again.changed,false);
  assert.equal(again.archive.wrongQuestions.length,1);
});

test('批量错题回流只克隆一次原题归档，不再每题重复复制全部图片',()=>{
  const bigImage='data:image/png;base64,'+'A'.repeat(20000);
  const archive={wrongQuestions:Array.from({length:100},(_,i)=>({id:`old-${i}`,stem:`原题${i}`,trainingFingerprint:`fp-${i}`})),_images:Object.fromEntries(Array.from({length:20},(_,i)=>[`img-${i}`,bigImage]))};
  const s={id:'perf',type:'calculate',kind:'add',items:Array.from({length:10},(_,i)=>({q:`计算${i}`,prompt:`1+${i}`,answer:i+1})),results:Array.from({length:10},(_,i)=>({index:i,correct:false,answer:'0'}))};
  const originalClone=globalThis.structuredClone;
  let clones=0;
  globalThis.structuredClone=(value,...args)=>{if(value===archive)clones++;return originalClone(value,...args);};
  let result;
  let serial=0;
  try{result=returnTrainingMistakes(archive,s,'2026-11-29',()=>`new-${++serial}`);}finally{globalThis.structuredClone=originalClone;}
  assert.equal(result.added,10);
  assert.equal(result.archive.wrongQuestions.length,110);
  assert.ok(clones<=2,`批量回流克隆整档次数应≤2，实际 ${clones}`);
  assert.equal(archive.wrongQuestions.length,100);
});

test('同一基本功题再次训练回流保留各组关联，重复点击不重复写',()=>{
 const s={id:'first',type:'find',items:[{q:'找数',material:'2025年12万元',options:['10','11','12','13'],answer:2}],results:[{index:0,correct:false,answer:0}]};
 const a=returnTrainingMistakes({wrongQuestions:[]},s,'2026-11-29',()=> 'q');const b=returnTrainingMistakes(a.archive,{...s,id:'second'},'2026-11-29',()=> 'duplicate');
 assert.equal(b.added,0);assert.equal(b.changed,true);assert.equal(b.archive.wrongQuestions.length,1);assert.equal(findTrainingQuestion(b.archive,'first',1).id,'q');assert.equal(findTrainingQuestion(b.archive,'second',1).id,'q');assert.equal(returnTrainingMistakes(b.archive,{...s,id:'second'},'2026-11-29',()=> 'duplicate').changed,false);
});
