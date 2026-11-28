import test from 'node:test';
import assert from 'node:assert/strict';
import { createReviewDraftBridge } from '../dist/review-drafts.mjs';
test('跨设备草稿通过学习状态备份，完成轮不会被迟到事件复活',()=>{
  const state={};let saves=0;const bridge=createReviewDraftBridge({getState:()=>state,saveState:()=>++saves});
  const payload={questionId:'q',kind:'original',draft:{attemptId:'a',fields:{reason:'列式'},elapsedMs:100},ink:{strokes:[{points:[]}]}};
  bridge.changed(payload);bridge.flush();assert.equal(saves,1);
  const another=createReviewDraftBridge({getState:()=>JSON.parse(JSON.stringify(state)),saveState:()=>true});
  assert.deepEqual(another.load('q').ink,payload.ink);
  bridge.clear('q','a');bridge.changed(payload);assert.equal(bridge.load('q'),null);
});
test('计时tick不反复写同一草稿，文字与画布变化才保存',()=>{
  const state={};let saves=0;const bridge=createReviewDraftBridge({getState:()=>state,saveState:()=>++saves});
  const p={questionId:'q',draft:{attemptId:'a',fields:{},elapsedMs:0}};
  bridge.changed(p);bridge.flush();
  bridge.changed({...p,draft:{...p.draft,elapsedMs:5000,updatedAt:'later'}});
  assert.equal(state.reviewDrafts.q.draft.elapsedMs,5000);assert.equal(saves,1);
  bridge.clear('q','a');
});
test('题面批注变化会触发草稿保存且跨设备保留布局坐标',async()=>{
  const state={};let saves=0;const bridge=createReviewDraftBridge({getState:()=>state,saveState:()=>++saves},5);
  const payload={questionId:'q',draft:{attemptId:'a',fields:{}},questionInk:{layoutWidth:600,layoutHeight:900,strokes:[]}};
  bridge.changed(payload);bridge.flush();
  payload.questionInk.strokes=[{points:[{x:.1,y:.4},{x:.3,y:.4}]}];bridge.changed(payload);
  await new Promise(resolve=>setTimeout(resolve,20));assert.equal(saves,2);
  assert.deepEqual(bridge.load('q').questionInk,payload.questionInk);
});
test('查看或关闭只读窗口不应制造一次草稿写入',()=>{
  let saves=0;const bridge=createReviewDraftBridge({getState:()=>({}),saveState:()=>++saves});
  bridge.flush();bridge.flush();assert.equal(saves,0);
});
