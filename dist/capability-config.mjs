/**
 * 前端单一来源：能力矩阵 + 离线包构建差异配置。
 *
 * 浏览器侧只依赖 CAPABILITIES / capabilityMatrix / detectMode 三个导出（接口固定，不得改名）。
 * mobile/build.mjs 复用本文件的构建差异数据，从而把「中文文案替换字面量」留在唯一配置点，
 * 构建脚本本身不再持有 44 条 hard-coded 替换对与 3 处一次性 replace()。
 */

/** 两种形态的能力矩阵：离线版关闭推送/同步/登录，保留导出迁移。 */
export const CAPABILITIES = Object.freeze({
  offline: Object.freeze({ push: false, sync: false, login: false, export: true }),
  cloud: Object.freeze({ push: true, sync: true, login: true, export: true }),
});

/** 返回指定模式的能力矩阵；未知模式按云端形态处理。 */
export const capabilityMatrix = mode => ({ mode, capabilities: CAPABILITIES[mode] || CAPABILITIES.cloud });

/** 浏览器侧按 URL 参数 ?offline 判定当前形态（Service Worker 离线降级会注入该参数）。 */
export const detectMode = () => (
  typeof location !== 'undefined' && /offline/i.test(location.search) ? 'offline' : 'cloud'
);

/** 构建侧读取 BUILD_MODE 环境标志；Node 环境外一律按云端形态。 */
export const buildMode = () => (
  typeof process !== 'undefined' && /^offline$/i.test(String(process.env?.BUILD_MODE || '')) ? 'offline' : 'cloud'
);

/**
 * 离线构建的替换数据。gate='vendor' 表示仅替换 CDN 路径；
 * gate='copy' 表示只在「无同步且无登录」的能力组合下替换中文本机化文案。
 */
