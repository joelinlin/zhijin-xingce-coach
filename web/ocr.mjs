// Browser-side recognition: screenshots stay on this device during OCR.
const SCRIPT='https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js';
let library;
function loadLibrary(){
  if(globalThis.Tesseract)return Promise.resolve(globalThis.Tesseract);
  if(!library)library=new Promise((resolve,reject)=>{
    if(globalThis.navigator?.onLine===false){reject(Error('当前离线，识别组件尚未加载。保留原文件，联网后重新生成清单；也可粘贴文字补题。'));return;}
    const script=document.createElement('script');let timer;
    const fail=()=>{clearTimeout(timer);script.remove();reject(Error('识别组件下载失败或超时。原文件可在批量收题中读取重试，也可使用照片实况文本复制补题。'));};
    script.src=SCRIPT;script.onload=()=>{clearTimeout(timer);globalThis.Tesseract?resolve(globalThis.Tesseract):fail();};script.onerror=fail;
    timer=setTimeout(fail,30000);document.head.append(script);
  }).catch(error=>{library=null;throw error;});
  return library;
}
export async function recognizeScreenshots(files,onProgress=()=>{},signal){
  if(!files.length||files.length>6)throw Error('每批请选择1至6张截图');
  if(files.some(f=>!/^image\/(png|jpeg|webp)$/.test(f.type)||f.size>10*1024*1024))throw Error('支持10MB以内的PNG、JPEG或WebP截图');
  const Tesseract=await loadLibrary();let worker,aborted=false;
  const abort=()=>{aborted=true;worker?.terminate();};signal?.addEventListener('abort',abort,{once:true});
  try{
    if(signal?.aborted)throw Error('已取消识别');
    worker=await Tesseract.createWorker(['chi_sim','eng'],1,{workerPath:'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js',corePath:'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0',logger:m=>onProgress({phase:m.status,progress:m.progress||0})});
    const results=[];
    for(let i=0;i<files.length;i++){if(aborted)throw Error('已取消识别');onProgress({index:i+1,total:files.length,phase:'正在识别截图',progress:0});const {data}=await worker.recognize(files[i],{}, {blocks:true});results.push({name:files[i].name,text:data.text,confidence:data.confidence,blocks:data.blocks||[]});}
    return results;
  }finally{signal?.removeEventListener('abort',abort);if(worker){try{await worker.terminate();}catch{}}}
}
