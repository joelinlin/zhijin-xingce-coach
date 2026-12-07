import { topicGroupsForModule } from './module-topics.mjs';
import { normalizeQuestionModule, normalizeQuestionPoint } from './question-vocabulary.mjs';
import { topicGuideFor } from './topic-review-steps.mjs';
import { ZL_METHOD_CARDS } from './pedagogy/lib-ziliao.mjs';

export const TOPIC_MODULES=['资料分析','判断推理','言语理解','数量关系','常识判断','政治理论','科学推理','综合分析'];
export const TOPIC_EXAMS=['行测','职测A','职测C'];
const names={'资料分析':'data','判断推理':'reasoning','言语理解':'language','数量关系':'quantity','常识判断':'general','政治理论':'politics','科学推理':'science','综合分析':'synthesis'};
// 固定规范名派生ID，不依赖目录顺序；改显示名时保留此规范名并追加别名。
const hash=text=>{let n=2166136261;for(const ch of text){n^=ch.codePointAt(0);n=Math.imul(n,16777619)}return (n>>>0).toString(36)};
export const TOPIC_REGISTRY=TOPIC_MODULES.flatMap(module=>topicGroupsForModule(module).flatMap(({group,topics})=>topics.map(title=>({id:`topic.${names[module]}.${hash(title)}`,module,group,title,level:/复盘体系|主类/.test(group)?'题型或领域':'细分考点'}))));
const byId=new Map(TOPIC_REGISTRY.map(t=>[t.id,t]));
export function resolveTopic(module,point,id='') {
 const mod=normalizeQuestionModule(module),title=normalizeQuestionPoint(point),known=byId.get(id);
 const path=mod==='资料分析'?TOPIC_REGISTRY.find(t=>t.module===mod&&`${t.group} / ${t.title}`.replace(/\s+/g,'')===title.replace(/\s+/g,'')):null;
 if(path)return path;
 if(known&&known.module===mod&&(!title||known.title===title))return known;
 return TOPIC_REGISTRY.find(t=>t.module===mod&&t.title===title)||null;
}
export function topicIdentity(q) {const node=resolveTopic(q.module,q.point||q.topic);return {topicId:node?.id||'',topicSchema:1};}
export function examScope(q) {return q.examId==='career-a'||q.exam==='career-a'||q.examProfile==='职测A'?'职测A':q.examId==='career-c'||q.exam==='career-c'||q.examProfile==='职测C'?'职测C':['national','hainan'].includes(q.examId||q.exam)||q.examProfile==='行测'?'行测':'待确认';}
const ratio={
 '识别与比重计算':{signal:'同一时期问部分占总体，先确认分母覆盖该部分。',formula:'比重=部分÷总体；结果转百分数。',boundary:'所求是某部分的占比，不是部分比总体多多少，也不是跨时期占比变化。'},
 '比重差':{signal:'同一时期，两个类别的占比相差多少个百分点。',formula:'同分母：(部分甲−部分乙)÷总体；不同分母分别求比重再作差。',boundary:'同年不同主体的差，不套两期比重公式；百分比差通常以百分点表达。'},
 '基期比重':{signal:'已知现期部分与总体，问基期所占比例。',formula:'基期比重=(A÷B)×(1+b)÷(1+a)，a为部分增速，b为总体增速。',boundary:'先核同一基期、单位与统计范围；基期比重不是现期比重。'},
 '两期比重':{signal:'同一主体问比重相对上年上升/下降多少个百分点。',formula:'现期−基期=(A÷B)×(a−b)÷(1+a)；a为部分增速，b为总体增速。',boundary:'判断方向比较a与b；数值还需比重与1+a。同比与环比不能混用。'},
 '现期平均数':{signal:'问本期平均每人、每家或每单位的量。',formula:'平均数=总量÷份数；量纲随分子分母变化。',boundary:'平均数有单位，比重通常无单位。分子和分母必须属于同一时点与统计对象。'},
 '基期平均数':{signal:'已知现期总量/份数及增速，问基期平均水平。',formula:'基期平均数=(A÷B)×(1+b)÷(1+a)。',boundary:'形式与基期比重相同，量的含义与结果单位不同；不能漏掉份数增长。'},
 '两期平均数':{signal:'问人均或单位量比上年增长的比例或数量。',formula:'平均数增长率=(a−b)÷(1+b)；增长量=现期平均数−基期平均数。',boundary:'先看答案单位：%问率，元/人等问量；不把a−b直接当精确增长率。'},
 '增长量计算':{signal:'问多/少多少亿元、万人等绝对变化。',formula:'现期−基期；或现期×r÷(1+r)。',boundary:'同比和环比基期不同；负增长的减少量须明确正负口径。'},
 '增长率计算':{signal:'问比基期增长百分之几。',formula:'增长率=(现期−基期)÷基期。',boundary:'分母是基期；增长率、增幅变化和百分点不可混用。'},
 '基期量计算':{signal:'给现期与同比/环比增长率，求对应基期。',formula:'基期=现期÷(1+r)。',boundary:'下降率记负增长，日期与同比/环比必须配对。'},
 '找数定位':{signal:'题目所求可在材料中直接定位，或只需最少比较。',formula:'先定位表题/段首→匹配时间与主体→核对行列和单位。',boundary:'累计值与当期值、同比与环比、总量与分项必须区分。'}
};
const categoryTitles={knowledge:'知识漏洞',process:'流程问题',reading:'审题问题',time:'时间分配'};
const strip=s=>String(s||'').replace(/^[①②③④⑤⑥\d.、\s]+/,'');
function dataSteps(node,card,detail){return [
 ['scope','时间、主体、单位','分别写出题目所问时间、统计对象和结果单位；有变化先区分同年主体比较或跨年变化。','reading','时间/主体/单位未对齐'],
 ['locate','定位材料与取数','从表题、行列或段首找到取数位置，注明每个数字含义；不凭相邻行或记忆取数。','process','取错行列或累计/当期数'],
 ['formula','判所求量与列式',detail?.formula||card?.formulas?.map(x=>`${x.name}：${x.expr}`).join('；')||'写出所求量、各变量含义与对应关系；不确定公式时标待核。','knowledge','题型/公式或分子分母选错'],
 ['estimate','看选项再算','比较选项间距，说明截位/估算是否足够；保留关键中间结果，检查乘除商位与加减符号。','process','估算精度不足或计算位数错误'],
 ['verify','核查方向与投入','核对单位、数量级与升降方向；单题超过90秒记录卡点，材料组总时间另记，不从历史PDF推断用时。','time','重复计算或超时未取舍']
].map(([key,title,ask,category,error])=>({key,title,ask,category,error}));}
export function topicPlan(module,point) {
 const node=resolveTopic(module,point);if(!node)return null;
 const guide=topicGuideFor(node.module,node.title),card=ZL_METHOD_CARDS.find(c=>c.point===(node.title==='给现期和增长率（核心）'?'百化分':node.title)),detail=ratio[node.title==='给现期和增长率（核心）'?'增长量计算':node.title];
 const steps=node.module==='资料分析'?dataSteps(node,card,detail):guide.steps.map((s,i)=>({...s,title:strip(s.title),category:i===0?'reading':/rule|formula|knowledge/.test(s.key)?'knowledge':'process',error:`${strip(s.title)}：未找到题面依据或未完整执行`}));
 const causes=steps.map(s=>({id:`${node.id}.${s.key}`,category:s.category,categoryTitle:categoryTitles[s.category],label:s.error,action:s.ask,check:`本轮在“${s.title}”留下了什么题面依据或演算？`}));
 for(const [category,label,action] of [['knowledge','不能解释规则的适用条件','遮住解析，用本题条件说明规则为何适用；不足先补知识。'],['process','知道步骤但没有执行','指出第一处跳过的步骤，下次在该处留下标记或列式。'],['reading','限定词、对象或设问方向漏读','回原题圈出改变结论的限定词，复述最终所问。'],['time','无新进展仍反复尝试','记录实际卡点与停损决定；先做可得分题，不能虚填历史用时。']])if(!causes.some(c=>c.category===category))causes.push({id:`${node.id}.${category}`,category,categoryTitle:categoryTitles[category],label,action,check:'该原因有本轮作答过程证据吗？'});
 return {...node,guide,card,signal:detail?.signal||guide.signal||card?.identify||guide.steps[0]?.ask||'结合原题核对所问概念和限定条件。',formula:detail?.formula||'',boundary:detail?.boundary||guide.pitfall,steps,causes,
  priority:/资料分析|判断推理|言语理解|科学推理|综合分析/.test(node.module)?'基础流程优先':node.module==='数量关系'?/工程|利润|容斥|和差倍比/.test(node.title)?'基础模型酌练':'按阶段取舍':'回忆与限时取舍',
  originalStandard:'提交前隐藏旧答案、旧笔记和方法。独立重做并复现过程；原题通过只记录复习，不证明迁移。',
  transferStandard:'另导入未看过的同考点真题，记录来源、实际用时与独立性；猜蒙、记忆和已见共题单列。用连续多组证据验收，不凭一次答对标掌握。'};
}
export function topicQuestions(questions,node,exam='') {return questions.filter(q=>resolveTopic(q.module,q.point||q.topic,q.topicId)?.id===node.id&&(!exam||examScope(q)===exam));}
export function topicStudyEvidence(questions,node,exam='') {const qs=topicQuestions(questions,node,exam),attempts=new Map();for(const q of qs)for(const a of q.sourceAttempts||[])if(a.id)attempts.set(a.id,a);return {questions:qs.length,confirmed:qs.filter(q=>q.classificationConfirmed).length,pending:qs.filter(q=>!q.classificationConfirmed).length,wrong:[...attempts.values()].filter(a=>a.result==='错误').length,blank:[...attempts.values()].filter(a=>a.result==='未作答').length,history:[...attempts.values()].length,exam,evidence:'历史作答不证明独立掌握；无未见题验证记录时不报掌握率'};}
export function topicLibraryEntries(entries,node) {const guide=topicGuideFor(node.module,node.title),card=topicPlan(node.module,node.title)?.card;return entries.filter(e=>e.module===node.module&&(normalizeQuestionPoint(e.title)===node.title||e.card?.point===node.title||(card&&e.card?.key===card.key)||e.guide?.id===(guide.base||guide.id)));}
