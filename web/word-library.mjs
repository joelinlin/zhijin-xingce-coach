import { todayKey } from './engine.mjs';
import { normalizePageSize, pageSizeSelect } from './collection-filters.mjs';
import { indexFor, searchIndex } from './search-index.mjs';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const WORD_THEMES=[
 ['态度与作风','态度|作风|认真|谨慎|勤奋|懒惰|骄傲|谦虚|坚持|敷衍'],
 ['变化与发展','变化|发展|改变|创新|改革|进步|衰落|兴盛|增长'],
 ['表达与传播','表达|言论|说话|传播|描写|文章|议论|声音|舆论'],
 ['思考与认知','思考|认识|理解|观察|判断|分析|研究|思维|见解'],
 ['关系与配合','关系|合作|团结|配合|协调|矛盾|对立|联系|相互'],
 ['数量与程度','数量|程度|众多|稀少|丰富|充足|不足|大小|差别'],
];
export function wordText(w){return [w.term,w.paraphrase,w.side,w.confuse,w.origins,w.text,...(w.groups||[]).flatMap(g=>[g.title,...g.notes]),...(w.notes||[]),...(w.sentences||[]).flatMap(s=>[s.c,s.o]),...(w.confuseSentences||[]).flatMap(s=>[s.c,s.o])].filter(Boolean).join(' ');}
export function wordsFromBank(bank){
 const rows=(bank.chengyu?.groups||[]).flatMap(g=>g.items.map(w=>({...w,kind:'chengyu',letter:g.letter,sources:['原成语词典'],groups:[]}))).concat((bank.shibi?.items||[]).map(w=>({...w,kind:'shici',sources:['粉笔实词'],groups:[]}))).concat((bank.extraWords||[]).map(w=>({...w,kind:'chengyu',sources:['参考成语词典'],groups:[]}))),map=new Map();
 for(const row of rows){const key=row.kind+':'+row.term,prior=map.get(key);if(prior)prior.notes=[...new Set([...(prior.notes||[]),...(row.notes||[])])];else map.set(key,row);}
 for(const group of bank.topics||[])for(const entry of group.items){const kind=group.part==='成语'?'chengyu':'shici',key=kind+':'+entry.term;let row=map.get(key);if(!row){row={term:entry.term,kind,sources:[],groups:[],notes:[]};map.set(key,row);}row.sources=[...new Set([...row.sources,'花生十三'])];row.groups.push({id:group.id,title:group.category,marker:group.marker,notes:entry.notes||[]});}
 return [...map.values()];
}
const wordIndex=items=>indexFor(items,wordText,w=>(w.groups||[]).map(g=>g.title).join(' '));
export function filterWords(items,{kind='chengyu',query='',theme='',letter='',scope='all',group='',source=''}={},archive={},today=todayKey()){
 const keys=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean),themeRule=WORD_THEMES.find(t=>t[0]===theme)?.[1];
 // 先走倒排索引取候选（最多 100 条），再按原有条件逐项核对，签名与结果语义不变。
 const found=keys.length?searchIndex(wordIndex(items),query):null;
 const pool=found&&!found.truncated?found.results.sort((a,b)=>a.id-b.id).map(hit=>hit.entry):items;
 return pool.filter(w=>{const text=wordText(w).toLocaleLowerCase();if(w.kind!==kind||!keys.every(k=>text.includes(k))||(letter&&w.letter!==letter)||(themeRule&&!new RegExp(themeRule).test(text))||(group&&!w.groups?.some(g=>g.id===group))||(source&&!w.sources?.includes(source)))return false;
  if(scope==='starred')return (archive.wordStars||[]).includes(w.term);
  if(scope==='due'){const last=(archive.wordReviews||[]).filter(r=>r.term===w.term).at(-1);return !!last?.nextReview&&last.nextReview<=today;}
  return true;
 });
}
export function dailyWords(items,date=todayKey(),n=10){let seed=5381;for(const c of date)seed=((seed<<5)+seed+c.charCodeAt(0))>>>0;const used=new Set(),out=[];while(out.length<Math.min(n,items.length)){seed=(Math.imul(seed,1103515245)+12345)>>>0;const i=seed%items.length;if(!used.has(i)){used.add(i);out.push(items[i]);}}return out;}
const btn=(text,action,attrs='',cls='secondary')=>`<button type="button" class="btn ${cls}" data-word-action="${action}" ${attrs}>${text}</button>`;
const examples=(title,rows)=>rows?.length?`<section class="word-examples"><h4>${title} <small>${rows.length} 条</small></h4>${rows.map(s=>`<blockquote><p>${esc(s.c)}</p>${s.o?`<cite>${esc(s.o)}</cite>`:''}</blockquote>`).join('')}</section>`:'';
export function wordBody(w){return `<div class="word-definition">${w.paraphrase?`<p><b>释义</b>${esc(w.paraphrase)}</p>`:''}${(w.notes||[]).map(n=>`<p class="${/^串记/.test(n)?'word-memo':/^反义/.test(n)?'word-antonym':''}">${esc(n)}</p>`).join('')}${w.side?`<p><b>侧重点</b>${esc(w.side)}</p>`:''}</div>${(w.groups||[]).map(g=>`<section class="word-topic-notes"><small>花生十三 · ${esc(g.title)}</small>${g.notes.map(n=>`<p>${esc(n)}</p>`).join('')}</section>`).join('')}<div class="word-example-columns">${examples('本词搭配与例句',w.sentences)}${examples(`易混词「${esc(w.confuse||'对照词')}」的例句`,w.confuseSentences)}</div>${w.confuse&&!w.confuseSentences?.length?`<p class="hint">易混词：${esc(w.confuse)} · 原资料未附对照例句。</p>`:''}${w.origins?`<p class="word-origin">真题出处：${esc(w.origins)}</p>`:''}`;}

