// Region suggestions preserve pixels; they never certify completeness or infer answers.
const norm=s=>String(s||'').normalize('NFKC').replace(/\s+/g,'');
export const qnumber=s=>String(s||'').normalize('NFKC').trim().match(/^(?:第\s*)?(\d{1,3})\s*(?:[.、．)）]|题)[\s\S]*/)?.[1];
// N-3 识别层：对齐旧版 captureIsStopRow 的 12 词并保留新版独有的「我的答案」共 13 词。
// 冒号可选（旧版统一 \s*[:：]?）；收紧判据——标记后为空或仅剩一个 [A-D]，
// 这样「答案是 B」这类题干正文不会被误判为答案行而把内容截掉。
const ANSWER_MARKS='正确答案|参考答案|你的答案|我的答案|答案解析|题目解析|思路点拨|考点分析|【解析】|详解|点拨|解析|答案';
export const answerLine=s=>{
 const m=String(s||'').trim().match(new RegExp(`^(?:${ANSWER_MARKS})\\s*[:：]?\\s*([\\s\\S]*)$`));
 if(!m)return false;
 const rest=String(m[1]||'').trim();
 return rest===''||/^[A-D]$/.test(rest)||/^[A-D]\s*[．.、]?$/.test(rest);
};
// N-3 边界层：粉笔页脚行识别（对齐旧版 captureIsFooterRow）。页脚是页面硬边界，
// 题底若无答案标记行必须止于页脚之前（旧版 V4.0.7 实测缺陷在新版重现）。
export const footerLine=s=>{
 const t=String(s||'').trim();
 if(!t)return false;
 if(/^第\s*\d+\s*页[，,]\s*共\s*\d+\s*页$/.test(t))return true;
 if(/本试卷由粉笔用户.*生成/.test(t))return true;
 if(/^·\s*本试卷由粉笔用户/.test(t))return true;
 return false;
};
// 新版行坐标由 question-files.mjs 的 y0 = t.cy - t.h 推出，本身比真实墨迹顶高约 0.1em，
// 沿用 :35 现有的 4px 余量即可，不搬旧版 35% 安全带常数。
const EDGE_MARGIN=4;
const region=(page,target,x0,y0,x1,y1)=>({page,target,rect:{x:Math.max(0,x0/page.width*100),y:Math.max(0,y0/page.height*100),width:Math.min(page.width,x1)/page.width*100-Math.max(0,x0/page.width*100),height:Math.min(page.height,y1)/page.height*100-Math.max(0,y0/page.height*100)}});
export function ocrLayoutItems(blocks=[]){
 return blocks.flatMap(b=>(b.paragraphs||[]).flatMap(p=>(p.lines||[]).flatMap(l=>l.words?.length?l.words:[l]))).filter(w=>w.text?.trim()&&w.bbox).map(w=>({text:w.text,x0:w.bbox.x0,y0:w.bbox.y0,x1:w.bbox.x1,y1:w.bbox.y1}));
}
export function layoutRows(items){
 const rows=[];
 for(const item of items.filter(i=>i.text?.trim()).sort((a,b)=>a.y0-b.y0||a.x0-b.x0)){
  let row=rows.findLast(r=>Math.abs(r.y0-item.y0)<Math.max(4,Math.min(r.y1-r.y0,item.y1-item.y0)*.6));
  if(!row){row={...item,items:[]};rows.push(row);}row.items.push(item);row.x0=Math.min(row.x0,item.x0);row.x1=Math.max(row.x1,item.x1);row.y1=Math.max(row.y1,item.y1);
 }
 return rows.map(r=>({...r,text:r.items.sort((a,b)=>a.x0-b.x0).map(i=>i.text).join(' ')}));
}
export function planQuestionRegions(pages,questions){
 const prepared=pages.map((p,index)=>({...p,index,rows:layoutRows(p.items||[])})),anchors=[];
 for(const page of prepared)for(const row of page.rows){const no=qnumber(row.text);if(no)anchors.push({page,row,no});}
 const used=new Set();
 // N-3 降级层：S3 整页兜底也显式落 regionReviewRequired=true / contentConfirmed=false，
 // 不再依赖 cropQuestionRegions 里被 if(grouped.size) 守着的唯一写入点。
 const fallback=warnings=>({regions:[],warnings,degrade:'S3',regionReviewRequired:true,contentConfirmed:false});
 return questions.map(q=>{
  if(!q.stem?.trim()&&!q.qno)return fallback(['整页兜底，请手动框选：原页待框选，未将空白题面自动匹配到其他题号。']);
 const no=String(q.qno||''),stem=norm(q.stem).replace(/^\d+[.、]/,'').slice(0,18);
  const matches=anchors.filter(a=>!used.has(a)&&(!no||a.no===no));
  let anchor=matches.find(a=>stem.length>4&&norm(a.row.text).includes(stem));
  if(!anchor&&matches.length===1)anchor=matches[0];
  if(!anchor&&questions.length===1&&prepared.length===1&&!anchors.length&&prepared[0].rows.length)anchor={page:prepared[0],row:prepared[0].rows[0],no:''};
  if(!anchor)return fallback(['整页兜底，请手动框选：未可靠定位题号，保留原页。']);
  used.add(anchor);const at=anchors.indexOf(anchor),next=at>=0?anchors[at+1]:null;
  const endPage=next?next.page.index:prepared.length-1,regions=[],optionAnchors=[];
  for(let pi=anchor.page.index;pi<=endPage;pi++){
   const page=prepared[pi],top=pi===anchor.page.index?anchor.row.y0-4:0;
   // 边界层优先级严格照抄旧版 captureQuestionEnd：答案行 > 下一题号 > 页脚。
   // nextBound 即旧版 nextQ（本页有下一题号取题号行 y0−5，否则取页底）。
   const nextBound=next&&pi===next.page.index?next.row.y0-5:page.height;
   let bottom=nextBound;
   // ① 答案行最先判定（零泄题硬边界），一旦生效 bottom 必然 < nextBound。
   const feedback=page.rows.find(r=>r.y0>top&&r.y0<bottom&&answerLine(r.text));if(feedback)bottom=feedback.y0-EDGE_MARGIN;
   // ② 页脚兜底：仅在「答案行未生效」且「本页无下一题号」时作下界，覆盖两条触发路径
   //    （本页末题无答案行、跨页题的中间页）。照抄旧版 lib-capture.js:623 的判据：
   //    if (end >= nextQ - 1e-6 && footerY != null && footerY < end) end = footerY;
   //    页脚绝不能优先于答案行，否则会砍掉答案行下方的解析配图与公式。
   const footerRow=page.rows.find(r=>footerLine(r.text));
   if(!feedback&&bottom>=nextBound-1e-6&&footerRow&&footerRow.y0-EDGE_MARGIN<bottom&&footerRow.y0-EDGE_MARGIN>top)bottom=footerRow.y0-EDGE_MARGIN;
   if(bottom<=top)continue;
   const rows=page.rows.filter(r=>r.y0>=top&&r.y0<bottom);
   // Material instructions after this question belong to the following group.
   const followingMaterial=rows.find(r=>r!==anchor.row&&/根据.{0,12}(?:材料|资料).{0,12}(?:回答|作答)/.test(r.text));if(followingMaterial)bottom=Math.min(bottom,followingMaterial.y0-4);
   if(bottom<=top)continue;
   regions.push(region(page,'whole',0,top,page.width,bottom));
   const opts=[];
   for(const row of rows.filter(r=>r.y0<bottom))for(const item of row.items){
    const text=item.text.normalize('NFKC');
    for(const match of text.matchAll(/(?:^|\s)([A-D])\s*[.、:．]/g)){
     const index=match.index+(match[0].startsWith(' ')?1:0);opts.push({letter:match[1],x:item.x0+(item.x1-item.x0)*index/Math.max(1,text.length),y0:row.y0,y1:row.y1,page});
    }
    if(/^[A-D]$/.test(text.trim()))opts.push({letter:text.trim(),x:item.x0,y0:row.y0,y1:row.y1,page});
   }
   const distinct=opts.filter((o,i)=>opts.findIndex(p=>p.letter===o.letter&&Math.abs(p.y0-o.y0)<8)===i);opts.splice(0,opts.length,...distinct);
   const first=opts[0];
   if(pi===anchor.page.index&&(!first||first.y0>top+8))regions.push(region(page,'stem',0,top,page.width,first?first.y0-3:bottom));
   for(const opt of opts){
    if(optionAnchors.some(o=>o.letter===opt.letter))continue;
    const sameRow=opts.filter(o=>Math.abs(o.y0-opt.y0)<8).sort((a,b)=>a.x-b.x),right=sameRow.find(o=>o.x>opt.x+5);
    const below=opts.find(o=>o.y0>opt.y0+8);
    const x0=sameRow.length>1?Math.max(0,opt.x-5):0,x1=right?right.x-5:page.width,y1=below?below.y0-4:bottom;
    if(y1>opt.y0)regions.push(region(page,`option${opt.letter}`,x0,opt.y0-3,x1,y1));optionAnchors.push(opt);
   }
   if(feedback||followingMaterial)break;
  }
  // Only an explicit question range permits sharing a material image.
  for(let pi=anchor.page.index;pi>=Math.max(0,anchor.page.index-2);pi--){
   const page=prepared[pi];const marker=[...page.rows].reverse().find(r=>(pi<anchor.page.index||r.y0<anchor.row.y0)&&/(?:根据|阅读).{0,20}(?:资料|材料|短文)/.test(r.text)&&r.text.match(/(\d{1,3})\s*[-—~～至]\s*(\d{1,3})/));
   if(!marker)continue;
   const range=marker.text.match(/(\d{1,3})\s*[-—~～至]\s*(\d{1,3})/);if(Number(no)<Number(range[1])||Number(no)>Number(range[2]))continue;
   const first=anchors.find(a=>a.no===range[1]&&(a.page.index>pi||a.page.index===pi&&a.row.y0>marker.y0));if(!first)continue;
   for(let mp=pi;mp<=first.page.index;mp++){const materialPage=prepared[mp],top=mp===pi?marker.y0:0,bottom=mp===first.page.index?first.row.y0-5:materialPage.height;if(bottom>top)regions.push(region(materialPage,'material',0,top,materialPage.width,bottom));}break;
  }
  const kept=regions.filter(r=>r.rect.width>0&&r.rect.height>0);
  // S1 同页矩形 / S2 跨页拼接（含回溯的共享材料页）/ S3 一题未截出的整页兜底。
  const pagesUsed=new Set(kept.map(r=>r.page.id).filter(Boolean));
  const degrade=!kept.length?'S3':pagesUsed.size>1?'S2':'S1';
  const warnings=[...(optionAnchors.length!==4?['未定位齐四个选项边界，请对照整题图补充。']:[]),'按文字位置建议裁切；图在字母上方、双栏或跨页时请重点核对边界。'];
  if(degrade==='S3')warnings.unshift('整页兜底，请手动框选：已定位题号但未能截出有效区域。');
  return {regions:kept,warnings,degrade,regionReviewRequired:true,contentConfirmed:false};
 });
}
// Fenbi stores the diagram and its options in one raster; text letters below it are not option pictures.
async function refineGraphicOptions(plan,load){
 const whole=plan.regions.filter(r=>r.target==='whole');
 if(whole.some(r=>r.page.graphics?.length))plan.regions=plan.regions.filter(r=>!/^option[A-D]$/.test(r.target));
 for(const part of whole){const p=part.page,r=part.rect,top=r.y*p.height/100,bottom=(r.y+r.height)*p.height/100;
  const box=(p.graphics||[]).filter(b=>b.y0>=top-3&&b.y1<=bottom+3&&b.y1-b.y0>40&&b.x1-b.x0>100).sort((a,b)=>(b.x1-b.x0)*(b.y1-b.y0)-(a.x1-a.x0)*(a.y1-a.y0))[0];if(!box)continue;
  const image=await load(p),scale=image.naturalWidth/p.width,c=document.createElement('canvas');c.width=Math.ceil((box.x1-box.x0)*scale);c.height=Math.ceil((box.y1-box.y0)*scale);const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,box.x0*scale,box.y0*scale,c.width,c.height,0,0,c.width,c.height);const data=ctx.getImageData(0,0,c.width,c.height).data;
  const bands=[];let start=-1,last=-1;for(let y=0;y<c.height;y++){let n=0;for(let x=0;x<c.width;x++){const k=(y*c.width+x)*4;if(data[k]<110&&data[k+1]<110&&data[k+2]<110)n++;}if(n>3){if(start<0)start=y;last=y;}else if(start>=0&&y-last>5){bands.push([start,last+1]);start=-1;}}if(start>=0)bands.push([start,last+1]);
  const figures=bands.filter(([a,b])=>b-a>c.height*.12);plan.regions=plan.regions.filter(x=>!/^option[A-D]$/.test(x.target));
  if(figures.length!==2){plan.warnings.push('图形选项未可靠分离：保留整题图，请框选选项图。');continue;}
  const [y0,y1]=figures[1];let left=c.width,right=0;for(let y=y0;y<y1;y++)for(let x=0;x<c.width;x++){const k=(y*c.width+x)*4;if(data[k]<110&&data[k+1]<110&&data[k+2]<110){left=Math.min(left,x);right=Math.max(right,x+1);}}
  if(right-left<80)continue;const cut=(right-left)/4;
  for(let n=0;n<4;n++)plan.regions.push(region(p,`option${'ABCD'[n]}`,box.x0+(left+n*cut)/scale,box.y0+(y0-2)/scale,box.x0+(left+(n+1)*cut)/scale,box.y0+(y1+2)/scale));
  const stem=plan.regions.find(x=>x.target==='stem'&&x.page.id===p.id);if(stem)stem.rect.height=(box.y0+(figures[0][1]+3)/scale)/p.height*100-stem.rect.y;
  plan.warnings.push('图形选项按独立图带等分建议；请核对四幅图边界后确认。');c.width=c.height=1;
 }
}
export async function cropQuestionRegions(pages,questions,images,signal){
 const plans=planQuestionRegions(pages,questions),cache=new Map();
 const load=async page=>{if(cache.has(page.id))return cache.get(page.id);const image=new Image();image.src=images[page.id];await image.decode();cache.set(page.id,image);return image;};
 for(let i=0;i<questions.length;i++){
  const q=questions[i],plan=plans[i],grouped=new Map();
  if(q.point==='图形推理'&&q.options.every(o=>!o?.trim()))await refineGraphicOptions(plan,load);q.warnings=[...(q.warnings||[]),...plan.warnings];
  for(const part of plan.regions){if(!part.page.id||!images[part.page.id])continue;if(signal?.aborted)throw new DOMException('已取消读取','AbortError');const image=await load(part.page),r=part.rect,x=image.naturalWidth*r.x/100,y=image.naturalHeight*r.y/100,width=image.naturalWidth*r.width/100,height=image.naturalHeight*r.height/100;
   const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.ceil(width));canvas.height=Math.max(1,Math.ceil(height));canvas.getContext('2d').drawImage(image,x,y,width,height,0,0,canvas.width,canvas.height);
   if(!grouped.has(part.target))grouped.set(part.target,[]);grouped.get(part.target).push(canvas);
   q.imageEdits=[...(q.imageEdits||[]),{sourceId:part.page.id,target:part.target,rect:r,suggested:true}];
  }
  for(const [target,canvases] of grouped){
   if(target==='whole'&&q.questionImageId&&q.captureMode!=='original')continue;
   const out=document.createElement('canvas');out.width=Math.max(...canvases.map(c=>c.width));out.height=canvases.reduce((sum,c)=>sum+c.height,0);const ctx=out.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,out.width,out.height);let y=0;for(const c of canvases){ctx.drawImage(c,0,y);y+=c.height;c.width=c.height=1;}
   const id=`region-${crypto.randomUUID()}`;images[id]=out.toDataURL('image/jpeg',.92);out.width=out.height=1;
   if(target==='whole'){q.questionImageId=id;q.captureMode='regions';}else if(target==='stem')q.stemImageId=id;else if(target==='material'){q.materialImageId=id;q.materialRequired=true;}else q.optionImageIds={...q.optionImageIds,[target.at(-1)]:id};
  }
  const materialParts=plan.regions.filter(r=>r.target==='material');if(materialParts.length)q.materialGroupId=materialParts.map(r=>r.page.id+':'+JSON.stringify(r.rect)).join('|');
  const used=[...new Set(plan.regions.map(r=>r.page.id).filter(Boolean))];if(used.length)q.sourcePageImageIds=[...new Set([...(q.sourcePageImageIds||[]),...used])];
  // N-3 降级层：三态与零泄题标记无论是否成功裁切都显式落位。
  // 原来只有 grouped.size 成功裁切才落 regionReviewRequired，S3 整页兜底永远拿不到该标记。
  q.degrade=plan.degrade;q.imageAnswerSafe=false;q.contentConfirmed=false;q.regionReviewRequired=true;
 }
 return plans;
}
/* ==========================================================================
 * N-3 截图侧纯函数：整页多题自动切题
 * 移植旧版 app.js:6172 ocrQuestionBoundaries / :6196 ocrOptionBoundaries /
 * :6312-6317 cropOcrCanvas。共享材料归属沿用上方 planQuestionRegions:61-67
 * 的既有判定（显式题号区间），不在此重写。全部为无 DOM 纯函数、可单测。
 * ========================================================================== */
