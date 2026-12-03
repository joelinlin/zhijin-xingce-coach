# 两款错题复盘应用对比 · 事实基座（已核验）

> 本文件为对比报告的事实底稿。所有条目均来自源码行级核查或线上实测，标注了证据位置。撰写报告时以此为准，不得杜撰未验证内容。

---

## 0. 两款应用的身份

| 项 | 旧版 | 新版 |
|---|---|---|
| 名称 | 行测错题复盘 · 资料分析特训 | 知进 · 行测督学 / 行测提分工作台 |
| 版本 | V4.1.3 | 4.9.4（package.json:3） |
| 地址 | 3a45262a03144113b1fb621f704123d3.app.workbuddy.link | zhijin-xingce-coach.app.workbuddy.host |
| 形态 | 纯静态单页，无后端、无构建、无测试 | Node.js 全栈 + 平台托管库 + Capacitor iOS 工程 |
| 定位 | 资料分析专项错题复盘工具 | 全科（国考/省考/职测A·C）提分工作台 |

---

## 1. 架构与工程形态

### 旧版
- 单一视图容器 `<main id="app">`（index.html:33），切 tab = 整页 innerHTML 替换（app.js:1862-1870），无路由框架、无组件系统
- index.html 挂 20 个业务 script + 1 css，全部 classic `<script src>`，无 type=module、无打包（index.html:43-62）
- app.js 单文件 7560 行 / 481KB；顶层 function 335 个、const/let/var 76 个，全部落同一全局词法环境（仅 canvas-overlay.js:42 有 IIFE）
- vendor 全本地：pdf.js(3.11.174)、tesseract.js(5)+chi_sim(1.72MB)+eng(2.95MB)、SheetJS、html2canvas、jsPDF
- **无构建工具 / 无 package.json / 无 lock / 无 CI / 无任何测试文件**（app.js:229-231 提到的 selftest.html、tools/test_parsers.mjs 均不在包内）
- 存储：localStorage 8 个 key + IndexedDB 2 库（xfp_img_db/imgs、xfp_backup_db/kv+snaps）
- 数据模型 defaultState（app.js:1776-1787）：wrongQuestions / reviewRecords / findRecords / trainRecords / daily / rescreenRecords / firstUseAt
- 版本治理：SCHEMA_FLOOR="3.9.28"、链式 MIGRATIONS（app.js:1594-1631）、高版本 STATE_BLOCKED 冻结写入（app.js:1809-1812）

