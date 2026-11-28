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
