import { EXAM_SCOPES } from './exam-profiles.mjs';
import { CAREER_C_GUIDES } from './career-c.mjs';
import { topicDirectory, topicDetail, topicMatches } from './topic-library-view.mjs';
import { TOPIC_REGISTRY, resolveTopic, topicQuestions } from './topic-system.mjs';
import { EVIDENCE_LEARNING } from './evidence-learning.mjs';
import { TOPIC_CATALOG } from './content-catalog.mjs';
import { REVIEW_GUIDES } from './review-guides.mjs';
import { ZL_METHOD_CARDS } from './pedagogy/lib-ziliao.mjs';
import { normalizePageSize, pageSizeSelect } from './collection-filters.mjs';
import { indexFor, searchIndex } from './search-index.mjs';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const label={topic:'知识要点',steps:'题型走查',formula:'公式与速算'};
export const KNOWLEDGE_MODULES=['资料分析','判断推理','言语理解','数量关系','常识判断','政治理论','科学推理','综合分析','通用复盘','申论延伸'];
const plain=value=>typeof value==='string'?value:Array.isArray(value)?value.map(plain).join(' '):value&&typeof value==='object'?Object.values(value).map(plain).join(' '):'';
function family(entry){
  const name=entry.section+' '+entry.title,context=entry.source+' '+name;
  if(entry.module==='资料分析'){
    if(entry.card)return entry.card.chapter.replace(/^\d+\s*/, '');
    if(/间隔|年均/.test(name))return '间隔 & 年均增长率';
    if(/混合|乘积/.test(name))return '乘积 & 混合增长率';
    if(/平均/.test(name))return '平均数';if(/比重/.test(name))return '比重';if(/倍数/.test(name))return '倍数';
    if(/增长量/.test(name))return '增长量';if(/增长率/.test(name))return '一般增长率';
    if(/基期/.test(name))return '基期';if(/现期/.test(name))return '现期';
    if(/速算|百化分|加减|截位|估算/.test(name))return '速算习惯';return '能力项';
  }
  if(entry.module==='判断推理'){
    if(/3\+3|图形|图推|立体|黑白块/.test(context))return '图形推理 · 3+3';
    if(/类比|词语关系/.test(context))return '类比推理';if(/定义/.test(name))return '定义判断';return '逻辑判断';
  }
  if(entry.module==='言语理解'){
    if(/填空|词义|近义|成语|实词|语感|搭配|语义/.test(name))return '逻辑填空与词义';
    if(/排序|接语|语句|衔接/.test(name))return '语句表达';return '片段阅读';
  }
  if(entry.module==='数量关系')return /工程/.test(name)?'工程问题':/行程/.test(name)?'行程问题':/利润|经济/.test(name)?'经济利润':/排列|组合|概率/.test(name)?'排列组合与概率':/最值|容斥/.test(name)?'最值与容斥':'模型与取舍';
  return entry.module==='通用复盘'?'复盘与考试习惯':entry.module==='申论延伸'?'延伸阅读':'概念与易混边界';
}
export const KNOWLEDGE_ENTRIES=[
  ...EVIDENCE_LEARNING,
  ...TOPIC_CATALOG.map(c=>({...c,kind:'topic'})),
  ...[...REVIEW_GUIDES,...CAREER_C_GUIDES].map(g=>({id:'guide-'+g.id,module:g.module,title:g.title,section:'题型走查',source:'题型走查',kind:'steps',guide:g,lines:g.steps.map(s=>({title:s.title+'：'+s.ask,depth:0}))})),
  ...ZL_METHOD_CARDS.map(c=>({id:'method-'+c.key,module:'资料分析',title:c.point,section:c.chapter,source:'资料招式卡',kind:'formula',card:c,lines:[]}))
].map(entry=>({...entry,family:family(entry),search:plain(entry).toLocaleLowerCase()}));

const knowledgeText=entry=>`${entry.search} ${entry.family}`.toLocaleLowerCase();
const knowledgeIndex=()=>indexFor(KNOWLEDGE_ENTRIES,knowledgeText,e=>`${e.module} ${e.family}`);

