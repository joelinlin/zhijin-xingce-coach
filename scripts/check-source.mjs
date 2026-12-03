#!/usr/bin/env node
// P1-1 门禁补口：把 web/ 手写源码纳入 node --check。
// npm run check 原先只校验 dist/ 与后端，web/**/*.mjs 零覆盖；改坏源码不重建也能蒙混过关。
import { existsSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const web = join(root, 'web');
const sourceDirs = [web, join(web, 'pedagogy'), join(web, 'import-legacy')];

function collect() {
  const files = [];
  for (const directory of sourceDirs) {
    if (!existsSync(directory)) continue;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue;
      files.push(join(directory, entry.name));
    }
  }
  files.push(join(web, 'app.js'), join(web, 'notification-worker.js'));
  return [...new Set(files)].sort();
}

const files = collect();
const failures = [];
for (const filename of files) {
  const result = spawnSync(process.execPath, ['--check', filename], { encoding: 'utf8' });
  if (result.error || result.status !== 0)
    failures.push({ file: relative(root, filename), message: (result.stderr || result.error?.message || 'unknown error').trim() });
}

const groups = {
  'web/*.mjs': files.filter(file => file.startsWith(`${web}/`) && !file.includes('/pedagogy/') && !file.includes('/import-legacy/') && file.endsWith('.mjs')).length,
  'web/pedagogy/*.mjs': files.filter(file => file.includes('/pedagogy/')).length,
  'web/import-legacy/*.mjs': files.filter(file => file.includes('/import-legacy/')).length,
  'web/*.js': files.filter(file => file.endsWith('.js')).length,
};
console.log(`[check-source] ${files.length} files: ${Object.entries(groups).map(([name, count]) => `${name}=${count}`).join(', ')}`);
if (failures.length) {
  for (const failure of failures) console.error(`[check-source] FAIL ${failure.file}\n${failure.message}`);
  console.error(`[check-source] ${failures.length}/${files.length} 个源文件存在语法错误`);
  process.exit(1);
}
console.log(`[check-source] PASS ${files.length}/${files.length}`);
