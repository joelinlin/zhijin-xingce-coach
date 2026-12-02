import test from 'node:test';
import assert from 'node:assert/strict';
import { readStudyFiles } from '../dist/import-files.mjs';
const file=(name,text='',type='text/plain')=>new File([text],name,{type});

test('text files preserve file order and recover from unsupported or oversized files',async()=>{
 const result=await readStudyFiles([file('a.csv','题号,答案\n1,A'),file('bad.exe','x','application/octet-stream'),{name:'large.txt',size:11*1024*1024},file('b.tsv','题号\t答案\n2\tB')]);
 assert.ok(result.text.indexOf('a.csv')<result.text.indexOf('b.tsv'));
 assert.match(result.text,/1,A/);assert.match(result.text,/2\tB/);
 assert.equal(result.warnings.length,2);assert.deepEqual(result.images,[]);
});
test('PDF keeps page provenance, skips empty pages explicitly, and destroys task',async()=>{
 let destroyed=0;
 globalThis.pdfjsLib={GlobalWorkerOptions:{},getDocument:()=>({promise:Promise.resolve({numPages:3,getPage:async n=>({getTextContent:async()=>({items:n===2?[]:[{str:`第${n}页`,transform:[1,0,0,1,0,100],hasEOL:true},{str:'结果',transform:[1,0,0,1,0,90]}]}),cleanup(){}})}),destroy(){destroyed++;}})};
 const result=await readStudyFiles([file('report.pdf','','application/pdf')]);
 assert.match(result.text,/report.pdf · 第1页/);assert.match(result.text,/report.pdf · 第3页/);
 assert.equal(result.warnings.length,1);assert.match(result.warnings[0],/第2页.*截图/);assert.equal(destroyed,1);
});
test('PDF page failure is recoverable and page limit prevents partial silent imports',async()=>{
 globalThis.pdfjsLib={GlobalWorkerOptions:{},getDocument:()=>({promise:Promise.resolve({numPages:51}),destroy(){}})};
 let result=await readStudyFiles([file('long.pdf','','application/pdf'),file('next.txt','保留')]);
 assert.match(result.warnings[0],/50页/);assert.match(result.text,/保留/);assert.doesNotMatch(result.text,/long.pdf/);
 globalThis.pdfjsLib={GlobalWorkerOptions:{},getDocument:()=>({promise:Promise.resolve({numPages:2,getPage:async n=>{if(n===1)throw Error('损坏');return {getTextContent:async()=>({items:[{str:'第二页可用'}]}),cleanup(){}};}}),destroy(){}})};
 result=await readStudyFiles([file('broken-page.pdf','','application/pdf')]);
 assert.match(result.warnings[0],/第1页读取失败/);assert.match(result.text,/第二页可用/);
});
test('workbooks retain every non-empty sheet with its origin',async()=>{
 globalThis.XLSX={read:()=>({SheetNames:['空表','资料','言语'],Sheets:{'空表':'','资料':'题号\t答案\n1\tA','言语':'题号\t答案\n2\tB'}}),utils:{sheet_to_csv:(sheet,opts)=>{assert.equal(opts.FS,'\t');return sheet;}}};
 const result=await readStudyFiles([file('练习.xlsx','','application/octet-stream')]);
 assert.doesNotMatch(result.text,/空表/);assert.match(result.text,/工作表「资料」/);assert.match(result.text,/工作表「言语」/);
 assert.equal(result.warnings.length,0);
});
test('cancel rejects rather than returning partial success',async()=>{
 const controller=new AbortController();controller.abort();
 await assert.rejects(readStudyFiles([file('a.txt','hello')],()=>{},controller.signal),{name:'AbortError'});
 const running=new AbortController();
 globalThis.pdfjsLib={GlobalWorkerOptions:{},getDocument:()=>({promise:new Promise(()=>{}),destroy(){}})};
 const pending=readStudyFiles([file('a.pdf','','application/pdf')],()=>{},running.signal);
 setTimeout(()=>running.abort(),5);
 await assert.rejects(pending,{name:'AbortError'});
});
test('screenshots keep originals, run OCR, cap six, and report outer file progress',async()=>{
 globalThis.FileReader=class{readAsDataURL(){this.result='data:image/png;base64,AA==';queueMicrotask(()=>{this.onload();this.onloadend();});}abort(){this.onabort();this.onloadend();}};
 let recognized=0,terminated=0,created=0;
 globalThis.Tesseract={createWorker:async()=>{created++;return {recognize:async f=>{recognized++;return {data:{text:`识别 ${f.name}`,confidence:95}};},terminate(){terminated++;}}}};
 const progress=[];
 const result=await readStudyFiles(Array.from({length:7},(_,i)=>file(`${i+1}.png`,'x','image/png')),p=>progress.push(p));
 assert.equal(result.images.length,6);assert.equal(recognized,6);assert.equal(created,1);assert.equal(terminated,0);
 assert.match(result.warnings.at(-1),/最多识别6张/);assert.ok(progress.some(p=>p.index===4&&p.total===7));
 assert.ok(result.text.indexOf('1.png')<result.text.indexOf('6.png'));
});
