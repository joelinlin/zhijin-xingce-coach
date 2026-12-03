#!/usr/bin/env node
// P3-1 五类文档对账。差异非 0 时退出码非 0，供 CI / 本地 npm run check 复用。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = relative => readFileSync(join(root, relative), 'utf8');
const results = [];
const notes = [];
const record = (name, ok, detail) => results.push({ name, ok: Boolean(ok), detail });

const rootPkg = JSON.parse(read('package.json'));
const mobilePkg = JSON.parse(read('mobile/package.json'));
const indexHtml = read('web/index.html');
const readme = read('README.md');
const apiSource = read('backend/api.mjs');
const runtimeSource = read('cloud-runtime.mjs');
const appSource = read('web/app.js');
// 源码里路由正则写成 api\/history，文档里写成 api/history，两种都要认。
const hasHistoryRoute = source => /api\\?\/history/.test(source);

// 1. 版本号：package.json 是唯一来源，mobile 包与页面占位符不得再写死版本。
const versionOk = rootPkg.version === mobilePkg.version
  && indexHtml.includes('__APP_VERSION__')
  && !indexHtml.includes(rootPkg.version);
record('版本号单一来源', versionOk,
  `package.json=${rootPkg.version}, mobile/package.json=${mobilePkg.version}, web/index.html 占位符=${indexHtml.includes('__APP_VERSION__')}`);
const distIndex = join(root, 'dist/index.html');
if (existsSync(distIndex)) {
  const built = readFileSync(distIndex, 'utf8');
  if (built.includes('__APP_VERSION__')) notes.push('dist/index.html 仍为 __APP_VERSION__ 占位符：待 scripts/build.mjs 注入版本号');
  else if (!built.includes(rootPkg.version)) record('构建产物版本号', false, `dist/index.html 版本号与 ${rootPkg.version} 不一致`);
}

// 2. API 清单：README 与两端实现都要覆盖 /api/history/*。
record('API 清单含 /api/history/*',
  readme.includes('/api/history/') && hasHistoryRoute(apiSource) && hasHistoryRoute(runtimeSource),
  `README=${readme.includes('/api/history/')}, backend=${hasHistoryRoute(apiSource)}, cloud-runtime=${hasHistoryRoute(runtimeSource)}`);

// 3. 历史版本 UI：README 口径与实际界面入口一致。
record('历史版本 UI 存在',
  readme.includes('已提供历史版本管理界面')
  && !readme.includes('未提供历史版本管理界面')
  && appSource.includes('openHistoryRecovery')
  && appSource.includes('data-recovery-version'),
  `README 已修正=${readme.includes('已提供历史版本管理界面')}, app.js 入口=${appSource.includes('openHistoryRecovery')}`);

// 4. 离线能力：表述保持中性，具体边界以应用内能力矩阵为准。
record('离线能力口径',
  readme.includes('离线安装形态') && readme.includes('能力矩阵') && !readme.includes('这不是离线安装包'),
  '在线/离线两种形态分开表述，能力边界以应用内能力矩阵为准');

// 5. 动态推题未恢复：本轮只交付边界说明，README 不得宣称已实现。
record('动态推题未恢复', readme.includes('动态推题未恢复'), 'README:55 保留未恢复口径');

for (const note of notes) console.log(`[audit-docs] NOTE ${note}`);
for (const item of results) console.log(`[audit-docs] ${item.ok ? 'PASS' : 'FAIL'} ${item.name} — ${item.detail}`);
const failed = results.filter(item => !item.ok).length;
console.log(`[audit-docs] ${results.length - failed}/${results.length} 类对账通过，差异 ${failed}`);
if (failed) process.exit(1);
