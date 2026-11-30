import { parseLegacy } from './legacy.mjs';
import { resolveQuestionContent } from './question-content.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const scalar = value => typeof value === 'string' || typeof value === 'number' && Number.isFinite(value);
const clone = value => structuredClone(value);
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const image = value => typeof value === 'string' && /^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(value);
const aliases = { questionId:'id', _id:'id', topic:'point', questionNumber:'qno', question:'stem', choices:'options', answer:'correctAnswer', userAnswer:'myAnswer', errorReason:'cause' };
const moduleAliases = { '资料':'资料分析','言语':'言语理解','言语理解与表达':'言语理解','判断':'判断推理','数量':'数量关系','常识':'常识判断','政治':'政治理论' };
const textFields = ['module','point','paper','stem','material','myAnswer','correctAnswer','cause','calcCause','trap','trapType','trapSignal','qtype','pointPath','sourceUrl','responseType'];
const singleImageFields = ['materialImageId','stemImageId','questionImageId','combinedImageId','imageId'];
const multipleImageFields = ['materialImageIds','stemImageIds','sourcePageImageIds'];
const logKeys = ['reviewRecords','rescreenRecords','findRecords','trainRecords','wordReviews','wordNoteReviews','knowledgeCardReviews'];
function stableId(value, index, prefix) { let hash=2166136261;for(const c of JSON.stringify(value))hash=Math.imul(hash^c.charCodeAt(0),16777619);return `${prefix}-${(hash>>>0).toString(36)}-${index+1}`; }

