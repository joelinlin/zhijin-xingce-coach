# 知进 · 行测督学 S1–S5 系统实现设计与任务分解（DESIGN）

| 项 | 内容 |
|---|---|
| 语言 | 中文 |
| 架构师 | 高见远（Gao） |
| 输入 | `output/iteration-s1-s5/PRD.md`（已定稿）+ `output/app-compare/知进行测产品优化迭代文档.md`（唯一权威，836 行 v2.0）+ 主理人 12 条裁决 |
| 目标 | 在不超出 29 项范围的前提下，产出可批量实现的设计与**按文件集不冲突分组的有序任务** |
| 核查方式 | 全部行号/函数签名均在源码逐行核对；标注 `(源码核实)` 者为本次实际打开确认，未标注者来自 PRD/文档 |

---

## 1. 实现方案与框架选型

### 1.1 核心技术难点

| 难点 | 本质 | 设计对策 |
|---|---|---|
| 部署即错（N-1） | `cloud-runtime.mjs:10-11` 读写 `study_snapshots`/`study_history`，而 `db/schema.ts` + `drizzle/*.sql` 只建 `sync_heads`/`state_chunks`/`sync_history`(源码核实)，迁移“假成功” | 以 `cloud-runtime.mjs` 常量为唯一事实来源，补 `study_*` 两表定义 + 新迁移脚本；保留旧三表不动 |
| 成本单调增长（N-2） | `backend/cloud-store.mjs:45` 每次写新 uuid 快照；唯一 `bucket.delete` 在 `:76` 的失败回滚分支(源码核实)，正常路径无 GC | 在成功路径 `db.batch` 后追加**异步、失败不阻塞**的 GC，复用 `HISTORY_LIMIT=20`(`cloud-runtime.mjs:12`) 作为保留窗口；P3-3 删除能力同批 |
| 门禁失灵（P1-1） | `package.json:9` 的 `check` 44 条中 37 条查 `dist/`、7 条查后端，`web/**/*.mjs` 零覆盖(源码核实) | 新增 `scripts/check-source.mjs`，把 `web/` 52 个 `.mjs`（37 顶层 + 12 pedagogy + 3 import-legacy，源码核实）+ `app.js` + `notification-worker.js` 共 54 个纳入 `node --check` |
| 静默泄题（N-3） | `answerLine`(`question-layout.mjs:4`) 仅 7 词且 `解析` 强制冒号；`:33` 兜底取 `page.height`；`:108` 的 `regionReviewRequired` 被 `if(grouped.size)` 守着(源码核实) | 对齐旧版 `lib-capture.js:328-345/594-625` 的 12 词 + 冒号可选 + 收紧判据 + 页脚兜底；优先级严格照抄**答案行 > 下一题号 > 页脚**；S1/S2/S3 三态显式化 |
| 单一来源（P0-2/P0-5/N-8/P3-2） | 三份字节一致演示副本(`demo-ui`/`web/demo`/`dist/demo` 各 5 文件，源码核实)；`mobile/build.mjs:31-45` 44 条 `replacements` + 3 处 `.replace()`(源码核实)；`mobile/www` 与 iOS public git 追踪均 0 文件(源码核实) | 构建期配置 + 能力开关替代字符串替换；两目录纳入可校验清单；一条构建守卫同时管演示常量、演示副本、关键文件哈希漂移 |
| 大件与体积（P0-1/P0-4/P2-1） | `scripts/build.mjs:10-18` 把全部 `dist/` 资源 base64 内嵌进 Worker(源码核实)，`:51` 固定 `no-cache`；`web/app.js:82` 的 `save()` 每次全量序列化，共 17 处调用(源码核实) | 拆包 + 内容指纹 + `immutable`；`save()` 加 250ms 防抖；Worker 资源外置必须在 P0-1 内容指纹之后 |

### 1.2 技术栈选择（沿用现有，不引入新框架）

沿用 **Node.js ESM + esbuild(`scripts/build.mjs`) + 原生 `node --test` + D1/R2(`CloudStore`) + drizzle-kit + Capacitor 离线包 + `tests/browser-runtime.mjs` 解析 Playwright**。

**不引入 Vite / ESLint / Prettier / TypeScript / React 的理由：**
1. 29 项中除 P1-1 外没有一项要求换构建系统；引入新构建链会破坏 `npm test` 284/280/4/0 基线与 76 个测试脚本的 import 路径。
2. P1-1 验收口径只要求“54 个手写源文件纳入 `node --check`”和“绝对路径命中 0”，并未要求真正引入 ESLint/TS；文档 §4 把 ESLint/Prettier/JSDoc 列为“随后引入”，属本轮 29 项之外，本轮只做“当天可改”的补口。
3. N-3/P1-4/P2-4/N-6 的改动全部落在纯函数层（`web/*.mjs`），现有 `node:test` 足以单测，无需新测试框架。
4. 12 条裁决中 Q6 明确“用构建期配置 + 能力开关替代字符串替换”，不需要新框架。

**架构模式**：纯函数内核（`web/*.mjs` 的 layout / repetition / engine / filters）+ 薄适配层（`backend/*`、`cloud-runtime.mjs`、`scripts/build.mjs`）+ 单一源产物（`web/` 为唯一源，构建生成 `dist/`、`mobile/www/`、`iOS public`）。

---

## 2. 文件清单（按 S1–S5 分组，精确到你核查过的函数/行号）

> 图例：**改** = 修改现有文件；**新增** = 新建；**迁** = 移动；**删** = 删除；**(源码核实)** = 本次实际打开确认。

### S1 基线修复（止损与激活）

