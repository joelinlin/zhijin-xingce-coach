// 考试归属只读解析；题量由具体题本提供，不用统一题量覆盖旧卷。
const national='https://www.forestry.gov.cn/c/www/gsgg/645383.jhtml';
const career='https://www.shiquan.gov.cn/UploadFiles/akjyhfj69/file/20260210/20260210151322_8753.pdf';
const common=['政治理论','常识判断','言语理解','数量关系','判断推理','资料分析'];
export const EXAM_PROFILES=[
 {id:'hainan',label:'海南省考',scope:'海南省考',fullScore:100,minutes:120,outlineYear:2026,source:'https://jy.sanya.gov.cn/jyqsite/gwyzkxx/202601/c2e59fd378834331ad0a125a1b944253.shtml',modules:common,note:'按2026公告引用的公共科目大纲；申论A/B/C不作为行测卷型。旧卷政治题保留原模块，不倒推新结构。'},
 {id:'national',label:'国家公务员考试（卷型待确认）',scope:'国考（卷型待确认）',fullScore:100,minutes:120,outlineYear:2026,source:national,modules:common,note:'兼容旧国考记录；未明确副省、地市或行政执法时保留待确认，不分摊到具体卷型。'},
 ...[['national-provincial','国考·副省级'],['national-prefecture','国考·地市级'],['national-enforcement','国考·行政执法']].map(([id,label])=>({id,label,scope:label,fullScore:100,minutes:120,outlineYear:2026,source:national,modules:common,addedIn:'4.11',note:'按明确题本卷型归档；共享考点复用同一ID，各卷题量、政治理论与旧常识结构按原卷记录。'})),
 {id:'guangdong',label:'广东省考',scope:'广东省考',fullScore:100,minutes:90,outlineYear:2027,source:'https://jmdj.jiangmen.cn/sybk/tzgg/202610/P020261030644261451490.doc',modules:common,addedIn:'4.11',note:'官方2027大纲：90分钟、100分，政治理论含判断、单选和多选，数量含数字推理，判断含科学推理。常识应用映射常识判断；尚无本地广东真题，不能给出该省考点频次或命题趋势。'},
 {id:'career-a',label:'事业单位职测 A 类',scope:'职测A',fullScore:150,minutes:90,outlineYear:2026,source:career,modules:['常识判断','言语理解','数量关系','判断推理','资料分析'],note:'职测A为90分钟、150分；综合应用能力是另一科。共用资料与判断方法，但不混算A/C或行测成绩。'},
 {id:'career-c',label:'事业单位职测 C 类',scope:'职测C',fullScore:150,minutes:90,outlineYear:2026,source:career,modules:['常识判断','言语理解','数量分析','判断推理','综合分析'],note:'C类保留原卷五部分；科学推理为学习分类，按原卷归属计时，不能重复累加。'},
];
export const EXAM_SCOPES=[...EXAM_PROFILES.map(e=>e.scope),'行测（归属待确认）','待确认'];
const aliases={'行测':'行测（归属待确认）','国家公务员考试':'国考（卷型待确认）','国考':'国考（卷型待确认）','海南联考':'海南省考','广东公务员':'广东省考'};
const known=value=>EXAM_PROFILES.find(e=>[e.id,e.scope,e.label].includes(value));
export function resolveExam(q={}) {
 const explicit=q.examId||q.exam||q.examProfile||'',fixed=known(explicit)||known(q.examProfile);
 if(fixed && fixed.id!=='national')return fixed;
 const paper=String(q.paper||q.source||'').replace(/\s/g,'');
 let id='';
 if(/(?:职测|职业能力倾向测验|联考).*A类|A类.*职业能力倾向测验/.test(paper))id='career-a';
 else if(/(?:职测|职业能力倾向测验|联考).*C类|C类.*职业能力倾向测验/.test(paper))id='career-c';
 else if(/国考|国家公务员|中央机关/.test(paper))id=/副省|省级.*综合管理/.test(paper)?'national-provincial':/行政执法/.test(paper)?'national-enforcement':/地市|市地|市（地）|市\(地\)/.test(paper)?'national-prefecture':'national';
 else if(/海南(?:省)?(?:公务员|省考|联考)|海南卷|行测[-－—]海南|^(?:19|20)\d{2}海南(?:行测)?$/.test(paper))id='hainan';
 else if(/广东(?:省)?(?:公务员|省考|联考)|广东卷/.test(paper))id='guangdong';
 if(id && (!fixed||fixed.id==='national'&&id.startsWith('national')))return known(id);
 if(fixed)return fixed;
 const scope=aliases[explicit]||(['行测（归属待确认）','待确认'].includes(explicit)?explicit:/公务员|省考|行测/.test(paper)?'行测（归属待确认）':'待确认');
 return {id:'',scope,label:scope};
}
export function examScope(q){return resolveExam(q).scope;}
export function examIdentity(q){const e=resolveExam(q);return {examId:e.id,examProfile:e.scope};}
