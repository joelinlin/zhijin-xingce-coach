import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmImageRegions} from '../web/question-capture.mjs';
const q={regionReviewRequired:true,contentConfirmed:true,imageAnswerSafe:true,questionImageId:'whole',optionImageIds:{A:'a'},sourcePageImageIds:['source']},images={whole:'data:image/png;base64,AA==',a:'data:image/png;base64,AA=='};
test('通用勾选与部分逐图核对不解除题面锁，原页不作为答题图',()=>{
 assert.deepEqual(confirmImageRegions(q,images,[],'now'),{});
 assert.deepEqual(confirmImageRegions(q,images,['whole'],'now'),{});
 const result=confirmImageRegions(q,images,['whole','a'],'now');assert.equal(result.regionReviewRequired,false);assert.deepEqual(result.imageRegionReview.imageIds,['whole','a']);
});
test('裁图换ID、缺图和未确认完整均要求重新核验',()=>{
 assert.deepEqual(confirmImageRegions({...q,questionImageId:'new'},{...images,new:images.whole},['whole','a'],'now'),{});
 assert.deepEqual(confirmImageRegions(q,{whole:images.whole},['whole','a'],'now'),{});
 assert.deepEqual(confirmImageRegions({...q,contentConfirmed:false},images,['whole','a'],'now'),{});
});