| 文件（相对 `xingce-coach/`，旧版另注） | 动作 | 改动摘要（函数/行号） |
|---|---|---|
| `db/schema.ts` | 改 | 保留 `syncHeads`/`stateChunks`/`syncHistory` 三表(源码核实 :3/:10/:17)，**新增** `studySnapshots`(`study_snapshots`)、`studyHistory`(`study_history`) 两表定义，字段对齐 `cloud-runtime.mjs:125-138` 使用的 `kind/revision/payload/owner_name/captured_at` |
| `drizzle/0002_study_tables.sql` | 新增 | 空库建 `study_snapshots`、`study_history`；与 `0000_condemned_toro.sql`、`0001_mature_darkhawk.sql`(源码核实) 并列，使迁移覆盖表名集合与 `cloud-runtime.mjs:10-11` 差集 = 0 |
| `cloud-runtime.mjs` | 改 | `SNAPSHOT_TABLE`/`HISTORY_TABLE`/`HISTORY_LIMIT`(源码核实 :10/:12) 提为共享导出常量供 GC 复用；`writeSnapshot`/`pruneHistory`(:153/:142) 逻辑保持不变 |
| `backend/cloud-store.mjs` | 改 | `put()`(源码核实 :42-81) 成功提交后追加 `gcSnapshots()`：按 `sync_heads` + `sync_history` 引用集合保留最近 20 份快照，删除孤儿 `state_chunks` 行与 R2 对象；`finally` 分支的回滚删除(:76-77)保持不动 |
| `backend/api.mjs` | 改 | 容量表注释与 `readJson` 限额(源码核实 :56，`state=4MB`/`legacy=40MB`) 作为单一来源被 `docs/容量对照表.md` 引用；本文件仅补注释锚点 |
| `tests/backend.test.mjs` | 改 | 复用 `cloud(t)` helper(源码核实 :117-128，内存 `DatabaseSync` + `bucket.delete` mock)，新增：空库迁移后两表存在的断言；50 次 `put` 后 `state_chunks` 行数/R2 键数不线性增长；窗口改 2 后旧快照被回收；删除一版后 `sync_history` 行数 −1 |
| `package.json` | 改 | `scripts.check`(源码核实 :9) 追加 `node scripts/check-source.mjs`；`version` 与 P3-1 对齐为单一来源 |
| `scripts/check-source.mjs` | 新增 | 遍历 `web/**/*.mjs` 52 + `web/app.js` + `web/notification-worker.js` 共 54 个做 `node --check`；任一语法错误退出码非 0 |
| `scripts/audit-docs.mjs` | 新增 | P3-1 五类对账（版本号 / API 清单含 `/api/history/*` / 历史版本 UI / 离线能力 / 动态推题未恢复）；README:91 修正后差异 = 0 |
| `tests/browser-runtime.mjs` | 改 | 已提供 `browserExecutable()`(源码核实)，补 PATH 探测兜底；本机实测仅 `/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge` 可执行，Chrome/Playwright chromium 均不存在 |
| `tests/*-browser.mjs`（39 个，源码核实 `executablePath` 命中 39 处） | 改 | 把 `executablePath` 字面量统一改为 `import { browserExecutable } from './browser-runtime.mjs'`，绝对路径命中归 0；launch 参数保持行为不变 |
| `web/app.js` | 改 | P0-4：`save()`(源码核实 :82) 加 250ms 防抖 + 模块分片键；P3-3：`web/app.js:700-735` 历史恢复界面增量补时间线/逐版差异/删除（既有“先下载副本 + 勾选确认 + 未上传拒绝恢复”三行为不回归，源码核实 :717-729） |
| `README.md` | 改 | P3-1：`:91`「未提供历史版本管理界面」改为已提供；`:93` 补 `/api/history/*`；`:55` 动态推题未恢复保持一致；`:90` 离线口径按 P2-5 矩阵对齐 |
| `mobile/package.json` | 改 | 版本号 4.9.3(源码核实 :3) 统一到单一来源 4.9.4 |
| `web/index.html` | 改 | `:37` 页脚版本 4.9.4(源码核实) 改由构建注入 |
| `docs/容量对照表.md` | 新增 | P0-4 单一对照表：localStorage ≈5MB / D1 state 4MB(`backend/api.mjs:56`) / R2 legacy 40MB / 分片 ≤200000 字符(<800KB UTF-8，`backend/cloud-store.mjs:49-55`) |
| `.env`（gitignore） | 新增 | N-9：本地生成 VAPID 密钥对写入；`.gitignore` 已含 `.env*`(源码核实)，私钥绝不入库；配 `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT`/`PUSH_SCHEDULER_ENABLED=true` |
| `/Users/admin/WorkBuddy/xingceOld/recovered-app/assets/app.js` | 改 | N-4：`esc`(源码核实 :19-20) 正则补 `'` → `/[&<>"']/g`；`:5022`/`:5033` 三处 inline `onclick` 改事件委托 + `dataset`；导入侧 `:6653`/`:6656`/`:6722`/`:6723` 对 point/cause 做长度与字符白名单 |
| `/Users/admin/WorkBuddy/xingceOld/recovered-app/产品介绍文档.md` | 改 | N-5：`:23`/`:116`「艾宾浩斯式复习调度」→「3 天 / 7 天两段式」；`:49`「画布裁切」→「题目图裁切」；逐条核对表四列归档；grep 五类失真词命中 0 |

> **S1 旧版文档核查备注（重要，落地必读）**：本次实际 grep，旧版《产品介绍文档.md》中**未出现**字面量「4 级」「部分掌握」「基本掌握」「前 60 页」（源码核实），出现的是 `:23`「掌握程度分级」、`:23`/`:116`「艾宾浩斯」、`:49`「画布裁切」、`:93`「3 天后关2 / 7 天后关3」。按主理人 Q5 裁决，旧版实现确为 3 态（关1/关2/关3，源码核实文档 :41/:93），因此工程师只需：① 修上述 3 处实际存在的失真；② 对 `:23`「掌握程度分级」补一句“以三关重做验证为准，非四级制”以消除歧义；③ 对 PRD 列出的 5 个 grep 模式全部跑一遍确保命中 0（不存在即天然满足）。**不要为了凑“删除4级”去编造不存在的原文。**

### S2 性能与存储重构

| 文件 | 动作 | 改动摘要（函数/行号） |
|---|---|---|
| `scripts/build.mjs` | 改 | P0-1：命名加内容指纹；HTML `no-cache`、带指纹资源 `immutable`（当前 `:51` 固定 `no-cache`，源码核实）；拆包使 `cloud-bundle.js`(261KB)/`reference-content.mjs`(525KB) 动态化；P2-1：`collect()`(:10-18) 与 `ASSETS`(:36) 改为资源外置清单，Worker 产物 ≤100KB、base64 内嵌 0 |
| `web/app.js` | 改 | P0-1：两件大件改 `import()` 动态加载（未登录不请求 `cloud-bundle.js`、未开方法库不请求 `reference-content.mjs`）；P0-3：图片走 Blob 引用（`_images` 不再进 `save()` 的单键 state，源码核实 :82 现状）；P0-4：`save()` 防抖与分片（与 S1 同一次编辑收口） |
| `web/index.html` | 改 | 入口改动态 import 引用，配合内容指纹文件名；版本号由构建注入 |
| `web/notification-worker.js` | 改 | P2-1/P2-2：缓存策略区分应用壳（`no-cache`）与带指纹资源（`immutable`）；断网降级本机模式 |
| `server.mjs` | 改 | `:38` 静态响应 `Cache-Control: no-cache`(源码核实) 改为按文件是否带指纹返回 `immutable`；`:17` 本地 60s 推送定时器保持 |
| `cloud-runtime.mjs` | 改 | P0-3 后端复用 S1 的 GC 导出常量，不重复实现 GC |
| `docs/容量对照表.md` | 改 | 与 S1 同一份文件补“图片外置后 state JSON 体积”口径 |

