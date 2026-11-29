import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { corrections,termCorrections,unreadableFragments,teachingNote } from '../dist/teaching-notes.mjs';
const root=new URL('../',import.meta.url),sourceDir=new URL('./reference/',import.meta.url);
const files=(await fs.readdir(sourceDir)).filter(f=>f.endsWith('.md')).sort(),cards=[],sources=[],excluded=[],fixed=[];
const clean=t=>t.replace(/\*\*/g,'').replace(/\\([.()])/g,'$1').trim();
function moduleOf(s){return /申论/.test(s)?'申论延伸':/资料分析/.test(s)?'资料分析':/言语|逻辑填空/.test(s)?'言语理解':/数量关系/.test(s)?'数量关系':/常识/.test(s)?'常识判断':/政治理论/.test(s)?'政治理论':/判断|图形|类比|推理/.test(s)?'判断推理':'通用复盘';}
for(const file of files){
 const original=await fs.readFile(new URL(file,sourceDir),'utf8');let text=original;
 for(const c of corrections)if(c.from!==c.to&&text.includes(c.from)){text=text.replaceAll(c.from,c.to);fixed.push({file,...c});}
 const title=clean(text.match(/^# (.+)$/m)?.[1]||file),sourceId=file.split('-')[0].replace(/\s/g,''),fileCards=[];let section='',card=null;
 const push=()=>{if(card?.lines.length){card.note=teachingNote(card.module,card.title,card.lines.map(l=>l.title).join(' '));fileCards.push(card);}card=null;};
 for(const line of text.replace(/^---[\s\S]*?---\s*/,'').split('\n')){
  const h=line.match(/^(#{2,3}) (.+)$/);if(h){push();if(h[1].length===2)section=clean(h[2]);const label=clean(h[2]);card={id:`reference-${sourceId}-${fileCards.length}`,module:moduleOf(section)==='通用复盘'?moduleOf(title):moduleOf(section),title:label,section:section||title,source:title,sourceId,lines:[]};continue;}
  if(!card||!line.trim()||/^# /.test(line))continue;
  const value=clean(line.replace(/^\s*[-*]\s*/, '').replace(/^#{4,6}\s*/,''));
  if(unreadableFragments.some(x=>value===x.text)){excluded.push({file,text:value,reason:unreadableFragments.find(x=>value===x.text).reason});continue;}
  if(value){const depth=line.match(/^\s*/)[0].length/2;card.lines.push({title:value,depth:Math.min(3,Math.floor(depth))});}
 }
 push();cards.push(...fileCards);sources.push({file,title,id:sourceId,url:`https://1ae35f12c2aa44d0945e9b7400b55012.app.workbuddy.link/${encodeURIComponent(file.replace(/\.md$/,'.html'))}?sharecode=5HEZBTRJPZ`,sha256:createHash('sha256').update(original).digest('hex'),cards:fileCards.length});
}
const topics=JSON.parse(await fs.readFile(new URL('flower-topics.json',sourceDir),'utf8')).map((g,i)=>({...g,id:`flower-${i+1}`,items:g.items.map(w=>{const fix=termCorrections.find(c=>c.term===w.term);return fix?{...w,notes:fix.notes,correction:fix.reason,source:fix.source}:w;})}));
const bankPath=new URL('dist/data/word-bank.json',root),bank=JSON.parse(await fs.readFile(bankPath,'utf8'));bank.topics=topics;bank.topicSource={title:'花生十三 · 成语与实词主题组',retrievedOn:'2026-11-29',url:'https://1ae35f12c2aa44d0945e9b7400b55012.app.workbuddy.link/06%E8%A8%80%E8%AF%AD-%E6%88%90%E8%AF%AD%E7%A7%AF%E7%B4%AF%E8%AF%8D%E5%85%B8-818%E6%9D%A1.html?sharecode=5HEZBTRJPZ'};
const alphabet=JSON.parse(await fs.readFile(new URL('alphabet-raw.json',sourceDir),'utf8'));
const known=new Set([...(bank.chengyu.groups||[]).flatMap(g=>g.items.map(w=>w.term)),...topics.filter(g=>g.part==='成语').flatMap(g=>g.items.map(w=>w.term))]);
bank.extraWords=[...['鼎足而立','鼎足之势','三足鼎立'].map(term=>({term,letter:term==='三足鼎立'?'S':'D',notes:['三方分立相持，须有三方主体；原资料将三个近义表述合列。']})),{term:'如箭在弦',letter:'R',notes:['像箭已经搭在弓弦上，比喻情势已至不得不采取行动。','辨析时须有情势催迫的语境，不等同于一般的“重要”。']},{term:'引以为傲',letter:'Y',notes:['以某事为骄傲，核对主语与所指对象。','与“叹为观止”的赞叹、“喜闻乐见”的喜爱接受分别辨析。']}];
const alphabetAudit=alphabet.flatMap(g=>g.items).filter(w=>!known.has(w.term)).map(w=>({term:w.term,notes:w.notes,handling:/鼎足|如箭在弦|引以为傲|咂舌攒眉/.test(w.term)?'合列词拆为可检索词条；已存在的词不重复建条':'不作为独立词条：广告、断行尾句或释义残片；可用词条沿用已有清理版'}));
await fs.writeFile(bankPath,JSON.stringify(bank));
await fs.writeFile(new URL('dist/reference-content.mjs',root),`// Adapted from the user-provided reference. Corrections and provenance: scripts/reference-audit.json.\nexport const REFERENCE_CARDS=${JSON.stringify(cards)};\nexport const REFERENCE_SOURCES=${JSON.stringify(sources)};\n`);
await fs.writeFile(new URL('scripts/reference-audit.json',root),JSON.stringify({retrievedOn:'2026-11-29',sources,counts:{sources:sources.length,knowledgeCards:cards.length,topicGroups:topics.length,topicOccurrences:topics.reduce((n,g)=>n+g.items.length,0)},corrections:fixed,excluded,wordCorrections:termCorrections,alphabetAudit},null,2));
console.log(JSON.stringify({sources:sources.length,cards:cards.length,topicGroups:topics.length,corrections:fixed.length,excluded:excluded.length}));