export const OCR_CROP_PAD=8;
// 裁剪边界：上下各留 8px（防字母行 bbox 贴边裁掉图形），区间过小返回 null。
// capBelow 是硬边界（答案行/页脚/下一题号顶），下侧余量不得越过它——零泄题优先于留白。
export function cropOcrBounds(y0,y1,imgH=0,pad=OCR_CROP_PAD,capBelow=Infinity){
 const sy=Math.max(0,Math.floor(y0-pad)),ey=Math.min(Math.min(imgH||Infinity,capBelow),Math.ceil(y1+pad));
 return ey-sy<12?null:{y0:sy,y1:ey};
}
// 按题号行切界：题号行用 qnumber 口径；首个题号行之上的所有行 = 共享材料区。
export function ocrQuestionBoundaries(rows,imgH=0){
 const sorted=(rows||[]).filter(r=>r.text?.trim()).slice().sort((a,b)=>a.y0-b.y0||a.x0-b.x0);
 const marks=[];
 for(const row of sorted){const no=qnumber(row.text);if(no)marks.push({qno:no,row});}
 if(!marks.length)return null;
 const H=imgH||Math.max(0,...sorted.map(r=>r.y1||r.y0||0));
 const material=marks[0].row.y0>0?{y0:0,y1:marks[0].row.y0,crop:cropOcrBounds(0,marks[0].row.y0,H)}:null;
 const questions=marks.map((m,k)=>({qno:m.qno,y0:m.row.y0,y1:k+1<marks.length?marks[k+1].row.y0:H}));
 return {material,questions};
}
// 孤立字母行/字母+分隔符开头的选项行启发式：同字母取首个，<2 个返回 null。
export function ocrOptionBoundaries(rows,y0,y1){
 const seen=new Set(),picked=[];
 for(const row of (rows||[]).filter(r=>r.y0>=y0&&r.y0<y1).sort((a,b)=>a.y0-b.y0)){
  const text=String(row.text||'').trim();
  const letter=text.match(/^([A-D])\s*[．.、：:]?\s*$/)?.[1]||text.match(/^([A-D])[．.、：:]/)?.[1];
  if(!letter||seen.has(letter))continue;
  seen.add(letter);picked.push({letter,y0:row.y0});
 }
 return picked.length<2?null:picked.map((p,i)=>({...p,y1:i+1<picked.length?picked[i+1].y0:y1}));
}
// 上传截图后的代码层答案行检测：命中任一答案标记行即返回行号与文本（零泄题不靠勾选）。
export function scanAnswerMarkers(lines){
 const hits=[];
 String(lines||'').split(/\r?\n/).forEach((line,index)=>{if(answerLine(line))hits.push({line:index,text:String(line).trim()});});
 return hits;
}
// 整页截图一次切出 N 个候选题。题底优先级与 PDF 路径一致：答案行 > 下一题号 > 页脚。
// 返回 degrade=S1（同页矩形）/S3（未识别到题号行，整页兜底）；answerDetected 供上层锁定 imageAnswerSafe。
export function splitScreenshotQuestions(rows,imgH=0,options={}){
 const pad=Number.isFinite(options.pad)?options.pad:OCR_CROP_PAD;
 const sorted=(rows||[]).filter(r=>r.text?.trim()).slice().sort((a,b)=>a.y0-b.y0||a.x0-b.x0);
 const marks=[];
 for(const row of sorted){const no=qnumber(row.text);if(no)marks.push({qno:no,row});}
 if(!marks.length)return {material:null,questions:[],degrade:'S3',answerDetected:false,warnings:['整页兜底，请手动框选：未识别到题号行，保留原图待框选。']};
 const H=imgH||Math.max(0,...sorted.map(r=>r.y1||r.y0||0));
 const material=marks[0].row.y0>0?{y0:0,y1:marks[0].row.y0,crop:cropOcrBounds(0,marks[0].row.y0,H,pad)}:null;
 const answerDetected=sorted.some(r=>answerLine(r.text));
 const questions=marks.map((m,k)=>{
  const nextY=k+1<marks.length?marks[k+1].row.y0:H;
  let end=nextY,stoppedByAnswer=false,capBelow=Infinity;
  // ① 答案行优先（零泄题）：止于标记行之上；下侧 8px 余量不得越过答案行顶。
  const stop=sorted.find(r=>r.y0>m.row.y0&&r.y0<end&&answerLine(r.text));
  if(stop){end=stop.y0-EDGE_MARGIN;capBelow=stop.y0;stoppedByAnswer=true;}
  // ② 页脚兜底：仅末题（无下一题号）且答案行未生效时。
  else if(k+1===marks.length){const footer=sorted.find(r=>r.y0>m.row.y0&&r.y0<end&&footerLine(r.text));if(footer&&footer.y0-EDGE_MARGIN<end){end=footer.y0-EDGE_MARGIN;capBelow=footer.y0;}}
  // 有下一题号时同样不得把余量压进下一题的题号行。
  if(!stoppedByAnswer&&k+1<marks.length)capBelow=Math.min(capBelow,nextY);
  return {qno:m.qno,y0:m.row.y0,y1:end,options:ocrOptionBoundaries(sorted,m.row.y0,end)||[],crop:cropOcrBounds(m.row.y0,end,H,pad,capBelow),stoppedByAnswer};
 });
 return {material,questions,degrade:'S1',answerDetected,
  warnings:[...(answerDetected?['代码检测：本页含答案标记行，整题图已锁定为需人工核对，勾选不作为放行条件。']:[]),`自动按题号切出 ${questions.length} 道题，请核对边界。`]};
}