### 新版
- Node.js ESM，无前端框架，原生 ES Module + DOM API；构建仅 esbuild 0.28.2（package.json:18）
- 运行时依赖仅 1 个：@block65/webcrypto-web-push 2.0.0；package-lock 95 包
- 前端 web/ 52 个 .mjs + app.js；核心引擎 engine.mjs / repetition.mjs / study.mjs / features.mjs / legacy.mjs / sync.mjs；重做工作台 redo-workbench.mjs(290行/65KB)；录入 import-files / ocr / question-capture / question-content / question-files；内容 method-knowledge / content-catalog / reference-content(528KB) / word-library / module-insights / review-insights
- 前端代码量 10,718 行 + CSS 1,007 行；后端 572 行；tests 5,885 行
- 测试：tests/ 76 个 .mjs = 35 个 *.test.mjs（`npm test` = node --test）+ 41 个 Playwright 端到端脚本。**实测 npm test：284 项 / 280 通过 / 4 跳过 / 0 失败，4.3 秒**
- `npm run check` 对 43 文件做 node --check —— 但**全部指向 dist/*.mjs 而非 web/*.mjs**（package.json:9）
- 存储：D1 3 表（sync_heads / state_chunks / sync_history，db/schema.ts:3-23）+ R2 图片；平台托管库 study_snapshots / study_history（cloud-runtime.mjs:10-11）
- dist/ 是 web/ 的构建镜像 + cloud-bundle.js + server/index.js（9.5MB）；demo-ui/ 是独立纯静态演示站，与 web/demo/、dist/demo/ 三处字节一致，不是应用一部分
- 移动端 mobile/ 是 Capacitor 8.6.3 + 原生 Xcode 工程（bundleId app.zhijin.xingce.offline），离线资源全量 vendor 化（mobile/www 55MB），**但未编译、未签名、无真机验证**（mobile/README.md:3，Personal Team 签名 7 天到期）

---

## 2. 掌握判定与间隔调度（核心差异区）

### 旧版
- 唯一推进入口 applyGateLogic（app.js:4791-4807）
- status ∈ {待复盘, 复习中, 已掌握}（app.js:2097）；stage ∈ {0,2,3,5}（app.js:1842/3521/4805）
- **没有 stage=1**：关1在提交复盘那一刻直接判定（app.js:3521-3523 直通、3735-3737 常规），不是"当天再重做一次"
- 关1通过 → status=复习中, stage=2, nextReview=+3 天；关2 对 → stage=3, +7 天；关3 对 → stage=5, 已掌握
- 关2 错 → nextReview 缩回 3 天，stage 仍=2，status 仍=复习中（app.js:4793-4797）
- 关3 错 → status=待复盘, stage=0, nextReview=null（app.js:4798-4801）→ 重置到关1
- **间隔完全硬编码**：全库只有 addDays(3)/addDays(7)（app.js:3521,3735,4794,4805），无任何可配置常量
- **艾宾浩斯 1/3/7/15/30 未实现**：无 addDays(15)/addDays(30)，无调度函数。产品文档宣称的"艾宾浩斯式复习调度"无源码依据
- **4 级掌握（未掌握/部分掌握/基本掌握/已掌握）不存在**：全文 grep 无该三词；统计漏斗也是 3 态（app.js:5091-5092）
- 防作弊：蒙对不推进（app.js:4653）；重做前必须选方法，未选不判分不推进（app.js:917-930, 4680-4699）
- 首次复盘门禁 REVIEW_GATES 落盘（app.js:397-412），选错强制填步骤并拦截关闭/切页/跳题/删除（app.js:439-455），启动自愈续做（app.js:458-468）

### 新版
- 三关间隔 repetition.mjs:261-298 recordOriginalReview：首关通过→stage=2,+3天；stage=2 通过→stage=3,+7天；stage=3 通过→已掌握(stage=5)
- 失败流转：stage=2 答错→缩回 3 天留关；首关/第3关答错→待复盘 stage=0（repetition.mjs:281-284）
- 到期判定 intervalReady = firstGate || attempt.date >= nextReview（:269），**未到期提前重做不升级**
- 老数据缺 nextReview 只重建日期不判掌握（:277-279）
- **独立重刷隔离**：recordRescreenReview（repetition.mjs:300-329）只写 rescreenRecords；仅 judged && !correct 才打回待复盘，通过时完全不动 stage/nextReview
- 原题日志 reviewRecords 与新题验证 state.records 完全分列，不互相污染
- 改进动作验证 study.mjs:176-207 evaluateAction：同考试+同模块+同考点+actionIds 精确匹配+日期≥动作创建日；记录须 unfamiliarity=unseen / validity=valid / complete / appliedAction / repeatedIssue=false；**题量必须等于训练前设定值、用时必须 >0**；通过判定 正确率≥accuracy 且 用时≤minutes（:195-196）；门槛快照训练前锁定、事后不可下调（sameValidation :9-10）
- 默认资料分析门槛 20 题 / 85% / 25 分钟（engine.mjs:23）
- 整卷口径 engine.mjs:18-19：totalMinutes=120, cardMinutes=10 → answerMinutes=110（:219）；通过需 分数≥目标 && 用时≤110 && 涂卡完成 && 涂卡用时>0 && 合计≤120（:226-227）；阶段达标需连续 3 份且跨 ≥2 天（:186-191）
- 纠正进展状态机 CORRECTION_LABELS（module-insights.mjs:72）：待核对归因 / 待制定动作 / 待新题验证 / 验证未通过 / 本组新题验证通过

---

## 3. 独立重做与"防看答案"机制

### 旧版
- 有手写画布，但是**覆盖式批注层不是独立演算区**：canvas-overlay.js（Apple Pencil 画圈/荧光笔/整笔橡皮/三色三粗），canvas 层 pointer-events:none，事件挂容器 capture，仅 pointerType==="pen" 绘制（canvas-overlay.js:20-30,632-640）
- 笔迹存 localStorage `xfp_canvas_v1_<questionId>`（canvas-overlay.js:48,113-118）
- 重做卡片本身就是答案卡片，画布是透明覆盖层，不与题干/答案分区
- 提交前隐藏（逐条核实）：
  - reviewAnswerHidden（app.js:421-426）→ 详情页隐藏正确答案（app.js:3960 显示"🔒 首次复盘不展示"）、隐藏坑点（:3768）、隐藏复盘定位/三行复盘（:3771,3775）
  - 修正弹窗判定前不预填正确答案（app.js:3806）
  - 重做会话作答前 DOM 完全不含 correctAnswer/explain/steps，揭晓只在作答后由 answerRevealHtml（app.js:4498-4560）写入
  - 复盘要点卡 beforeReveal 过滤（lib-schema.js:276-278）
- **但作答前已暴露**：考点 w.point（app.js:4379,4425）与"原错因" w.cause/w.calcCause（app.js:4379,4425）直接显示；方法卡招式名以下拉给出（app.js:917-925）
- 计时：只有找数专项 30 秒倒计时（app.js:4348-4355）；间隔复习/重刷无计时器、无每题用时。reviewRecords 结构 {wqid,date,correct,stage,qtype,method} 无 seconds（app.js:4652）

### 新版
- 防看答案是**结构性隔离**而非文字提示：
  - render() 只在 session.draft.committed 为真时渲染 afterHtml，否则渲染 beforeHtml（redo-workbench.mjs:256）
  - questionSurfaceHtml（:195-200）完全不含 correctAnswer；标准答案只在 afterHtml（:253-254）计算显示
  - 旧笔记/解析：previousReviewHtml（:231）只在 afterHtml 的 `<details class="rw-old-notes">`（:254，标题"对照旧笔记与解析（仅提交后显示）"）
  - 方法卡/方法库：stepsHtml（:221-229）只在 afterHtml（:251）调用；openMethods（:288）未提交时拒绝"请先完成独立作答"；bindMethodKnowledge 的 canApply 提交前禁用（:286）
  - 提交后选项按钮 disabled（:199,:206），answer 点击 committed 后忽略（:261）
- **冻结**：commit()（:259）一次性写入 {answer,mode,reason,ownMethod,hasInk,seconds,submittedAt,contentComplete,contentIssues}；canExplain=false 强制重新勾选"我能不照解析复述本轮推导"；UI"答案与本轮用时已冻结；揭晓后补写不会改成本轮独立证据"（:254）；tick() committed 后停止计时（:159）
- **过程证据三重条件**：mode==='independent' && (提交前文字依据 或 画布矢量) && 揭晓后勾选能复述（:33-44, :259）。commit 抛错"先写一句关键依据，或在画布留下本轮推导；若只记得答案，请选择对应方式。"
- 作答方式 5 档枚举（:31）：independent / remembered / guess / hinted / unfinished；非 independent 自动记"过程未复现"及二级原因
- 额外闸门：题面不完整不得独立过关（question-content.mjs resolveQuestionContent 统一判定）；本轮打开过题目编辑即置 repairExposed=true 且强制 mode='hinted'（:261）
- 画布 ink-canvas.mjs（259 行）：画笔/荧光/整笔橡皮/3色3档/撤销重做/清空/折叠/指绘开关（:86-90）；**存 localStorage**，键 `zhijin.ink.v1:`+题目id+attemptId（:2,:74,:116），不上服务端；矢量格式 {version,strokes:[{tool,color,width,points:[{x,y,pressure}]}]}，坐标归一化 0~1
- iPad 横屏左右对照：redo-workbench.css:10 grid 双栏（左题面/右作答+画布）；≤760px 改单列 + rw-mobile-tabs，切换靠 data-mobile-pane 互斥隐藏（css:96-108；mjs:256,:261），同一份草稿不新建

---

## 4. 录入链路

### 旧版
- OCR：Tesseract.createWorker("chi_sim+eng",1,{workerPath:vendor/…, corePath:vendor/tesseract-core/, langPath:vendor/tessdata/})（app.js:6216-6222），**本地优先 + CDN 兜底**（app.js:1267-1273）
- 识别前长边>1600px 等比缩（app.js:6230-6253），识别与裁剪共用同一张 canvas（app.js:6284-6285）
- 多题切题：ocrQuestionBoundaries 按题号行正则切界，首题号行之上=共享材料区（app.js:6175-6199）；ocrOptionBoundaries 用"孤立字母行"启发式切选项（:6200-6215）；裁图上下各留 8px（:6307-6317）
- PDF：走**文字层提取**（pdfjsLib → 逐页 getTextContent → transform 重建阅读顺序，app.js:5868-5901）；无文字层(totalChars<50)直接报错要求改走截图 OCR（app.js:5908-5911）；双解析器 detectFenbiFormat→parseFenbiText 否则 parseGenericStructured（:5912-5932）
- Excel：ensureXLSX 按需加载本地 SheetJS（app.js:1235,6691-6708）→ sheet_to_json(header:1) → normalizeRows 模糊表头映射（app.js:6625-6662），对齐 10 字段（套卷/类型/题号/模块/考点/正确答案/你的答案/错因/坑点/题干），顺序无关、含子串即命中
- **"考点"三级字典对齐实为弱匹配**：导入时 point 原样透传（app.js:6658），**不做**对 133 项 POINTS_BY_MODULE 的匹配；仅资料分析用 21 条 ZL_POINTS_MAP 映射旧名→新树名（app.js:584-592），表外考点原样保留
- 自动识别考点/模块靠正则规则表：POINT_RULES 25 条（parsers.js:35,86,522）、detectModuleFromTextRaw（:162-266）
- 图片合成三级降级（lib-capture.js:1-20）：S1 同页连续→一次矩形裁剪；S2 跨页→按块裁剪纵向拼接；S3 定位失败→整页兜底；统一产物 questionImageId=材料+题干+全部选项同框（:6）；**零泄题铁律**：题底必须止于"正确答案/解析"标记行之前（:13-14）
- html2canvas 仅用于 PDF 导出栅格化（app.js:7190,7238），不用于题目图合成
- **UI 文案与实现不符**：写"前 60 页内切题"（app.js:5163），实际遍历全部 numPages（app.js:5880）
- 扫描版 PDF 完全不支持（app.js:5908-5911），无 OCR-based PDF 兜底
- OCR 多题切题靠正则启发式（app.js:6175-6215），题号格式非标准即整页塌成一题

### 新版
- web/import-files.mjs（182 行）**只读文件→文本，不改任何应用状态**（:140 注释）
- PDF：pdfjs-dist@4.10.38 **CDN 动态 import**（:5,:54），≤50 页（:90），按 y 坐标重组行（:61-76）
- Excel：SheetJS xlsx@0.20.3 **CDN script 标签**（:7,:114），逐工作表转 CSV（:118-122）
- OCR：web/ocr.mjs（55 行）Tesseract.js@6.0.1 **从 jsdelivr CDN 动态插入 script 标签**（:2,:10-13），worker 与 core 也来自 CDN（:19），chi_sim+eng 运行时下载；离线明确报错"当前离线，识别组件尚未加载"（:9）；每批 1-6 张、单张 ≤10MB（:30-31）
- **列名映射**：study.mjs:14-22 headers 别名表 + headerKey 归一（忽略大小写/括号/空格）；duration() 支持 mm:ss / 90分钟 / 90秒（:29-42）；训练报告导入支持带表头 CSV/TSV、键值文本、散文本三形态（:109-174）
- 指纹查重：question-files.mjs questionFingerprint / sameImportedQuestion
- 图片修补：matchImageRepair / repairedImageMap / sharedMaterialCandidates（question-files.mjs）
- 旧备份导入预检 legacy-adapter.mjs:19-115 prepareLegacyImport：状态 4 类 converted / warning / removed-field / skipped（:25-27），UI 文案"已转换/待核对/已清除字段/已排除记录"；文件 ≤40MB；别名映射 questionId→id、topic→point、choices→options（:10）；关卡/状态非法时复位为"待复盘"而非判掌握（:67-68）；合并不新增新题验收成绩
- 暂存：import-staging.mjs IndexedDB 暂存原始文件（:10），上限 60MB
- 题面完整性统一判定：question-content.mjs（53 行）resolveQuestionContent，被重做页、旧备份预检、统计三处共用

---

## 5. 内容库真实体量（脚本实测）

| 项 | 旧版 | 新版 |
|---|---|---|
| 资料分析末端考点节点 | 59（ZL_POINTS 11 章，lib-ziliao.js:13-26） | 59（pedagogy/lib-ziliao.mjs，README:47 自述"旧版宣传 58，这里保留全部实际内容"属实） |
| 方法卡 | 59（41 招式卡 + 18 公式卡） | 41 招式卡 + 29 题型走查 + 330 知识专题 = 400 条（method-knowledge.mjs:32-36） |
| 成语 | 775 条 / 22 组 / 1116 注释 | 775 条 / 22 首字母组 |
| 实词 | 397 词 / 633 真题例句 / 6524 条出处 | 397 条 |
| 主题组（花生十三） | 无 | 81 组 / 993 条（成语 67 + 实词 14） |
| 判断推理树 | 5 组/235 叶 + 类比 7 组/190 叶 + 推推 5 组/126 叶 | 承接为知识专题 330 条内 |
| 言语树 | 8 组/349 叶 | 承接 + 题型走查 29 套 |
| 数量/易错 | 6 组/266 叶 + 6 组/48 叶 | 承接 |
| 坑点库 | ZL_TRAPS 4 关；TRAP_PRESET_KB 117 考点；POINTS_BY_MODULE 133 考点；POINT_KB 83 考点 | 承接 + 修正明显数学错误 |
| 复盘提示词 | 17 条（lib-prompts.js:20） | 六段提示卡（题型走查 29 套内） |
| 参考卡/来源 | 来源仅在 lib 文件头注释（牟立志 lib-ziliao.js:3、程意 lib-panduan.js:3、张弓 lib-yanyu.js:3、粉笔实词库 lib-shibi.js:3、刘义恒 lib-tuitli.js:3、聂佳 lib-leibie.js:3），**运行期无 source 字段** | reference-content.mjs 301 张参考卡 / 10 个来源；word-bank.json sources 带 sha256 + URL |
| 变式题 | 12 道人工预置（data.js:156） | 计算选项训练五类模拟 + 找数专项 |
| 找数素材 | 12 题（data.js:266） | 12 份（web/data/find-bank.json） |
| 历史线索 | 无 | 805 条（web/data/history.json） |
| 全文搜索 | **单库制**：方法库按 tab 分发（app.js:860-866），搜索只过滤当前 tab；成语/实词两库独立切换 → **无跨库统一全文搜索** | 朴素 String.includes，无倒排索引/分词/排序（method-knowledge.mjs:45-46；word-library.mjs:22；collection-filters.mjs:12-13） |

---

## 6. 统计与可视化

### 旧版
- aggregateByPoint（app.js:4898-4909）：只计指定模块；w.point 不在枚举内归"其他"；输出顺序=枚举顺序，"其他"排最后；只输出 count>0
- aggregateByCause（app.js:4912-4929）：资料分析取 w.cause（缺省"待补填"）；其余模块把 cause=="计算错" 或 (cause空 && calcCause有) 归并为"计算错"；字典内按 CAUSES_BY_MODULE 顺序在前，字典外按数量降序、同数按 zh 排
- 漏斗引擎 funnelVerdict（app.js:4957-4965）：R1 待复盘>40%→去复盘；R2 进入关1≥5 且通过率<60%→去归类统计
- **无任何图表库**：可视化全是 CSS——.hbar-row/.bar 纯 CSS 柱状（app.js:5019-5035）、近 8 周 56 格 CSS 热力（:5048-5056）

### 新版
- 错因与训练统计页（线上实测）：归类题数 90 道、复盘次数 69 次、归类待核对 90 道、关联题期内答错次数 4 次、明确同错因失败次数 0 次、独立复发题数 0 道
- 行为证据统计：中位用时 median()（module-insights.mjs:49）、attemptSummary（:52）；重复失败=同题同考点同错因 ≥2 次明确独立失败（module-insights.mjs:81-83 repeatIds；review-insights.mjs:55 统计口径明文）
- 纠正进展状态机 module-insights.mjs:72 CORRECTION_LABELS
- Excel 导出 20+ 张分表（review-insights.mjs:47-56）；词语摘录、个人卡片、复盘记录分开导出

---

## 7. 数据安全、导出与同步

### 旧版
- 自动备份三线（app.js:6823-6832）：① 版本变自动下载全量含图 JSON；② Chrome/Edge 用 File System Access API 固定文件静默覆盖（showSaveFilePicker :6952-6959，fileHandle 存 IndexedDB kv，写入时 queryPermission/requestPermission+createWritable :6985-6999，不支持降级自动下载 :7025-7031）；③ 站内 IndexedDB 环形快照 3 份、10 分钟节流（:6835, :6904-6927），**只存 state 不存图**
- 五种导出：JSON（含 base64 `_images`，collectExportImages app.js:1090-1109）、CSV（:7171）、XLSX（:7177）、PDF（:7187，html2canvas scale=2 + jsPDF A4，按题目块分页不切文字）、打印版（:7252，**仅 PDF 失败兜底，UI 无独立入口**）
- 冲突：doBackupImport（app.js:7345-7381）merge 按 id 去重 + records 按 JSON 去重 + daily 取每日 max；overwrite 整体覆盖；高 schemaVersion 拒绝导入（:7323-7327）
- **多设备同步 = 手动导出/导入 JSON**（app.js:5231-5233 文案自称"多端同步"，实为人工搬文件），无服务器、无账号、无登录

### 新版
- 生产采用 Sites 私有访问 + 平台登录身份；API 按平台注入的用户ID隔离（build.mjs:44 读 `oai-authenticated-user-id`）；无有效 userId → 401"请先登录后再同步"（api.mjs:37-38）
- **另有浏览器端云通道**：workbuddy-cloud-sdk（WorkBuddy 账号 OAuth / 微信网页授权 / 手机验证码，cloud-runtime.mjs:47-114）
- D1/R2 上限：state 单份 4MB、legacy 单份 40MB（api.mjs:56）；state 分片写 D1（每片 ≤200000 字符），legacy 整体写 R2（cloud-store.mjs:45-56）
- **409 冲突**：写前比对 oldHead.revision（cloud-store.mjs:44）；UI 弹"同步遇到另一份更新"，按钮只有"导出本机完整备份"与"加载云端版本"（app.js:555）
- **历史版本恢复**：保留最近 20 个被替换版本（cloud-store.mjs:34 LIMIT 20；cloud-runtime.mjs:12 HISTORY_LIMIT=20）；UI 列出"版本 N · 时间 · 留存"、预览数量对比表、**必须先下载恢复前完整副本并勾选确认**才能恢复（app.js:700-735）
- 修改先写本机缓存再提交服务端；网络恢复可重试同步；**这不是离线安装包，首次打开仍需网络**（README:90）
- 已知问题：D1 state_chunks 与 R2 对象**无清理逻辑**，每次同步留一份完整副本（cloud-store.mjs:45-60）；drizzle 迁移表名与前端实际用的 study_snapshots/study_history 不一致（db/schema.ts:3-23 vs cloud-runtime.mjs:10-11）

---

## 8. 交互与体验细节

### 旧版
- 底导航 5 tab：今日任务 / 复盘 / 训练 / 统计 / 数据（index.html:25-31）
- 移动/iPad：viewport meta 含 viewport-fit=cover（index.html:8）；style.css 仅 5 个 @media（min-width:721px :267、max-width:560px :300、max-width:520px×2 :544,:573、max-width:420px×2 :480,:513）；**无 iPad 专用断点(768/1024)**，靠 auto-fit grid 撑
- 触控：仅 canvas-overlay.js 有 pointerdown/touchstart/touchmove/touchend（:632-640），主 UI 无任何 touch 事件
- 计时：只有找数专项 30 秒倒计时（app.js:4348-4355）；复盘耗时 costSec 仅坑位层开启时采集（app.js:3481-3484），而坑位层**默认关闭**（lib-schema.js:45 TRAP_DEFAULT_MODE="old"）→ 默认 costSec 恒 0
- 线上实测（V4.1.3）：首屏为版本更新公告 + 13 道错题提示 + 底部导航；复盘页有 6 个下拉筛选（模块/状态/考点/错因/套卷/导入日期）+ 关键词框；统计页顶部 5 个指标卡（待复盘 0 道、已掌握 0 道、闭环率 0%、找数近 30 题正确率 —、连续训练 0 天）+ 周提分报告条；训练页 3 个区块（间隔复习 / 找数专项 30秒每题 / 词库 775 成语 + 397 实词）；数据页为批量导入 Excel/CSV + PDF 套卷导入
- 线上实测复盘弹窗：0. 隐藏答案·独立重做 → 选 A 触发"❌你选了 A，与正确答案不符——必须填完下方复盘步骤才能提交（错因/题型/触发链等必填字段一段不能少；关闭·切页·跳题·换弹窗·直接标记完成均已锁定）"；上方有"✅答案揭晓（判定后可见·对照写复盘）"复选框；错误区块显示"我的答案 A | 正确答案 B"；下方 1 资源分析复盘（先分"做错了"还是"做错了"）/ 2 错因定位（选）/ 3 复盘要点 / 4 提交复盘（关1·当天）；五步法强制勾选 5 个 checkbox（读题圈单位/判题型/选方法估算/算数数位对齐/检查方向单位数量级）+ 触发链填空 + 下次动作

### 新版
- 左侧栏 5 入口：今日训练 / 训练记录 / 全题复盘 / 模考战术 / 周验收（app.js:46）；另有 4 个 hash 辅助页 学习设置 plan / 历史线索 history / 练习室 practice / 错因与训练统计 causes，**不在侧栏**
- **方法库、词库、统计导出、学习提醒也不在侧栏**，藏在全题复盘页工具栏（features.mjs:99 libraryToolbar：继续原题复习/新增题目/批量添加/诊断线索/错因与复习统计/成语与实词/方法库与提示卡/统计导出/学习提醒）
- 今日训练时间预算 app.js:86-107：base=[90,90,75,45,30,30]（资料/言语/判断/政治常识/复测与总结/机动，:89）；focus 变体 verbal=[60,120,75,45,30,30]、reason=[60,90,105,45,30,30]（:90-91）；缩放 floor(n/360*dailyMinutes)，余数全给资料分析（:105-106）；dailyMinutes 默认 360（engine.mjs:12）
- 模考日由 mockDayTasks 替换（paper-feedback.mjs:10-28）：整卷 120 + rest 按权重[90,60,45,30,15]/240 分配为重点复盘/问题练习/知识保分/到期复习/整理；容量 < 整卷时限直接拒绝压缩（:15）
- 线上实测（分享码实例，数据几乎为空）：
  - 今日训练：右上考试选择器（海南省考/国考/职测A/职测C）+ 学习设置按钮；"把练习，变成考场得分"；整卷目标 70/100、连续 3 份同模板限时新卷验证；作答预算 110 分钟，另留 10 分钟涂卡核对
  - 训练记录：批量导入报告 / 记录训练；筛选=关键词 + 模块 + 熟悉度 + 有效性 + 起止日期 + 重置
  - 全题复盘：新建动作；接着上次继续（复盘草稿 5 项，保存本轮答案、归因与笔迹·同一账号可接着做 / 训练错题回流：找数、计算和外部训练的错误统一收回。先补齐题面，再独立重做）
  - 模考战术：110 分钟答完，留出涂卡时间；作答与检查 110 分钟 / 涂卡与核对 10 分钟 / 当前目标 70/100；开始纸卷模拟
  - 周验收：方法有效，要看新题结果；本周只抓三件事（一项改善/一项问题/一项调整）；原题复盘·近7天与前7天 + 查看统计与导出
  - 错因与训练统计：归类题数 90 / 复盘次数 69 / 归类待核对 90 / 关联题期内答错 4 / 明确同错因失败 0 / 独立复发 0
  - 学习设置：称呼、每天可用时间 360 分钟、备考窗口 2027/03/01–2027/03/15、启用数量关系专项训练（默认关闭，整卷仍可记录数量）
- 响应式断点：styles.css 1800/1200/1000/761-1023/760/430 + prefers-reduced-motion；theme.css 900/760/560/420；redo-workbench.css:96(760)；question-ink.css:31(760)；ink-canvas.css:21(600)；question-capture.css:17,22(600/760)；word-library 900/560
- 通知/推送：前端 reminders.mjs + notification-worker.js + 后端 backend/reminders.mjs（@block65/webcrypto-web-push 加密订阅校验、北京时间到点判定、定时发送）；**当前未启用**：需 env.VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY + VAPID_SUBJECT 且 PUSH_SCHEDULER_ENABLED==='true'（backend/reminders.mjs:12），仓库无 .env 无任何 VAPID 值，UI 显示"发送服务：未配置"并禁用订阅按钮（web/reminders.mjs:7）

---

## 9. 安全与工程质量风险

### 旧版
1. **JS 注入（真 XSS 面）**：统计页把用户数据拼进 inline onclick 单引号属性——app.js:5020 `onclick="startRescreen('${mod}','${p.point}','')"`、:5033 `onclick="startRescreen('${mod}','','${c.cause}')"`、:5034 `onclick="toggleCauseDetail('${key}')"`；esc() 只转义 & < > "（app.js:19-20），**不转义单引号**；考点/错因可由 Excel 任意文本进入 w.point/w.cause（app.js:6658,6723）→ 含 `'` 即可闭合属性执行任意 JS
2. 全局变量滥用：76 个顶层 const/let/var + 335 个 function 全挂全局，命名靠 TRAP_/ZL_/ML_ 前缀人工防撞（lib-trap.js:12 自述）
3. localStorage 容量瓶颈：整份 state 序列化单条 localStorage（app.js:1828），5MB 上限；写失败提示"本机存储空间不足"（app.js:1830-1838），启动剔除污染的 state._images（app.js:1799）
4. 无服务端、无账号、无登录、无云同步
5. **无任何自动化测试与 CI**
6. AI/自动出题 = 0：变式题仅 12 道人工预置，找数专项仅 12 题

### 新版
1. drizzle 迁移表名与前端实际用的 study_snapshots/study_history 不一致 → 迁移不能为真实数据路径建表
2. D1 state_chunks 与 R2 对象无清理逻辑，每次同步留一份完整副本（backend/cloud-store.mjs:45-60）
3. Web 版 OCR/PDF/Excel 全部走公网 CDN，离线不可用
4. Web Push 整链未启用（无 VAPID 密钥、无调度开关、无触发器）
5. iOS 仅未签名未编译工程，真机零验证
6. 生产必须联网 + 平台登录
7. README:91「未提供历史版本管理界面」与实际 UI（app.js:700-735）矛盾；README:93 漏 /api/history
8. 搜索为朴素 includes，无索引/分词/排序
9. 动态推题未恢复（README:55）
10. 大文件超长行模板字符串：app.js 736 行/121,796 字节、redo-workbench.mjs 290 行/65,043 字节、features.mjs 65,648 字节、reference-content.mjs 528KB 单行 JSON → diff/评审/合并成本高
11. `npm run check` 只查 dist 不查 web
12. demo-ui/ 与 web/demo/ 与 dist/demo/ 三处重复资源

---

## 10. 线上实测对照补充（非源码可得的体验差异）

| 维度 | 旧版 | 新版 |
|---|---|---|
| 首屏 | 版本更新公告占据首屏，用户要先读一大段 changelog 才能进入 | 今日训练直接给"把练习，变成考场得分"+ 目标分与时间预算 |
| 导航 | 底部 5 tab，单页内切换，无 URL 状态 | 左侧 5 入口 + hash 路由，浏览器前进后退可用；4 个辅助页隐藏 |
| 库入口 | 词库在训练页内，方法库在复盘弹窗里"方法库见「方法库」"文字指引 | 9 个工具按钮挤在全题复盘页工具栏，方法库/词库/统计导出/提醒全塞一个页面 |
| 数据密度 | 表格型筛选，13 道题密度高，页面紧凑 | 大字号 + 卡片 + 大量留白，单屏信息量低，需要滚动 |
| 目标感 | 无分数目标概念 | 70/100 目标、110+10 分钟预算、连续 3 份同模板验证 |
| 空态 | 有数据（13 道种子错题） | 几乎全空（0 组训练、0 条记录），大量空态提示 |
| 复盘入口 | 点题目 → 弹窗内完成全部流程，路径短 | 复盘草稿、题库、动作、回流清单分散在"接着上次继续"四个卡片 |
| 图表 | CSS 柱状 + 56 格热力 | 无图表库，但数字卡片（90/69/90/4/0/0）口径写明 |

---

## 11. 结论性事实（供报告引用）

1. **旧版的三关闭环是真做了且防作弊扎实**（单一推进入口 applyGateLogic、关3错回炉、关2错缩回、蒙对不推进、选方法才判分）——这一点旧版不输新版。
2. **旧版产品文档有 3 处与源码不符**：宣称"艾宾浩斯式复习调度"实际只有硬编码 3/7 天；宣称"4 级掌握程度"实际只有 3 态；宣称"画布裁切"实际指的是 OCR 裁图（app.js:6307）而非手写批注层（canvas-overlay.js）。文案"前 60 页"与实际遍历全部页不符。
3. **新版的防看答案是结构性的**，旧版的防看答案是条件性的（隐藏了答案/解析/坑点，但提前暴露了考点和原错因）。两者都做到了"提交前不显示正确答案"，但新版的隔离路径更完整（答案/旧笔记/方法卡三闸门 + 提交后冻结 + 过程证据三重条件）。
4. **新版是全栈产品，旧版是单机工具**。新版把"整卷时间策略、涂卡核对、目标分验证、新题迁移验证"都纳入了，这是旧版完全没有的维度。旧版只有"单题三关"。
5. **两者都缺真实自动化验收与提分效果验证**，只是新版有 284 项测试 + 38 个端到端脚本可跑，旧版 0 测试。
6. **旧版的离线能力是真的**（19MB 全 vendor，断网全功能）；新版 Web 版强依赖 CDN 首次联网，但 mobile 独立版已把依赖全量 vendor（55MB）——只是还没编译签名。
7. **旧版有真实 XSS 面**（inline onclick + 不转义单引号 + Excel 可注入考点/错因），新版未见同类问题。
8. **两者的内容库体量基本对等**（59 末端节点、775 成语、397 实词、41 招式卡同源），新版的增量在：330 条知识专题 + 29 套题型走查 + 81 个花生十三主题组 + 805 条历史线索 + 来源带 sha256 溯源 + 明显数学错误修正。
9. **旧版的"多端同步"是文案障眼法**（app.js:5231-5233），实为手动搬 JSON；新版是真同步但要求登录+联网。
10. **两者都缺动态推题**（新版 README:55 明示未恢复；旧版变式题仅 12 道人工预置）。
