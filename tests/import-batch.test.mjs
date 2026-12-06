import test from 'node:test';import assert from 'node:assert/strict';
import {readImportBatch,importException,importFileKey} from '../web/import-batch.mjs';
const file=(name,text)=>new File([text],name,{type:'text/plain'});
test('逐文件断点缓存、同名内容变更不复用，失败重试不重跑成功项',async()=>{
 const data=new Map(),cache={get:k=>data.get(k),put:(k,v)=>data.set(k,v)};let calls=0,fail=true;
 const files=[file('甲.txt','first'),file('乙.txt','second')];const read=async([f])=>{calls++;if(f.name==='乙.txt'&&fail)throw Error('中断');return {candidates:[{stem:await f.text()}],images:{},warnings:[]};};
 const first=await readImportBatch(files,{cache,read});assert.equal(first.files[1].status,'failed');assert.equal(calls,2);fail=false;
 const retry=await readImportBatch(files,{cache,read});assert.equal(calls,3);assert.equal(retry.files[0].cached,true);assert.equal(retry.candidates.length,2);
 assert.notEqual(await importFileKey(file('甲.txt','changed')),await importFileKey(files[0]));
 await readImportBatch(files,{cache,read,refresh:true});assert.equal(calls,5);
});
test('缓存失败保留题目、取消不记成功；异常组不自动确认内容',async()=>{
 const read=async()=>({candidates:[{stem:'原题'}],warnings:[]});const result=await readImportBatch([file('一.txt','x')],{read,cache:{put:()=>{throw Error('空间不足')}}});assert.equal(result.candidates.length,1);assert.match(result.warnings[0],/缓存/);
 const c=new AbortController();c.abort();await assert.rejects(readImportBatch([file('一.txt','x')],{signal:c.signal,read}),{name:'AbortError'});
 const q={stem:'题',options:['甲','乙','丙','丁'],module:'判断推理',point:'加强论证',correctAnswer:'A',classification:{reviewRequired:true}};
 assert.deepEqual(importException(q),['分类待核']);assert.equal(q.classificationConfirmed,undefined);
});
test('历史JSON与文本同批入口保留作答证据，损坏JSON只失败本文件',async()=>{
 const source={kind:'zhijin-evidence-import',wrongQuestions:[{id:'old',stem:'题面',options:['甲','乙','丙','丁'],module:'判断推理',point:'加强论证',sourceAttempts:[{id:'record',result:'错误'}],stage:0}],reviewRecords:[],_images:{}};
 const result=await readImportBatch([file('历史.json',JSON.stringify(source)),file('坏.json','{'),file('题.txt','题')],{read:async()=>({candidates:[{stem:'普通文本题'}],warnings:[]})});
 assert.equal(result.archives.length,1);assert.equal(result.archives[0].wrongQuestions[0].sourceAttempts[0].id,'record');assert.equal(result.files[1].status,'failed');assert.equal(result.candidates.length,1);
});
test('日常PDF作答保留原始来源，未提取到个人作答不能冒充空答',async()=>{
 const read=async()=>({candidates:[{qno:'1',correctAnswer:'A',myAnswer:'B'},{qno:'2',correctAnswer:'A',myAnswer:''},{qno:'3',correctAnswer:'A',myAnswer:'',originalAnswerRecorded:true}],warnings:[]});const r=await readImportBatch([file('试卷.pdf','bytes')],{read});
 assert.equal(r.candidates[0].sourceAttempts[0].result,'错误');assert.equal(r.candidates[0].sourceAttempts[0].independent,null);assert.equal(r.candidates[1].sourceAttempts,undefined);assert.equal(r.candidates[2].sourceAttempts[0].result,'未作答');
});
