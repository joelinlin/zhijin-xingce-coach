import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=path.dirname(fileURLToPath(import.meta.url)),out=path.join(root,'www');
// 部分托管环境拦截 broker 的 cp/copyFile，但允许普通读写；统一用读-写复制实现。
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
await fs.rm(out,{recursive:true,force:true});
await copyTree(path.join(root,'../dist'),out,p=>['server','.openai'].includes(path.basename(p)));
const vendor=path.join(out,'vendor');await fs.mkdir(vendor,{recursive:true});
for(const part of ['build','cmaps','standard_fonts'])await copyTree(path.join(root,'node_modules/pdfjs-dist',part),path.join(vendor,'pdf',part));
await copyTree(path.join(root,'node_modules/tesseract.js/dist'),path.join(vendor,'tesseract'));
await copyTree(path.join(root,'node_modules/tesseract.js-core'),path.join(vendor,'tesseract-core'));
await fs.mkdir(path.join(vendor,'langs'),{recursive:true});
for(const lang of ['chi_sim','eng'])await copyFileRW(path.join(root,'node_modules/@tesseract.js-data',lang,'4.0.0_best_int',lang+'.traineddata.gz'),path.join(vendor,'langs',lang+'.traineddata.gz'));
const cache=path.join(root,'.cache');await fs.mkdir(cache,{recursive:true});
const sheet=path.join(cache,'xlsx.full.min.js');
try{await fs.access(sheet);}catch{const r=await fetch('https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js');if(!r.ok)throw Error('无法取得固定版本Excel组件：'+r.status);await fs.writeFile(sheet,Buffer.from(await r.arrayBuffer()));}
await copyFileRW(sheet,path.join(vendor,'xlsx.full.min.js'));
const replacements=[
 ['https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/','./vendor/pdf/build/'],
 ['https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/','./vendor/pdf/cmaps/'],
 ['https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/standard_fonts/','./vendor/pdf/standard_fonts/'],
 ['https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js','./vendor/xlsx.full.min.js'],
 ['https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/','./vendor/tesseract/'],
 ['https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0','./vendor/tesseract-core'],
 ['已与服务器同步','已保存到本设备'],['正在同步学习数据','正在保存本机学习数据'],['立即同步','立即保存'],['跨设备请使用同一账号；未上传的本机修改不会自动出现在另一台设备。','两台设备独立存储；请用完整备份与“文件”或隔空投送转移。'],
 ['iPad 与 iPhone 同步','本机数据与设备迁移'],['登录同一账号后，训练、复盘与计划保存到服务端。两台设备同时编辑时会提示冲突，保留本机备份再选择服务端版本。','不登录、不连接服务器。训练、复盘与计划保存在当前设备；另一台设备不会自动同步。迁移时先导出完整备份，再在目标设备恢复。'],
 ['iPad 与 iPhone 云服务同步','本机数据与设备迁移'],['登录云端账号后，训练、复盘与计划保存在云数据库中；两台设备同时编辑时会提示冲突，先导出本机备份再选择云端版本。','不登录、不连接服务器。训练、复盘与计划保存在当前设备；另一台设备不会自动同步。迁移时先导出完整备份，再在目标设备恢复。'],['登录云端账号','导入本机备份'],['未登录，仅在本机暂存','仅在本机保存，可导出完整备份迁移'],['当前云端账号：','当前数据位置：'],['退出云端登录','清除云端登录状态'],['已退出云端，正在连接本机服务','本机数据已保留'],['未登录云端，仅本机保存','仅在本机保存'],['云端登录状态未恢复','云端登录状态未恢复（可忽略，离线使用）'],['登录后学习记录、复盘与旧题资料会保存到这个账号的云空间；未登录时仍可本机暂存。','离线版不连接服务器；如需迁移，先导出完整备份，再在目标设备恢复。'],['使用 WorkBuddy 登录','导出学习备份'],['微信登录','恢复学习备份'],['获取验证码','导出旧复盘原始备份'],['登录 / 注册','上传本机旧复盘资料'],['验证码由云服务中心发送；手机号只用于本次登录，不写入学习数据。','离线版无需登录。学习数据只保存在本机，可用完整备份迁移。'],['已登录，正在同步云端学习数据。','本机数据已保存。'],
 ['Safari 中点击“分享”，再选“添加到主屏幕”，可像应用一样打开。网络异常时本机暂存，恢复网络后再同步。','在系统分享窗口选择“存储到文件”或隔空投送。卸载应用会删除本机记录，请定期保存完整备份。'],
 ['已导出学习数据与当前旧题资料。','正在准备完整备份，请在分享窗口选择“存储到文件”。'],
 ['首次使用需要联网加载解析组件。','解析组件已随应用内置，可离线使用。'],['离线首次使用不能保证解析，文字粘贴仍可使用。','复杂图形和扫描件仍需人工核对；识别失败可保留原图补题。'],
 ['服务端同步 · 本机暂存','iPad / iPhone 独立版 · 仅本机保存'],['云服务同步 · 本机暂存','iPad / iPhone 独立版 · 仅本机保存'],['正在连接云服务','正在连接本机存储'],['云服务','本机存储'],
 ['服务器','本机存储'],['服务端','本机存储'],['云端','本机历史'],['等待同步','等待本机保存'],['等待上传','等待本机保存'],['未上传','未保存'],['上传本机旧复盘资料','保存本机旧复盘资料'],['联网后随学习记录同步','随学习记录保存在本机']
];
for(const name of await fs.readdir(out))if(/\.(mjs|js|html)$/.test(name)){
 const file=path.join(out,name);let text=await fs.readFile(file,'utf8');for(const [from,to]of replacements)text=text.split(from).join(to);
 if(name==='ocr.mjs')text=text.replace("if(globalThis.navigator?.onLine===false)","if(false)").replace("logger:m=>", "langPath:'./vendor/langs',workerBlobURL:false,logger:m=>");
 if(name==='import-files.mjs')text=text.replace('if (globalThis.navigator?.onLine === false)','if (false)');
 if(name==='index.html')text=text.replace('src="./app.js"','src="./device.js"');
 await fs.writeFile(file,text);
}
await build({entryPoints:[path.join(root,'src/bootstrap.mjs')],outfile:path.join(out,'device.js'),bundle:true,format:'esm',platform:'browser',target:'safari15',external:['./app.js'],legalComments:'eof'});
await fs.cp(path.join(root,'LICENSES'),path.join(out,'LICENSES'),{recursive:true});
await fs.writeFile(path.join(out,'离线组件说明.txt'),'内置 PDF.js 4.10.38（Apache-2.0）、Tesseract.js 6.0.1（Apache-2.0）、tesseract.js-core 6.0.0（Apache-2.0）、语言数据、SheetJS CE 0.20.3（Apache-2.0）。第三方许可证随工程 LICENSES 目录保留。\n');
console.log('离线页面与 PDF / Excel / 中英文 OCR 已打包。下一步：同步 iOS 工程；本步骤不生成已签名安装包。');
