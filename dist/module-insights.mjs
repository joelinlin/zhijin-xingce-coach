import { evaluateAction } from './study.mjs';

export const INSIGHT_MODULES=['资料分析','言语理解','判断推理','数量关系','常识判断','政治理论'];
export const insightModule=value=>({'言语理解与表达':'言语理解','资料':'资料分析','判断':'判断推理','数量':'数量关系','常识':'常识判断','政治':'政治理论'}[value]||String(value||'模块待确认').trim());
export function normalizeInsightQuestion(q){const f=q.workbenchReview?.fields||{};return {...q,module:insightModule(f.module||q.module),point:String(f.point||q.point||'考点待确认').trim(),cause:String(f.cause??q.cause??'').trim(),calcCause:String(f.calcCause??q.calcCause??'').trim(),attributed:!!f.cause?.trim()};}

const rules={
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
export const CORRECTION_LABELS={undiagnosed:'待核对归因','needs-action':'待制定动作',awaiting:'待新题验证',failed:'验证未通过',passed:'本组新题验证通过'};
export function buildModuleStats(questions,logs,learning={},until='9999-12-31'){
 const modules=[...new Set([...INSIGHT_MODULES,...questions.map(q=>q.module)])].map(module=>({module,count:0,points:[],pending:0,reviewing:0,mastered:0,unconfirmed:0,failures:0})),habits=[],corrections=[];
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
  corrections.push({id:q.id,module:q.module,point:q.point,habit:rule.label,cause:q.cause,detail:q.calcCause,action:actionText,status,label:CORRECTION_LABELS[status],why:status==='undiagnosed'?'当前错因尚未经过本轮提交确认，先独立重做并核对。':status==='needs-action'?'已提交归因，尚未记录下一次可执行的纠正动作。':evaluation?.why||'需先明确归因和动作，再用符合事先条件的同类未见题验证。',actionId:action?.id||'',suggestion:rule.suggestion});
 }
 for(const m of modules){m.points.sort((a,b)=>b.ids.length-a.ids.length);for(const p of m.points)p.causes.sort((a,b)=>b.ids.length-a.ids.length);}
 habits.sort((a,b)=>b.repeatIds.length-a.repeatIds.length||b.ids.length-a.ids.length);
 return {modules,habits,corrections};
}