### S3 单一来源与可交付

| 文件 | 动作 | 改动摘要（函数/行号） |
|---|---|---|
| `mobile/build.mjs` | 改 | P0-2/P2-5：`replacements`(源码核实 :31-45，44 条) 与 3 处 `.replace()`(:49-51) 改为读取 `web/capability-config.mjs` 的构建期环境标志 + 能力开关；中文文案替换字面量归 0 |
| `web/capability-config.mjs` | 新增 | 模式标识（offline/cloud）+ 4 类能力矩阵（推送/同步/登录/导出）单一定义；P2-5 与 N-7 共用 |
| `web/features.mjs` | 改 | P2-5：应用内渲染模式标识与能力矩阵；N-7：`libraryToolbar()`(源码核实 :99，9 按钮) 单行 ≤5，`:106` 筛选条去重；事件委托模式(源码核实 :61-88)保持 |
| `web/app.js` | 改 | P2-5：模式标识注入；P0-5：`:93-95` 硬编码成绩(源码核实) 改为按 `state.records`/目标动态生成 |
| `scripts/build.mjs` | 改 | 构建守卫：① 检测 `web/app.js:93-95` 任一原文常量即失败；② 扫描 `dist/` 无 `demo/`；③ 关键文件哈希一致性（web vs mobile/www vs iOS public），漂移即失败 |
| `scripts/verify-source.mjs` | 新增 | 独立可跑的哈希校验器，供构建守卫与 CI 复用；产出可校验清单（含 `mobile/www`、`iOS public`） |
| `demo-ui/`(5 文件)、`web/demo/`(5)、`dist/demo/`(5) | 迁 | 三份字节一致副本(源码核实) 归并到单一演示目录（保留 1 份源），生产构建不产出 `dist/demo/` |
| `web/demo/data.js` | 迁 | 与生产数据目录分离 |
| `.gitignore` | 改 | 将 `mobile/www`、`mobile/ios/App/App/public` 的可校验清单纳入版本管理（至少产出清单入 git） |

### S4 功能补齐与题图质量（N-3 排首位）

| 文件 | 动作 | 改动摘要（函数/行号） |
|---|---|---|
| `web/question-layout.mjs` | 改 | N-3 识别层：`answerLine`(源码核实 :4) 对齐旧版 12 词 + 保留新版独有「我的答案」共 13 词、冒号可选、收紧判据（标记后为空或仅单个 `[A-D]`）；边界层：新增 `footerLine`（对齐旧版 `captureIsFooterRow`），`:33` 兜底改页脚行 y0 − 余量；降级层：`:22`/`:28` 返回带 `degrade='S3'`、`regionReviewRequired=true`、`contentConfirmed=false`；**优先级严格为答案行 > 下一题号 > 页脚**（照抄旧版 `lib-capture.js:623`），**不搬 35% 安全带常数**；`:108` 的 `if(grouped.size)` 放宽使兜底也落标记 |
| `web/question-capture.mjs` | 改 | 截图侧：复用 `layoutRows`+`qnumber`(源码核实 :9/:3) 实现整页多题自动切题（移植旧版 `app.js:6172`/`:6196` 启发式）；`:52`/`:242` 两处勾选框降级为二次确认；上传后对图片复用 `answerLine` 做代码层检测，检出答案区强制 `imageAnswerSafe=false` 并走人工核对（`:88`/`:98`/`:104`/`:143` 的置 false 行为保留） |
| `web/question-files.mjs` | 改 | `:254` PDF 路径补 `contentConfirmed=false`（当前只设 `imageAnswerSafe`，源码核实）；`:251` 兜底 candidate 已有 `contentConfirmed:false` 保持一致 |
| `web/question-content.mjs` | 改 | `:47` `requiresConfirmation` 增加 `regionReviewRequired===true` 触发，使兜底样张必须人工确认 |
| `tests/question-layout.test.mjs` | 改 | `:2` import `../dist/question-layout.mjs`（源码核实）——**改完 web/ 必须先 `npm run build` 再 `npm test`**；补 8 条断言：2 候选切题、S3 兜底标记、`imageAnswerSafe=false`、`详解：…` 截断、`"答案是 B"` 0 误判、本页末题+跨页中间页页脚 bottom、同页答案行优先 |
| `tests/question-*.test.mjs`（新增/改） | 新增/改 | 自动切题命中率 ≥90% 样张集、S1/S2/S3 三态覆盖 100%、上传截图答案标记行检测用例 |
| `web/sync.mjs` | 改 | P1-2：409 冲突(:56-57/:102-104，源码核实) 生成六类字段级差异清单（记录/纠正动作/重做草稿/原题/复盘记录/图片），逐条选边 + 合并为新 revision；合并后快照不额外 +1 |
| `web/app.js` | 改 | P1-2：`web/app.js:700-735` 已有数量对比表(源码核实) 扩为逐条清单弹窗；P1-5/P2-4 入口；S1 的 P3-3 删除 UI 若未收口在此一并完结 |
| `backend/cloud-store.mjs` | 改 | P1-2 合并写走已 GC 的 `put()`；P3-3 删除接口（后端部分与 N-2 同批，S1 已完成则此处只联调） |
| `web/repetition.mjs` | 改 | P1-4：`plusDays`(源码核实 :25) 档位由 {3,7} 改为可配置 {1,3,7,15,30}；`:273-284` 递进与 stage=2 答错缩回 3 天；`:269` `intervalReady` 未到期不升级；新增 `web/mastery.mjs` 统一 4 级定义映射 |
| `web/mastery.mjs` | 新增 | P1-4/Q5：4 级「未掌握/部分掌握/基本掌握/已掌握」单一定义 + `masteryLevelOf(question)` 映射到现有 stage，运行时 `status`/`stage` 字符串保持不变（数据兼容） |
| `web/import-legacy/`(3 个 `.mjs`) | 改 | P1-5：按“套卷+题号”自动匹配原题，匹配数+待确认数+待补数 = 报告总题数；一键批量确认 ≤1 次 |
| `web/study.mjs` | 改 | P1-5 新题验证流程对接；P2-4 与 `web/engine.mjs` 共用来生成当日配比 |
| `web/engine.mjs` | 改 | P2-4：以错因密度/失败次数/到期动作数为权重生成配比，移植旧版 `aggregateByPoint`(`app.js:4898-4909`)/`aggregateByCause`(`:4912-4927`) 口径并逐项一致 |
| `web/pedagogy/`(12 个 `.mjs`) | 改 | P1-3：Top-N≥3 候选错因建议 + 抽 20 道一致率基线记录；2 周下降指标列遗留（Q9） |
| `README.md` | 改 | P3-3/P3-1 对账收口；掌握分级 4 级口径与 `web/mastery.mjs` 同处来源 |