// Rebuild the original outline, including deep descendants; never discard a line.
export function knowledgeBranches(lines){
  const root=[],stack=[];
  for(const line of lines||[]){const depth=Math.max(0,Number(line.depth)||0),node={title:line.title,children:[]};while(stack.length&&stack.at(-1).depth>=depth)stack.pop();(stack.at(-1)?.node.children||root).push(node);stack.push({depth,node});}
  return root;
}
export function filterKnowledge({module='',kind='',source='',section='',query=''}={}){
  const keys=query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  // 查询先走倒排索引，只把命中桶的候选交给原有筛选条件，签名与判定语义不变。
  const found=keys.length?searchIndex(knowledgeIndex(),query):null;
  const pool=found&&!found.truncated?found.results.sort((a,b)=>a.id-b.id).map(hit=>hit.entry):KNOWLEDGE_ENTRIES;
  return pool.filter(e=>(!module||e.module===module)&&(!kind||e.kind===kind)&&(!source||e.source===source)&&(!section||e.section===section)&&keys.every(k=>(e.search+' '+e.family).includes(k)));
}
export function relatedKnowledge(entry){
  const same=KNOWLEDGE_ENTRIES.filter(e=>e.id!==entry.id&&e.module===entry.module&&e.family===entry.family);
  return same.sort((a,b)=>Number(b.section===entry.section)-Number(a.section===entry.section)||Number(b.title.includes(entry.title)||entry.title.includes(b.title))-Number(a.title.includes(entry.title)||entry.title.includes(a.title))).slice(0,6);
}

/* ---- Rendering helpers: every detail view uses the same six-part hierarchy. ---- */
const SECTION_TITLES=['核心思路','关键步骤','适用场景','易错边界','验证 / 案例','相关信息'];
const MISSING='原条目未记录这部分内容，请以原题与材料为准。';
const list=items=>{
  const rows=(items||[]).filter(v=>v!==null&&v!==undefined&&String(plain(v)).trim()).map(v=>`<li>${esc(plain(v))}</li>`).join('');
  return rows?`<ul class="kb-list">${rows}</ul>`:`<p class="kb-placeholder">${MISSING}</p>`;
};
function outline(nodes){
  return `<ul class="kb-outline">${(nodes||[]).map(n=>`<li>${n.children.length?`<details open><summary>${esc(n.title)}</summary>${outline(n.children)}</details>`:`<p>${esc(n.title)}</p>`}</li>`).join('')}</ul>`;
}
const tag=(text,type='')=>`<span class="kb-tag${type?` kb-tag-${type}`:''}">${esc(plain(text))}</span>`;
const section=(index,body,extra='')=>`<details class="kb-section${extra?` ${extra}`:''}" open><summary><span class="kb-section-index" aria-hidden="true">${esc(index)}</span><span class="kb-section-title">${esc(SECTION_TITLES[Number(index)-1]||'其他')}</span><span class="kb-section-caret" aria-hidden="true"></span></summary><div class="kb-section-body">${body}</div></details>`;
// 展开式指引块：集中呈现适用条件与验证要求（旧版能力，展开查看合格线和细节）
const guidanceBlock=entry=>{
  const g=entry.guide||{},c=entry.card||{},note=entry.note||{};
  const conditions=entry.kind==='steps'?(g.match||[]) : entry.kind==='formula'?(c.identify?[`由识别信号对应的使用条件：${c.identify}`]:[]) : (note.conditions||[]);
  const verify=entry.kind==='steps'?(g.pass?[g.pass]:[]) : entry.kind==='formula'?(c.cases||[]).length?(c.cases||[]).map(plain).slice(0,2):['回到原题与未见同类题验证'] : (note.verify||[]);
  const rows=(title,items)=>`<h4>${esc(title)}</h4>${(items||[]).length?`<ul>${items.map(i=>`<li>${esc(typeof i==='string'?i:plain(i))}</li>`).join('')}</ul>`:`<p class="kb-lead-note">本条目未附此内容，回到原题核对。</p>`}`;
  return `<details class="kb-guidance"><summary>适用条件与怎样验证</summary><div class="kb-guidance-body">${rows('适用条件',conditions)}${rows('怎样验证',verify)}</div></details>`;
};
const stepBar=rows=>`<ol class="kb-stepbar">${(rows||[]).map((row,i)=>`<li><span class="kb-step-index" aria-hidden="true">${i+1}</span><div class="kb-step-text"><b>${esc(plain(row.title??row.name??row.key??''))}</b><p>${esc(plain(row.ask??row.desc??''))}</p></div></li>`).join('')}</ol>`;
const subhead=text=>`<h5 class="kb-subhead">${esc(text)}</h5>`;
const notice=text=>`<p class="kb-placeholder">${esc(text)}</p>`;

