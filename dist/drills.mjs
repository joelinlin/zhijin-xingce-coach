import { resolveQuestionContent } from './question-content.mjs';
export function calculationItem(kind='add',random=Math.random){
  const pick=(a,b)=>Math.floor(random()*(b-a+1))+a;
  let a,b,prompt,answer;
  if(kind==='subtract'){a=pick(1000,9999);b=pick(100,Math.min(a-1,4999));prompt=`${a} − ${b}`;answer=a-b;}
  else if(kind==='multiply'){a=pick(20,99);b=pick(11,29);prompt=`${a} × ${b}`;answer=a*b;}
  else if(kind==='divide'){b=pick(6,29);answer=pick(12,99);a=b*answer;prompt=`${a} ÷ ${b}`;}
  else if(kind==='percent'){a=pick(10,90)*100;b=pick(1,19)*5;prompt=`${a} 的 ${b}%`;answer=a*b/100;}
  else{a=pick(100,9999);b=pick(100,9999);prompt=`${a} + ${b}`;answer=a+b;}
  return {kind,prompt,answer,explanation:`${prompt} = ${answer}`};
}
export function isCalculationCorrect(value,answer){return String(value).trim()!==''&&Number.isFinite(Number(value))&&Math.abs(Number(value)-answer)<0.000001;}

