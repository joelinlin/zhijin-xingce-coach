import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.dirname(here);
const delivery=path.resolve(root,'../交付'),stage=await fs.mkdtemp('/tmp/zhijin-device-package-'),folder=path.join(stage,'知进-苹果独立版');
await fs.mkdir(folder,{recursive:true});await fs.mkdir(delivery,{recursive:true});
const files=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
for(const file of files){if(file.startsWith('.openai/')||file.startsWith('test-results/'))continue;const to=path.join(folder,file);await fs.mkdir(path.dirname(to),{recursive:true});await fs.copyFile(path.join(root,file),to);}
for(const directory of ['ios/App/App/public','www','node_modules/@capacitor/filesystem','node_modules/@capacitor/share'])await fs.cp(path.join(here,directory),path.join(folder,'mobile',directory),{recursive:true});
for(const name of ['capacitor.config.json','config.xml'])await fs.copyFile(path.join(here,'ios/App/App',name),path.join(folder,'mobile/ios/App/App',name));
await fs.copyFile(path.join(here,'README.md'),path.join(folder,'先读我-安装与使用.md'));
await fs.writeFile(path.join(folder,'打开苹果安装工程.command'),'#!/bin/zsh\nset -eu\nTASK_DIR="${0:A:h}"\nexec "$TASK_DIR/mobile/打开苹果安装工程.command"\n');
await fs.chmod(path.join(folder,'打开苹果安装工程.command'),0o755);await fs.chmod(path.join(folder,'mobile/打开苹果安装工程.command'),0o755);
const archive=path.join(delivery,'知进-苹果独立版-4.9.3.zip');
execFileSync('python3',['-c',`import sys, pathlib, zipfile
folder=pathlib.Path(sys.argv[1])
with zipfile.ZipFile(sys.argv[2], 'w', zipfile.ZIP_DEFLATED) as archive:
 for file in sorted(folder.rglob('*')):
  if file.is_file(): archive.write(file, file.relative_to(folder.parent))
`,folder,archive]);
await fs.rm(stage,{recursive:true,force:true});console.log(JSON.stringify({archive,bytes:(await fs.stat(archive)).size,signed:false}));
