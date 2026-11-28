import test from 'node:test';import assert from 'node:assert/strict';
import {layoutRows,ocrLayoutItems,planQuestionRegions} from '../dist/question-layout.mjs';
const item=(text,y,x=20,w=200)=>({text,x0:x,y0:y,x1:x+w,y1:y+15});
const page=(items,id='page')=>({id,width:600,height:800,items});
test('single image with multiple questions yields separate bounds and excludes answer lines',()=>{
 const p=page([item('1. 选择合适的图形',50),...Array.from('ABCD',(l,i)=>item(l+'.',180,20+i*140,20)),item('正确答案：B',340),item('2. 另一道图形题',430),...Array.from('ABCD',(l,i)=>item(l+'.',550,20+i*140,20))]);
 const plans=planQuestionRegions([p],[{qno:'1',stem:'选择合适的图形'},{qno:'2',stem:'另一道图形题'}]);
 assert.equal(plans.length,2);assert.equal(plans[0].regions.filter(r=>r.target.startsWith('option')).length,4);
 const whole=plans[0].regions.find(r=>r.target==='whole');assert.ok(whole.rect.y+whole.rect.height<340/8);assert.ok(plans[1].regions[0].rect.y>50);
 const options=plans[0].regions.filter(r=>r.target.startsWith('option'));for(let i=0;i<3;i++)assert.ok(options[i].rect.x+options[i].rect.width<=options[i+1].rect.x+.01);
});
test('cross-page options remain attached to the same question and not the next one',()=>{
 const pages=[page([item('1. 题干跨页',600),item('A. 一',660),item('B. 二',720)],'p1'),page([item('C. 三',50),item('D. 四',120),item('2. 新题',260),item('A. 甲',310)],'p2')];
 const regions=planQuestionRegions(pages,[{qno:'1',stem:'题干跨页'}])[0].regions;
 assert.equal(regions.find(r=>r.target==='optionC').page.id,'p2');assert.ok(regions.find(r=>r.target==='optionD').rect.y+regions.find(r=>r.target==='optionD').rect.height<260/8);
});
test('material is shared only when explicit question range matches',()=>{
 const p=page([item('根据以下资料，回答1-2题',20),item('某市统计表',80),item('1. 第一题',200),item('A. 甲 B. 乙 C. 丙 D. 丁',250),item('2. 第二题',400),item('A. 甲 B. 乙 C. 丙 D. 丁',450),item('3. 独立题',600)]);
 const results=planQuestionRegions([p],[{qno:'1',stem:'第一题'},{qno:'2',stem:'第二题'},{qno:'3',stem:'独立题'}]);
 assert.deepEqual(results[0].regions.find(r=>r.target==='material')?.rect,results[1].regions.find(r=>r.target==='material')?.rect);assert.ok(results[0].regions.some(r=>r.target==='material'));assert.equal(results[2].regions.some(r=>r.target==='material'),false);
});
test('unresolved duplicate numbers are not silently paired',()=>{
 const result=planQuestionRegions([page([item('1. 甲题',40),item('1. 乙题',400)])],[{qno:'1',stem:'无法对齐的题干'}])[0];assert.equal(result.regions.length,0);
});
test('OCR hierarchy is converted to positioned words and ordered rows',()=>{
 const items=ocrLayoutItems([{paragraphs:[{lines:[{words:[{text:'1.',bbox:{x0:10,y0:50,x1:20,y1:65}},{text:'图形题',bbox:{x0:30,y0:50,x1:80,y1:65}}]}]}]}]);assert.equal(items.length,2);assert.equal(layoutRows(items)[0].text,'1. 图形题');
});
test('no layout coordinates means no fabricated crop',()=>{assert.deepEqual(planQuestionRegions([page([])],[{stem:'OCR文字但没有坐标'}])[0].regions,[]);});