function relatedBlock(entry,questions){
  const links=questions().filter(q=>entry.card&&(q.methodCardKey===entry.card.key||q.workbenchReview?.fields?.methodCardKey===entry.card.key));
  const related=relatedKnowledge(entry);
  return `<div class="kb-related-tags">${tag(entry.module,'module')}${tag(label[entry.kind],'kind')}${tag(entry.source,'source')}${tag(entry.family,'family')}${tag(entry.section,'section')}</div>`
    +(links.length?`${subhead(`我的关联原题 · ${links.length}`)}<div class="kb-related kb-related-questions">${links.map(q=>`<button type="button" data-method-question="${esc(q.id)}">${esc(q.paper||'个人题目')} · 第${esc(q.qno||'—')}题</button>`).join('')}</div>`:notice('暂无与此条目关联的原题。'))
    +`${subhead('同专题继续读')}${notice('按相同知识分支关联，可跨来源对照；不代表唯一解题顺序。')}`
    +`<div class="kb-related kb-related-more">${related.map(e=>`<button type="button" data-kb-related="${esc(e.id)}">${esc(e.title)}<small>${label[e.kind]}</small></button>`).join('')||'<p class="kb-placeholder">本专题暂无其他内容。</p>'}</div>`;
}

function entrySections(entry,questions){
  if(entry.kind==='topic'){
    const note=entry.note||{},branches=knowledgeBranches(entry.lines||[]),first=branches[0]?.title||entry.lines?.[0]?.title||'';
    return section('01',`<p class="kb-lead">${esc(first)}</p>${note.steps?.[0]?`<p class="kb-lead-note">${esc(note.steps[0])}</p>`:notice(MISSING)}`)
      +section('02',`<p class="kb-section-note">完整脉络 · 原文逐层保留</p>${outline(branches)}${subhead('解题要求（原文步骤）')}${list(note.steps)}`)
      +section('03',list(note.conditions))
      +section('04',list(note.pitfalls))
      +section('05',list(note.verify))
      +section('06',relatedBlock(entry,questions));
  }
  if(entry.kind==='steps'){
    const g=entry.guide||{};
    return section('01',`<p class="kb-signal"><b>识别链路</b>${esc(g.chain||'')}</p>`)
      +section('02',(g.steps||[]).length?stepBar(g.steps):notice(MISSING))
      +section('03',(g.match||[]).length?list(g.match):notice('通用走查：先确认题型再使用'))
      +section('04',g.pitfall?`<p class="kb-callout">${esc(g.pitfall)}</p>`:notice(MISSING))
      +section('05',g.pass?`<div class="kb-rule"><b>合格线</b><p>${esc(g.pass)}</p></div>`:notice(MISSING))
      +section('06',relatedBlock(entry,questions));
  }
  const c=entry.card||{};
  return section('01',`<p class="kb-signal"><b>识别信号</b>${esc(c.identify||'')}</p>`)
    +section('02',`${subhead('公式与口径')}${(c.formulas||[]).length?`<div class="kb-formula-grid">${c.formulas.map(f=>`<div class="kb-equation"><small>${esc(f.name)}</small><p>${esc(f.expr)}</p></div>`).join('')}</div>`:notice('本考点以定位与判断为主，先核对材料口径。')}${subhead('怎么做')}${(c.tricks||[]).length?stepBar(c.tricks):notice(MISSING)}`)
    +section('03',c.identify?`${notice('由识别信号对应的使用条件')}${list([c.identify])}`:notice(MISSING))
    +section('04',(c.traps||[]).length?list(c.traps.map(t=>`${t.gate}：${t.desc}`)):notice(MISSING))
    +section('05',(c.cases||[]).length?list(c.cases.map(plain)):notice('原卡未附案例，回到原题验证'))
    +section('06',relatedBlock(entry,questions));
}

