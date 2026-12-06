import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm} from 'node:fs/promises';import {createHash} from 'node:crypto';import {LocalStore} from '../backend/local-store.mjs';import {createApiHandler} from '../backend/api.mjs';
test('本机原图按内容哈希保存，重启读回，重复写入和异常批次安全',async()=>{
 const dir=await mkdtemp('/tmp/zhijin-images-');try{const store=new LocalStore(dir),data='data:image/png;base64,AA==',id='img-'+createHash('sha256').update(data).digest('hex').slice(0,24),api=createApiHandler(store,()=> 'local-user','local');
 const request=(images,origin='http://localhost')=>new Request('http://localhost/api/images',{method:'PUT',headers:{'Content-Type':'application/json',origin},body:JSON.stringify({images})});
 assert.equal((await api(request({[id]:data},'https://other.test'))).status,403);assert.equal((await api(request({[id]:data}))).status,200);assert.equal((await api(request({[id]:data}))).status,200);
 assert.deepEqual(await new LocalStore(dir).getImages([id]),{[id]:data});assert.equal((await api(request({[id]:data+'A'}))).status,400);assert.deepEqual(await store.getImages([id]),{[id]:data});assert.equal((await api(new Request('http://localhost/api/images?ids=../../secret'))).status,400);
 assert.equal((await createApiHandler(store,()=> 'user','cloud')(request({[id]:data}))).status,404);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('大量小图按100张分批，保存失败向导入界面返回可重试错误',async()=>{
 const oldFetch=globalThis.fetch,oldLocation=globalThis.location;globalThis.location={hostname:'127.0.0.1'};
 try{const batches=[];globalThis.fetch=async(url,init)=>url==='/api/session'?Response.json({mode:'local',images:true}):(batches.push(Object.keys(JSON.parse(init.body).images).length),Response.json({saved:1}));
 const {saveLocalImages}=await import('../web/local-images.mjs');await saveLocalImages(Object.fromEntries(Array.from({length:231},(_,i)=>['img-'+i,'data:image/png;base64,AA=='])));assert.deepEqual(batches,[100,100,31]);
 globalThis.fetch=async()=>new Response('',{status:500});await assert.rejects(saveLocalImages({one:'data:image/png;base64,AA=='}),e=>e.code==='LOCAL_IMAGE_SAVE');
 globalThis.fetch=async()=>{throw new TypeError('Failed to fetch');};await assert.rejects(saveLocalImages({one:'data:image/png;base64,AA=='}),e=>e.code==='LOCAL_IMAGE_SAVE');
 }finally{globalThis.fetch=oldFetch;if(oldLocation===undefined)delete globalThis.location;else globalThis.location=oldLocation;}
});