### S5 体验与能力扩展（按余力）

| 文件 | 动作 | 改动摘要（函数/行号） |
|---|---|---|
| `web/search-index.mjs` | 新增 | N-6：倒排索引（首字/拼音首字母/主题组分桶），跨库统一检索层；参与匹配 ≤100 条 |
| `web/method-knowledge.mjs` | 改 | `filterKnowledge`(源码核实 :46) 收口到索引层；400 条知识条目命中 |
| `web/word-library.mjs` | 改 | `filterWords`(源码核实 :22) 收口到索引层；2165 词条单次 <50ms |
| `web/collection-filters.mjs` | 改 | `matches`(源码核实 :13) 复用索引；跨库（词库+知识库）一次查询 |
| `web/features.mjs` | 改 | N-7：8 项能力侧栏可达 ≤2 次点击；`libraryToolbar()` 单行 ≤5、重复暴露 0（与 S3 P2-5 同文件处收口） |
| `web/app.js` | 改 | N-7：4 个辅助页(`源码核实 :47` plan/history/practice/causes) 显性化到侧栏，入口 ≥9；P2-3 模态焦点归位；P3-4 导入错误三要素 |
| `web/notification-worker.js` | 改 | P2-2：应用壳 + 静态资源缓存，断网外网请求 0、可用功能 ≥2 |
| `scripts/build.mjs` | 改 | P2-2 应用壳 ≤300KB；与 S2 内容指纹共用命名规则 |
| `web/review-insights.mjs` | 改 | P2-3：`:105` 静态 `onclick="window.print()"`(源码核实) 保留；补 role/aria-label 与键盘路径 |
| `web/import-files.mjs` | 改 | P3-4：导入失败提示含字段/行号/原因三要素；打印版错题清单含图片（图片数=题目数） |
| `docs/动态推题边界说明.md` | 新增 | N-10（Q8）：只交边界说明，不写功能代码——只用本地已收录题库、不抓外部题源、不反查答案；候选理由限同考点/同模块/同错因三值；≤5 题无重复作为后续单测入口 |

---

## 3. 数据结构与接口

### 3.1 类图（Mermaid classDiagram）

```mermaid
classDiagram
    class CloudStore {
        -db: D1Database
        -bucket: R2Bucket
        +head(userId, kind) Promise~Snapshot~
        +get(userId, kind) Promise~Snapshot~
        +readSnapshot(userId, kind, head) Promise~Snapshot~
        +history(userId, kind, revision) Promise~any~
        +put(userId, kind, revision, value) Promise~number~
        +gcSnapshots(userId, kind) Promise~GCResult~
        +deleteHistory(userId, kind, revision) Promise~boolean~
    }
    class GCConfig {
        +HISTORY_LIMIT: number = 20
        +KEEP_WINDOW: number = 20
        +snapshotRefs: Set~string~
        +runAsync: boolean = true
        +failClosed: boolean = false
    }
    class VapidEnv {
        +VAPID_PUBLIC_KEY: string
        +VAPID_PRIVATE_KEY: string
        +VAPID_SUBJECT: string
        +PUSH_SCHEDULER_ENABLED: string = "true"
    }
    class ReminderService {
        -configured: boolean
        -scheduled: boolean
        +handle(request, userId) Promise~Response~
        +run(now) Promise~RunResult~
    }
    class MasteryLevel {
        +UNMASTERED: "未掌握"
        +PARTIAL: "部分掌握"
        +BASIC: "基本掌握"
        +MASTERED: "已掌握"
        +masteryLevelOf(q) MasteryLevel
    }
    class RepetitionConfig {
        +INTERVALS: number[] = [1,3,7,15,30]
        +SHRINK_DAYS: number = 3
        +plusDays(date, days) string
        +intervalReady(q, attempt) boolean
    }
    class CapabilityMatrix {
        +mode: "offline" | "cloud"
        +push: boolean
        +sync: boolean
        +login: boolean
        +export: boolean
    }
    class QuestionLayout {
        +answerLine(text) boolean
        +footerLine(text) boolean
        +planQuestionRegions(pages, questions) Plan~[]
        +cropQuestionRegions(pages, questions, images, signal) Promise~Plan~[]
    }
    class LayoutPlan {
        +regions: Region[]
        +warnings: string[]
        +degrade: "S1" | "S2" | "S3"
        +regionReviewRequired: boolean
        +contentConfirmed: boolean
    }
    class BuildGuard {
        +checkDemoConstants(source) boolean
        +checkNoDemoInDist(dist) boolean
        +checkHashParity(web, www, iosPublic) boolean
        +checkVersionSingleSource() boolean
    }
    class SearchIndex {
        +buckets: Map~string, string[]~
        +build(entries) SearchIndex
        +query(term) string[]
    }

    CloudStore --> GCConfig : uses
    CloudStore --> D1Database : reads/writes
    CloudStore --> R2Bucket : get/put/delete
    ReminderService --> VapidEnv : reads
    RepetitionConfig --> MasteryLevel : maps to
    QuestionLayout --> LayoutPlan : produces
    BuildGuard ..> CloudStore : invalidates dist
    SearchIndex ..> CapabilityMatrix : filters by capability
```

### 3.2 新增/变更数据结构（pseudo-TS / 表格）

**VAPID 环境（N-9，Q1/Q2/Q3 裁决）**