export const OFFLINE_REPLACEMENTS = Object.freeze([
  { gate: 'vendor', from: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/', to: './vendor/pdf/build/' },
  { gate: 'vendor', from: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/', to: './vendor/pdf/cmaps/' },
  { gate: 'vendor', from: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/standard_fonts/', to: './vendor/pdf/standard_fonts/' },
  { gate: 'vendor', from: 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js', to: './vendor/xlsx.full.min.js' },
  { gate: 'vendor', from: 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/', to: './vendor/tesseract/' },
  { gate: 'vendor', from: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0', to: './vendor/tesseract-core' },
  { gate: 'copy', from: '已与服务器同步', to: '已保存到本设备' },
  { gate: 'copy', from: '正在同步学习数据', to: '正在保存本机学习数据' },
  { gate: 'copy', from: '立即同步', to: '立即保存' },
  { gate: 'copy', from: '跨设备请使用同一账号；未上传的本机修改不会自动出现在另一台设备。', to: '两台设备独立存储；请用完整备份与“文件”或隔空投送转移。' },
  { gate: 'copy', from: 'iPad 与 iPhone 同步', to: '本机数据与设备迁移' },
  { gate: 'copy', from: '登录同一账号后，训练、复盘与计划保存到服务端。两台设备同时编辑时会提示冲突，保留本机备份再选择服务端版本。', to: '不登录、不连接服务器。训练、复盘与计划保存在当前设备；另一台设备不会自动同步。迁移时先导出完整备份，再在目标设备恢复。' },
  { gate: 'copy', from: 'iPad 与 iPhone 云服务同步', to: '本机数据与设备迁移' },
  { gate: 'copy', from: '登录云端账号后，训练、复盘与计划保存在云数据库中；两台设备同时编辑时会提示冲突，先导出本机备份再选择云端版本。', to: '不登录、不连接服务器。训练、复盘与计划保存在当前设备；另一台设备不会自动同步。迁移时先导出完整备份，再在目标设备恢复。' },
  { gate: 'copy', from: '登录云端账号', to: '导入本机备份' },
  { gate: 'copy', from: '未登录，仅在本机暂存', to: '仅在本机保存，可导出完整备份迁移' },
  { gate: 'copy', from: '当前云端账号：', to: '当前数据位置：' },
  { gate: 'copy', from: '退出云端登录', to: '清除云端登录状态' },
  { gate: 'copy', from: '已退出云端，正在连接本机服务', to: '本机数据已保留' },
  { gate: 'copy', from: '未登录云端，仅本机保存', to: '仅在本机保存' },
  { gate: 'copy', from: '云端登录状态未恢复', to: '云端登录状态未恢复（可忽略，离线使用）' },
  { gate: 'copy', from: '登录后学习记录、复盘与旧题资料会保存到这个账号的云空间；未登录时仍可本机暂存。', to: '离线版不连接服务器；如需迁移，先导出完整备份，再在目标设备恢复。' },
  { gate: 'copy', from: '使用 WorkBuddy 登录', to: '导出学习备份' },
  { gate: 'copy', from: '微信登录', to: '恢复学习备份' },
  { gate: 'copy', from: '获取验证码', to: '导出旧复盘原始备份' },
  { gate: 'copy', from: '登录 / 注册', to: '上传本机旧复盘资料' },
  { gate: 'copy', from: '验证码由云服务中心发送；手机号只用于本次登录，不写入学习数据。', to: '离线版无需登录。学习数据只保存在本机，可用完整备份迁移。' },
  { gate: 'copy', from: '已登录，正在同步云端学习数据。', to: '本机数据已保存。' },
  { gate: 'copy', from: 'Safari 中点击“分享”，再选“添加到主屏幕”，可像应用一样打开。网络异常时本机暂存，恢复网络后再同步。', to: '在系统分享窗口选择“存储到文件”或隔空投送。卸载应用会删除本机记录，请定期保存完整备份。' },
  { gate: 'copy', from: '已导出学习数据与当前旧题资料。', to: '正在准备完整备份，请在分享窗口选择“存储到文件”。' },
  { gate: 'copy', from: '首次使用需要联网加载解析组件。', to: '解析组件已随应用内置，可离线使用。' },
  { gate: 'copy', from: '离线首次使用不能保证解析，文字粘贴仍可使用。', to: '复杂图形和扫描件仍需人工核对；识别失败可保留原图补题。' },
  { gate: 'copy', from: '服务端同步 · 本机暂存', to: 'iPad / iPhone 独立版 · 仅本机保存' },
  { gate: 'copy', from: '云服务同步 · 本机暂存', to: 'iPad / iPhone 独立版 · 仅本机保存' },
  { gate: 'copy', from: '正在连接云服务', to: '正在连接本机存储' },
  { gate: 'copy', from: '云服务', to: '本机存储' },
  { gate: 'copy', from: '服务器', to: '本机存储' },
  { gate: 'copy', from: '服务端', to: '本机存储' },
  { gate: 'copy', from: '云端', to: '本机历史' },
  { gate: 'copy', from: '等待同步', to: '等待本机保存' },
  { gate: 'copy', from: '等待上传', to: '等待本机保存' },
  { gate: 'copy', from: '未上传', to: '未保存' },
  { gate: 'copy', from: '上传本机旧复盘资料', to: '保存本机旧复盘资料' },
  { gate: 'copy', from: '联网后随学习记录同步', to: '随学习记录保存在本机' },
]);

/** 原 mobile/build.mjs 的三处一次性补丁，改为由能力开关驱动的数据。 */
export const OFFLINE_PATCHES = Object.freeze([
  { file: 'ocr.mjs', from: 'if(globalThis.navigator?.onLine===false)', to: 'if(false)' },
  { file: 'ocr.mjs', from: 'logger:m=>', to: "langPath:'./vendor/langs',workerBlobURL:false,logger:m=>" },
  { file: 'import-files.mjs', from: 'if (globalThis.navigator?.onLine === false)', to: 'if (false)' },
]);

/** 内容指纹入口：<script type="module" src="./app.<12位hex>.js"></script>。 */
export const ENTRY_SCRIPT_PATTERN = String.raw`<script type="module" src="\./app\.[a-f0-9]{12}\.js"></script>`;
export const DEVICE_SCRIPT_TAG = '<script type="module" src="./device.js"></script>';
export const OFFLINE_LICENSE_FILE = '离线组件说明.txt';
export const OFFLINE_LICENSE_NOTE = '内置 PDF.js 4.10.38（Apache-2.0）、Tesseract.js 6.0.1（Apache-2.0）、tesseract.js-core 6.0.0（Apache-2.0）、语言数据、SheetJS CE 0.20.3（Apache-2.0）。第三方许可证随工程 LICENSES 目录保留。\n';
