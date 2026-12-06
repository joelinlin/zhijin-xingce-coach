import test from 'node:test';
import assert from 'node:assert/strict';
import { splitQuestionText, parseQuestionSource, parseQuestionTable, questionFingerprint, sameImportedQuestion, matchImageRepair, setOptionImageReference, repairedImageMap, questionAttachmentSlots, sharedMaterialCandidates, applyMaterialEdit, inspectQuestionTables, mapQuestionTable, readQuestionFiles, reviewFilterDecision, REVIEW_SLOW_SECONDS } from '../dist/question-files.mjs';
import { materialLikely } from '../dist/question-content.mjs';
import { captureRowsFromItems, captureSegmentPage, capturePlanQuestion } from '../dist/import-legacy/capture.mjs';
import { normalizeCropRect, cropPixelBounds } from '../dist/image-crop.mjs';

test('整段粘贴拆分全角与同行选项，将答案解析隔离在题干之外', () => {
  const q = splitQuestionText('下列说法正确的是：\nＡ．甲 B.乙\nC、丙 D：丁\n正确答案：B\n你的答案：C\n解析：不能在重做时展示');
  assert.equal(q.stem,'下列说法正确的是：');
  assert.deepEqual(q.options,['甲','乙','丙','丁']);
  assert.equal(q.correctAnswer,'B'); assert.equal(q.myAnswer,'C');
  assert.match(q.sourceExplanation,/不能在重做时展示/);
  assert.doesNotMatch(q.stem + q.options.join(''),/正确答案|解析/);
});
test('CSV保留带换行及逗号的题干，多工作表表头不被误导入为题目', () => {
  const q = parseQuestionTable('【来源：工作表一】\n题干,模块,A,B,C,D,正确答案\n"第一行,含逗号\n第二行",资料分析,甲,乙,丙,丁,B\n【来源：工作表二】\n题干,模块,A,B,C,D,正确答案\n另一题,判断推理,一,二,三,四,D');
  assert.equal(q.length,2); assert.equal(q[0].stem,'第一行,含逗号\n第二行'); assert.equal(q[1].correctAnswer,'D');
});
test('标准题号文本切成多题，保留未核对答案为空', () => {
  const qs = parseQuestionSource('1. 张三比李四大五岁，请问谁更大？\nA.张三 B.李四 C.同岁 D.不知道\n2. 以下选项中最能削弱上述观点的是？\nA.甲 B.乙 C.丙 D.丁','专项');
  assert.equal(qs.length,2); assert.equal(qs[0].qno,'1'); assert.equal(qs[1].qno,'2'); assert.equal(qs[0].correctAnswer,''); assert.deepEqual(qs[1].options,['甲','乙','丙','丁']);
});
test('长题干不再沿用旧版600字截断；无法定位题号的PDF不塞成一题', () => {
  const long = '阅读材料'.repeat(250);
  const qs = parseQuestionSource(`1. ${long}\nA.甲 B.乙 C.丙 D.丁`,'长题');
  assert.equal(qs[0].stem,long);
  assert.deepEqual(parseQuestionSource('这是多页整份文件但没有题号或选项，不能整个塞进一道题','扫描版',{fromPdf:true}),[]);
});
test('补图只接受同卷同题干的唯一匹配，防止重号图片错挂', () => {
  const q={paper:'卷一',qno:'2',stem:'同一题',options:['甲','乙','丙','丁']};
  assert.equal(matchImageRepair(q,[{...q,id:'match'}]),'match');
  assert.equal(matchImageRepair(q,[{...q,id:'match'},{...q,id:'second'}]),null);
  assert.equal(matchImageRepair(q,[{...q,id:'other',stem:'另一题'}]),null);
  assert.notEqual(questionFingerprint(q),questionFingerprint({...q,options:['乙','甲','丙','丁']}));
});
test('PDF跨页规划拼接选项并在正确答案标记前终止', () => {
  const item=(str,cy,x=30)=>({str,cy,y:-cy,x,w:120,h:12});
  const pages=[
    captureSegmentPage(captureRowsFromItems([item('1. 从所给的四个选项中选择正确图形',100)]),200,2,500),
    captureSegmentPage(captureRowsFromItems([item('A.甲',30),item('B.乙',55),item('C.丙',80),item('D.丁',105),item('正确答案：B',135),item('2.另一题',170)]),200,2,500)
  ];
  const plan=capturePlanQuestion(pages,0,'1',{});
  assert.equal(plan.mode,'stacked');
  assert.ok(plan.blocks.some(b=>b.page===1&&b.role==='options'));
  assert.ok(plan.blocks.filter(b=>b.page===1).every(b=>b.y1<=258),'不得截入答案行');
});
test('选项图保持旧字母、数字或数组键，修改指定选项不挪动其他图片', () => {
  const numeric={0:'a',1:'b',3:'d'};
  assert.deepEqual(setOptionImageReference(numeric,1,'b-new'),{0:'a',1:'b-new',3:'d'});
  assert.deepEqual(numeric,{0:'a',1:'b',3:'d'});
  assert.deepEqual(setOptionImageReference({A:'a',C:'c',custom:'kept'},1,'b'),{A:'a',B:'b',C:'c',custom:'kept'});
  assert.deepEqual(setOptionImageReference(['a','b','c','d'],2,'c-new'),['a','b','c-new','d']);
  assert.deepEqual(setOptionImageReference({B:'b',1:'legacy-b'},1,'both'),{B:'both',1:'both'});
  assert.throws(()=>setOptionImageReference({},4,'x'),/无效/);
});
test('定点补图只恢复当前题引用的缺失ID，保留笔记n3与共享材料原关联', () => {
  const image='data:image/png;base64,AA==';
  const q={id:'q',materialRef:'shared',noteImageIds:{n3:'missing-note'},optionImageIds:{C:'missing-c'},stemImageId:'present'};
  const raw={wrongQuestions:[q],materials:{shared:{imageIds:['missing-material']}},_images:{present:image}};
  assert.deepEqual(repairedImageMap(raw,q,{'missing-note':image,'missing-material':image}),{'missing-note':image,'missing-material':image});
  assert.ok(questionAttachmentSlots(q).some(s=>s.field==='noteImageIds'&&s.key==='n3'&&s.id==='missing-note'));
  assert.throws(()=>repairedImageMap(raw,q,{unrelated:image}),/不属于/);
  assert.throws(()=>repairedImageMap(raw,q,{present:image}),/已经存在/);
  assert.throws(()=>repairedImageMap(raw,q,{'missing-c':'https://example.com/image.png'}),/有效/);
  assert.deepEqual(raw._images,{present:image},'预览补图不得提前修改已存档案');
});
test('共享材料只匹配同卷且有共同材料证据的题目，不按题号相邻猜测', () => {
  const text='2025年某地区产业统计数据显示，各行业的收入、同比增幅及从业人数如下，本表包含完整的共享材料。';
  const base={id:'q1',paper:'卷甲',qno:'1',material:text,materialImageId:'mat'};
  const raw={wrongQuestions:[base,{id:'q2',paper:'卷甲',qno:'2',material:text},{id:'q3',paper:'卷乙',material:text},{id:'q4',paper:'卷甲',qno:'3',material:'另一材料'},{id:'q5',paper:'卷甲',materialImageId:'mat'},{id:'q6',paper:'卷甲',materialRef:'g'},{id:'q7',paper:'卷乙',materialRef:'g'}]};
  assert.deepEqual(sharedMaterialCandidates(raw,base).map(q=>q.id),['q2','q5']);
  assert.deepEqual(sharedMaterialCandidates(raw,{...base,material:'',materialImageId:'',materialRef:'g'}).map(q=>q.id),['q6']);
});
test('确认材料同步仅更新勾选题，原笔记、选项图和复盘关卡不变', () => {
  const text='原共享材料'.repeat(12);
  const base={id:'q1',paper:'卷甲',qno:'1',stem:'原题',options:['甲','乙','丙','丁'],material:text,materialSuspect:true,notes:['旧笔记'],stage:2,correctAnswer:'B'};
  const peer={...base,id:'q2',qno:'2',notes:['另一题笔记'],noteImageIds:{n3:'missing-note'},optionImageIds:{B:'option-b'},stage:1,contentConfirmed:true};
  const raw={wrongQuestions:[base,peer,{...base,id:'q3',qno:'3'}],reviewRecords:[],_images:{}};
  const next=applyMaterialEdit(raw,'q1',{material:'已核对的新材料',materialSuspect:false,materialMismatch:false,materialRequired:true},['q2']);
  assert.equal(next.wrongQuestions[1].material,'已核对的新材料');
  assert.equal(next.wrongQuestions[1].materialSuspect,false);
  assert.equal(next.wrongQuestions[1].contentConfirmed,false,'共享材料改变后需分别核对各题题面');
  assert.deepEqual(next.wrongQuestions[1].notes,peer.notes);assert.deepEqual(next.wrongQuestions[1].noteImageIds,peer.noteImageIds);assert.deepEqual(next.wrongQuestions[1].optionImageIds,peer.optionImageIds);assert.equal(next.wrongQuestions[1].stage,1);
  assert.equal(next.wrongQuestions[2].material,text);assert.equal(raw.wrongQuestions[0].material,text);
  assert.throws(()=>applyMaterialEdit(raw,'q1',{material:'不得保存'},['outside']),/范围已变化/);
});
test('共享材料批量同步只克隆一次归档，关联题数增加不再线性放大', () => {
  const text='共享材料'.repeat(30);
  const bigImage='data:image/png;base64,'+'A'.repeat(20000);
  const base={id:'q0',paper:'卷甲',qno:'1',stem:'原题',options:['甲','乙','丙','丁'],material:text,materialRef:'g',materialSuspect:true};
  const peers=Array.from({length:20},(_,i)=>({...base,id:`q${i+1}`,qno:String(i+2),notes:[`笔记${i}`]}));
  const raw={wrongQuestions:[base,...peers],reviewRecords:[],_images:Object.fromEntries(Array.from({length:20},(_,i)=>[`img-${i}`,bigImage]))};
  const originalClone=globalThis.structuredClone;
  let clones=0;
  globalThis.structuredClone=(value,...args)=>{if(value===raw)clones++;return originalClone(value,...args);};
  let next;
  try{next=applyMaterialEdit(raw,'q0',{material:'核对后的新材料',materialSuspect:false},peers.map(q=>q.id));}finally{globalThis.structuredClone=originalClone;}
  assert.equal(clones,1,`20 道关联题应只克隆整档 1 次，实际 ${clones}`);
  assert.ok(next.wrongQuestions.every(q=>q.material==='核对后的新材料'&&q.materialSuspect===false));
  assert.equal(next.wrongQuestions[1].notes[0],'笔记0');
  assert.equal(raw.wrongQuestions[0].material,text);
});
test('手动裁剪支持反向边界输入与边角小图，输出像素区域不越界', () => {
  assert.deepEqual(normalizeCropRect({x:-5,y:105,width:200,height:0}),{x:0,y:99,width:100,height:1});
  assert.deepEqual(cropPixelBounds({x:25,y:10,width:50,height:60},1200,800),{x:300,y:80,width:600,height:480});
  for(const dimensions of [[1,1],[23,19],[1200,1800]]){
    const [w,h]=dimensions,b=cropPixelBounds({x:99.9,y:99.9,width:100,height:100},w,h);
    assert.ok(b.x>=0&&b.y>=0&&b.width>=1&&b.height>=1&&b.x+b.width<=w&&b.y+b.height<=h);
  }
});
test('Excel多工作表独立映射自定义字段，忽略未知列并保留跨行单元格', () => {
  const tables=inspectQuestionTables('【来源：练习.xlsx · 工作表「一」】\n问题原文\t材料\t候选甲\t候选乙\t正确答案\t额外列\n"题干第一行\n题干第二行"\t完整材料\t甲\t乙\tB\t忽略\n\n【来源：练习.xlsx · 工作表「二」】\n题干\tA\tB\tC\tD\n第二题\t一\t二\t三\t四');
  assert.equal(tables.length,2);assert.equal(tables[0].rows.length,1);assert.deepEqual(tables[0].mapping,['','material','','','correctAnswer','']);
  const mapped=mapQuestionTable(tables[0],['stem','material','optionA','optionB','correctAnswer',''],'我的来源');
  assert.equal(mapped[0].stem,'题干第一行\n题干第二行');assert.deepEqual(mapped[0].options,['甲','乙','','']);assert.equal(mapped[0].paper,'我的来源');assert.equal(mapped[0].correctAnswer,'B');
  assert.equal(mapQuestionTable(tables[1],tables[1].mapping)[0].stem,'第二题');
  assert.throws(()=>mapQuestionTable(tables[0],['stem','stem','','','','']),/只能对应一列/);
  assert.throws(()=>mapQuestionTable(tables[0],tables[0].mapping),/映射为题干/);
});
test('CSV文件先进入字段映射，未确认前不生成错误题干或保存档案',async()=>{
  const file={name:'custom.csv',type:'text/csv',size:70,text:async()=> '自定义题文,甲选项,答案\n"第一行,含逗号",A,B'};
  const result=await readQuestionFiles([file]);
  assert.equal(result.candidates.length,0);assert.equal(result.tables.length,1);assert.equal(result.tables[0].rows[0][0],'第一行,含逗号');assert.match(result.source,/自定义题文/);
});