```ts
interface VapidEnv {
  VAPID_PUBLIC_KEY: string;    // gitignored .env，绝不入库
  VAPID_PRIVATE_KEY: string;   // gitignored .env
  VAPID_SUBJECT: string;       // mailto:mailto:xxx
  PUSH_SCHEDULER_ENABLED: 'true';
}
// configured = !!(PUBLIC && PRIVATE && SUBJECT)   // backend/reminders.mjs:12
// scheduled  = PUSH_SCHEDULER_ENABLED === 'true'
// 提醒文案固定 {title:'知进 · 今日复习', body:'到时间了，先独立重做一小组，再复盘具体问题。', url:'/#practice'}（:14）
// 设备上限 10（:24）；git grep VAPID 命中 = 0（指私钥值，不含变量名/文档）
```

**GC 配置（N-2 / P0-3 / P1-2 / P3-3）**

```ts
interface GCConfig {
  HISTORY_LIMIT: 20;           // cloud-runtime.mjs:12，复用
  KEEP_WINDOW: 20;             // 对齐 HISTORY_LIMIT
  refs: Set<string>;           // sync_heads.snapshot ∪ sync_history.snapshot（最近 20）
  async: true;                 // ctx.waitUntil / 不阻塞主写路径
  failClosed: false;           // GC 失败只记日志，不影响 PUT 返回
}
```

**迁移表定义（N-1）**

| 表名 | 来源 | 关键字段 |
|---|---|---|
| `study_snapshots` | 新增，`cloud-runtime.mjs:10` 为唯一事实源 | `kind`, `revision`, `payload`, `owner_name` |
| `study_history` | 新增，`:11` | `kind`, `revision`, `payload`, `owner_name`, `captured_at` |
| `sync_heads`/`state_chunks`/`sync_history` | 保留，`backend/cloud-store.mjs` 仍使用 | 见 `db/schema.ts:3/:10/:17` |

**掌握分级（P1-4 / N-5 / P3-1，Q5 裁决）**

```ts
// web/mastery.mjs —— 唯一共享定义（代码常量 + 文档同源）
const MASTERY = ['未掌握','部分掌握','基本掌握','已掌握'] as const;
function masteryLevelOf(q): MasteryLevel {
  // 未掌握 = status 待复盘 或 stage∈{0,1}
  // 部分掌握 = status 复习中 且 stage===2
  // 基本掌握 = status 复习中 且 stage===3
  // 已掌握  = status 已掌握 或 stage===5
}
// 运行时 status/stage 字符串保持不变（数据格式兼容）
```

**能力矩阵（P2-5 / N-7）**

| mode | push | sync | login | export |
|---|---|---|---|---|
| `offline` | false | false（仅导出/导入 JSON 迁移） | false | true |
| `cloud` | true | true | true | true |

**布局降级状态（N-3）**

```ts
interface LayoutPlan {
  regions: Region[];
  warnings: string[];
  degrade: 'S1' | 'S2' | 'S3';   // S1 同页矩形 / S2 跨页拼接 / S3 整页兜底
  regionReviewRequired: boolean; // S3 必为 true
  contentConfirmed: boolean;     // 兜底/PDF 路径显式 false
}
```

**索引桶策略（N-6）**

```ts
interface SearchIndex {
  buckets: Map<string, string[]>; // key = 首字 | 拼音首字母 | 主题组
  build(entries: Entry[]): SearchIndex;
  query(term: string): string[];  // 仅扫描命中桶（≤100 条），跨库合并
}
```

**构建守卫失败条件（P0-5 / N-8 / P3-2 / P0-2）**

| 守卫 | 失败条件 |
|---|---|
| 演示常量 | `web/app.js:93-95` 任一原文字符串出现 |
| 演示副本 | `dist/` 出现 `demo/` 目录，或仓库演示目录 ≠1 |
| 哈希漂移 | `web/` 与 `mobile/www/`、`iOS public` 关键文件哈希不一致 |
| 版本号 | 构建后版本号 grep 来源 ≠1 |
| Worker 体积 | 产物 >100KB 或 base64 内嵌资源 >0 |

---

## 4. 程序调用流程（Mermaid 时序图）

### 4.1 同步写 + GC（N-1 / N-2 / P0-3 / P3-3）

```mermaid
sequenceDiagram
    participant C as web/sync.mjs
    participant A as backend/api.mjs
    participant S as CloudStore
    participant D as D1
    participant R as R2
    participant H as sync_history
    C->>A: PUT /api/state {revision, state}
    A->>A: readJson 限额 4MB(:56) + validateBackup
    A->>S: put(userId,'state',revision,value)
    S->>D: SELECT sync_heads (head)
    alt revision 不匹配
        S-->>A: 409 conflict
        A-->>C: {error} 409 → 触发 P1-2 冲突弹窗
    else revision 匹配
        S->>D: batch: INSERT state_chunks(分片≤200000) + INSERT history(旧head) + prune LIMIT20 + UPDATE head
        D-->>S: changes===1 提交成功
        Note over S: 新增（成功路径，异步失败不阻塞）
        S->>D: 计算 refs = heads ∪ 最近20 history 的 snapshot
        S->>D: DELETE state_chunks WHERE snapshot NOT IN refs
        S->>R: DELETE R2 对象 WHERE key NOT IN refs（mock 可计数）
        S-->>A: revision+1
        A-->>C: {revision}
    end
```

### 4.2 截图裁切降级（N-3，优先级照抄旧版）

```mermaid
sequenceDiagram
    participant U as 用户
    participant Cap as question-capture.mjs
    participant Files as question-files.mjs
    participant L as question-layout.mjs
    participant C as question-content.mjs
    U->>Cap: 上传整页截图
    Cap->>L: answerLine 检测每行 + footerLine 检测页脚
    Cap->>L: planQuestionRegions(pages, questions)
    L->>L: 题号锚点定位 → bottom 优先级：答案行 > 下一题号 > 页脚
    alt 定位成功（同页/跨页）
        L-->>Cap: regions + degrade=S1/S2 + regionReviewRequired=true + contentConfirmed=false
    else 定位失败
        L-->>Cap: regions=[] + degrade=S3「整页兜底请手框」+ 两标记落位
    end
    Cap->>Cap: 若检出答案标记行 → imageAnswerSafe=false（勾选框降级为二次确认）
    Cap->>C: 提交前 requiresConfirmation 检查
    C-->>U: 需人工核对后才可独立作答（零泄题由代码保证）
```

### 4.3 冲突合并（P1-2）

