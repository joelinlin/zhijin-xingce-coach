import { TOPIC_CATALOG } from './content-catalog.mjs';
import { REVIEW_GUIDES } from './review-guides.mjs';
import { ZL_METHOD_CARDS } from './pedagogy/lib-ziliao.mjs';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const label={topic:'知识要点',steps:'题型走查',formula:'公式与速算'};
export const KNOWLEDGE_MODULES=['资料分析','判断推理','言语理解','数量关系','常识判断','政治理论','通用复盘','申论延伸'];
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
  ...TOPIC_CATALOG.map(c=>({...c,kind:'topic'})),
  ...REVIEW_GUIDES.map(g=>({id:'guide-'+g.id,module:g.module,title:g.title,section:'题型走查',source:'题型走查',kind:'steps',guide:g,lines:g.steps.map(s=>({title:s.title+'：'+s.ask,depth:0}))})),
  ...ZL_METHOD_CARDS.map(c=>({id:'method-'+c.key,module:'资料分析',title:c.point,section:c.chapter,source:'资料招式卡',kind:'formula',card:c,lines:[]}))
].map(entry=>({...entry,family:family(entry),search:plain(entry).toLocaleLowerCase()}));

// Rebuild the original outline, including deep descendants; never discard a line.
export function knowledgeBranches(lines){
  const root=[],stack=[];
  for(const line of lines||[]){const depth=Math.max(0,Number(line.depth)||0),node={title:line.title,children:[]};while(stack.length&&stack.at(-1).depth>=depth)stack.pop();(stack.at(-1)?.node.children||root).push(node);stack.push({depth,node});}
  return root;
}
export function filterKnowledge({module='',kind='',source='',section='',query=''}={}){
  const keys=query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  return KNOWLEDGE_ENTRIES.filter(e=>(!module||e.module===module)&&(!kind||e.kind===kind)&&(!source||e.source===source)&&(!section||e.section===section)&&keys.every(k=>(e.search+' '+e.family).includes(k)));
}
export function relatedKnowledge(entry){
  const same=KNOWLEDGE_ENTRIES.filter(e=>e.id!==entry.id&&e.module===entry.module&&e.family===entry.family);
  return same.sort((a,b)=>Number(b.section===entry.section)-Number(a.section===entry.section)||Number(b.title.includes(entry.title)||entry.title.includes(b.title))-Number(a.title.includes(entry.title)||entry.title.includes(a.title))).slice(0,6);
}
const list=items=>`<ul>${(items||[]).map(v=>`<li>${esc(v)}</li>`).join('')}</ul>`;
function outline(nodes){return `<ul class="kb-outline">${nodes.map(n=>`<li>${n.children.length?`<details open><summary>${esc(n.title)}</summary>${outline(n.children)}</details>`:`<p>${esc(n.title)}</p>`}</li>`).join('')}</ul>`;}
export function methodKnowledgeHTML(module=''){
  return `<section class="rw-method-explorer kb-library" data-module="${esc(module)}"><header class="kb-cover"><div><small>知进 · 知识脉络</small><h2>方法知识库</h2><p>沿考点展开，把识别、解法与易错边界连起来。</p></div><span class="kb-total">${KNOWLEDGE_ENTRIES.length}<small>条知识与方法</small></span></header><nav class="kb-modules" aria-label="方法库模块">${['',...KNOWLEDGE_MODULES].map(m=>`<button type="button" data-method-module="${m}" aria-pressed="${m===module}">${m||'全部模块'}</button>`).join('')}</nav><div class="kb-tools"><label class="rw-field"><span>搜索知识点、公式或易错点</span><input type="search" data-rw-method-search placeholder="如：基期平均数、黑白块、二级辨析"></label><details class="kb-filters"><summary>筛选来源与内容</summary><div><label class="rw-field"><span>内容类型</span><select data-kb-kind><option value="">全部内容</option>${Object.entries(label).map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></label><label class="rw-field"><span>内容来源</span><select data-rw-method-source></select></label><label class="rw-field"><span>主题组 / 章节</span><select data-rw-method-section></select></label></div></details><button type="button" class="btn ghost" data-method-reset>重置筛选</button></div><p data-rw-search-status class="kb-status" aria-live="polite"></p><div class="kb-workspace"><aside class="kb-directory" aria-label="知识目录"><div class="kb-directory-head"><strong>知识目录</strong><button type="button" data-kb-collapse>收起目录</button></div><div data-kb-tree></div></aside><article class="kb-reader" data-kb-reader tabindex="-1"></article></div><p data-method-empty class="notice" hidden>没有匹配的知识点。可重置筛选，或选择全部模块搜索。</p><p class="kb-footnote">目录表示知识归属；相邻考点用于对照学习，不代表每道题都按同一顺序解答。</p></section>`;
}
export function bindMethodKnowledge(host,{questions=()=>[],canApply=()=>false,onUse=()=>{},onQuestion=()=>{}}={}){
  const el=host.querySelector('.kb-library');if(!el)return;
  const tree=el.querySelector('[data-kb-tree]'),reader=el.querySelector('[data-kb-reader]'),query=el.querySelector('[data-rw-method-search]'),kind=el.querySelector('[data-kb-kind]'),source=el.querySelector('[data-rw-method-source]'),section=el.querySelector('[data-rw-method-section]');
  let module=el.dataset.module,selected='',current=[],page=1;const opened=new Set();
  const criteria=()=>({module,kind:kind.value,source:source.value,section:section.value,query:query.value});
  const options=(select,values,title)=>{const previous=select.value;select.replaceChildren(new Option(title,''),...values.map(v=>new Option(v,v)));if(values.includes(previous))select.value=previous;};
  function updateOptions(){options(source,[...new Set(filterKnowledge({module,kind:kind.value}).map(e=>e.source))],'全部来源');options(section,[...new Set(filterKnowledge({module,kind:kind.value,source:source.value}).map(e=>e.section))],'全部主题组');}
  const entryButton=e=>`<button type="button" class="kb-leaf" data-kb-entry="${esc(e.id)}" aria-current="${e.id===selected?'true':'false'}"><span>${esc(e.title)}</span><small>${label[e.kind]}</small></button>`;
  function drawTree(){
    tree.innerHTML=KNOWLEDGE_MODULES.map(m=>{const rows=current.filter(e=>e.module===m);if(!rows.length)return '';return `<div class="kb-module-tree"><h3>${m}<span>${rows.length}</span></h3>${[...new Set(rows.map(e=>e.family))].map(f=>{const group=rows.filter(e=>e.family===f),key=m+'|'+f,active=group.some(e=>e.id===selected);return `<details class="kb-family" data-kb-folder="${esc(key)}" ${opened.has(key)||active?'open':''}><summary>${esc(f)}<small>${group.length}</small></summary>${[...new Set(group.map(e=>e.section))].map(s=>{const entries=group.filter(e=>e.section===s),id=key+'|'+s;return `<details class="kb-chapter" data-kb-folder="${esc(id)}" ${opened.has(id)||entries.some(e=>e.id===selected)?'open':''}><summary>${esc(s)}<small>${entries.length}</small></summary>${entries.map(entryButton).join('')}</details>`;}).join('')}</details>`;}).join('')}</div>`;}).join('');
  }
  function showOverview(){
    if(query.value.trim()){
      const pages=Math.max(1,Math.ceil(current.length/20));page=Math.max(1,Math.min(page,pages));
      reader.innerHTML=`<div class="kb-reader-heading"><small>搜索结果 · 保留知识路径</small><h3>${esc(query.value)}</h3></div><div class="kb-search-results">${current.slice((page-1)*20,page*20).map(e=>`<div><p>${esc([e.module,e.family,e.section].join(' / '))}</p>${entryButton(e)}<small>${esc(e.source)}</small></div>`).join('')}</div><div class="word-pagination"><button class="btn secondary" type="button" data-kb-page="-1" ${page===1?'disabled':''}>上一页</button><span>第 ${page} / ${pages} 页</span><button class="btn secondary" type="button" data-kb-page="1" ${page===pages?'disabled':''}>下一页</button></div>`;return;
    }
    reader.innerHTML=`<div class="kb-reader-heading"><small>先看全貌 · 再沿分支深入</small><h3>${module||'行测方法'}知识脉络</h3><p>点击一个分支，展开它的章节与考点。每条知识都能回到所属目录。</p></div><div class="kb-map"><strong class="kb-map-root">${module||'行测方法'}</strong><div class="kb-map-branches">${(module?[...new Set(current.map(e=>e.family))]:KNOWLEDGE_MODULES.filter(m=>current.some(e=>e.module===m))).map(name=>{const rows=current.filter(e=>module?e.family===name:e.module===name);return `<button type="button" data-kb-path="${esc(name)}"><span>${esc(name)}</span><small>${rows.length} 条内容</small></button>`;}).join('')}</div></div><div data-kb-branch-content></div><p class="kb-tip">阅读方法后回到自己的题目：独立重做，再检查识别信号和适用条件。看过方法不计作掌握。</p>`;
  }
  function showEntry(entry,focus=false){
    selected=entry.id;drawTree();
    const apply=canApply()?`<button type="button" class="btn primary" data-method-use="${esc(entry.title)}" data-card-key="${esc(entry.card?.key||'')}">带入本题方法比较</button>`:'';
    const links=questions().filter(q=>entry.card&&(q.methodCardKey===entry.card.key||q.workbenchReview?.fields?.methodCardKey===entry.card.key));
    let body='';
    if(entry.kind==='topic')body=outline(knowledgeBranches(entry.lines))+`<details class="kb-guidance"><summary>解题要求与适用边界</summary>${[['操作步骤',entry.note.steps],['适用条件',entry.note.conditions],['容易踩坑',entry.note.pitfalls],['怎样验证',entry.note.verify]].map(([title,values])=>`<h4>${title}</h4>${list(values)}`).join('')}</details>`;
    if(entry.kind==='steps'){const g=entry.guide;body=`<p class="kb-signal">${esc(g.chain)}</p><ol class="kb-steps">${g.steps.map(s=>`<li><h4>${esc(s.title)}</h4><p>${esc(s.ask)}</p></li>`).join('')}</ol><div class="kb-rule"><b>合格线</b><p>${esc(g.pass)}</p><b>易错边界</b><p>${esc(g.pitfall)}</p></div>`;}
    if(entry.kind==='formula'){const c=entry.card;body=`<p class="kb-signal"><b>识别信号</b> ${esc(c.identify)}</p><h4>公式与口径</h4>${(c.formulas||[]).map(f=>`<div class="kb-equation"><small>${esc(f.name)}</small><p>${esc(f.expr)}</p></div>`).join('')||'<p>本考点以定位与判断为主，先核对材料口径。</p>'}<h4>怎么做</h4>${(c.tricks||[]).map(t=>`<section class="kb-technique"><h5>${esc(t.name)}</h5><p>${esc(t.desc)}</p></section>`).join('')}<div class="kb-rule"><b>易错边界</b>${list((c.traps||[]).map(t=>t.gate+'：'+t.desc))}</div>${c.cases?.length?`<h4>案例与验证</h4>${list(c.cases.map(plain))}`:''}`;}
    reader.innerHTML=`<button type="button" class="btn ghost small" data-kb-overview>返回${query.value.trim()?'搜索结果':'知识全貌'}</button><p class="kb-breadcrumb">${esc([entry.module,entry.family,entry.section].join(' / '))}</p><header class="kb-reader-heading"><small>${label[entry.kind]}</small><h3>${esc(entry.title)}</h3><p>来源：${esc(entry.source)}</p></header><div class="kb-reading-tools"><button type="button" data-kb-unfold>展开正文分支</button><button type="button" data-kb-fold>收起正文分支</button></div><div class="kb-content" data-method-entry data-method-kind="${entry.kind}" ${entry.guide?`data-guide-card="${entry.guide.id}"`:''} ${entry.card?`data-method-card="${entry.card.key}"`:''}>${body}</div>${apply}${links.length?`<h4>我的关联原题 · ${links.length}</h4><div class="kb-related">${links.map(q=>`<button type="button" data-method-question="${esc(q.id)}">${esc(q.paper||'个人题目')} · 第${esc(q.qno||'—')}题</button>`).join('')}</div>`:''}<section class="kb-related-section"><h4>同专题继续读</h4><p>按相同知识分支关联，可跨来源对照。</p><div class="kb-related">${relatedKnowledge(entry).map(e=>`<button type="button" data-kb-related="${esc(e.id)}">${esc(e.title)}<small>${label[e.kind]}</small></button>`).join('')||'<p>本专题暂无其他内容。</p>'}</div></section>`;
    reader.scrollTop=0;if(focus){reader.focus({preventScroll:true});if(el.clientWidth<760)reader.scrollIntoView({block:'start'});}
  }
  function render(){current=filterKnowledge(criteria());selected='';el.dataset.module=module;el.querySelector('[data-rw-search-status]').textContent=`${module||'全部模块'} · ${current.length} 条内容 · ${new Set(current.map(e=>e.module+'|'+e.family)).size} 个知识分支`;el.querySelector('[data-method-empty]').hidden=current.length>0;el.querySelectorAll('[data-method-module]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.methodModule===module)));drawTree();showOverview();}
  query.oninput=()=>{page=1;render();};kind.onchange=()=>{updateOptions();page=1;render();};source.onchange=()=>{updateOptions();page=1;render();};section.onchange=()=>{page=1;render();};
  tree.addEventListener('toggle',event=>{const d=event.target;if(d.dataset.kbFolder){if(d.open)opened.add(d.dataset.kbFolder);else opened.delete(d.dataset.kbFolder);}},true);
  el.addEventListener('click',event=>{
    const b=event.target.closest('button');if(!b)return;
    if(b.hasAttribute('data-method-module')){module=b.dataset.methodModule;source.value='';section.value='';page=1;updateOptions();render();}
    if(b.hasAttribute('data-method-reset')){module='';query.value='';kind.value='';source.value='';section.value='';page=1;opened.clear();updateOptions();render();}
    if(b.hasAttribute('data-kb-entry')||b.hasAttribute('data-kb-related')){const e=KNOWLEDGE_ENTRIES.find(e=>e.id===(b.dataset.kbEntry||b.dataset.kbRelated));if(e){if(!current.includes(e)){module=e.module;kind.value='';source.value='';section.value='';query.value='';updateOptions();render();}showEntry(e,true);}}
    if(b.hasAttribute('data-kb-overview')){selected='';drawTree();showOverview();}
    if(b.hasAttribute('data-kb-page')){page+=Number(b.dataset.kbPage);showOverview();reader.scrollTop=0;}
    if(b.hasAttribute('data-kb-path')){if(!module){module=b.dataset.kbPath;updateOptions();render();}else{const f=b.dataset.kbPath;opened.add(module+'|'+f);drawTree();reader.querySelector('[data-kb-branch-content]').innerHTML=`<h4>${esc(f)} · 章节与考点</h4>${[...new Set(current.filter(e=>e.family===f).map(e=>e.section))].map(s=>`<details class="kb-branch-list" open><summary>${esc(s)}</summary>${current.filter(e=>e.family===f&&e.section===s).map(entryButton).join('')}</details>`).join('')}`;}} 
    if(b.hasAttribute('data-kb-collapse')){opened.clear();tree.querySelectorAll('details').forEach(d=>d.open=false);}
    if(b.hasAttribute('data-kb-unfold')||b.hasAttribute('data-kb-fold'))reader.querySelectorAll('.kb-content details').forEach(d=>d.open=b.hasAttribute('data-kb-unfold'));
    if(b.hasAttribute('data-method-use')&&canApply())onUse(b);
    if(b.hasAttribute('data-method-question'))onQuestion(b.dataset.methodQuestion);
  });
  updateOptions();render();
}