// 仅准备待导入副本；不写入源备份，也不更改本机档案。
export function prepareLegacyImport(data) {
  const source=data?.kind==='zhijin-complete'?data.legacyArchive:object(data?.raw)&&Array.isArray(data.raw.wrongQuestions)?data.raw:data;
  if (!object(source)) throw new TypeError('请选择包含原题的旧复盘备份');
  const input=Array.isArray(source.wrongQuestions)?source.wrongQuestions:Array.isArray(source.questions)?source.questions:null;
  if (!input) throw new TypeError('旧备份缺少可识别的题目数组 wrongQuestions／questions');
  const archive=clone(source),report=[],skipped=[],convertedIds=new Set();
  const note=(collection,index,id,status,reason,fields=[])=>report.push({collection,index:index+1,id:id??'',status,reason,fields});
  const reject=(collection,index,value,reason)=>{const id=object(value)?value.id??value.wqid??'':'';note(collection,index,id,'skipped',reason);skipped.push({collection,index:index+1,id,reason,value:clone(value)});};
  const remove=(row,key,collection,index,id,reason)=>{skipped.push({collection,index:index+1,id,field:key,reason,value:clone(row[key])});delete row[key];note(collection,index,id,'removed-field',reason,[key]);};
  const images=object(source._images)?source._images:object(source.images)?source.images:{};archive._images={};
  if(source._images!==undefined&&!object(source._images))reject('_images',0,source._images,'图片映射结构无效；保留其他可用记录');
  for(const [key,value] of Object.entries(images)) {
    if(image(value))archive._images[key]=value;
    else reject('_images',Object.keys(archive._images).length,{id:key,value},'不是本应用可显示的图片数据，已排除该图片项');
  }
  if(!Array.isArray(source.wrongQuestions)&&Array.isArray(source.questions)){delete archive.questions;note('archive',0,'','converted','questions → wrongQuestions',['wrongQuestions']);}
  const ids=new Set();archive.wrongQuestions=[];
  for (const [index,original] of input.entries()) {
    if(!object(original)){reject('wrongQuestions',index,original,'题目不是对象');continue;}
    const q=clone(original),changes=[];
    for(const [from,to] of Object.entries(aliases))if((q[to]===undefined||q[to]===null)&&q[from]!==undefined){q[to]=clone(q[from]);changes.push(`${from} → ${to}`);}
    if(scalar(q.id)&&!nonempty(q.id)){q.id=String(q.id);changes.push('编号转为文本');}
    if(!nonempty(q.id)){q.id=stableId(original,index,'legacy-question');changes.push('为缺失编号生成稳定导入编号');}
    if(ids.has(q.id)){reject('wrongQuestions',index,original,'同一备份内题目编号重复；保留前一条，后续条目进入排除清单');continue;}
    for(const key of textFields) {
      if(q[key]===undefined||q[key]===null)continue;
      if(typeof q[key]==='string')continue;
      if(['correctAnswer','myAnswer'].includes(key)&&q.responseType==='number'&&scalar(q[key])){q[key]=String(q[key]);changes.push(`${key} 转为数值答案文本`);}
      else remove(q,key,'wrongQuestions',index,q.id,`${key} 类型无法匹配；清除该字段并保留其他题目内容`);
    }
    if(q.module&&moduleAliases[q.module]){q.module=moduleAliases[q.module];changes.push('模块别名统一');}
    if(q.qno!==undefined&&q.qno!==null&&!scalar(q.qno))remove(q,'qno','wrongQuestions',index,q.id,'题号无法转换为文本或数字');
    if(object(q.options)&&['A','B','C','D'].some(k=>Object.hasOwn(q.options,k))){q.options=[...'ABCD'].map(k=>q.options[k]??'');changes.push('A／B／C／D 选项对象转为数组');}
    if(q.options!==undefined&&q.options!==null&&(!Array.isArray(q.options)||q.options.some(v=>typeof v!=='string'))){remove(q,'options','wrongQuestions',index,q.id,'选项结构无法转换，保留原题并标记待补选项');q.contentConfirmed=false;}
    if(nonempty(q.notes)){q.notes=[q.notes];changes.push('单段笔记转为笔记数组');}
    else if(q.notes!==undefined&&q.notes!==null&&(!Array.isArray(q.notes)||q.notes.some(v=>typeof v!=='string')))remove(q,'notes','wrongQuestions',index,q.id,'笔记不是可显示的文本数组');
    if(q.steps!==undefined&&q.steps!==null&&!object(q.steps))remove(q,'steps','wrongQuestions',index,q.id,'复盘步骤结构无法匹配，原值在排除清单中保留');
    for(const key of singleImageFields)if(q[key]!==undefined&&q[key]!==null&&typeof q[key]!=='string')remove(q,key,'wrongQuestions',index,q.id,'图片引用不是文本编号');
    for(const key of multipleImageFields)if(q[key]!==undefined&&q[key]!==null&&(!Array.isArray(q[key])||q[key].some(v=>v!==null&&typeof v!=='string')))remove(q,key,'wrongQuestions',index,q.id,'附加图片引用不是文本编号数组');
    for(const key of ['optionImageIds','noteImageIds'])if(q[key]!==undefined&&q[key]!==null&&((!object(q[key])&&!Array.isArray(q[key]))||Object.values(q[key]).some(v=>v!==null&&typeof v!=='string')))remove(q,key,'wrongQuestions',index,q.id,'分区图片引用无法匹配');
    if(q.workbenchReview!==undefined&&!object(q.workbenchReview))remove(q,'workbenchReview','wrongQuestions',index,q.id,'旧复盘过程结构无法匹配');
    else if(q.workbenchReview?.fields!==undefined){
      if(!object(q.workbenchReview.fields))remove(q,'workbenchReview','wrongQuestions',index,q.id,'旧复盘字段结构无法匹配');
      else for(const key of ['module','point','cause','calcCause','nextAction'])if(q.workbenchReview.fields[key]!==undefined&&typeof q.workbenchReview.fields[key]!=='string')remove(q.workbenchReview.fields,key,'wrongQuestions',index,q.id,`复盘 ${key} 字段无法匹配`);
    }
    const availableImages=[q.imageId,q.stemImageId,q.questionImageId,q.combinedImageId,...(q.stemImageIds||[])].filter(id=>nonempty(id)&&image(archive._images[id]));
    if((!nonempty(q.stem)||/^(?:图片题|截图题|题干待补|待补充|见图片|见原图)[。.]?$/.test(q.stem.trim()))&&!availableImages.length) {reject('wrongQuestions',index,original,'没有可用题干文字、题干图或整题图，无法独立重做');continue;}
    if(q.stage!==undefined&&q.stage!==null&&typeof q.stage==='string'&&/^[0-5]$/.test(q.stage)){q.stage=Number(q.stage);changes.push('原题关卡转为整数');}
    if(q.stage!==undefined&&q.stage!==null&&(!Number.isInteger(q.stage)||q.stage<0||q.stage>5)){q.stage=0;q.status='待复盘';q.nextReview=null;changes.push('无效关卡复位为待复盘，未确认掌握');}
    if(q.status!==undefined&&q.status!==null&&!['待复盘','复习中','已掌握'].includes(q.status)){q.status='待复盘';q.stage=0;q.nextReview=null;changes.push('无法匹配的状态转为待复盘');}
    for(const key of ['createdAt','lastReviewAt','nextReview'])if(q[key]!==undefined&&q[key]!==null&&q[key]!==''&&!date(q[key]))remove(q,key,'wrongQuestions',index,q.id,'日期无法匹配，不猜测实际日期');
    try{parseLegacy({wrongQuestions:[q],reviewRecords:[],_images:archive._images});}catch(error){reject('wrongQuestions',index,original,`核心结构无法匹配：${error.message}`);continue;}
    ids.add(q.id);archive.wrongQuestions.push(q);
    if(changes.length){convertedIds.add(q.id);note('wrongQuestions',index,q.id,'converted',changes.join('；'),changes);}
    const content=resolveQuestionContent(archive,q);if(!content.complete)note('wrongQuestions',index,q.id,'warning',`保留题目，待补／待核对：${content.missing.join('；')}`);
  }
  for(const key of logKeys) {
    if(source[key]===undefined)continue;
    if(!Array.isArray(source[key])){reject(key,0,source[key],'日志集合不是数组');archive[key]=[];continue;}
    archive[key]=source[key].flatMap((row,index)=>{
      if(!object(row)){reject(key,index,row,'日志不是对象');return [];}
      const r=clone(row);if(['reviewRecords','rescreenRecords'].includes(key)){
        if(r.wqid===undefined&&r.questionId!==undefined){r.wqid=r.questionId;note(key,index,r.wqid,'converted','questionId → wqid',['wqid']);}
        if(typeof r.wqid==='number'&&Number.isFinite(r.wqid)){r.wqid=String(r.wqid);note(key,index,r.wqid,'converted','题目关联编号转为文本',['wqid']);}
        if(!ids.has(r.wqid)){reject(key,index,row,'关联原题不存在或已从待导入集合排除');return [];}
      }
      return [r];
    });
  }
  archive.reviewRecords??=[];
  for(const key of ['wordNotes','knowledgeCards','idioms']) {
    if(source[key]===undefined)continue;
    if(!Array.isArray(source[key])){reject(key,0,source[key],'积累集合不是数组');archive[key]=[];continue;}
    const seen=new Set();archive[key]=source[key].flatMap((original,index)=>{
      if(!object(original)){reject(key,index,original,'积累条目不是对象');return [];}
      const row=clone(original),required=key==='wordNotes'?['term','meaning']:key==='knowledgeCards'?['prompt','answer']:['text'];
      if(required.some(k=>!nonempty(row[k]))){reject(key,index,original,'缺少可使用的词义／知识答案／摘录正文');return [];}
      if(key!=='idioms'&&!nonempty(row.id)){row.id=scalar(row.id)?String(row.id):stableId(original,index,'legacy-card');note(key,index,row.id,'converted','积累卡编号统一为稳定文本编号',['id']);}
      if(key!=='idioms'&&seen.has(row.id)){reject(key,index,original,'积累卡编号重复');return [];}
      seen.add(row.id);
      if(row.questionIds!==undefined&&!Array.isArray(row.questionIds))remove(row,'questionIds',key,index,row.id,'关联题目编号必须为数组');
      if(Array.isArray(row.questionIds)){const refs=row.questionIds.filter(id=>ids.has(id));if(refs.length!==row.questionIds.length){row.questionIds=refs;note(key,index,row.id,'converted','移除不存在原题的卡片关联',['questionIds']);}}
      return [row];
    });
  }
  for(const [key,cards] of [['wordNoteReviews','wordNotes'],['knowledgeCardReviews','knowledgeCards']])if(archive[key]){const valid=new Set((archive[cards]||[]).map(c=>c.id));archive[key]=archive[key].filter((r,index)=>{if(valid.has(r.cardId))return true;reject(key,index,r,'关联积累卡不存在或已排除');return false;});}
  if(archive.daily!==undefined){if(!object(archive.daily)){reject('daily',0,archive.daily,'日期汇总结构无法匹配');archive.daily={};}else for(const [day,value] of Object.entries(archive.daily))if(!object(value)){reject('daily',0,{date:day,value},'每日汇总值不是对象');delete archive.daily[day];}}
  if(archive.wordStars!==undefined&&(!Array.isArray(archive.wordStars)||archive.wordStars.some(v=>typeof v!=='string'))){reject('wordStars',0,archive.wordStars,'收藏词条必须是文本数组');archive.wordStars=[];}
  archive._imgCount=Object.keys(archive._images).length;
  const parsed=parseLegacy(archive),questionSkipped=report.filter(r=>r.collection==='wrongQuestions'&&r.status==='skipped').length;
  for(const r of report)if(r.collection==='wrongQuestions'&&r.status==='removed-field'&&ids.has(r.id))convertedIds.add(r.id);
  const counts={inputQuestions:input.length,keptQuestions:archive.wrongQuestions.length,convertedQuestions:convertedIds.size,skippedQuestions:questionSkipped,
    inputLogs:logKeys.reduce((n,k)=>n+(Array.isArray(source[k])?source[k].length:0),0),keptLogs:logKeys.reduce((n,k)=>n+(archive[k]?.length||0),0),
    skippedLogs:logKeys.reduce((n,k)=>n+(Array.isArray(source[k])?source[k].length:0)-(archive[k]?.length||0),0),
    keptImages:archive._imgCount,removedFields:report.filter(r=>r.status==='removed-field').length,warnings:report.filter(r=>r.status==='warning').length};
  return {archive,report,skipped,counts,summary:parsed.summary};
}