test('图形题不能只因题干相同就去重；图片相同才确认重复',()=>{
 const first={paper:'同一来源',qno:'',stem:'选择符合规律的图形',options:['','','',''],optionImageIds:{A:'old'}},second={...first,optionImageIds:{A:'new'}};
 assert.equal(sameImportedQuestion(first,second,{old:'图形甲'},{new:'图形乙'}),false);
 assert.equal(sameImportedQuestion(first,second,{old:'图形甲'},{new:'图形甲'}),true);
 assert.equal(sameImportedQuestion(first,second,{},{}),false);
 assert.equal(sameImportedQuestion({...first,optionImageIds:{0:'old'}},second,{old:'图形甲'},{new:'图形甲'}),true);
 assert.equal(sameImportedQuestion({...first,optionImageIds:{}},{...second,optionImageIds:{}}),true);
});

test('导入复盘过滤：保留错题、未作答与非选择题，过滤答对且耗时低于90秒的题',()=>{
  assert.equal(REVIEW_SLOW_SECONDS,90);
  assert.equal(reviewFilterDecision({correctAnswer:'A',myAnswer:'B',seconds:10}),'keep');
  assert.equal(reviewFilterDecision({correctAnswer:'A',myAnswer:'',seconds:10}),'keep');
  assert.equal(reviewFilterDecision({correctAnswer:'20',myAnswer:'20',seconds:10}),'keep');
  assert.equal(reviewFilterDecision({correctAnswer:'A',myAnswer:'a',seconds:0}),'filter');
  assert.equal(reviewFilterDecision({correctAnswer:'A',myAnswer:'A',seconds:89}),'filter');
  assert.equal(reviewFilterDecision({correctAnswer:'A',myAnswer:'A',seconds:90}),'keep');
  assert.equal(reviewFilterDecision({correctAnswer:'A',myAnswer:'A',seconds:120}),'keep');
});

