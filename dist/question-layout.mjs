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
  return {regions:regions.filter(r=>r.rect.width>0&&r.rect.height>0),warnings:[...(optionAnchors.length!==4?['未定位齐四个选项边界，请对照整题图补充。']:[]),'按文字位置建议裁切；图在字母上方、双栏或跨页时请重点核对边界。']};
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
  if(grouped.size){q.imageAnswerSafe=false;q.contentConfirmed=false;q.regionReviewRequired=true;}
 }
 return plans;
}