```mermaid
sequenceDiagram
    participant C as web/sync.mjs
    participant UI as web/app.js
    participant A as backend/api.mjs
    participant S as CloudStore
    C->>A: PUT /api/state {revision}
    A-->>C: 409 conflict{remoteRevision}
    C->>UI: onConflict → 生成六类差异清单
    UI->>UI: 记录/纠正动作/重做草稿/原题/复盘记录/图片 逐条选边
    UI->>C: 合并为新 state（新 revision = remote+1）
    C->>A: PUT /api/state {revision:remote, state:merged}
    A->>S: put() → GC 不额外 +1 快照
    S-->>A: revision
    A-->>UI: 本地与服务端 revision 一致，记录集合差集 = 0
```

### 4.4 构建守卫（P0-5 / N-8 / P3-2 / P0-2 / P1-1）

```mermaid
sequenceDiagram
    participant E as 工程师/CI
    participant B as scripts/build.mjs
    participant G as scripts/verify-source.mjs
    participant K as scripts/check-source.mjs
    E->>B: npm run build
    B->>B: P0-1 内容指纹命名 + 两件大件动态化 + immutable
    B->>G: checkDemoConstants(web/app.js:93-95)
    B->>G: checkNoDemoInDist(dist/demo)
    B->>G: checkHashParity(web, mobile/www, iOS public)
    G-->>B: 任一失败 → 构建退出码非 0
    B->>B: P2-1 资源外置，Worker ≤100KB
    E->>K: npm run check
    K->>K: node --check ×54（web/**/*.mjs 52 + app.js + notification-worker.js）
    K-->>E: 改坏任一源码不重建 → 失败
```

---

## 5. 任务列表（按文件集不冲突分组，有序批次）

> 说明：把 29 项按**文件集不冲突**原则分为 5 个批次（B1–B5），每批内各任务涉及文件互不重叠，可并行实现；批次之间按依赖**串行 SendMessage 续跑**。批次顺序遵循 §6 文档硬约束（N-2 是 P0-3/P1-2 前置；P0-1 早于 P2-1；P3-3 删除与 N-2 GC 同批；P1-2 排 N-1/N-2 之后；N-3 在 S4 首位）。
>
> 列定义：`任务ID | 所属Sprint | 涉及文件 | 具体动作 | 验收断言 | 依赖任务ID | 建议批次`

### 5.1 批次总览与执行顺序

```mermaid
graph TD
    B1["B1 基线止损与门禁<br/>S1：N-1,N-2,N-9,P1-1,P3-1,P3-3,P0-4,N-4,N-5"]
    B2["B2 性能与存储重构<br/>S2：P0-1,P0-3,P2-1"]
    B3["B3 单一来源与可交付<br/>S3：P0-2,P0-5,P2-5,N-8,P3-2"]
    B4["B4 功能补齐与题图质量<br/>S4：N-3,P1-2,P1-3,P1-4,P1-5,P2-4"]
    B5["B5 体验与能力扩展<br/>S5：N-6,N-7,N-10,P2-2,P2-3,P3-4"]
    B1 --> B2 --> B3 --> B4 --> B5
    B1 -. "N-1/N-2 硬前置" .-> B4
    B2 -. "内容指纹" .-> B3
    B2 -. "内容指纹" .-> B5
    B3 -. "单一来源" .-> B5
```

**批次执行顺序**：B1 → B2 → B3 → B4 → B5（串行）。同批内任务文件互不重叠，可同时实现；跨批共享文件（如 `web/app.js`、`scripts/build.mjs`、`README.md`）按批次顺序串行叠加，后批基于前批产物继续。

### 5.2 任务明细（29 项，逐条）