export const CALCULATION_TYPES=[['base','基期量'],['growth','增长量'],['share','现期比重'],['average','平均数'],['mixed','混合增长率']];
export const CALCULATION_STRATEGIES=['直接计算','先看选项差距再估算','百化分／分数转换','范围排除／代入验证'];
const shuffle=(rows,random)=>{const out=[...rows];for(let i=out.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[out[i],out[j]]=[out[j],out[i]];}return out;};
const rounded=n=>Math.round(n*10)/10;
export function calculationChoiceItem(kind='base',random=Math.random){
 const pick=(a,b)=>Math.floor(random()*(b-a+1))+a,base=pick(20,90)*100,rate=pick(2,8)*5,A=base*(1+rate/100);let value,unit,prompt,material,explanation,strategy;
 if(kind==='growth'){value=A-base;unit='万元';material=`2025年某企业营业收入为${A}万元，同比增长${rate}%。`;prompt='2025年该企业营业收入比上年增加约多少万元？';explanation=`增长量=现期量×增长率÷(1+增长率)=${A}×${rate}%÷(1+${rate}%)=${value}万元。不能直接用现期×增长率。`;strategy='先看选项间距，再用增长量公式或百化分；近似不能跨越相邻选项分界。';}
 else if(kind==='share'){const part=pick(2,8)*base/10;value=part/base*100;unit='%';material=`某地区2025年总投资${base}万元，其中工业投资${part}万元。`;prompt='工业投资占该地区总投资的比重约为多少？';explanation=`同年、同口径的部分÷总体×100%=${part}÷${base}×100%=${value}%。`;strategy='先辨分母是总体，再约分或比较选项；不要把总体除以部分。';}
 else if(kind==='average'){const people=pick(20,90);value=base/people;unit='万元/人';material=`某企业2025年营业收入为${base}万元，年平均从业人数${people}人。`;prompt='该企业2025年人均营业收入约为多少万元？';explanation=`平均数=总量÷份数=${base}÷${people}≈${rounded(value)}万元/人。答案按一位小数取近似。`;strategy='先看选项首位与间距；截位后估计误差，近邻选项要补算。';}
 else if(kind==='mixed'){const other=pick(2,8)*1000,r2=pick(1,6)*5;value=(base*rate+other*r2)/(base+other);unit='%';material=`某企业仅有甲、乙两部门。2024年营业收入分别为${base}、${other}万元；2025年分别增长${rate}%、${r2}%。`;prompt='该企业2025年营业收入的同比增速约为多少？';explanation=`按基期量加权：(${base}×${rate}%+${other}×${r2}%)÷(${base}+${other})≈${rounded(value)}%。答案按一位小数取近似。`;strategy='先检查总体增速处在两部分增速之间，再按基期权重判断偏向；基期不等不能直接平均。';}
 else{kind='base';value=base;unit='万元';material=`2025年某企业营业收入为${A}万元，同比增长${rate}%。`;prompt='2024年该企业营业收入约为多少万元？';explanation=`基期量=现期量÷(1+增长率)=${A}÷(1+${rate}%)=${base}万元。增长率为正，基期小于现期。`;strategy='先利用基期小于现期排除，再结合选项间距决定约分或截位；用乘法回验。';}
 const answerValue=rounded(value),step=unit==='%'?pick(2,5):Math.max(1,rounded(Math.abs(answerValue)*.12)),values=[answerValue,rounded(answerValue+step),rounded(answerValue-step),rounded(answerValue+2*step)];
 const sorted=shuffle(values,random),answer=sorted.indexOf(answerValue);
 return {kind,topic:CALCULATION_TYPES.find(x=>x[0]===kind)[1],q:prompt,prompt,material,options:sorted.map(n=>`${n}${unit}`),answer,answerValue,explanation,strategy,limitSeconds:60,responseType:'choice',sourceKind:'simulated',source:'按资料分析常见题型编制的模拟素材，不是真题',familiarity:'generated'};
}
const FIND_IDENTITIES=[
 ['2023年8月当月','亿元','全国规模以上工业企业利润','8月份实现利润'],['2023年1—8月累计','亿元与%','股份制企业利润','股份制企业33854'],
 ['2022年末','万人','城镇与乡村常住人口','城镇常住人口'],['2023年上半年','亿元与%','餐饮收入','餐饮收入24029'],
 ['2023年1—7月累计','亿元与%','住宅投资','住宅投资51485'],['2023年1—6月累计','亿元','全国房地产开发投资',null],
 ['2023年1—8月平均','%','全国居民消费价格','1—8月平均'],['2022年全年','亿元与%','货物出口额','出口239669'],
 ['2022年全年','亿元','货物出口额与进口额','出口239669'],['2023年前三季度','元与%','农村居民人均可支配收入','农村居民人均可支配收入15705'],
 ['2023年9月','%','25—59岁劳动力失业率','25—59岁为4.4'],['2023年1—6月累计','%','实物商品网上零售额占社会消费品零售总额','占社会消费品零售总额的比重'],
];
export function prepareFindingItem(item,index){
 const identity=FIND_IDENTITIES[index];if(!identity)throw Error('该找数素材尚未核对定位要求');
 // Sentences keep semicolon clauses together, so two required figures can share one location.
 const passages=item.material.match(/[^。]+。?/g)||[item.material],location=identity[3]===null?'missing':String(passages.findIndex(p=>p.includes(identity[3])));
 if(location==='-1')throw Error('找数素材与定位要求不匹配');
 const identification={time:identity[0],unit:identity[1],subject:identity[2],location};
 return {...item,kind:'finding',topic:'找数定位',responseType:'choice',limitSeconds:30,sourceKind:'retained-practice',source:'旧复盘找数素材（用于按所给材料练习，未核实真题出处）',familiarity:'repeat',passages,identification,identifyOptions:Object.fromEntries(['time','unit','subject'].map((k,i)=>[k,[...new Set([identity[i],...FIND_IDENTITIES.filter((_,j)=>j!==index).map(v=>v[i])])].sort((a,b)=>a.localeCompare(b,'zh-CN'))]))};
}
export function gradeDrillItem(item,{answer,seconds,mode='unknown',identification={},strategy='',timedOut=false}){
 const correct=!timedOut&&answer!==null&&answer!==undefined&&String(answer).trim()!==''&&(item.responseType==='choice'?Number(answer)===item.answer:isCalculationCorrect(answer,item.answer));
 const identificationChecks=item.identification?Object.fromEntries(Object.entries(item.identification).map(([k,v])=>[k,identification[k]===v])):{};
 const strategyPassed=!item.strategy||CALCULATION_STRATEGIES.includes(strategy),identificationPassed=!item.identification||Object.values(identificationChecks).every(Boolean),speedPassed=Number.isFinite(seconds)&&seconds>0&&seconds<=item.limitSeconds&&!timedOut;
 return {correct,seconds,answer:timedOut?null:answer,timedOut,mode,independent:mode==='independent',identification,identificationChecks,identificationPassed,speedPassed,strategy,strategyPassed,qualified:correct&&speedPassed&&identificationPassed&&strategyPassed&&mode==='independent'};
}
export function summarizeDrill(results){
 const total=results.length,correct=results.filter(r=>r.correct).length,seconds=results.reduce((n,r)=>n+(Number.isFinite(r.seconds)?r.seconds:0),0),qualified=results.filter(r=>r.qualified).length;
 return {total,correct,seconds,qualified,accuracy:total?Math.round(correct/total*100):0,averageSeconds:total?Math.round(seconds/total*10)/10:0,strategies:Object.fromEntries(CALCULATION_STRATEGIES.map(s=>[s,results.filter(r=>r.strategy===s).length])),nonIndependent:results.filter(r=>!r.independent).length,timedOut:results.filter(r=>r.timedOut).length,identificationMisses:Object.fromEntries(['time','unit','subject','location'].map(k=>[k,results.filter(r=>r.identificationChecks&&Object.hasOwn(r.identificationChecks,k)&&!r.identificationChecks[k]).length]))};
}

export function importedCalculationItems(archive){
 return (archive.wrongQuestions||[]).filter(q=>!q.basicDrill&&q.module==='资料分析'&&/基期|现期|增长|比重|平均|倍数|比较|综合|速算/.test(q.point||'')&&/^[ABCD]$/.test(q.correctAnswer||'')).flatMap(q=>{
  const c=resolveQuestionContent(archive,q);if(!c.complete||!c.stem.text||c.options.some(o=>!o.text)||c.material.required&&!c.material.text)return [];
  return [{kind:'imported',topic:q.point,q:c.stem.text,prompt:c.stem.text,material:c.material.text,options:c.options.map(o=>o.text),answer:'ABCD'.indexOf(q.correctAnswer),responseType:'choice',limitSeconds:90,sourceKind:'imported',source:q.paper||'个人已导入原题',sourceQuestionId:q.id,sourceQuestionNo:q.qno,familiarity:'repeat',explanation:q.sourceExplanation||'对照原题解析核验列式、计算和选项；记录本题实际采用的方法。',strategy:'先查看选项量级和间距，再选择精算或估算。方法仍需符合题目条件。'}];
 });
}

export function sampleDrillItems(items,count,random=Math.random){return shuffle(items,random).slice(0,count);}