test('用时解析：表格“用时”列按秒入库，文本“用时1分30秒”合并为90秒',()=>{
  const rows=parseQuestionTable('题干,正确答案,我的答案,用时\n第一题选A。,A,B,60\n');
  assert.equal(rows[0].seconds,60);
  assert.equal(splitQuestionText('题干内容\nA 甲\nB 乙\n正确答案：B\n用时：1分30秒').seconds,90);
  assert.equal(splitQuestionText('题干\n正确答案：A\n耗时45秒').seconds,45);
  assert.equal(splitQuestionText('题干\n正确答案：A\n用时1.5分').seconds,90);
  assert.equal(splitQuestionText('题干\n正确答案：A').seconds,0);
});

test('materialLikely 程序预判是否需要补充材料',()=>{
  assert.equal(materialLikely('资料分析','任意的题干'),true);
  assert.equal(materialLikely('言语理解','根据以下材料，回答第 5 题。'),true);
  assert.equal(materialLikely('言语理解','材料中提到的发展速度是'),true);
  assert.equal(materialLikely('言语理解','评价工作时，要以事实为依据。'),false);
  assert.equal(materialLikely('','根据上述图表，增长最快的是'),true);
});

test('同页材料起点越过上一题正确答案，不将答案拼入下一题材料',()=>{
 const item=(str,cy)=>({str,cy,y:-cy,x:30,w:160,h:12});
 const pages=[captureSegmentPage(captureRowsFromItems([item('95. 上一道题',100),item('A.甲 B.乙 C.丙 D.丁',135),item('正确答案：B 你的答案：C',165),item('以下材料说明2020年各行业情况',220),item('总收入120亿元，同比增长20%',250),item('96. 根据材料计算比重',340),item('A.甲 B.乙 C.丙 D.丁',380),item('正确答案：A',420)]),500,2,500)];
 const plan=capturePlanQuestion(pages,0,'96',{withMaterial:true});const material=plan.blocks.filter(b=>b.role==='material'||b.role==='full');assert.ok(material.length);assert.ok(material.every(b=>b.y0>342));assert.ok(material.some(b=>b.y0<428),'保留真实材料首行');
});
