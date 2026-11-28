import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveQuestionContent } from '../dist/question-content.mjs';
const pixel='data:image/png;base64,iVBORw0KGgo=';
const q={module:'资料分析',stem:'根据材料，下列正确的是？',material:'材料含本题所需数据。',options:['甲','乙','丙','丁']};
test('完整题面由材料、题干和四个真实选项组成',()=>{
  assert.equal(resolveQuestionContent({},q).complete,true);
  const result=resolveQuestionContent({}, {...q,material:'',options:['甲','乙','','']});
  assert.equal(result.complete,false); assert.equal(result.missing.length,3);
});
test('明确关联共享材料，不从同卷邻题猜材料',()=>{
  const result=resolveQuestionContent({materials:{m:{text:'共享材料内容'}}},{...q,material:'',materialRef:'m'});
  assert.equal(result.material.text,'共享材料内容');assert.equal(result.complete,true);
  assert.equal(resolveQuestionContent({}, {...q,material:'',materialRef:'missing'}).complete,false);
});
test('材料图片及选项图片必须存在并确认无答案标记',()=>{
  const original={...q,material:'',materialImageId:'m',options:['甲','','丙','丁'],optionImageIds:{B:'b'}};
  const raw={_images:{m:pixel,b:pixel}};
  assert.equal(resolveQuestionContent(raw,original).complete,false);
  assert.equal(resolveQuestionContent(raw,{...original,imageAnswerSafe:true}).complete,true);
  assert.equal(resolveQuestionContent({_images:{m:pixel}},{...original,imageAnswerSafe:true}).complete,false);
});
test('笔记缺图不阻断完整题面，完整文字可替代丢失题图',()=>{
  const result=resolveQuestionContent({}, {...q,stemImageId:'old-missing',noteImageIds:['missing-note']});
  assert.equal(result.complete,true);assert.deepEqual(result.missingImageIds,['old-missing']);
});
test('整题图只有明确覆盖材料题干选项后才可作为完整题面',()=>{
  const raw={_images:{whole:pixel}},image={module:'资料分析',questionImageId:'whole',imageAnswerSafe:true,contentConfirmed:true,wholeCoverage:{stem:true,options:true,material:true}};
  assert.equal(resolveQuestionContent(raw,image).complete,true);
  assert.equal(resolveQuestionContent(raw,{...image,wholeCoverage:{stem:true,options:true}}).complete,false);
});
test('无需独立材料的自包含题可以明确选择不需要材料',()=>{
  assert.equal(resolveQuestionContent({}, {...q,material:'',materialRequired:false}).complete,true);
  assert.equal(resolveQuestionContent({}, {...q,materialMismatch:true}).complete,false);
});
test('修正后的本题材料图覆盖共享旧图，不混用两个版本',()=>{
  const raw={_images:{old:'data:image/png;base64,AAAA',new:'data:image/png;base64,BBBB'},materials:{m:{imageIds:['old']}}};
  const content=resolveQuestionContent(raw,{materialRef:'m',materialImageId:'new'});
  assert.deepEqual(content.material.imageIds,['new']);
});
