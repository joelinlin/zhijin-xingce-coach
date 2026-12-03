// 跨环境解析 Playwright 与 Chromium 内核浏览器。
// 原脚本把本机绝对路径写死在其他开发机上无法运行；此解析器按顺序尝试：
// 环境变量 ZHIJIN_PLAYWRIGHT / ZHIJIN_BROWSER → 项目 node_modules → 原缓存路径。
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let chromium;
{
  const candidates = [
    process.env.ZHIJIN_PLAYWRIGHT,
    fileURLToPath(new URL('../node_modules/playwright/index.mjs', import.meta.url)),
    '/Users/jens/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs',
  ].filter(Boolean);
  let mod;
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try { mod = await import(path); break; } catch { /* 尝试下一个候选 */ }
  }
  if (!mod) {
    throw new Error('未找到 playwright。请先执行 `npm i -D playwright`，或设置 ZHIJIN_PLAYWRIGHT 指向 playwright/index.mjs。');
  }
  chromium = mod.chromium;
}

// PATH 兜底：其他开发机可能没有 macOS 绝对路径，但 shell 里能找到 Edge/Chrome/Chromium。
function isExecutable(path) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch { return false; }
}

function findOnPath(name) {
  const names = process.platform === 'win32' ? [name, `${name}.exe`] : [name];
  for (const directory of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
    for (const candidate of names) {
      const full = join(directory, candidate);
      if (isExecutable(full)) return full;
    }
  }
  return null;
}

const PATH_BROWSER_NAMES = [
  'microsoft-edge', 'microsoft-edge-stable',
  'google-chrome', 'google-chrome-stable',
  'chromium', 'chromium-browser',
];

export function browserExecutable() {
  const candidates = [
    process.env.ZHIJIN_BROWSER,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ...PATH_BROWSER_NAMES.map(findOnPath),
  ].filter(Boolean);
  for (const path of candidates) {
    if (isExecutable(path)) return path;
  }
  try {
    const p = chromium.executablePath();
    if (p && existsSync(p)) return p;
  } catch { /* 未下载 playwright 浏览器时忽略 */ }
  throw new Error('未找到可用的 Chromium 内核浏览器。请安装 Chrome/Edge，执行 `npx playwright install chromium`，或设置 ZHIJIN_BROWSER。');
}

export { chromium };