export function createWordLibrary({getArchive,saveArchive,openModal,notify,openPersonal}){
 let bank,items=[],root,state={kind:'chengyu',query:'',theme:'',letter:'',scope:'all',group:'',source:'',view:'groups',page:1},drill=null,saving=false;
 const archive=()=>getArchive();
 const $=s=>root?.querySelector(s);
 async function open(kind){if(!bank){const r=await fetch('./data/word-bank.json');if(!r.ok)throw Error('词库加载失败，请重试');bank=await r.json();items=wordsFromBank(bank);}if(kind)state={...state,kind,query:'',theme:'',letter:'',scope:'all',group:'',source:'',view:'groups',page:1};drill=null;openModal('成语与实词',`<div class="word-library"></div>`);root=document.querySelector('.word-library');render();root.onclick=handle;root.oninput=e=>{if(e.target.id==='word-search'){state.query=e.target.value;state.page=1;results();}};root.onchange=e=>{if(e.target.dataset.wordFilter){state[e.target.dataset.wordFilter]=e.target.value;state.page=1;if(e.target.dataset.wordFilter==='source'&&e.target.value&&e.target.value!=='花生十三'){state.view='words';state.group='';render();}else results();}};}
 const groups=()=> (bank.topics||[]).filter(g=>g.part===(state.kind==='chengyu'?'成语':'实词'));
 function render(){
  const notes=state.kind==='notes';
  root.innerHTML=`<header class="word-library-head"><div><span class="word-kicker">言语积累 · 按语境辨析</span><p>同主题放在一起，比较词义、搭配与使用边界。</p></div>${!notes?btn('今日抽背 · 10条','daily','','primary'):btn('管理个人词语卡','personal')}</header><nav class="word-tabs" aria-label="词库分类">${[['chengyu','成语词库'],['shici','实词词库'],['notes','个人摘录']].map(([k,t])=>btn(t,'tab',`data-kind="${k}" aria-pressed="${state.kind===k}"`,'ghost')).join('')}</nav>${!notes?`<nav class="word-view-tabs">${btn('花生十三 · 主题组','view','data-view="groups" aria-pressed="'+(state.view==='groups')+'"','ghost')}${btn('全部词条','view','data-view="words" aria-pressed="'+(state.view==='words')+'"','ghost')}<span class="hint">原有 ${groups().length} 组，保留组名与组内辨析</span></nav>`:''}<div class="word-searchbar"><label><span class="sr-only">搜索词条与例句</span><input id="word-search" type="search" value="${esc(state.query)}" placeholder="${notes?'搜索个人摘录、释义、来源':'搜索主题、词语、释义、易混例句'}"></label>${btn('重置','reset','','ghost')}</div><div class="word-filters">${notes?'<span class="hint">旧摘录与个人词语卡统一查找，原内容保留。</span>':`<label>主题组<select data-word-filter="group" aria-label="主题组"><option value="">全部主题</option>${groups().map(g=>`<option value="${g.id}" ${state.group===g.id?'selected':''}>${esc(g.marker+' · '+g.category)}</option>`).join('')}</select></label><label>来源<select data-word-filter="source"><option value="">全部来源</option>${(state.kind==='chengyu'?['花生十三','原成语词典','参考成语词典']:['花生十三','粉笔实词']).map(t=>`<option ${state.source===t?'selected':''}>${t}</option>`).join('')}</select></label><label>范围<select data-word-filter="scope" aria-label="收藏与复习范围">${[['all','全部词条'],['starred','已收藏'],['due','到期复习']].map(([k,t])=>`<option value="${k}" ${state.scope===k?'selected':''}>${t}</option>`).join('')}</select></label>${state.kind==='chengyu'&&state.view==='words'?`<label>首字母<select data-word-filter="letter" aria-label="首字母"><option value="">全部字母</option>${[...new Set(items.filter(w=>w.kind==='chengyu'&&w.letter).map(w=>w.letter))].map(l=>`<option ${state.letter===l?'selected':''}>${l}</option>`).join('')}</select></label>`:''}`}</div><div id="word-list" aria-live="polite"></div><div id="word-practice"></div>`;results();
 }
 function notes(){return [...(archive().idioms||[]).map((n,i)=>({id:`legacy-${i}`,date:n.date,text:n.text||'',kind:n.kind==='chengyu'?'成语摘录':n.kind==='shici'?'实词摘录':'旧版摘录'})),...(archive().wordNotes||[]).map(n=>({id:n.id,date:n.createdAt,text:[n.term,n.meaning,n.context,n.contrast,n.source,n.sourceDate].filter(Boolean).join('\n'),kind:'个人词语卡'}))];}
 function results(){
  const isNotes=state.kind==='notes',keys=state.query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean),matched=isNotes?notes().filter(n=>keys.every(k=>`${n.text} ${n.date||''} ${n.kind}`.toLocaleLowerCase().includes(k))):filterWords(items,state,archive());
  const groupView=!isNotes&&state.view==='groups'&&!state.group,rows=groupView?groups().map(g=>({...g,matched:matched.filter(w=>w.groups.some(t=>t.id===g.id))})).filter(g=>g.matched.length):matched;
  const size=normalizePageSize(state.size),pages=Math.max(1,Math.ceil(rows.length/size));state.page=Math.max(1,Math.min(pages,state.page));
  $('#word-list').hidden=false;$('#word-list').innerHTML=`<div class="word-result-meta"><span>${rows.length} ${groupView?'个主题组':'条匹配'}${state.group?` · ${esc(groups().find(g=>g.id===state.group)?.category||'')}`:''}</span><span>第 ${state.page} / ${pages} 页</span></div>${state.group?btn('返回主题组','back-groups','','ghost'):''}<div class="${groupView?'word-topic-grid':'word-entries'}">${rows.slice((state.page-1)*size,state.page*size).map(w=>isNotes?`<article class="word-note"><span>${esc(w.kind)} · ${esc(w.date||'日期未记录')}</span><p>${esc(w.text)}</p></article>`:groupView?`<button type="button" class="word-topic-card" data-word-action="group" data-group="${w.id}"><small>${esc(w.marker)} · ${w.matched.length} 个词条</small><h3>${esc(w.category)}</h3><p>${esc(w.matched.slice(0,5).map(x=>x.term).join(' / '))}${w.matched.length>5?' …':''}</p><span>展开组内辨析 →</span></button>`:`<details class="word-entry" data-term="${esc(w.term)}"><summary><strong>${esc(w.term)}</strong><span>${esc(w.paraphrase||w.notes?.[0]||w.groups?.[0]?.notes?.[0]||'展开查看')}</span><small>${esc(w.sources.join(' · '))}</small></summary><div class="word-entry-body">${wordBody(w)}<div class="word-entry-actions">${btn((archive().wordStars||[]).includes(w.term)?'已收藏':'收藏','star',`data-term="${esc(w.term)}" aria-pressed="${(archive().wordStars||[]).includes(w.term)}"`,'ghost')}${btn('单独回忆','practice',`data-term="${esc(w.term)}"`,'ghost')}</div></div></details>`).join('')||`<div class="word-empty"><b>没有匹配内容</b><p>${isNotes?'可在复盘时积累词语，或新建个人词语卡。':'试试缩短关键词，或重置筛选。'}</p>${btn(isNotes?'新建个人词语卡':'重置筛选',isNotes?'personal':'reset')}</div>`}</div><div class="word-pagination">${btn('上一页','page',`data-page="${state.page-1}" ${state.page===1?'disabled':''}`)}<span>${state.page} / ${pages}</span>${btn('下一页','page',`data-page="${state.page+1}" ${state.page===pages?'disabled':''}`)}${pageSizeSelect('data-word-filter="size"',state.size)}</div>`;
 }
 function showDrill(){const d=drill,w=d.items[d.index];$('#word-list').hidden=true;$('#word-practice').innerHTML=`<section class="word-recall"><div class="word-result-meta"><span>${d.daily?'今日固定抽背':'单独回忆'} · ${d.index+1} / ${d.items.length}</span>${btn('返回查词','exit','','ghost')}</div><h2>${esc(w.term)}</h2>${d.revealed?wordBody(w):'<p>先回忆释义、适用语境和易混边界，再翻面核对。</p>'}<div class="word-recall-actions">${d.revealed?`${btn('回忆正确','answer','data-correct="true"','primary')}${btn('仍混淆／未想起','answer','data-correct="false"')}`:btn('翻面看释义与例句','reveal','','primary')}</div><p class="hint">记录词义回忆，不能替代逻辑填空新题验证。${d.fromBrowse?'刚查过的词仅作练习，本轮不升级复习阶段。':''}</p></section>`;$('#word-practice').scrollIntoView({block:'start'});}
 async function answer(correct){const d=drill;if(!d?.revealed||saving)return;saving=true;try{const w=d.items[d.index],next=structuredClone(archive()),last=(next.wordReviews||[]).filter(r=>r.term===w.term).at(-1),today=todayKey(),eligible=!d.fromBrowse&&(!last||last.nextReview<=today),stage=correct?(eligible?Math.min(3,(last?.stage||0)+1):(last?.stage||0)):0;const days=correct?[1,3,7][Math.max(0,stage-1)]:1,date=new Date(`${today}T12:00:00Z`);date.setUTCDate(date.getUTCDate()+days);next.wordReviews=[...(next.wordReviews||[]),{id:crypto.randomUUID(),term:w.term,kind:w.kind==='chengyu'?'成语':'词语',date:today,correct,stage,seconds:Math.max(1,Math.round((Date.now()-d.started)/1000)),nextReview:correct&&!eligible&&last?last.nextReview:date.toISOString().slice(0,10),practiceOnly:!eligible}];await saveArchive(next);if(drill!==d||!root.isConnected)return;if(d.index+1<d.items.length){d.index++;d.revealed=false;d.started=Date.now();showDrill();}else{drill=null;render();notify('本组回忆已记录。');}}finally{saving=false;}}
 async function handle(event){const b=event.target.closest('[data-word-action]');if(!b||b.disabled)return;const action=b.dataset.wordAction;try{
  if(action==='tab'){state={kind:b.dataset.kind,query:'',theme:'',letter:'',scope:'all',group:'',source:'',view:'groups',page:1};drill=null;render();}
  if(action==='reset'){state={...state,query:'',theme:'',letter:'',scope:'all',group:'',source:'',view:'groups',page:1};render();$('#word-search').focus();}
  if(action==='page'){state.page=Number(b.dataset.page);results();$('#word-list').scrollIntoView({block:'start'});}
  if(action==='view'){state.view=b.dataset.view;state.page=1;state.group='';state.letter='';render();}
  if(action==='group'){state.group=b.dataset.group;state.page=1;render();}
  if(action==='back-groups'){state.group='';state.view='groups';state.page=1;render();}
  if(action==='personal')openPersonal();
  if(action==='star'){b.disabled=true;const next=structuredClone(archive()),term=b.dataset.term,stars=next.wordStars||[];next.wordStars=stars.includes(term)?stars.filter(x=>x!==term):[...stars,term];await saveArchive(next);b.textContent=next.wordStars.includes(term)?'已收藏':'收藏';b.setAttribute('aria-pressed',String(next.wordStars.includes(term)));}
  if(action==='daily'||action==='practice'){const list=action==='daily'?dailyWords(filterWords(items,state,archive())):items.filter(w=>w.kind===state.kind&&w.term===b.dataset.term);if(!list.length){notify('当前筛选没有可抽背的词条。');return;}if(list.length){drill={items:list,index:0,revealed:false,started:Date.now(),daily:action==='daily',fromBrowse:action==='practice'};showDrill();}}
  if(action==='reveal'&&drill){drill.revealed=true;showDrill();}
  if(action==='answer')await answer(b.dataset.correct==='true');
  if(action==='exit'){drill=null;render();}
 }catch(error){notify(error.message);}finally{if(b.isConnected)b.disabled=false;}}
 return {open};
}