| 任务ID | 所属Sprint | 涉及文件 | 具体动作 | 验收断言 | 依赖任务ID | 建议批次 |
|---|---|---|---|---|---|---|
| T01 (N-1) | S1 | `db/schema.ts`, `drizzle/0002_study_tables.sql`, `tests/backend.test.mjs` | 补 `study_snapshots`/`study_history` 两表定义与迁移；空库测试 | 空库迁移后 `sqlite_master` 含两张真实表；表名集合差集 = 0；再同步数据落真实表 | — | B1 |
| T02 (N-2) | S1 | `backend/cloud-store.mjs`, `cloud-runtime.mjs`, `tests/backend.test.mjs` | `put()` 成功路径加异步 GC，窗口对齐 HISTORY_LIMIT=20 | 50 次同步后 `state_chunks` 行数/R2 键数不线性增长；窗口改 2 后旧快照回收 | — | B1 |
| T03 (P1-1) | S1 | `package.json`, `scripts/check-source.mjs`, `tests/browser-runtime.mjs`, 39×`tests/*-browser.mjs` | check 纳入 54 源；浏览器绝对路径改解析器 | 三处子目录 + 2 个 `.js` 改坏不重建 check 全失败；`executablePath` 绝对路径 = 0；284/280/4/0 不回归 | — | B1 |
| T04 (P3-1) | S1 | `package.json`, `mobile/package.json`, `web/index.html`, `README.md`, `scripts/audit-docs.mjs` | 版本号单一来源构建注入；5 类文档对账 | 构建后版本号 grep 来源 = 1；对账差异 = 0；README:91 修正 | — | B1 |
| T05 (P0-4 后端/表) | S1 | `web/app.js`, `backend/api.mjs`, `docs/容量对照表.md` | `save()` 防抖 + 容量表落库（与 T03 同文件处收口） | 勾选 20 项 `localStorage` 写入 = 1；容量表三处数字一致 | — | B1 |
| T06 (P3-3 删除) | S1 | `web/app.js`, `backend/cloud-store.mjs`, `README.md` | 与 T02 的 GC 同批：补时间线/逐版差异/删除；修 README:91 | 删非当前版后 `sync_history` 行数 −1；三条既有恢复行为不回归 | T02, T04 | B1 |
| T07 (N-9) | S1 | `.env`(gitignored), `docs/真实PDF验收与功能补全.md` | 本地生成 VAPID 写入 `.env`，配 4 变量；文案固定 | `configured=true`/`scheduled=true`，订阅按钮解禁；设备 ≤10；`git grep VAPID` 私钥值 = 0 | — | B1 |
| T08 (N-4 旧版) | S1 | `xingceOld/.../assets/app.js` | `esc` 补 `'`；inline `onclick` 改事件委托；导入白名单 | inline `onclick` 中 `${` 命中 = 0；`esc` 覆盖五字符；含 `'` 导入不执行 | — | B1 |
| T09 (N-5 旧版) | S1 | `xingceOld/.../产品介绍文档.md` | 修 3 处实际失真 + `:23` 补口径说明 | 逐条核对表四列填满；5 类 grep 命中 = 0；档位 {3,7} 与 `addDays` 一致 | — | B1 |
| T10 (P0-1) | S2 | `scripts/build.mjs`, `web/app.js`, `web/index.html`, `web/notification-worker.js`, `server.mjs` | 拆包 + 两件大件动态化 + 内容指纹 + immutable | 首屏 ≤300KB；未登录 `cloud-bundle.js` 请求 = 0；未开方法库 `reference-content.mjs` 请求 = 0；二次 immutable | T02 | B2 |
| T11 (P0-3) | S2 | `web/app.js`, `backend/cloud-store.mjs`, `cloud-runtime.mjs` | 图片外置 Blob + 按题 ID 分片 + 哈希去重 + 导出拼装；复用 T02 GC | 导出 JSON 内 `base64` = 0、引用 ID ≤154；50 次同步快照不线性增长 | T02 | B2 |
| T12 (P2-1) | S2 | `scripts/build.mjs`, `web/notification-worker.js` | Worker 静态资源外置；在 P0-1 指纹之后 | Worker ≤100KB；base64 内嵌 = 0；改前端资源 Worker 哈希不变 | T10 | B2 |
| T13 (P0-2) | S3 | `mobile/build.mjs`, `web/capability-config.mjs`, `scripts/build.mjs`, `scripts/verify-source.mjs`, `mobile/www/**`, `iOS public/**`, `.gitignore` | 48 次替换→构建期配置+能力开关；两目录纳入清单；哈希守卫 | 中文替换字面量 = 0；哈希差异数 = 0；故意漂移构建失败 | T10 | B3 |
| T14 (P0-5/N-8/P3-2) | S3 | `web/app.js`, `scripts/build.mjs`, `demo-ui/`, `web/demo/`, `dist/demo/`, `web/demo/data.js` | 演示常量改动态；三份副本归并一份迁出；构建守卫 | `web/app.js:93-95` 原文命中即构建失败；生产产物演示文件 = 0；仓库演示目录 = 1、唯一哈希 = 1 | T10 | B3 |
| T15 (P2-5/N-7) | S3 | `web/features.mjs`, `web/app.js`, `web/capability-config.mjs` | 模式标识+4 类能力矩阵；入口治理（S5 的 N-7 走查在此文件收口） | 矩阵 4 类一一对应；侧栏 ≥9；`libraryToolbar()` ≤5；替换字面量 = 0 | T13 | B3 |
| T16 (N-3 首位) | S4 | `web/question-layout.mjs`, `web/question-capture.mjs`, `web/question-files.mjs`, `web/question-content.mjs`, `tests/question-layout.test.mjs`, `tests/question-*.test.mjs` | 13 词+收紧判据；页脚兜底（答案行>下一题号>页脚）；整页切题；S1/S2/S3 降级标记；先 build 后 test | 八条断言全过；命中率 ≥90%；三态 100%；`"答案是 B"` 0 误判；页脚 bottom ≤ y0−余量；同页答案行优先 | — | B4 |
| T17 (P1-2) | S4 | `web/sync.mjs`, `web/app.js`, `backend/cloud-store.mjs` | 409 六类字段级合并，合并后不额外 +1 快照 | 逐条清单六类计数；合并后 revision 一致、记录差集 = 0；快照不超窗口 | T01, T02 | B4 |
| T18 (P1-4) | S4 | `web/repetition.mjs`, `web/mastery.mjs`, `README.md` | 档位 {1,3,7,15,30} 可配置；stage=2 缩回 3；4 级掌握单一定义 | 5 档递进+缩回；`intervalReady` 未到期不升级；文档/代码档位集合一致 | — | B4 |
| T19 (P1-5) | S4 | `web/import-legacy/`, `web/study.mjs` | 套卷+题号自动匹配 + 一键确认 + 待补队列 | 匹配+待确认+待补 = 总题数；一键确认 ≤1 次 | — | B4 |
| T20 (P1-3) | S4 | `web/pedagogy/`, 统计页 | Top-N≥3 建议 + 20 道一致率基线 | Top-N≥3；一致率有记录；2 周指标列遗留（Q9） | — | B4 |
| T21 (P2-4) | S4 | `web/engine.mjs`, `web/study.mjs` | 错因密度驱动配比，移植旧版归集口径 | 与旧版 `aggregateByPoint`/`aggregateByCause` 逐项一致；配比可追溯权重 | — | B4 |
| T22 (N-6) | S5 | `web/search-index.mjs`, `web/method-knowledge.mjs`, `web/word-library.mjs`, `web/collection-filters.mjs` | 倒排索引 + 跨库统一检索收口 | 参与匹配 ≤100；2165 词单次 <50ms；“数据/逻辑/递推”跨库命中 | T10, T13 | B5 |
| T23 (N-7 走查) | S5 | `web/features.mjs`, `web/app.js` | 8 项能力侧栏 ≤2 次点击走查（与 T15 同文件收口） | 8 项 ≤2 次点击；侧栏 ≥9；重复暴露 = 0 | T15 | B5 |
| T24 (N-10) | S5 | `docs/动态推题边界说明.md` | 只交边界说明，不写功能代码 | 候选 100% 本地题库；外部请求 = 0；理由三值；≤5 无重复（后续单测入口） | — | B5 |
| T25 (P2-2) | S5 | `web/notification-worker.js`, `scripts/build.mjs` | 应用壳+资源缓存，断网本机模式 | 断网外网请求 = 0、API = 0；可用功能 ≥2；壳 ≤300KB | T10 | B5 |
| T26 (P2-3) | S5 | `web/app.js`, `web/review-insights.mjs` | role/aria-label 补齐；模态焦点归位；键盘路径 | axe critical = 0；焦点归位用例 100%；role/aria 有增量 | — | B5 |
| T27 (P3-4) | S5 | `README.md`, `web/import-files.mjs`, 导出模块 | 导出口径统一；打印版含图；导入错误三要素 | 清单差异 = 0；打印版图片数 = 题目数；三要素覆盖 100% | T04 | B5 |

> 计数校验：T01–T27 覆盖 PRD 29 项（T14 合并 N-8/P0-5/P3-2 三项，T15 合并 P2-5/N-7 两项，故 27 行 = 29 项）。

---

## 6. 依赖包列表

**本轮不新增任何第三方依赖。**

