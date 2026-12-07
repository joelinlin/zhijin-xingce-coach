import { prepareLegacyImport } from './legacy-adapter.mjs';
import { readQuestionFiles } from './question-files.mjs';

// 单文件缓存按内容和解析器版本隔离；不写入学习档案。顺序解析避免多份PDF争抢iPad内存。
export const IMPORT_PARSER_VERSION='topics-4-career-c-material-4';
export async function importFileKey(file){const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());return `${IMPORT_PARSER_VERSION}:${file.name}:${Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')}`;}
export async function readImportBatch(files,{read=readQuestionFiles,cache,progress=()=>{},signal,refresh=false}={}){
 const result={candidates:[],images:{},source:'',warnings:[],tables:[],ocrPages:[],files:[],archives:[]};
 const started=performance.now();
 for(const [index,file] of Array.from(files).entries()){
  signal?.throwIfAborted();let key='',value,cached=false;const since=performance.now();
  progress({phase:`${index+1}/${files.length} · ${file.name}`,index,result});
  try{
   key=await importFileKey(file);
   if(!refresh&&cache)try{value=await cache.get(key);cached=!!value;}catch{}
   if(!value){if(/\.json$/i.test(file.name)){if(file.size>40*1024*1024)throw Error('历史备份超过40MB，请分批');const prepared=prepareLegacyImport(JSON.parse(await file.text()));value={archives:[prepared.archive],candidates:[],warnings:prepared.report.filter(r=>r.status==='warning'||r.status==='skipped').map(r=>`${r.id||r.index}：${r.reason}`)};}else value=await read([file],p=>progress({...p,index,result}),signal);signal?.throwIfAborted();
    if((value.candidates?.length||value.tables?.length||value.archives?.length)&&cache)try{await cache.put(key,value);}catch{result.warnings.push(`${file.name}：解析结果未能缓存，原文件仍可重试。`);}
   }
   for(const q of value.candidates||[]){
    q.sourceFileHash=key.slice(-64);if(q.qno)q.sourceQuestionKey=`${q.sourceFileHash}:${q.qno}`;
    if(q.qno&&/^[ABCD]$/.test(q.correctAnswer||'')&&(/^[ABCD]$/.test(q.myAnswer||'')||q.originalAnswerRecorded)){
     q.sourceAttempts=[{id:`pdf:${q.sourceQuestionKey}`,sourceHash:q.sourceFileHash,sourceFile:file.name,questionNumber:q.qno,standardAnswer:q.correctAnswer,answer:q.myAnswer||'',result:!q.myAnswer?'未作答':q.myAnswer===q.correctAnswer?'正确':'错误',seconds:null,independent:null}];
    }
   }
   const count=(value.candidates?.length||0)+(value.archives||[]).reduce((n,a)=>n+a.wrongQuestions.length,0),failed=!count&&!value.tables?.length;
   result.files.push({name:file.name,key,count,cached,status:failed?'failed':'done',elapsedMs:Math.round(performance.now()-since)});
   for(const k of ['candidates','tables','ocrPages','warnings','archives'])result[k].push(...(value[k]||[]));
   Object.assign(result.images,value.images);result.source+=value.source||'';
  }catch(error){if(signal?.aborted||error.name==='AbortError')throw error;result.files.push({name:file.name,key,status:'failed',count:0,error:error.message});result.warnings.push(`${file.name}：${error.message}`);}
  progress({phase:`完成 ${index+1}/${files.length} · 已识别 ${result.candidates.length} 题`,index,result});
  await new Promise(r=>setTimeout(r,0));
 }
 result.elapsedMs=Math.round(performance.now()-started);return result;
}
export function importException(q){
 const groups=[];
 if(!q.module||!q.point||q.classification?.reviewRequired)groups.push('分类待核');
 if(!q.stem||!q.options?.every((v,i)=>String(v||'').trim()||q.optionImageIds?.['ABCD'[i]]))groups.push('题面待补');
 if(q.regionReviewRequired||q.questionImageId&&!q.imageAnswerSafe)groups.push('图片边界');
 if(!/^[ABCD]$/.test(q.correctAnswer||''))groups.push('答案待核');
 return groups;
}
