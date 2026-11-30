import { REFERENCE_CARDS } from './reference-content.mjs';
import { corrections,unreadableFragments,teachingNote } from './teaching-notes.mjs';
import { ZL_PANDUAN } from './pedagogy/lib-panduan.mjs';
import { ZL_YANYU } from './pedagogy/lib-yanyu.mjs';
import { ZL_LEIBIE } from './pedagogy/lib-leibie.mjs';
import { ZL_TUITLI } from './pedagogy/lib-tuitli.mjs';
import { ZL_YICUO } from './pedagogy/lib-yicuo.mjs';
import { ZL_FUFAN } from './pedagogy/lib-fufan.mjs';
export const TOPIC_PACKS=[ZL_PANDUAN,ZL_YANYU,ZL_LEIBIE,{...ZL_TUITLI,title:'图形推理 · 3+3 决策树'},ZL_YICUO,ZL_FUFAN];
export function treeLines(nodes,depth=0){return (nodes||[]).flatMap(n=>[{title:n.title||'',depth},...treeLines(n.children,depth+1)]);}
const moduleOf=(s,fallback)=>['资料分析','判断推理','言语理解','数量关系','常识判断','政治理论'].find(m=>String(s||'').includes(m))||(/言语/.test(s)?'言语理解':/图形|类比|推理|判断/.test(s)?'判断推理':fallback);
const LEGACY_CATALOG=TOPIC_PACKS.flatMap((pack,pi)=>(pack.groups||[]).flatMap((group,gi)=>{
 const module=moduleOf(group.title,moduleOf(pack.title,'通用复盘'));
 const children=group.children||[],nodes=children.some(c=>c.children?.length)?children:[group];
 return nodes.map((node,ni)=>({id:`topic-${pi}-${gi}-${ni}`,module,title:node.title,section:group.title,source:pack.title,lines:treeLines(node.children?.length?node.children:[node])}));
}));

const revise=text=>corrections.reduce((s,c)=>c.from===c.to?s:s.replaceAll(c.from,c.to),text);
const seen=new Set();
export const TOPIC_CATALOG=[...REFERENCE_CARDS,...LEGACY_CATALOG.map(c=>({...c,title:revise(c.title),lines:c.lines.filter(l=>!unreadableFragments.some(f=>f.text===l.title)).map(l=>({...l,title:revise(l.title)}))}))].filter(c=>{const key=[c.module,c.title,...c.lines.map(l=>l.title)].join('|').replace(/[\s·•。；;，,:：]/g,'');if(seen.has(key))return false;seen.add(key);return true;}).map(c=>({...c,note:c.note||teachingNote(c.module,c.title,c.lines.map(l=>l.title).join(' '))}));
