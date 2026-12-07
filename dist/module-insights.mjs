import { topicIdentity } from './topic-system.mjs';
import { evaluateAction } from './study.mjs';

export const INSIGHT_MODULES=['资料分析','言语理解','判断推理','数量关系','常识判断','政治理论','科学推理','综合分析'];
export const insightModule=value=>({'言语理解与表达':'言语理解','资料':'资料分析','判断':'判断推理','数量':'数量关系','常识':'常识判断','政治':'政治理论'}[value]||String(value||'模块待确认').trim());
export function normalizeInsightQuestion(q){const f=q.workbenchReview?.fields||{};return {...q,module:insightModule(f.module||q.module),point:String(f.point||q.point||'考点待确认').trim(),cause:String(f.cause??q.cause??'').trim(),calcCause:String(f.calcCause??q.calcCause??'').trim(),attributed:!!f.cause?.trim()};}

const rules={
 '科学推理':[['对象与原理条件','对象|受力|原理|条件|单位|符号','先画研究对象与过程，列明原理适用条件，再核方向和单位。']],
 '综合分析':[['实验因果与对照','实验|变量|对照|结论|步骤','列自变量、因变量与控制变量；说明操作依赖，结论不得越出数据。'],['约束与最优证明','约束|最优|成本|计数|边界','列全部硬约束，计算后代回；极值需要边界及可行构造。']],
 '资料分析':[
  ['口径与取数核对','单位|取数|找数|行列|主体|时间|口径','先圈时间、主体和指标，再核对材料行列、单位。'],
  ['计算与精度控制','计算|乘|除|进位|退位|商位|小数|数位|估算','保留关键中间步；按选项间距决定精度，检查数位和数量级。'],
  ['方向与问法检查','方向|选非|正误|审题','列式前圈所求和正误方向，算完再核对一次。'],
  ['题型与公式辨认','知识|公式|题型|基期|分母','先辨认所求量和比较期，再解释每个公式量的含义。']],
 '言语理解':[
  ['语境提示与回读','提示|标志词|转折|并列|呼应|回读|预判|空旁','先圈语境提示，预判空义，代入后检查前后呼应。'],
  ['词义与适用对象辨析','词语|近义|成语|搭配|释义|程度|积累','记录两个候选词的最小区别，并回到主体、搭配和语境核验。'],
  ['主体与结构定位','主旨|背景|核心|主体|范围|以偏概全|观点|细节|话题|谓语','用一句话概括主体和观点，检查选项范围与文段主次。'],
  ['衔接与顺序核验','排序|首句|捆绑|指代|顺序|承上启下','标出首句限制、捆绑关系和方向，最后通读核验。']],
 '判断推理':[
  ['关系与二级辨析','二级|类比|关系|造句','先完整造句确定一级关系，再用同一维度比较二级差异。'],
  ['要件与条件核对','要件|定义|漏条件|充分|必要|量词|箭头|翻译','把原句拆成必要条件或逻辑关系，逐项核对，避免补充题干。'],
  ['论证与问法方向','加强|削弱|方向|论点|论据|因果|论证','圈问法，写清论点论据，判断选项作用于哪一环。'],
  ['规律完整验证','规律|图形|位置|对称|封闭','先描述特征，再用同一规律验证所有已知图和候选项。']],
 '数量关系':[
  ['投入与跳题决策','放弃|时间|耗时|超时','按事先时间预算挑可做题，达到停损点先标记跳过。'],
  ['关系式与模型辨认','题型|公式|设元|模型|关系','先写数量关系及单位，再选方程、赋值或代入。'],
  ['计算与回代核验','计算|进位|退位|符号|数位|估算','保留计算过程，代回题意检查范围、整数与单位。']],
 '常识判断':[
  ['知识回忆与概念边界','知识|记混|积累|概念','遮住选项复述核心知识，并记录最容易混淆的边界。'],
  ['来源与时效核验','时政|年份|来源|日期','查核知识来源和适用时间，避免只背选项措辞。']],
 '政治理论':[
  ['来源与时点核验','会议|年份|文件|时政|日期','先确认会议、文件和时间，再核对表述的主体与限定。'],
  ['准确表述与概念辨析','原理|表述|概念|积累|记反','用原文核对关键词，区分目标、任务、原则和路径。']],
};
export function habitFor(module,cause='',detail=''){
 const text=[cause,detail].join(' '),hit=(rules[module]||[]).find(r=>new RegExp(r[1]).test(text));
 if(hit)return {key:hit[0],label:hit[0],suggestion:hit[2]};
 if(/审题|选非|选错|选对|漏看/.test(text))return {key:'问法与限定检查',label:'问法与限定检查',suggestion:'作答前圈问法及限定，提交前核对所选方向。'};
 return {key:'待具体化',label:'错因待具体化',suggestion:'先独立重做，再指出具体卡住的一步；不把“粗心”当成已确认原因。'};
}
export function uniqueInsightLogs(logs){const seen=new Set();let duplicateCount=0;return {logs:logs.filter(r=>{if(!r.attemptId)return true;const key=JSON.stringify([r.wqid,r.attemptId]);if(seen.has(key)){duplicateCount++;return false;}seen.add(key);return true;}),get duplicateCount(){return duplicateCount;}};}
export function attemptIndependence(r){
 const mode=r.answerMode||r.recallMode;
 if(r.independent===false||['remembered','guess','hinted','assisted','unfinished'].includes(mode))return 'nonIndependent';
 if(r.contentComplete===false||r.answerNeedsReview===true)return 'unverified';
 return r.independent===true||mode==='independent'?'independent':'unknown';
}
const failed=r=>r.correct===false||r.correct===0;
const scored=r=>[true,false,0,1].includes(r.correct);
const median=values=>{const a=values.slice().sort((a,b)=>a-b),n=a.length;return n?(a[Math.floor((n-1)/2)]+a[Math.floor(n/2)])/2:null;};
export function attemptSummary(logs,module){
 const independent=logs.filter(r=>attemptIndependence(r)==='independent'),marked=independent.filter(scored),timed=logs.filter(r=>typeof r.seconds==='number'&&Number.isFinite(r.seconds)&&r.seconds>0),independentTimed=timed.filter(r=>attemptIndependence(r)==='independent'),distinct=new Set(independent.map(r=>r.wqid)).size;
 return {attempts:logs.length,independent:independent.length,nonIndependent:logs.filter(r=>attemptIndependence(r)==='nonIndependent').length,unknown:logs.filter(r=>attemptIndependence(r)==='unknown').length,unverified:logs.filter(r=>attemptIndependence(r)==='unverified').length,scoredIndependent:marked.length,distinctIndependent:distinct,accuracy:marked.length?marked.filter(r=>!failed(r)).length/marked.length*100:null,timed:timed.length,timingMissing:logs.length-timed.length,seconds:timed.reduce((n,r)=>n+r.seconds,0),medianSeconds:median(timed.map(r=>r.seconds)),independentTimed:independentTimed.length,independentMedianSeconds:median(independentTimed.map(r=>r.seconds)),slowIndependent:module==='资料分析'?independentTimed.filter(r=>r.seconds>90).length:null,smallSample:marked.length<5||distinct<3};
}
export function trainingSummary(records){
 const valid=records.filter(r=>r.familiarity==='unseen'&&r.validity==='valid'&&r.complete===true&&Number.isInteger(r.total)&&r.total>0&&Number.isInteger(r.correct)&&r.correct>=0&&r.correct<=r.total),total=valid.reduce((n,r)=>n+r.total,0),timed=valid.filter(r=>typeof r.minutes==='number'&&Number.isFinite(r.minutes)&&r.minutes>0);
 const exams=[...new Set(records.map(r=>r.exam||'考试待确认'))],mixedExam=exams.length>1;
 return {exams,mixedExam,groups:records.length,unseenGroups:valid.length,otherGroups:records.length-valid.length,total,correct:valid.reduce((n,r)=>n+r.correct,0),accuracy:total&&!mixedExam?valid.reduce((n,r)=>n+r.correct,0)/total*100:null,timedGroups:timed.length,minutes:timed.reduce((n,r)=>n+r.minutes,0),smallSample:valid.length<2||total<10};
}
function exactCauseLog(r,module,point,cause,detail){const f=r.process||r.review||{},loggedPoint=f.point||f.topic,loggedModule=f.module;if(loggedPoint&&loggedPoint!==point||loggedModule&&insightModule(loggedModule)!==module)return false;const root=f.cause||r.cause||'',leaf=f.calcCause||r.calcCause||'';return !!(root||leaf)&&root===cause&&leaf===detail;}
export function trainingSuggestion(module,point,cause,detail,evidence){
 const habit=habitFor(module,cause,detail),first=evidence.independent===0?'先补一次题面完整、隐藏提示的独立重做，确认这个错因是否真实存在。':habit.suggestion;
 const tasks={
 '科学推理':'选3道同一原理的未见完整题，画对象或过程图，说明原理条件及每个选项的依据；缺图先补图。',
 '综合分析':'用一组完整共享材料，先列目标、约束或变量，再处理各小题；保留步骤、依据和实际用时。',
  '资料分析':/单位|时间|主体|找数|行列|口径/.test(cause+' '+detail)?'选一篇完整材料，做5次“时间—单位—主体—目标数”定位；先说明位置再取数，分别记录定位错和计算错。':'选5道同考点未见题，先写量的口径与列式，再看选项间距决定精度；错题保留关键中间步。',
  '言语理解':/填空|词|成语|搭配/.test(point+' '+cause)?'选5道新语境填空，圈提示词，写出两个候选词的最小区别，最后代回全部空格。':'选5道同题型未见文段，先用一句话写主体与观点或衔接依据，再逐项说明排除理由。',
  '判断推理':/类比|二级|关系/.test(point+' '+detail)?'选5道未见类比题，逐题造句确定一级关系，再固定一个二级维度对比四项。':/图形|规律/.test(point+' '+cause)?'选5道同特征未见图形题，记录先查方向，再让规律覆盖全部已知图与选项。':'选5道同题型未见题，写清问法和关键条件，说明每个选项影响哪一环；不能只背答案。',
  '数量关系':'选3道当前可解题型，先写模型与单位；训练前约定单题停损时间，超时标记后回代核对。',
  '常识判断':'选3个同主题知识点核对来源与边界，遮住答案复述，再用同主题未见题辨析错误选项。',
  '政治理论':'选3处同文件或同概念表述，核对主体、日期和限定词，再用新选项检查易混边界。',
 };
 return `${first} ${tasks[module]||'用同考点未见题检验下一次动作。'} ${evidence.slowIndependent?'资料分析有超过90秒提醒线的独立作答，先定位耗时步骤，再检验整组正确率与用时。 ':''}训练前设置正式验证题量、正确率和用时；这里的小组练习不自动记作验证通过。`;
}
export const CORRECTION_LABELS={undiagnosed:'待核对归因','needs-action':'待制定动作',awaiting:'待新题验证',failed:'验证未通过',passed:'本组新题验证通过'};
export function buildModuleStats(questions,logs,learning={},until='9999-12-31',from=''){
 logs=uniqueInsightLogs(logs).logs;const training=(learning.records||[]).filter(r=>typeof r.date==='string'&&r.date<=until&&r.date>=from);
 const modules=[...new Set([...INSIGHT_MODULES,...questions.map(q=>q.module),...training.map(r=>insightModule(r.module)).filter(m=>m!=='整卷模考')])].map(module=>({module,count:0,points:[],pending:0,reviewing:0,mastered:0,unconfirmed:0,failures:0})),habits=[],corrections=[];
 for(const q of questions){
  const m=modules.find(m=>m.module===q.module),related=logs.filter(r=>r.wqid===q.id),failure=related.filter(r=>r.correct===false||r.correct===0).length;
  m.count++;m.failures+=failure;m.unconfirmed+=q.attributed?0:1;m[q.stage>=5||q.status==='已掌握'?'mastered':q.status==='待复盘'?'pending':'reviewing']++;
  let point=m.points.find(p=>p.point===q.point);if(!point){point={point:q.point,ids:[],causes:[]};m.points.push(point);}point.ids.push(q.id);
  let c=point.causes.find(c=>c.cause===(q.cause||'错因待诊断')&&c.detail===q.calcCause);if(!c){c={cause:q.cause||'错因待诊断',detail:q.calcCause,ids:[],failures:0,unconfirmed:0};point.causes.push(c);}c.ids.push(q.id);c.failures+=failure;c.unconfirmed+=q.attributed?0:1;
  const rule=habitFor(q.module,q.cause,q.calcCause);let h=habits.find(h=>h.module===q.module&&h.key===rule.key);if(!h){h={module:q.module,...rule,ids:[],failures:0,repeatIds:[],unconfirmed:0};habits.push(h);}h.ids.push(q.id);h.unconfirmed+=q.attributed?0:1;
  const matching=related.filter(r=>{if(r.correct!==false&&r.correct!==0)return false;const f=r.process||r.review||{},cause=f.cause||r.cause,detail=f.calcCause||r.calcCause;if(!cause&&!detail)return false;return rule.key!=='待具体化'&&habitFor(q.module,cause,detail).key===rule.key;});h.failures+=matching.length;if(matching.length>=2)h.repeatIds.push(q.id);
  const f=q.workbenchReview?.fields||{},actions=(learning.reviews||[]).filter(a=>(a.legacyId===q.id||a.legacyIds?.includes(q.id))&&insightModule(a.module)===q.module&&a.topic===q.point&&a.createdAt<=until&&(!a.sourceAttemptId||!q.workbenchReview?.attemptId||a.sourceAttemptId===q.workbenchReview.attemptId)&&(a.sourceAttemptId===q.workbenchReview?.attemptId&&!!a.sourceAttemptId||!!a.cause&&[q.cause,q.calcCause].includes(a.cause))).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  const action=actions[0],evaluation=action?evaluateAction(action,(learning.records||[]).filter(r=>r.date<=until)):null,actionText=action?.action||f.nextAction||'';
  const status=!q.attributed?'undiagnosed':!actionText?'needs-action':evaluation?.status==='pass'?'passed':evaluation?.status==='fail'?'failed':'awaiting';
  corrections.push({id:q.id,module:q.module,point:q.point,habit:rule.label,cause:q.cause,detail:q.calcCause,action:actionText,status,label:CORRECTION_LABELS[status],why:status==='undiagnosed'?'当前错因尚未经过本轮提交确认，先独立重做并核对。':status==='needs-action'?'已提交归因，尚未记录下一次可执行的纠正动作。':evaluation?.why||'需先明确归因和动作，再用符合事先条件的同类未见题验证。',actionId:action?.id||'',suggestion:rule.suggestion,validation:action?.validation||null,evaluationStatus:evaluation?.status||'pending',validationRecords:evaluation?.samples||[],passedGroups:evaluation?.passCount||0});
 }
 for(const m of modules){
  const moduleLogs=logs.filter(r=>questions.some(q=>q.id===r.wqid&&q.module===m.module)),moduleTraining=training.filter(r=>insightModule(r.module)===m.module);m.evidence=attemptSummary(moduleLogs,m.module);m.training=trainingSummary(moduleTraining);
  for(const r of moduleTraining){const point=String(r.topic||'考点待确认').trim();if(!m.points.some(p=>p.point===point))m.points.push({point,ids:[],causes:[]});}
  for(const p of m.points){Object.assign(p,topicIdentity({module:m.module,point:p.point}));const pointLogs=moduleLogs.filter(r=>p.ids.includes(r.wqid));p.evidence=attemptSummary(pointLogs,m.module);const pointTraining=moduleTraining.filter(r=>(String(r.topic||'考点待确认').trim())===p.point);p.training=trainingSummary(pointTraining);p.trainingByExam=p.training.exams.map(exam=>({exam,...trainingSummary(pointTraining.filter(r=>(r.exam||'考试待确认')===exam))}));
   for(const c of p.causes){const related=pointLogs.filter(r=>c.ids.includes(r.wqid)),exact=related.filter(r=>failed(r)&&exactCauseLog(r,m.module,p.point,c.cause==='错因待诊断'?'':c.cause,c.detail));c.evidence=attemptSummary(related,m.module);c.exactFailures=exact.length;c.independentFailures=exact.filter(r=>attemptIndependence(r)==='independent').length;c.repeatIds=c.ids.filter(id=>exact.filter(r=>r.wqid===id&&attemptIndependence(r)==='independent').length>=2);c.suggestion=trainingSuggestion(m.module,p.point,c.cause,c.detail,c.evidence);c.validation=Object.fromEntries(Object.keys(CORRECTION_LABELS).map(status=>[status,corrections.filter(v=>c.ids.includes(v.id)&&v.status===status).length]));}
   p.causes.sort((a,b)=>b.repeatIds.length-a.repeatIds.length||b.ids.length-a.ids.length);
  }m.points.sort((a,b)=>b.ids.length-a.ids.length);
 }
 for(const h of habits){h.evidence=attemptSummary(logs.filter(r=>h.ids.includes(r.wqid)),h.module);h.suggestion=trainingSuggestion(h.module,'',h.label,'',h.evidence);}

 habits.sort((a,b)=>b.repeatIds.length-a.repeatIds.length||b.ids.length-a.ids.length);
 return {modules,habits,corrections};
}