export function methodKnowledgeHTML(module=''){
  return `<section class="rw-method-explorer kb-library" data-module="${esc(module)}"><header class="kb-cover"><div><small>知进 · 知识脉络</small><h2>方法知识库</h2><p>沿考点展开，把识别、解法与易错边界连起来。</p></div><span class="kb-total">${KNOWLEDGE_ENTRIES.length}<small>条知识与方法</small></span></header><nav class="kb-modules" aria-label="方法库模块">${['',...KNOWLEDGE_MODULES].map(m=>`<button type="button" data-method-module="${m}" aria-pressed="${m===module}">${m||'全部模块'}</button>`).join('')}</nav><div class="kb-exam-tools"><label>考试档案 <select data-kb-exam><option value="">全部考试（仅浏览）</option>${EXAM_SCOPES.map(e=>`<option>${esc(e)}</option>`).join('')}</select></label><span>同一知识点可映射多个考试，个人证据分档查看。</span></div><div class="kb-tools"><label class="rw-field"><span>搜索知识点、公式或易错点</span><input type="search" data-rw-method-search placeholder="如：基期平均数、黑白块、二级辨析"></label><label class="kb-search-topic" data-kb-search-topic-wrap hidden><input type="checkbox" data-kb-search-topic><span>仅看考点</span></label><details class="kb-filters"><summary>筛选来源与内容</summary><div><label class="rw-field"><span>内容类型</span><select data-kb-kind><option value="">全部内容</option>${Object.entries(label).map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></label><label class="rw-field"><span>内容来源</span><select data-rw-method-source></select></label><label class="rw-field"><span>主题组 / 章节</span><select data-rw-method-section></select></label></div></details><button type="button" class="btn ghost" data-method-reset>重置筛选</button></div><div class="kb-status-row"><p data-rw-search-status class="kb-status" aria-live="polite"></p><span class="kb-loading" data-kb-loading hidden aria-live="polite"><i aria-hidden="true"></i>内容已更新</span></div><div class="kb-workspace"><aside class="kb-directory" aria-label="知识目录"><div class="kb-directory-head"><strong>知识目录</strong><div class="kb-directory-actions"><button type="button" class="kb-directory-toggle" data-kb-directory-toggle aria-expanded="true">折叠目录</button><button type="button" data-kb-collapse>收起目录</button></div></div><div data-kb-tree></div></aside><article class="kb-reader" data-kb-reader tabindex="-1"></article></div><div data-method-empty class="kb-empty" hidden><span class="kb-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="M15.5 15.5 21 21M8 10.5h5"></path></svg></span><h3>没有匹配的知识点</h3><p>换个关键词，或清空筛选，回到全部内容重新查找。</p><button type="button" class="btn secondary" data-kb-empty-reset>重置筛选</button></div><p class="kb-footnote">目录表示知识归属；相邻考点用于对照学习，不代表每道题都按同一顺序解答。</p></section>`;
}

