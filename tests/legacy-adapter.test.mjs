import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {prepareLegacyImport} from '../dist/legacy-adapter.mjs';
import {parseLegacy} from '../dist/legacy.mjs';

const png='data:image/png;base64,AAAA';
const q=(id='q1',extra={})=>({id,module:'资料分析',point:'基期',stem:'当前值为120，上年值为100，增长率是多少？',options:['10%','20%','30%','40%'],correctAnswer:'B',myAnswer:'A',notes:['先辨认比较期'],status:'复习中',stage:2,createdAt:'2026-10-26',nextReview:'2026-11-01',...extra});
const archive=(questions=[q()],extra={})=>({wrongQuestions:questions,reviewRecords:[],_images:{},...extra});

test('兼容旧字段与选项对象，稳定编号且不改动源备份、不造独立掌握',()=>{
 const raw={questions:[{questionId:12,module:'言语理解与表达',topic:'逻辑填空',question:'应选哪个词？',choices:{A:'甲',B:'乙',C:'丙',D:'丁'},answer:'B',userAnswer:'A',notes:'依据转折',custom:{kept:true}}],reviewRecords:[{questionId:12,correct:true,date:'2026-10-26'}]};
 const before=structuredClone(raw),result=prepareLegacyImport(raw),item=result.archive.wrongQuestions[0];
 assert.deepEqual(raw,before);assert.equal(item.id,'12');assert.equal(item.module,'言语理解');assert.equal(item.point,'逻辑填空');assert.deepEqual(item.options,['甲','乙','丙','丁']);assert.deepEqual(item.notes,['依据转折']);assert.deepEqual(item.custom,{kept:true});assert.equal(item.independent,undefined);assert.equal(result.archive.reviewRecords[0].wqid,'12');assert.equal(result.counts.convertedQuestions,1);assert.equal(result.counts.skippedQuestions,0);assert.deepEqual(prepareLegacyImport(result.archive).archive,result.archive);
 const unidentified=prepareLegacyImport(archive([q(undefined,{id:undefined})]));assert.match(unidentified.archive.wrongQuestions[0].id,/legacy-question-/);assert.equal(prepareLegacyImport(archive([q(undefined,{id:undefined})])).archive.wrongQuestions[0].id,unidentified.archive.wrongQuestions[0].id);
});

test('可选字段损坏只移除字段，有题面但材料或选项待补不删整题',()=>{
 const raw=archive([q('repair',{options:{oops:2},notes:{bad:true},steps:[],sourceUrl:{broken:true},material:''})]);const result=prepareLegacyImport(raw);
 assert.equal(result.counts.keptQuestions,1);assert.equal(result.counts.skippedQuestions,0);assert.equal(result.counts.removedFields,4);assert.equal(result.archive.wrongQuestions[0].contentConfirmed,false);assert.equal(result.archive.wrongQuestions[0].stage,2);assert.equal(result.skipped.find(r=>r.field==='notes').value.bad,true);assert.match(result.report.find(r=>r.status==='warning').reason,/选项/);assert.doesNotThrow(()=>parseLegacy(result.archive));assert.deepEqual(prepareLegacyImport(result.archive).archive,result.archive);
});

test('无题面、重复编号和结构损坏逐条排除，相关孤立日志不进入现应用',()=>{
 const raw=archive([q(),null,{id:'empty',notes:['只有一条旧记录']},q('q1',{stem:'同编号冲突题'}),q('bad',{stem:{oops:1}})],{reviewRecords:[{wqid:'q1',correct:true},{wqid:'empty',correct:false},{wqid:'missing',correct:false},null],rescreenRecords:[{wqid:'bad',correct:false}]});
 const result=prepareLegacyImport(raw);assert.equal(result.counts.inputQuestions,5);assert.equal(result.counts.keptQuestions,1);assert.equal(result.counts.skippedQuestions,4);assert.equal(result.counts.keptLogs,1);assert.equal(result.counts.skippedLogs,4);assert.equal(result.archive.reviewRecords[0].correct,true);assert.equal(result.skipped.filter(r=>!r.field&&r.collection==='wrongQuestions').length,4);
});

test('图形题与已有缺图引用保留，原图笔记与复盘过程不改变',()=>{
 const picture=q('picture',{stem:'',options:['','','',''],stemImageId:'image',materialImageId:'image',optionImageIds:{A:'missing',B:'image'},noteImageIds:{n2:'image'},workbenchReview:{attemptId:'saved',fields:{cause:'规律没验证',nextAction:'逐图验证'}}});
 const raw=archive([picture],{_images:{image:png},reviewRecords:[{wqid:'picture',attemptId:'a',process:{cause:'规律没验证'},preAnswerEvidence:{reason:'逐图核验'}}]});const result=prepareLegacyImport(raw);
 assert.equal(result.counts.keptQuestions,1);assert.equal(result.counts.keptImages,1);assert.equal(result.archive._images.image,png);assert.deepEqual(result.archive.wrongQuestions[0],picture);assert.deepEqual(result.archive.reviewRecords,raw.reviewRecords);assert.equal(result.summary.missingImageReferences.length,1);
});