- 沿用：`esbuild@0.28.2`（构建）、`drizzle-orm@0.45.2`/`drizzle-kit@0.31.10`（schema/迁移）、`playwright@^1.65.1`（浏览器测试）、`@block65/webcrypto-web-push@2.0.0`（VAPID 负载，已装）、`@tencent-ai/workbuddy-cloud-sdk`（云适配）。
- 明确不新增：ESLint / Prettier / TypeScript（P1-1 本轮只做 `node --check` 补口，见 §1.2）。
- 工具脚本（`scripts/check-source.mjs`、`scripts/audit-docs.mjs`、`scripts/verify-source.mjs`）均用 Node 内置模块实现。

---

## 7. 共享知识 / 跨文件约定

1. **构建先于测试**：`tests/question-layout.test.mjs:2` import 的是 `../dist/question-layout.mjs`（源码核实）。改 `web/` 任何源码后，必须先 `npm run build` 再 `npm test`，否则 N-3 断言打在旧产物上。基线 `npm test` = 284 项 / 280 通过 / 4 跳过 / 0 失败，新增用例 0 失败。
2. **门禁补口**：`npm run check` 当前只查 `dist/` + 后端（源码核实 `package.json:9`）；P1-1 要求覆盖 `web/**/*.mjs` 52（顶层 37 + pedagogy 12 + import-legacy 3，源码核实）+ `web/app.js` + `web/notification-worker.js` = 54/54。`web/cloud-bundle.js` 是 esbuild 产物，由构建后校验覆盖，不计入手写源。
3. **缓存与内容指纹**：HTML 保持 `no-cache`；带指纹的静态资源 `immutable`；指纹命名规则由 P0-1 定义，P2-1（Worker 外置）、P2-2（PWA 壳）、N-6（索引资源）共用同一套。改前端资源不得触发 Worker 重新部署。
4. **掌握分级枚举**：`web/mastery.mjs` 是 4 级「未掌握/部分掌握/基本掌握/已掌握」的唯一来源，运行时 `status`/`stage` 字符串保持不变以兼容既有数据与测试；旧版为 3 态，两产品各自口径一致即可（Q5）。档位 {1,3,7,15,30} 可配置，`SHRINK_DAYS=3`。
5. **N-3 页脚兜底优先级**：严格照抄旧版 `lib-capture.js:623` —— **答案行 > 下一题号 > 页脚**；页脚仅在“本页无下一题且答案行未生效”时作下界，不得优先于答案行；**旧版 35% 安全带常数（`lib-capture.js:518/604/618`）不要搬进新版**（新版行坐标 `question-files.mjs:255` 的 `y0 = t.cy - t.h`，加 `:35` 的 4px 足够）。
6. **GC 索引桶策略**：快照引用集合 = `sync_heads.snapshot` ∪ `sync_history` 最近 20 版 `snapshot`；保留窗口 20 对齐 `HISTORY_LIMIT`；GC 在成功提交后异步执行、失败不阻塞主写路径；P3-3 删除与 N-2 GC 同批。
7. **构建守卫失败条件**：见 §3.2 表格。演示常量（`web/app.js:93-95`）、`dist/demo/`、哈希漂移、版本号多来源、Worker >100KB 任一命中即构建失败。
8. **N-9 提醒文案与私钥纪律**：文案固定「知进 · 今日复习」，不含题目/成绩/笔记；VAPID 私钥只存 `.env`（`.gitignore` 已含 `.env*`，源码核实），不入仓库/前端/导出文件，也不得在本设计中出现具体值。**部署平台每 5 分钟定时触发器与真机 ±30 分钟到点送达无法本地验证，明确列为遗留项；试发以系统通知为准，不得用接口返回替代真机系统通知**（Q1/Q2/Q3）。
9. **测试脚本路径**：统一走 `tests/browser-runtime.mjs` 的 `browserExecutable()`（源码核实其已含 Edge 候选）。本机实测仅 Microsoft Edge 可执行（`/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge`）；改路径前已查实位置，避免归零后脚本无法启动（Q12）。
10. **范围纪律**：严格不超出文档 29 项，不发明新功能；所有改动最小侵入、保持现有数据格式与行为兼容，优先纯函数化以便单测。CDN 依赖去留、iOS 签名链、旧版 `costSec`/三级字典弱匹配属范围外（PRD §7），本轮不做。
11. **数据口径遗留项**（Q7/Q9/Q11）：无 D1/R2 真实凭据，用本地 stub/mock（`tests/backend.test.mjs` 的 `cloud(t)`，源码核实）断言行数与删除次数，真实云环境复验列遗留；P1-3 两周下降指标列遗留，本轮只交 Top-N 与一致率基线；线上首屏 ≤300KB/immutable/gzip 无实测权限，用本地产物统计代替并标注口径。

---

## 8. 待明确事项

本轮 12 条待确认问题已由主理人全部裁决，设计层面**无阻塞性待明确事项**。以下为执行时需留意的**落地备注**（非待决问题）：

1. **N-4 验收口径差异**：文档“预期目标”写“inline `onclick` 拼用户数据处 = 0”，而“验收口径”写“inline `onclick` 中出现 `${` 命中数 = 0”（更严）。源码核实旧版 `app.js` 中 inline `onclick` 带 `${` 的远不止 3 处（如 `:692/:693/:694/:793/:883/:1313/:3780/:5022/:5033` 等，多数拼内部 id）。建议按**更严的字面口径**执行：把旧版 inline `onclick` 的模板插值统一改为事件委托 + `dataset`，以满足 0 命中；若工程师判断成本过高，须回报主理人确认是否以“用户数据不进 inline onclick”为实质口径。
2. **N-5 旧版文档**：实际未出现「4 级/部分掌握/基本掌握/前 60 页」字面量（源码核实），按 §2 的 S1 备注处理，不要编造待删文案。
3. **B4 与 B1 的 P3-3 收口**：P3-3 的“补删除”已按硬约束放入 B1 与 N-2 GC 同批；B4 仅做联调确认，不再改 `backend/cloud-store.mjs` 的删除实现。
4. **跨批共享文件**：`web/app.js`、`scripts/build.mjs`、`README.md` 在多个批次出现，严格按 B1→B5 顺序串行叠加，后批基于前批产物继续，避免覆盖。

---

> 本设计严格限定在 PRD 29 项范围内，与 `docs/system_design` 通用模板的关系：本文即本迭代唯一设计交付物（路径 `output/iteration-s1-s5/DESIGN.md`），Mermaid 时序图与类图内嵌于 §3/§4，便于工程师直接按批次实现。