export function bindMethodKnowledge(host,{questions=()=>[],canApply=()=>false,onUse=()=>{},onQuestion=()=>{},onPractice=()=>{}}={}){
  const el=host.querySelector('.kb-library');if(!el)return;
  const tree=el.querySelector('[data-kb-tree]'),reader=el.querySelector('[data-kb-reader]'),query=el.querySelector('[data-rw-method-search]'),kind=el.querySelector('[data-kb-kind]'),source=el.querySelector('[data-rw-method-source]'),section=el.querySelector('[data-rw-method-section]'),loading=el.querySelector('[data-kb-loading]');
  let module=el.dataset.module,selected='',current=[],page=1,size=10,loadingTimer=0;const opened=new Set(),folded=new Set();let topicSelected='',topicOnly=false;const sourceStack=[];const exam=el.querySelector('[data-kb-exam]');
  const criteria=()=>({module,kind:kind.value,source:source.value,section:section.value,query:query.value});
  // 目录折叠记忆：opened 记录用户展开，folded 记录用户收起，二者都未记录时用默认态，翻考点/换模块不强制重置。
  const folderState=(key,def=false)=>opened.has(key)?true:folded.has(key)?false:!!def;
  // 考点详情返回目标：单一来源栈（最多 3 层），栈空兜底=概览。
  const backLabel=()=>{const top=sourceStack.at(-1);return top?.type==='search'?'返回搜索结果':top?.type==='entry'?'返回原文条目':top?.type==='topic'?'返回上一考点':'返回知识全貌';};
  const options=(select,values,title)=>{const previous=select.value;select.replaceChildren(new Option(title,''),...values.map(v=>new Option(v,v)));if(values.includes(previous))select.value=previous;};
  // Status hint only: final content is rendered synchronously, so no async race is possible.
  const flashLoading=()=>{if(!loading)return;loading.hidden=false;clearTimeout(loadingTimer);loadingTimer=setTimeout(()=>{loading.hidden=true;},700);};
  function updateOptions(){options(source,[...new Set(filterKnowledge({module,kind:kind.value}).map(e=>e.source))],'全部来源');options(section,[...new Set(filterKnowledge({module,kind:kind.value,source:source.value}).map(e=>e.section))],'全部主题组');}
  const entryButton=e=>`<button type="button" class="kb-leaf" data-kb-entry="${esc(e.id)}" aria-current="${e.id===selected?'true':'false'}"><span>${esc(e.title)}</span><small>${label[e.kind]}</small></button>`;
  function drawTree(){
    tree.innerHTML=topicDirectory(module,query.value,topicSelected,folderState)+'<details class="kb-source-directory" data-kb-folder="source-directory" '+(folderState('source-directory',false)?'open':'')+'><summary>原文与招式目录 · 内容全部保留</summary>'+KNOWLEDGE_MODULES.map(m=>{const rows=current.filter(e=>e.module===m);if(!rows.length)return '';return `<div class="kb-module-tree"><h3>${m}<span>${rows.length}</span></h3>${[...new Set(rows.map(e=>e.family))].map(f=>{const group=rows.filter(e=>e.family===f),key=m+'|'+f,active=group.some(e=>e.id===selected);return `<details class="kb-family" data-kb-folder="${esc(key)}" ${folderState(key,active)?'open':''}><summary>${esc(f)}<small>${group.length}</small></summary>${[...new Set(group.map(e=>e.section))].map(s=>{const entries=group.filter(e=>e.section===s),id=key+'|'+s;return `<details class="kb-chapter" data-kb-folder="${esc(id)}" ${folderState(id,entries.some(e=>e.id===selected))?'open':''}><summary>${esc(s)}<small>${entries.length}</small></summary>${entries.map(entryButton).join('')}</details>`;}).join('')}</details>`;}).join('')}</div>`;}).join('')+'</details>';
  }
  function pageNumbers(page,pages){
    if(pages<=1)return '';
    const keep=new Set([1,pages,page-1,page,page+1]);
    if(page<=3)[2,3,4].forEach(n=>keep.add(n));
    if(page>=pages-2)[pages-3,pages-2,pages-1].forEach(n=>keep.add(n));
    let last=0;
    return [...keep].filter(n=>n>=1&&n<=pages).sort((a,b)=>a-b).map(n=>{
      const gap=n-last>1?'<span class="kb-page-gap" aria-hidden="true">…</span>':'';last=n;
      return `${gap}<button type="button" class="kb-page-num" data-kb-page-number="${n}" aria-current="${n===page?'true':'false'}" aria-label="第 ${n} 页">${n}</button>`;
    }).join('');
  }
  function showTopic(id,source=null){
    if(source){sourceStack.push(source);while(sourceStack.length>3)sourceStack.shift();}
    topicSelected=id;selected='';
    reader.innerHTML=topicDetail(id,questions(),KNOWLEDGE_ENTRIES,exam.value,backLabel());
    drawTree();
    // 目录树定位：aria-current + 父级自动展开 + 滚动到可视区。
    const btn=tree.querySelector(`[data-topic-open="${typeof CSS!=='undefined'&&CSS.escape?CSS.escape(id):id.replace(/"/g,'\\"')}"]`);
    if(btn){let p=btn.closest('details');while(p&&tree.contains(p)){if(!p.open){p.open=true;if(p.dataset.kbFolder){opened.add(p.dataset.kbFolder);folded.delete(p.dataset.kbFolder);}}p=p.parentElement?p.parentElement.closest('details'):null;}btn.scrollIntoView({block:'nearest'});}
    reader.scrollTop=0;if(el.clientWidth<760)reader.scrollIntoView({block:'start'});
  }
  exam.onchange=()=>{if(topicSelected)showTopic(topicSelected);};
  function showOverview(){
    topicSelected='';
    if(query.value.trim()){
      const total=current.length,pages=Math.max(1,Math.ceil(total/size));page=Math.max(1,Math.min(page,pages));
      const matches=topicMatches(module,query.value),hide=topicOnly?' hidden':'';
      // 考点结果块固定置顶并标注命中计数（topicMatches 口径）；「仅看考点」激活时原文结果区含分页整体隐藏。
      reader.innerHTML=`<div class="kb-reader-heading"><small>搜索结果 · 保留知识路径</small><h3>${esc(query.value)}</h3><p class="kb-result-summary">共 ${total} 条内容 · 第 ${page} / ${pages} 页</p></div><div class="kb-topic-results" data-kb-topic-results><header class="kb-topic-results-head"><h4>考点路径</h4><span>${matches.length} 项考点命中</span></header><div class="kb-related kb-topic-matches">${matches.slice(0,20).map(n=>`<button type="button" data-topic-open="${n.id}">考点：${esc(n.title)}</button>`).join('')||'<p class="kb-placeholder">无匹配考点</p>'}</div></div><div class="kb-search-results"${hide}>${current.slice((page-1)*size,page*size).map(e=>`<div class="kb-result-card"><p class="kb-result-path">${esc([e.module,e.family,e.section].join(' / '))}</p>${entryButton(e)}<small class="kb-result-source">${esc(e.source)} · ${label[e.kind]}</small></div>`).join('')}</div><div class="word-pagination"${hide}><button class="btn secondary" type="button" data-kb-page="-1" ${page===1?'disabled':''}>上一页</button><span class="kb-page-current">第 ${page} / ${pages} 页</span><button class="btn secondary" type="button" data-kb-page="1" ${page===pages?'disabled':''}>下一页</button><span class="kb-page-total">共 ${total} 条 · 当前第 ${page} 页</span><div class="kb-page-numbers">${pageNumbers(page,pages)}</div>${pageSizeSelect('data-kb-page-size',size)}</div>`;
      return;
    }
    reader.innerHTML=`<div class="kb-reader-heading"><small>先看全貌 · 再沿分支深入</small><h3>${module||'行测方法'}知识脉络</h3><p>点击一个分支，展开它的章节与考点。每条知识都能回到所属目录。</p></div><div class="kb-map"><strong class="kb-map-root">${module||'行测方法'}</strong><div class="kb-map-branches">${(module?[...new Set(current.map(e=>e.family))]:KNOWLEDGE_MODULES.filter(m=>current.some(e=>e.module===m))).map(name=>{const rows=current.filter(e=>module?e.family===name:e.module===name);return `<button type="button" class="kb-branch-card" data-kb-path="${esc(name)}"><span>${esc(name)}</span><small>${rows.length} 条内容</small></button>`;}).join('')}</div></div><div data-kb-branch-content></div><p class="kb-tip">阅读方法后回到自己的题目：独立重做，再检查识别信号和适用条件。看过方法不计作掌握。</p>`;
  }
  function showEntry(entry,focus=false){
    topicSelected='';
    selected=entry.id;drawTree();
    const apply=canApply()?`<div class="kb-actions"><button type="button" class="btn primary" data-method-use="${esc(entry.title)}" data-card-key="${esc(entry.card?.key||'')}">带入本题方法比较</button></div>`:'';
    const guidance=guidanceBlock(entry);
    reader.innerHTML=`<div class="kb-detail-head"><button type="button" class="btn ghost small" data-kb-overview>返回${query.value.trim()?'搜索结果':'知识全貌'}</button><p class="kb-breadcrumb">${esc([entry.module,entry.family,entry.section].join(' / '))}</p></div><header class="kb-reader-heading"><small>${label[entry.kind]}</small><h3>${esc(entry.title)}</h3><p>来源：${esc(entry.source)}</p></header>${resolveTopic(entry.module,entry.title)?`<button type="button" class="btn secondary kb-topic-jump" data-topic-open="${resolveTopic(entry.module,entry.title).id}">查看考点路径、错因与训练</button>`:''}<div class="kb-reading-tools"><button type="button" data-kb-unfold>展开正文分支</button><button type="button" data-kb-fold>收起正文分支</button></div><div class="kb-content" data-method-entry data-method-kind="${entry.kind}" ${entry.guide?`data-guide-card="${entry.guide.id}"`:''} ${entry.card?`data-method-card="${entry.card.key}"`:''}>${entrySections(entry,questions)}${guidance}</div>${apply}`;
    reader.scrollTop=0;if(focus){reader.focus({preventScroll:true});if(el.clientWidth<760)reader.scrollIntoView({block:'start'});}
  }
  function render(){
    topicSelected='';
    current=filterKnowledge(criteria());selected='';el.dataset.module=module;
    el.querySelector('[data-rw-search-status]').textContent=`${module||'全部模块'} · ${topicMatches(module,query.value).length} 项考点路径 · ${current.length} 条内容（原文与招式） · ${new Set(current.map(e=>e.module+'|'+e.family)).size} 个知识分支`;
    el.querySelector('[data-method-empty]').hidden=current.length>0||topicMatches(module,query.value).length>0;
    el.querySelectorAll('[data-method-module]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.methodModule===module)));
    // 「仅看考点」开关：搜索框为空时隐藏并复位，有关键词时保持用户选择。
    const topicToggle=el.querySelector('[data-kb-search-topic-wrap]');
    if(topicToggle){topicOnly=query.value.trim()?topicOnly:false;topicToggle.hidden=!query.value.trim();const box=topicToggle.querySelector('[data-kb-search-topic]');if(box)box.checked=topicOnly;}
    drawTree();showOverview();flashLoading();
  }
  function resetAll(){
    module='';query.value='';kind.value='';source.value='';section.value='';page=1;opened.clear();folded.clear();updateOptions();render();
  }
  query.oninput=()=>{page=1;render();};kind.onchange=()=>{updateOptions();page=1;render();};source.onchange=()=>{updateOptions();page=1;render();};section.onchange=()=>{page=1;render();};
  el.addEventListener('change',event=>{if(event.target.matches('[data-kb-search-topic]')){topicOnly=event.target.checked;showOverview();flashLoading();reader.scrollTop=0;}if(event.target.matches('[data-kb-page-size]')){size=normalizePageSize(event.target.value);page=1;showOverview();flashLoading();reader.scrollTop=0;}});
  tree.addEventListener('toggle',event=>{const d=event.target;if(d.dataset.kbFolder){if(d.open){opened.add(d.dataset.kbFolder);folded.delete(d.dataset.kbFolder);}else{opened.delete(d.dataset.kbFolder);folded.add(d.dataset.kbFolder);}}},true);
  el.addEventListener('click',event=>{
    const b=event.target.closest('button');if(!b)return;
    if(b.hasAttribute('data-topic-open')){
      // 记录来源视图供考点详情返回：当前考点 ＞ 原文条目 ＞ 搜索结果 ＞ 概览。
      const from=topicSelected?{type:'topic',id:topicSelected}:selected?{type:'entry',id:selected}:query.value.trim()?{type:'search'}:{type:'overview'};
      showTopic(b.dataset.topicOpen,from);reader.focus({preventScroll:true});
    }
    if(b.hasAttribute('data-topic-practice')){const node=TOPIC_REGISTRY.find(n=>n.id===b.dataset.topicPractice);if(node)onPractice(topicQuestions(questions(),node,exam.value).map(q=>q.id));}
    if(b.hasAttribute('data-method-module')){module=b.dataset.methodModule;source.value='';section.value='';page=1;updateOptions();render();}
    if(b.hasAttribute('data-method-reset')||b.hasAttribute('data-kb-empty-reset'))resetAll();
    if(b.hasAttribute('data-kb-entry')||b.hasAttribute('data-kb-related')){const e=KNOWLEDGE_ENTRIES.find(e=>e.id===(b.dataset.kbEntry||b.dataset.kbRelated));if(e){if(!current.includes(e)){module=e.module;kind.value='';source.value='';section.value='';query.value='';updateOptions();render();}showEntry(e,true);flashLoading();}}
    if(b.hasAttribute('data-kb-overview')){
      if(topicSelected){
        // 考点详情返回：弹出来源栈逐层恢复；栈空兜底=概览。
        const top=sourceStack.pop(),entry=top&&top.type==='entry'?KNOWLEDGE_ENTRIES.find(e=>e.id===top.id):null;
        if(entry)showEntry(entry,true);
        else if(top&&top.type==='topic')showTopic(top.id,null);
        else{selected='';drawTree();showOverview();}
        flashLoading();
      }else{selected='';drawTree();showOverview();flashLoading();}
    }
    if(b.hasAttribute('data-kb-page')){page+=Number(b.dataset.kbPage);showOverview();flashLoading();reader.scrollTop=0;}
    if(b.hasAttribute('data-kb-page-number')){page=Number(b.dataset.kbPageNumber);showOverview();flashLoading();reader.scrollTop=0;}
    if(b.hasAttribute('data-kb-path')){if(!module){module=b.dataset.kbPath;updateOptions();render();}else{const f=b.dataset.kbPath;opened.add(module+'|'+f);drawTree();reader.querySelector('[data-kb-branch-content]').innerHTML=`<h4>${esc(f)} · 章节与考点</h4>${[...new Set(current.filter(e=>e.family===f).map(e=>e.section))].map(s=>`<details class="kb-branch-list" open><summary>${esc(s)}</summary>${current.filter(e=>e.family===f&&e.section===s).map(entryButton).join('')}</details>`).join('')}`;}} 
    if(b.hasAttribute('data-kb-collapse')){opened.clear();tree.querySelectorAll('details').forEach(d=>d.open=false);}
    if(b.hasAttribute('data-kb-directory-toggle')){const folded=el.querySelector('.kb-directory').classList.toggle('kb-directory-folded');b.setAttribute('aria-expanded',String(!folded));b.textContent=folded?'展开目录':'折叠目录';}
    if(b.hasAttribute('data-kb-unfold')||b.hasAttribute('data-kb-fold'))reader.querySelectorAll('.kb-content details').forEach(d=>d.open=b.hasAttribute('data-kb-unfold'));
    if(b.hasAttribute('data-method-use')&&canApply())onUse(b);
    if(b.hasAttribute('data-method-question'))onQuestion(b.dataset.methodQuestion);
  });
  updateOptions();render();
  return {showTopic};
}