test('数值题答案可显式转换；选择题未知答案不猜测，非法关卡不确认为掌握',()=>{
 const result=prepareLegacyImport(archive([q('number',{responseType:'number',correctAnswer:20,myAnswer:15}),q('choice',{correctAnswer:2,stage:'3'}),q('bad-stage',{stage:99,status:'已掌握'})]));
 assert.equal(result.archive.wrongQuestions[0].correctAnswer,'20');assert.equal(result.archive.wrongQuestions[1].correctAnswer,undefined);assert.equal(result.archive.wrongQuestions[1].stage,3);assert.equal(result.archive.wrongQuestions[2].stage,0);assert.equal(result.archive.wrongQuestions[2].status,'待复盘');
});

test('个人积累与有效回忆日志保留，无效卡和无关关联排除',()=>{
 const raw=archive([q()],{wordNotes:[{id:3,term:'因地制宜',meaning:'根据具体条件制定办法',category:'因地制宜组',questionIds:['q1','none']},{id:'bad',term:'只有词'}],knowledgeCards:[{id:'k',prompt:'问题',answer:'已核对答案'}],wordNoteReviews:[{cardId:'3',recalled:true},{cardId:'bad',recalled:true}],knowledgeCardReviews:[{cardId:'k',recalled:false}],idioms:[{date:'2026-10-26',kind:'chengyu',text:'原始摘录'}],daily:{'2026-10-26':{review:1},bad:null}});
 const result=prepareLegacyImport(raw);assert.equal(result.archive.wordNotes.length,1);assert.equal(result.archive.wordNotes[0].id,'3');assert.equal(result.archive.wordNotes[0].category,'因地制宜组');assert.deepEqual(result.archive.wordNotes[0].questionIds,['q1']);assert.equal(result.archive.wordNoteReviews.length,1);assert.deepEqual(result.archive.knowledgeCards,raw.knowledgeCards);assert.deepEqual(result.archive.idioms,raw.idioms);assert.deepEqual(result.archive.daily,{'2026-10-26':{review:1}});assert.deepEqual(prepareLegacyImport(result.archive).archive,result.archive);
});

test('完整应用备份可提取原题档案，无题目集合不悄悄变成空备份',()=>{
 assert.equal(prepareLegacyImport({kind:'zhijin-complete',state:{},legacyArchive:archive()}).counts.keptQuestions,1);
 const malformed=prepareLegacyImport(archive([q()],{reviewRecords:'bad'}));assert.equal(malformed.counts.inputLogs,0);assert.equal(malformed.counts.skippedLogs,0);assert.ok(malformed.skipped.some(r=>r.collection==='reviewRecords'));
 assert.equal(prepareLegacyImport(archive([q('placeholder',{stem:'题干待补',options:[]})])).counts.skippedQuestions,1);
 for(const value of [null,{},[],{wrongQuestions:{}},{kind:'zhijin-complete',state:{}}])assert.throws(()=>prepareLegacyImport(value),TypeError);
});

for(const [file,total,logs,images] of [
 [process.env.LEGACY_BACKUP_V413 || '/Users/jens/Documents/行测/行测复盘_自动备份_V4.1.3_2026-11-28.json',13,0,0],
 [process.env.LEGACY_BACKUP_1026 || '/Users/jens/Documents/行测/错题复盘备份_2026-10-26.json',70,68,30],
])test(`真实备份只读适配：${file.split('/').at(-1)}`,{skip:!existsSync(file)},async()=>{
 const bytes=await readFile(file,'utf8'),raw=JSON.parse(bytes),result=prepareLegacyImport(raw);
 assert.equal(result.counts.keptQuestions,total);assert.equal(result.counts.keptLogs,logs);assert.equal(result.counts.keptImages,images);assert.equal(result.counts.skippedQuestions,0);assert.equal(result.counts.removedFields,0);assert.deepEqual(result.archive.wrongQuestions,raw.wrongQuestions);assert.deepEqual(result.archive.reviewRecords,raw.reviewRecords.filter(r=>raw.wrongQuestions.some(q=>q.id===r.wqid)));assert.deepEqual(result.archive._images,raw._images);assert.deepEqual(prepareLegacyImport(result.archive).archive,result.archive);assert.equal(await readFile(file,'utf8'),bytes);
});
