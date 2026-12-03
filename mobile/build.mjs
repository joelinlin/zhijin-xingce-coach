import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {
  capabilityMatrix,
  OFFLINE_REPLACEMENTS,
  OFFLINE_PATCHES,
  ENTRY_SCRIPT_PATTERN,
  DEVICE_SCRIPT_TAG,
  OFFLINE_LICENSE_FILE,
  OFFLINE_LICENSE_NOTE,
} from '../web/capability-config.mjs';

const root=path.dirname(fileURLToPath(import.meta.url)),out=path.join(root,'www');
// This script builds the offline package by default; BUILD_MODE=cloud opts into cloud text.
const mode=/^cloud$/i.test(String(process.env.BUILD_MODE||''))?'cloud':'offline';
const matrix=capabilityMatrix(mode);
const offline=!matrix.capabilities.sync&&!matrix.capabilities.login&&!matrix.capabilities.push;
// Some hosting environments block cp/copyFile but allow plain read-write; use read-write copy.
const copyTree=async(src,dest,filter)=>{
  const stat=await fs.stat(src);
  if(stat.isDirectory()){
    if(filter&&filter(src))return;
    await fs.mkdir(dest,{recursive:true});
    for(const entry of await fs.readdir(src))await copyTree(path.join(src,entry),path.join(dest,entry),filter);
    return;
  }
  if(filter&&filter(src))return;
  await fs.writeFile(dest,await fs.readFile(src));
};
const copyFileRW=async(src,dest)=>{await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,await fs.readFile(src));};
const replacePattern=(text,pattern,replacement)=>{
  const matched=text.match(pattern);
  return matched?text.split(matched[0]).join(replacement):text;
};
await fs.rm(out,{recursive:true,force:true});
await copyTree(path.join(root,'../dist'),out,p=>['server','.openai','demo'].includes(path.basename(p)));
const vendor=path.join(out,'vendor');await fs.mkdir(vendor,{recursive:true});
for(const part of ['build','cmaps','standard_fonts'])await copyTree(path.join(root,'node_modules/pdfjs-dist',part),path.join(vendor,'pdf',part));
await copyTree(path.join(root,'node_modules/tesseract.js/dist'),path.join(vendor,'tesseract'));
await copyTree(path.join(root,'node_modules/tesseract.js-core'),path.join(vendor,'tesseract-core'));
await fs.mkdir(path.join(vendor,'langs'),{recursive:true});
for(const lang of ['chi_sim','eng'])await copyFileRW(path.join(root,'node_modules/@tesseract.js-data',lang,'4.0.0_best_int',lang+'.traineddata.gz'),path.join(vendor,'langs',lang+'.traineddata.gz'));
const cache=path.join(root,'.cache');await fs.mkdir(cache,{recursive:true});
const sheet=path.join(cache,'xlsx.full.min.js');
try{await fs.access(sheet);}catch{const r=await fetch('https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js');if(!r.ok)throw Error('Unable to fetch pinned Excel component: '+r.status);await fs.writeFile(sheet,Buffer.from(await r.arrayBuffer()));}
await copyFileRW(sheet,path.join(vendor,'xlsx.full.min.js'));

// Capability-driven differences: all literals live in web/capability-config.mjs.
const replacements=OFFLINE_REPLACEMENTS.filter(item=>item.gate==='vendor'||offline);
const patches=offline?OFFLINE_PATCHES:[];
for(const name of await fs.readdir(out))if(/\.(mjs|js|html)$/.test(name)){
  const file=path.join(out,name);let text=await fs.readFile(file,'utf8');
  for(const {from,to} of replacements)text=text.split(from).join(to);
  for(const patch of patches)if(name===patch.file)text=text.split(patch.from).join(patch.to);
  if(name==='index.html')text=replacePattern(text,new RegExp(ENTRY_SCRIPT_PATTERN),DEVICE_SCRIPT_TAG);
  await fs.writeFile(file,text,'utf8');
}
await build({entryPoints:[path.join(root,'src/bootstrap.mjs')],outfile:path.join(out,'device.js'),bundle:true,format:'esm',platform:'browser',target:'safari15',external:['./app.js'],legalComments:'eof'});
await fs.cp(path.join(root,'LICENSES'),path.join(out,'LICENSES'),{recursive:true});
await fs.writeFile(path.join(out,OFFLINE_LICENSE_FILE),OFFLINE_LICENSE_NOTE,'utf8');
console.log(`Offline bundle built in ${mode} mode: push=${matrix.capabilities.push} sync=${matrix.capabilities.sync} login=${matrix.capabilities.login} export=${matrix.capabilities.export}. No signed package is produced here.`);
