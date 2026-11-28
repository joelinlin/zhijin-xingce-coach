// Region suggestions preserve pixels; they never certify completeness or infer answers.
const norm=s=>String(s||'').normalize('NFKC').replace(/\s+/g,'');
const qnumber=s=>String(s||'').normalize('NFKC').trim().match(/^(?:第\s*)?(\d{1,3})\s*(?:[.、．)）]|题)[\s\S]*/)?.[1];
const answerLine=s=>/^(?:正确答案|参考答案|你的答案|我的答案|答案解析|【解析】|解析[:：])/.test(String(s).trim());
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
 return questions.map(q=>{
  if(!q.stem?.trim()&&!q.qno)return {regions:[],warnings:['原页待框选；未将空白题面自动匹配到其他题号。']};
 const no=String(q.qno||''),stem=norm(q.stem).replace(/^\d+[.、]/,'').slice(0,18);
  const matches=anchors.filter(a=>!used.has(a)&&(!no||a.no===no));
  let anchor=matches.find(a=>stem.length>4&&norm(a.row.text).includes(stem));
  if(!anchor&&matches.length===1)anchor=matches[0];
  if(!anchor&&questions.length===1&&prepared.length===1&&!anchors.length&&prepared[0].rows.length)anchor={page:prepared[0],row:prepared[0].rows[0],no:''};
  if(!anchor)return {regions:[],warnings:['未可靠定位题号：保留原页，请手动框出本题。']};
  used.add(anchor);const at=anchors.indexOf(anchor),next=at>=0?anchors[at+1]:null;
  const endPage=next?next.page.index:prepared.length-1,regions=[],optionAnchors=[];
  for(let pi=anchor.page.index;pi<=endPage;pi++){
   const page=prepared[pi],top=pi===anchor.page.index?anchor.row.y0-4:0;
   let bottom=next&&pi===next.page.index?next.row.y0-5:page.height;
   if(bottom<=top)continue;
   const feedback=page.rows.find(r=>r.y0>top&&r.y0<bottom&&answerLine(r.text));if(feedback)bottom=feedback.y0-4;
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
  return {regions:regions.filter(r=>r.rect.width>0&&r.rect.height>0),warnings:[...(optionAnchors.length!==4?['未定位齐四个选项边界，请对照整题图补充。']:[]),'按文字位置建议裁切；图在字母上方、双栏或跨页时请重点核对边界。']};
 });
}
export async function cropQuestionRegions(pages,questions,images,signal){
 const plans=planQuestionRegions(pages,questions),cache=new Map();
 const load=async page=>{if(cache.has(page.id))return cache.get(page.id);const image=new Image();image.src=images[page.id];await image.decode();cache.set(page.id,image);return image;};
 for(let i=0;i<questions.length;i++){
  const q=questions[i],plan=plans[i],grouped=new Map();q.warnings=[...(q.warnings||[]),...plan.warnings];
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
  if(grouped.size){q.imageAnswerSafe=false;q.contentConfirmed=false;q.regionReviewRequired=true;}
 }
 return plans;
}
