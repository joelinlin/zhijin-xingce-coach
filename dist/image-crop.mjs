const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp = (n,a,b) => Math.min(b,Math.max(a,Number(n)||0));
export function normalizeCropRect(rect) {
  const x=clamp(rect.x,0,99),y=clamp(rect.y,0,99);
  return {x,y,width:clamp(rect.width,1,100-x),height:clamp(rect.height,1,100-y)};
}
export function cropPixelBounds(rect,width,height) {
  const r=normalizeCropRect(rect),x=Math.floor(width*r.x/100),y=Math.floor(height*r.y/100);
  return {x,y,width:Math.max(1,Math.min(width-x,Math.round(width*r.width/100))),height:Math.max(1,Math.min(height-y,Math.round(height*r.height/100)))};
}
export function createImageCrop(container,{sources,onApply,onClose=()=>{}}) {
  const available=sources.filter(s=>/^data:image\/(png|jpe?g|webp);base64,/i.test(s.url));
  if(!available.length){container.innerHTML='<p class="notice">尚无可裁剪原图，请先上传题图或导入原PDF。</p>';return {destroy(){container.replaceChildren();}};}
  let rect={x:0,y:0,width:100,height:100},current=available[0],image=new Image(),start=null,destroyed=false;
  container.innerHTML=`<section class="crop-editor"><h4>手动修边：框出完整内容</h4><p class="hint">原页仅供核对，可能含答案。请裁掉答案标记；材料、题干和四个选项可分别保存，不覆盖原图。</p><div class="form-grid"><label class="field"><span>选择原图／原页</span><select data-crop-source>${available.map((s,i)=>`<option value="${i}">${esc(s.label||`图片 ${i+1}`)}</option>`).join('')}</select></label><label class="field"><span>裁剪内容保存为</span><select data-crop-target>${[['whole','整题图'],['material','材料图'],['materialExtra','附加材料图'],['stem','题干图'],...Array.from('ABCD',letter=>[`option${letter}`,`选项 ${letter}`])].map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></label></div><canvas aria-label="拖动框选需要保留的区域"></canvas><div class="crop-coordinates">${[['x','左边距'],['y','上边距'],['width','宽度'],['height','高度']].map(([k,l])=>`<label>${l} %<input type="number" data-crop-number="${k}" min="0" max="100" value="${rect[k]}"></label>`).join('')}</div><p data-crop-error role="alert"></p><div class="backup-actions"><button type="button" class="btn secondary" data-crop-reset>整张重选</button><button type="button" class="btn primary" data-crop-apply>保留此裁剪，稍后统一保存</button><button type="button" class="btn ghost" data-crop-close>关闭修边</button></div></section>`;
  const canvas=container.querySelector('canvas'),context=canvas.getContext('2d');
  function draw(){if(destroyed||!image.naturalWidth)return;context.clearRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);const b=cropPixelBounds(rect,canvas.width,canvas.height);context.fillStyle='#152d3470';context.fillRect(0,0,canvas.width,b.y);context.fillRect(0,b.y+b.height,canvas.width,canvas.height-b.y-b.height);context.fillRect(0,b.y,b.x,b.height);context.fillRect(b.x+b.width,b.y,canvas.width-b.x-b.width,b.height);context.strokeStyle='#247b5d';context.lineWidth=3;context.strokeRect(b.x,b.y,b.width,b.height);for(const el of container.querySelectorAll('[data-crop-number]'))el.value=Math.round(rect[el.dataset.cropNumber]*10)/10;}
  function load(){image=new Image();image.onload=()=>{if(destroyed)return;const scale=Math.min(1,1200/image.naturalWidth);canvas.width=Math.round(image.naturalWidth*scale);canvas.height=Math.round(image.naturalHeight*scale);rect={x:0,y:0,width:100,height:100};draw();};image.onerror=()=>{container.querySelector('[data-crop-error]').textContent='原图读取失败，请补回图片后重试。';};image.src=current.url;}
  const position=e=>{const b=canvas.getBoundingClientRect();return {x:clamp((e.clientX-b.left)/b.width*100,0,100),y:clamp((e.clientY-b.top)/b.height*100,0,100)};};
  canvas.addEventListener('pointerdown',e=>{e.preventDefault();start=position(e);canvas.setPointerCapture(e.pointerId);});
  canvas.addEventListener('pointermove',e=>{if(!start)return;const end=position(e);rect=normalizeCropRect({x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width:Math.abs(end.x-start.x),height:Math.abs(end.y-start.y)});draw();});
  const finish=()=>{start=null;};canvas.addEventListener('pointerup',finish);canvas.addEventListener('pointercancel',finish);
  container.querySelector('[data-crop-source]').onchange=e=>{current=available[Number(e.target.value)];load();};
  for(const el of container.querySelectorAll('[data-crop-number]'))el.onchange=()=>{rect=normalizeCropRect({...rect,[el.dataset.cropNumber]:el.value});draw();};
  container.querySelector('[data-crop-reset]').onclick=()=>{rect={x:0,y:0,width:100,height:100};draw();};
  container.querySelector('[data-crop-close]').onclick=()=>{destroyed=true;container.replaceChildren();onClose();};
  container.querySelector('[data-crop-apply]').onclick=async e=>{const button=e.target;button.disabled=true;try{if(!image.naturalWidth)throw Error('请等原图加载完成');const bounds=cropPixelBounds(rect,image.naturalWidth,image.naturalHeight),out=document.createElement('canvas');out.width=bounds.width;out.height=bounds.height;out.getContext('2d').drawImage(image,bounds.x,bounds.y,bounds.width,bounds.height,0,0,bounds.width,bounds.height);await onApply(out.toDataURL('image/png'),{target:container.querySelector('[data-crop-target]').value,sourceId:current.id,rect:{...rect}});container.querySelector('[data-crop-error]').textContent='裁剪已加入待保存内容，可继续裁下一部分。';}catch(error){container.querySelector('[data-crop-error]').textContent=error.message;}finally{button.disabled=false;}};
  load();return {destroy(){destroyed=true;container.replaceChildren();}};
}
