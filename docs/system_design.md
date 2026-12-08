# 系统改造设计：全局 X 退回 + 复盘闭环补材料优化

- 项目：`/Users/admin/WorkBuddy/xingce-coach`，v4.12.1，Node.js 纯前端 + 轻量后端
- 分支：`codex/complete-review-workflow`，基线提交：`84a9b78`（盘点时工作区干净，仅有未跟踪的 `.workbuddy/`、`.tmp/` 等）
- 范围：**只盘点与设计，不改代码、不跑改文件命令、不 commit、不部署**
- 语言约束：本文仅描述全局单一 `#modal`（`<dialog>`）体系；`mobile/`、`demo-ui/` 为独立副本，不在本次链路内（见「待明确」）

---

## Part A：系统设计

### 1. Implementation Approach（实现方案总览）

#### 1.1 核心技术难点

| 难点 | 说明 | 设计取舍 |
|---|---|---|
| **X 语义分叉** | 右上角 `icon-btn[data-action=close]` 与 footer「取消/关闭/取消」文字按钮**共用 `data-action="close"`**，全局只有一条委托（`app.js:695`），无法区分 | 只给右上角 X 换 `data-action="back"`（或加 `data-x="1"` 标记）；footer 文字按钮保持 `close`，破坏性确认的取消=关闭不变 |
| **modal 是单一复用节点** | 全流程共用一个 `<dialog id=modal>`，`openModal()` 每次覆盖 `innerHTML`，没有"多窗口"栈 | 建**逻辑上下文栈** `modalStack`（内存数组），不落盘；帧里存恢复闭包 `restore`，X/Esc→`back()` 按帧恢复 |
| **异步 close 竞态** | `dialog.close()` 的 `close` 事件异步派发，上一轮已用 `if(!modal.open)close()`（redo-workbench:164-166）守卫 | 任务链回退**不调 `dialog.close()`**，直接 `openModal` 覆盖内容，从根本上避免 close 事件清掉新会话；仅根帧/叶子弹窗用 `closeModal()` |
| **补材料不误降级** | 现状点 repair 立刻 `repairExposed=true; mode='hinted'`，与 PRD「未看答案保持 independent」冲突 | 把降级触发点从"点补材料"改为"实际展开标准答案区"；onSaved 载荷新增 `answerViewed` |
| **计时与草稿** | 工作台计时靠 `setInterval(tick+persist)`，草稿在 localStorage + `reviewDrafts`；补材料往返不能丢答案/计时/滚动/批注 | 利用既有 `close()`→`stop()` 暂停计时 + `persist()` 落盘；回退时 `workbench.open()` 走标准恢复路径读草稿与 view |
| **precheck 自动消失** | `rw-content-status` 来自 `precheckQuestionContent()`，内容补齐后需自动消失 | 不新增触发点：回原位时 `question()` 读新题面、`render()` 重算 `precheck()` 即自然消失，测试断言即可 |
| **PDF 批次进度保留** | `preview()` 的勾选/编辑在 `rowValues` + `batch` 闭包，直接 close 会全丢 | batch 状态提升到 `createQuestionCapture` 闭包 `importFlow`；X 回退走 `resumeBatch` 复用，不重新解析 |

#### 1.2 框架与库选型

- **不引入任何新依赖**。全部改造基于现有原生 `<dialog>` + 事件委托 + ES module 体系。
- 复用现有能力：
  - `structuredClone`（草稿/快照深拷贝，已在用）
  - `localStorage` + `reviewDrafts`（草稿持久化，已在用）
  - `performance.now()` 计时（已在用）
- 测试沿用 Playwright（`tests/*-browser.mjs`）与 node:test（`npm test` 423 项），新增用例不改测试框架。

#### 1.3 架构模式

- 保持现有 **事件委托 + 工厂函数注入 ctx** 模式：`createStudyFeatures(ctx)` → `createRedoWorkbench(ctx)` / `createQuestionCapture(ctx)`，ctx 由 `app.js` 统一注入。
- 新增 ctx 能力：`pushContext` / `back` / `clearContext`（导航），`capture.dispose`（幂等清理），`workbench.pause` / `markAnswerViewed`（回退辅助）。
- 导航决策集中在 `app.js` 的 `back()`，符合"单一决策点、各模块只声明帧"的高内聚低耦合原则。

---

### 2. File List（文件清单）

> `web/` 为唯一源码源；`dist/` 为入库产物。`npm run build` 会以 `web/` 全量覆盖 `dist/` 并重算指纹与 `scripts/build-stats.json`（**本轮不跑**，详见任务 T05）。

#### 2.1 源码改造文件（web/）

| 文件 | 改动要点 |
|---|---|
| `web/app.js` | ① `openModal` 的右上角 X 改为 `data-action="back"`（footer 文字按钮不动）；② 新增 `modalStack` + `MAX_STACK`；③ 新增 `pushContext/back/clearContext/closeModal`；④ `performAction` 增加 `action==='back'` 分支；⑤ 增加 `dialog 'cancel'` 监听→`preventDefault()+back()`（Esc 统一）；⑥ 注入 ctx 新方法 |
| `web/redo-workbench.mjs` | ① 导出 `pause()`、`markAnswerViewed(id)`；② repair 三入口去掉立即 `repairExposed/mode` 降级，增加 pushContext(capture 帧) 的触发参数；③ close 事件守卫保持并复检；④ 计时暂停/恢复显式化（pause 调 tick+persist+stop） |
| `web/question-capture.mjs` | ① `open(id,{...returnTo})` 增 `answerViewed` 采集：标准答案区 details 展开即置位，`toggle` 监听；② onSaved 载荷扩展 `answerViewed/section/active`；③ `dispose()` 幂等清理 abort/crop；④ `openImport`/`preview` 状态提升为 `importFlow`，`preview` 的 X/取消走 back，支持 `{resumeBatch,active}` 复用 |
| `web/features.mjs` | ① `capturedQuestion` 按 `answerViewed` 决定是否 `markAnswerViewed`；② 补 `material-gap`/practice `repair-options`/`repair-crop` 漏传的 `returnTo`；③ `openQuestion`/`openOriginal` 统一 pushContext；④ context 注入 `pushContext/back/clearContext` |

#### 2.2 仅新增/调整测试（不改源码）

| 文件 | 用途 |
|---|---|
| `tests/back-navigation-browser.mjs`（新） | 三条主路径 + Esc + 栈深/去重 + 破坏性确认不被劫持 |
| `tests/redo-precheck-browser.mjs`（改） | 更新"点 repair 立即降级"的旧断言为"按 answerViewed 降级" |
| `tests/capture-repair-browser.mjs`（改） | 增补 `answerViewed` 与 `resumeBatch` 断言 |
| `tests/completion-browser.mjs` / `tests/browser.mjs` | 回归：确认弹窗 X/取消仍=关闭、主流程不退化 |

#### 2.3 dist 同步（T05 统一处理，本轮不动）

- `dist/app.js`、`dist/features.mjs`、`dist/redo-workbench.mjs`、`dist/question-capture.mjs`、`dist/index.html`
- `scripts/build-stats.json`：**已提交状态，不得为对齐指纹被改动**。

---

### 3. Data Structures and Interfaces（数据结构与接口）

> Mermaid 类图见 `docs/class-diagram.mermaid`。

#### 3.1 上下文栈帧 `ContextFrame`（app.js 内存，不落盘）

```js
/**
 * @typedef {Object} ContextFrame
 * @property {'workbench'|'capture'|'batch_source'|'batch_review'|'info'|'form'|'confirm'} kind
 * @property {'workbench'|'review'|'practice'|'batch_list'|''} returnTo  该帧"上一步"的目标
 * @property {Object} snapshot  恢复该帧的最小数据（见 3.4）
 * @property {Function|null} restore  async ()=>void；回退到本帧时调用；根帧为 null
 */
let modalStack = [];        // 只装任务链帧；叶子弹窗(info/form/confirm)不入栈
const MAX_STACK = 4;        // 栈深上限，超限时丢栈底
```

**入栈/出栈时机**：

| 时机 | 操作 |
|---|---|
| `workbench.open()` 打开工作台 | push `{kind:'workbench', returnTo:来源页(默认 practice), snapshot:{ids,index,kind}, restore:null}`（根帧） |
| `capture.open(id,{returnTo})` 由工作台 repair 触发 | push `{kind:'capture', returnTo:'workbench', snapshot:{questionId,section}, restore:()=>openOriginal([id])}` |
| `material-gap` 从复盘页进入 | push `{kind:'capture', returnTo:'review', restore:()=>ctx.render()+回复核页}` |
| `openImport()` step1 | push `{kind:'batch_source', returnTo:'', restore:null}`（根帧） |
| `preview()` step2 | push `{kind:'batch_review', returnTo:'batch_list', snapshot:{active}, restore:()=>openImport({resumeBatch:batch,active})}` |
| `back()` 命中 capture/batch_review | pop 栈顶 → `dispose()` → `restore()` |
| `back()` 命中 workbench 根帧 | `pause()` → 清栈 → `closeModal()` |
| 普通 `$('#modal').close()` 到底 / 路由 `hashchange` | `clearContext()` 清栈 |
| 表单/确认/信息弹窗 | **不入栈**；其 X → `back()` 无任务帧 → `closeModal()`（=原位关闭） |

#### 3.2 `back()` 决策算法（app.js 唯一决策点）

```js
async function back(){
  const el = $('#modal');
  if(!el?.open) return;
  const frame = modalStack.at(-1);
  if(!frame){ return closeModal(); }                 // 叶子弹窗/确认：原位关闭，不导航
  switch(frame.kind){
    case 'workbench': {                              // 根任务帧：暂存退回来源
      workbenchProxy?.pause?.();                     // saveFields+persist+stop
      modalStack.length = 0;
      closeModal();                                  // 触发 close 事件→焦点恢复
      notify('本轮已暂存，下次可继续');
      return;
    }
    case 'capture':
    case 'batch_review': {                           // 任务链回退：不调 dialog.close()
      modalStack.pop();
      captureProxy?.dispose?.();                     // abort/crop 清理，避免泄漏
      await frame.restore?.();                       // 内部 openModal 覆盖内容
      return;
    }
    default:
      return closeModal();
  }
}
```

- `closeModal()` = `$('#modal').close()`，统一走既有 `close` 事件（focus 恢复）。
- **去重防循环**：`pushContext` 若新帧与栈顶 `kind+snapshot` 相同则替换不新增；连续两次 gate 不产生环。
- **Esc**：`modal.addEventListener('cancel', e=>{ e.preventDefault(); back(); })`，与 X 完全同一路径。

#### 3.3 ctx 新增方法签名

| 方法 | 签名 | 说明 |
|---|---|---|
| `pushContext` | `(frame:ContextFrame)=>void` | 入栈，去重 + 栈深上限 |
| `back` | `()=>Promise<void>` | 统一回退 |
| `clearContext` | `()=>void` | 清栈 |
| `capture.dispose` | `()=>void`（question-capture 内） | 幂等 abort+crop.destroy |
| `workbench.pause` | `()=>void`（redo-workbench 内） | `saveFields()+persist()+stop()` |
| `workbench.markAnswerViewed` | `(id:string)=>void`（redo-workbench 内） | 设 `draft.repairExposed=true; fields.mode='hinted'; persist()` |

#### 3.4 快照字段统一口径

- `snapshot` 只放"恢复该帧所需最小数据"，**不复制整个 draft**（草稿以 localStorage 为准）：
  - 工作台：`{ids,index,kind}`
  - capture：`{questionId,section}`
  - 批次核对：`{active,rowSignature}`
- 草稿持久化 key（保持现状，不新增）：
  - `zhijin.redo.draft.v1:${id}`（工作台草稿，含 `fields/committed/elapsedMs/repairExposed/view`）
  - `zhijin.ink.v1:${qid}:${attemptId}` / `zhijin.question-ink.v1:${qid}:${attemptId}`
  - `state.reviewDrafts[id]`（远程草稿，经 `draftBridge`，800ms 防抖）
  - 纸卷计时 `zhijin.timer.v1` 与本次无关，不接入

#### 3.5 onSaved 载荷扩展

```js
// question-capture submit 末尾（原 298 行）
ctx.onSaved?.({
  ids:[q.id], added: old?0:1,
  ...(returnTo ? {returnTo} : {}),
  answerViewed,        // 新增：本轮是否展开过标准答案区
  section,             // 新增：'material'|'options'|'crop'|'question'
  active               // 新增（仅批次）：当前题序号
});
```

#### 3.6 returnTo 枚举值（全局统一）

| 值 | 语义 | 消费方 |
|---|---|---|
| `'workbench'` | 保存后回重做工作台原作答点 | `features.capturedQuestion` → `openOriginal` |
| `'review'` | 回复核/复盘页 | `capturedQuestion`（当前仅 render，需补显式回复核页） |
| `'practice'` / `''` | 回练习室 / 原位关闭 | 默认 |
| `'batch_list'` | PDF 批次核对回批次列表 | 由 `modalStack` 帧的 returnTo 表达，非 onSaved |

---

### 4. Program Call Flow（程序调用流程）

> 完整三路径时序图见 `docs/sequence-diagram.mermaid`。此处给出关键流程摘要。

#### 4.1 补材料不误降级（核心判定）

```
repair 点击 → saveFields + persist（计时停）→ modal.close → openQuestion(id,{section,returnTo:'workbench'})
   → capture.open：答案区 details 默认关闭 → answerViewed=false
   → 用户展开 [data-capture-section="answer"] 才置 answerViewed=true
   → 提交 → onSaved({returnTo,answerViewed,...})
   → features.capturedQuestion：
        answerViewed ? workbench.markAnswerViewed(id) : 保持 draft.mode
   → openOriginal → workbench.open() 恢复草稿 → precheck 重算 → rw-content-status 消失
```

- `commit()` 现有守卫 `if(draft.repairExposed && f.mode==='independent') throw` **保留**，作为二次兜底；只是 `repairExposed` 现在仅在看过答案后置位。
- 结果：仅补题面/裁切/选项图且未看答案 → 可继续 `independent`；展开标准答案区 → 降级 `hinted`。

#### 4.2 计时暂停/恢复（复用既有机制）

- 进入补材料：`modal.close()` 触发 `close` 事件 → redo-workbench `close()` → `tick()`（结算累计）→ `stop()`（`clearInterval(clock)`）→ `persist()`。
- 补材料期间：`clock=null`，`elapsedMs` 冻结 → 计时暂停。
- 回原位：`workbench.open()` → `render()` 末尾 `if(!committed){ lastTick=performance.now(); clock=setInterval(tick+persist,1000) }` → 从 `elapsedMs` 续做。
- 新增 `pause()` 只是把"结算+落盘+停表"显式暴露给 `back()`，逻辑与 close 一致，不重复计时。

#### 4.3 与异步 close 竞态共存

1. `back()` 命中任务链帧时**不调用 `dialog.close()`**，用 `openModal` 直接覆盖 `innerHTML`，`modal` 全程 `open=true`，因此**不会**触发 redo-workbench 的 `close` 事件守卫，也不会触发 features 的 `modal close → draftBridge.flush()+render()`（避免多余重绘/竞态）。
2. capture 的清理改由显式 `dispose()` 完成（原 `show()` 里 `addEventListener('close',{once:true})` 仍保留作兜底；`dispose()` 幂等，重复调用无害）。
3. 根帧 `workbench` 与叶子弹窗仍用 `closeModal()`（正常 `close` 事件路径），与既有 `focus` 恢复、`MutationObserver`/`if(!modal.open)close()` 守卫全部兼容。
4. 回归验证：补材料保存后快速点 X、以及 X 后立即重开工作台，不得丢失草稿（`tests/redo-precheck-browser.mjs` + 新用例覆盖）。

---

### 5. Anything UNCLEAR（待明确事项 + 默认建议）

| # | 歧义 | 默认建议 |
|---|---|---|
| U1 | "标准答案区"的精确定义 | 以 `question-capture` 的 `<details data-capture-section="answer">`（"分类、答案与来源"，含 `correctAnswer`）**从关闭→展开**为准；`section='options'/'crop'/'material'` 打开时不算看答案。若产品认为"看到 correctAnswer 文本即算"，可改为字段可见性检测 |
| U2 | `mobile/`、`demo-ui/` 是否有同类 X | 本次只改 `web/` 主应用；两处独立副本不在链路内，若需一致另立任务（当前 PRD 语境为 web 应用） |
| U3 | 破坏性确认弹窗的 X | PRD 已拍板=关闭不导航。设计里 `confirm` 不入栈，X→`back()`无帧→`closeModal()`，天然满足；**不改 footer 取消按钮** |
| U4 | 根帧工作台 X 是否弹二次确认 | PRD 决策 8：自动暂存 + 轻提示，不弹确认。设计采用 `pause()+notify` |
| U5 | `material-gap` 回复核页的 restore | 当前 `capturedQuestion` 对 `returnTo:'review'` 无显式动作（仅 render）。设计补一个 `restore:()=>{ ctx.render(); 定位原复盘卡片 }`，若产品接受"停留复盘页即算回复核"可简化为 render |
| U6 | 栈深上限/去重阈值 | `MAX_STACK=4`，`kind+snapshot` 相同则替换；用户连点多帧时丢栈底，防循环 |
| U7 | 批次核对"当前题"定位 | 回退时 `restore` 传 `active`，`openImport({resumeBatch,active})` 高亮/滚动到该题（复用 `navigate` 的 `aria-pressed` 与 `scrollIntoView`），不回第一题 |
| U8 | `build-stats.json` 与指纹 | **本轮绝不跑 `npm run build`**。T05 用"手工同步 dist 主文件 + `npm run check`/`npm test`"；若必须跑 build，跑前 `git diff` 记录，跑后用 `git checkout -- scripts/build-stats.json` 恢复，并确认 dist 指纹副本差异符合预期（详见 T05 说明） |

---

## Part B：任务分解

### 6. Required Packages（依赖）

无新增第三方依赖。现有依赖保持不变：

```
- esbuild@0.28.2: 构建（本轮不跑 build）
- playwright@^1.65.1: 浏览器回归测试
- drizzle-orm@0.45.2 / drizzle-kit@0.31.10: 仅后端数据层，本轮不涉
```

### 7. Task List（按依赖顺序，≤5 任务，每任务含 ≥3 文件）

#### T01 — 导航内核：X/Esc 统一 back() + 上下文栈框架
- **优先级**：P0
- **依赖**：无
- **源文件**：`web/app.js`（主改）、`web/index.html`（如需为 X 加 `aria-label="返回上一步"`/提示位）、`tests/browser.mjs`（增加 X→back 基础断言）
- **要点**：
  1. `openModal` 右上角 X 改 `data-action="back"`（保留 `aria-label` 可调整为"返回上一步"，破坏性确认的 footer 按钮不动）
  2. 实现 `modalStack` / `MAX_STACK` / `pushContext` / `back` / `clearContext` / `closeModal`
  3. `performAction` 增加 `action==='back'` 分支；`dialog 'cancel'`→`preventDefault()+back()`
  4. ctx 注入新方法；`hashchange` 调用 `clearContext`
- **验收**：叶子弹窗 X=关闭（等同旧行为）；确认弹窗取消/关闭=关闭；Esc 与 X 行为一致；无 JS 报错。

#### T02 — 重做工作台 ↔ 补材料往返（不误降级 + 计时 + precheck）
- **优先级**：P0
- **依赖**：T01
- **源文件**：`web/redo-workbench.mjs`、`web/features.mjs`、`tests/redo-precheck-browser.mjs`
- **要点**：
  1. repair 三入口去立即降级；`pause()`/`markAnswerViewed()` 导出
  2. capture 帧 pushContext；`answerViewed` 驱动的降级（capture 侧改动见 T03，两任务协同）
  3. `capturedQuestion` 按 `answerViewed` 决定是否降级，补全 `material-gap`/practice repair 的 `returnTo`
  4. 更新旧断言；新增"未看答案保 independent / 看答案降 hinted / 计时暂停续做 / rw-content-status 消失"断言
- **验收**：`redo-precheck-browser.mjs` 全绿；补选项图往返后草稿答案/mode/依据/滚动/计时保留。

#### T03 — 补题表单 answerViewed + PDF 批次核对回退
- **优先级**：P0
- **依赖**：T01
- **源文件**：`web/question-capture.mjs`、`web/features.mjs`（与 T02 共享，串行合并）、`tests/capture-repair-browser.mjs`
- **要点**：
  1. 标准答案区 details 加 `data-capture-section="answer"` + `toggle` 采集 `answerViewed`
  2. `show/dispose` 幂等清理；onSaved 载荷扩展
  3. `importFlow` 状态提升；`preview` 的 X/取消走 back；`openImport({resumeBatch,active})` 复用
  4. batch_review 帧 `restore` 定位当前题、保留勾选
- **验收**：`capture-repair-browser.mjs` 全绿；PDF 核对页 X 回列表当前题，勾选/进度保留，不重新解析。

#### T04 — 回归与竞态加固
- **优先级**：P1
- **依赖**：T02、T03
- **源文件**：`tests/back-navigation-browser.mjs`（新）、`tests/completion-browser.mjs`、`tests/browser.mjs`
- **要点**：
  1. 编写三路径 + Esc + 栈深/去重 + 破坏性确认不被劫持的端到端用例
  2. 覆盖异步 close 竞态：X 后立即重开工作台不丢草稿
  3. 全量 `npm test`（423+）/ `npm run check`（68/68）回归
- **验收**：新增用例全绿；原有主回归无退化；`npm run check` 通过。

#### T05 — dist 同步与指纹保护（收尾）
- **优先级**：P1
- **依赖**：T04
- **源文件**：`dist/app.js`、`dist/features.mjs`、`dist/redo-workbench.mjs`、`dist/question-capture.mjs`、`dist/index.html`、`scripts/build-stats.json`（**保持不动**）
- **要点**：
  1. 以 `web/` 覆盖 `dist/` 同名主文件（`cp`），保证与源码一致
  2. **不跑 `npm run build`**；改用 `npm run check` + `npm test` 验证。若团队坚持 build：跑前 `git status` 记录，跑后 `git checkout -- scripts/build-stats.json` 恢复指纹文件，并向主理人说明指纹差异
  3. 产物一致性检查：`diff -q web/X dist/X`
- **验收**：`dist` 与 `web` 主文件一致；`git diff scripts/build-stats.json` 为空；`npm run check` 通过。

### 8. Shared Knowledge（跨文件约定）

1. **单一 modal**：所有任务链共用 `#modal`，`openModal` 覆盖 `innerHTML`；任务链回退**不调 `dialog.close()`**，避免异步 close 竞态。
2. **X vs footer**：右上角 X = `data-action="back"` → `back()`；footer「取消/关闭/取消」= `data-action="close"` → `closeModal()`。破坏性确认的 X/取消必须=关闭。
3. **栈 key 命名**：`modalStack`；`MAX_STACK=4`；`kind` 用 3.6 枚举小写串；`returnTo` 用 3.6 枚举；`snapshot` 用 3.4 字段口径。
4. **碎片口径**：草稿以 `localStorage[zhijin.redo.draft.v1:${id}]` + `state.reviewDrafts[id]` 为准；快照只存最小定位信息；`structuredClone` 深拷贝。
5. **降级口径**：`answerViewed` 是"是否展开标准答案区"的唯一布尔源；`repairExposed`/`mode='hinted'` 仅由 `answerViewed` 或显式用户选择触发；`commit()` 守卫保留。
6. **计时口径**：`elapsedMs` 为准，`tick()` 仅在 `!committed && !document.hidden` 累加；`pause=结算+落盘+停表`；`view`（滚动位）随草稿保存/恢复。
7. **precheck**：内容为实体缺失才提示（`precheckQuestionContent`），补齐后 `rw-content-status` 自动消失，无需手动清。
8. **测试口径**：Playwright 用例通过 `window.__*` 钩子（如 harness 注入的 `workbench`/`calls`/`draft()`）断言；新增 `answerViewed`/`returnTo` 断言时保持既有选择器不破坏。
9. **构建纪律**：`scripts/build-stats.json` 为已提交指纹，`dist` 同步用覆盖主文件方式；本轮不跑 build。

### 9. Task Dependency Graph

```mermaid
graph TD
    T01["T01 导航内核<br/>X/Esc→back() + 上下文栈<br/>[P0]"] --> T02["T02 重做↔补材料往返<br/>不误降级/计时/precheck<br/>[P0]"]
    T01 --> T03["T03 answerViewed + PDF批次回退<br/>[P0]"]
    T02 --> T04["T04 回归与竞态加固<br/>三路径+Esc+去重测试<br/>[P1]"]
    T03 --> T04
    T04 --> T05["T05 dist同步与指纹保护<br/>[P1]"]

    classDef p0 fill:#fde8e8,stroke:#c0392b,stroke-width:2px;
    classDef p1 fill:#e8f0fd,stroke:#2c5fa8,stroke-width:2px;
    class T01,T02,T03 p0;
    class T04,T05 p1;
```

---

## 附录：全局盘点清单（精确指针）

### A. 打开 modal 的入口（文件:行号，按 kind 分类）

> 说明：`openModal()` 定义于 `web/app.js:411-421`（渲染右上角 X）。以下为调用点，`show()/openRecord()` 等二次封装的以实际调用点计。

#### 任务链类（需回退/恢复）
| 文件:行号 | 入口 | 说明 |
|---|---|---|
| `web/redo-workbench.mjs:257` | `ctx.openModal(独立重做与复盘/错题重刷)` | 工作台主渲染，经 `features.getWorkbench` 注入的 openModal |
| `web/redo-workbench.mjs:289` | `ctx.openModal(方法知识库)` | 工作台内打开方法库（workspace 分支） |
| `web/question-capture.mjs:73` | `show()` → `ctx.openModal(question-capture)` | 补题/补材料表单统一渲染（`open`/`openImport`/`preview` 都走它） |
| `web/features.mjs:183` | `openModal(核对整组结果后，一次保存 / 核对题目与答案后，一次添加)` | **批量核对清单（PDF/表格导入的任务链核对页）** |
| `web/features.mjs:177` | `openModal(训练成绩… / 批量添加题目…)` | 批量来源表单（任务链上游） |

#### 信息展示类（X=直接关闭）
| 文件:行号 | 入口 |
|---|---|
| `web/app.js:576` | 问题诊断 · 基于核对结果 |
| `web/app.js:580` | 问题诊断（第 1 步未完成分支） |
| `web/app.js:592` | 问题诊断（全部核对完成分支） |
| `web/app.js:397` | 全题检查与复盘（含独立重做入口） |
| `web/app.js:973` | 历史版本恢复 |
| `web/app.js:929` | 同步冲突 · 逐条合并（表单性质，X=关闭） |
| `web/app.js:919` | 登录云端账号 |
| `web/features.mjs:57` | 复盘草稿 · 接着上次继续 |
| `web/features.mjs:69` | 训练错题回流 |
| `web/features.mjs:82` | 关联原题 · 保留训练来源 |
| `web/features.mjs:105` | 方法库与词库（菜单） |
| `web/features.mjs:110` | 更多学习工具（菜单） |
| `web/features.mjs:171` | 导入完成（onImportedSummary） |
| `web/features.mjs:231` | 诊断线索 |
| `web/features.mjs:240` | 找数/计算基本功练习 |
| `web/features.mjs:260` | 本组基本功练习已保存 |
| `web/features.mjs:307` | 计算基本功 · 按题型练选项（菜单） |
| `web/features.mjs:318` | 原始报告与核对依据 |
| `web/review-insights.mjs:78` | 统计与导出 |
| `web/review-insights.mjs:135` | 此类问题的原题 |
| `web/reminders.mjs:5` / `:7` | 学习提醒（错误态/设置） |
| `web/word-library.mjs:42` | 词库 |
| `web/learning-cards.mjs:84` | 积累卡面板 |
| `web/app.js:889` | 旧备份 · 匹配预检（确认类，X=关闭） |

#### 表单录入类（X=关闭，不回退）
| 文件:行号 | 入口 |
|---|---|
| `web/app.js:390` | 把问题变成改进动作（review-form） |
| `web/app.js:403` | 关联实际复测结果（evaluation-form） |
| `web/app.js:445` | 记录一次真实训练（record-form） |
| `web/app.js:465` | `openRule` · 验收标准（rule-form） |
| `web/app.js:473` | 纸卷计时（timer-panel） |
| `web/app.js:620` | 核对历史题目（verify-form，第 1 步核对） |

#### 确认/破坏性类（X/取消=关闭，绝不导航）
| 文件:行号 | 入口 |
|---|---|
| `web/app.js:485` | `showConfirm(title,text,action,id)` 通用确认（删除记录/删除历史/放弃计时/恢复备份/合并旧档/focus 调整等全部经此） |

### B. `data-action="close"` 出现位置与当前行为

| 位置 | 形态 | 当前行为 |
|---|---|---|
| `web/app.js:417` | 右上角 `<button class="icon-btn" data-action="close">`（**每个 modal 都有**） | 全局委托 → `app.js:695` → `$('#modal').close()`。**本次改为 back** |
| `web/app.js:107` | `formEnd` footer「取消」 | 全局委托 → close（保持） |
| `web/app.js:485` | `showConfirm` footer「取消」 | 全局委托 → close（保持，破坏性确认=X/取消=关闭） |
| `web/app.js:576,599,620` | 信息弹窗 footer「关闭/取消」 | close（保持） |
| `web/app.js:889` | 旧备份预检 footer「取消」 | close（保持） |
| `web/features.mjs:36` | `finish` footer「取消」 | close（保持） |
| `web/features.mjs:57,105,110,171` | footer「关闭」 | close（保持） |
| `web/app.js:891` | dialog 背板点击 | `$('#modal').close()`（本次保持，不纳入 back，见 U-背板） |
| `web/app.js:422-432` | `modal 'close'` 事件 | 焦点恢复（保持） |
| `web/app.js:808` | 全局 click 委托 | `performAction(b)`（增加 back 分支） |

> 全局 `close` 事件监听还有三处：
> - `web/redo-workbench.mjs:166`：`if(!modal.open)close()`（异步竞态守卫，保持）
> - `web/features.mjs:168`：`draftBridge.flush(); ctx.render()`（保持；任务链回退不走 close，故不触发，避免多余重绘）
> - `web/question-capture.mjs:73`：`{once:true}` abort+crop 清理（保持作兜底；新增 `dispose()` 显式清理）
>
> Esc：代码中**无显式 Escape/cancel 处理**，走 `<dialog>` 原生 cancel→close 直接关闭。本次新增 `cancel` 监听统一到 back()。

### C. 补材料/编辑入口与 returnTo 传参现状

| 入口 | 文件:行号 | section | returnTo 现状 | 问题/改造 |
|---|---|---|---|---|
| 工作台「补充材料、题干或选项」(repair) | `redo-workbench.mjs:262` | material | `'workbench'` ✅ | 立即降级→改 `answerViewed`；拆 view/modalTop |
| 工作台「选项补图」(repair-options) | `redo-workbench.mjs:262` | options | `'workbench'` ✅ | 同上 |
| 工作台「修正裁切」(repair-crop) | `redo-workbench.mjs:262` | crop | `'workbench'` ✅ | 同上 |
| 练习室「选项图片补录」 | `features.mjs:270` | options | **未传** ❌ | 补 `returnTo`；非工作台来源→按来源页处理 |
| 练习室「PDF裁切修正」 | `features.mjs:270` | crop | **未传** ❌ | 同上 |
| 复盘页「补材料」(material-gap) | `features.mjs:317` | material | `'review'` ✅ | 传了，但 `capturedQuestion` 无 review 回退分支→补 restore |
| 列表「编辑原题」(edit-question) | `features.mjs:269` → `:174` | question | **未传** | 经 `openQuestion(id)`；表单取消走 close 原位（可接受） |
| 列表「新增题目」(add-question) | `features.mjs:268` | question | 无 | 正常 |
| 训练回流「补录这道题」 | `features.mjs:275` | defaults | `pendingTrainingCapture` 特殊链路 | 保持，不纳入通用 returnTo |

- `question-capture.mjs:84` `open(id,{section,option,defaults,returnTo})` 支持 returnTo；`:298` 保存后 `ctx.onSaved?.({ids,add,...(returnTo?{returnTo}:{})})`。
- `features.mjs:94` `capturedQuestion` 仅处理 `returnTo==='workbench' && ids.length===1` → `openOriginal`；`review` 分支缺失（本次补）。

### D. 计时与草稿存取

| 项 | 位置 | 口径 |
|---|---|---|
| 工作台计时 | `redo-workbench.mjs:161` `tick()` | `performance.now()` 差值累加 `elapsedMs`，`!committed && !document.hidden` 才累加 |
| 计时循环 | `redo-workbench.mjs:257` | `clock=setInterval(()=>{tick();persist();},1000)`，未提交时才建 |
| 停表 | `redo-workbench.mjs:162` `stop()` | `tick()` 结算 → `clearInterval(clock)` → 销毁画布 |
| 页面隐藏/离开 | `redo-workbench.mjs:167-168` | `pagehide`/`visibilitychange` → `tick()+persist()`；隐藏时 `lastTick=0` |
| 本地草稿 | `redo-workbench.mjs:153` `key=zhijin.redo.draft.v1:${id}` | `persist()`（`:160`）写 localStorage，含 `view` 滚动位（`rememberView` `:158`） |
| 画布快照 | `redo-workbench.mjs:265` | `zhijin.ink.v1:` / `zhijin.question-ink.v1:` + `${qid}:${attemptId}` |
| 远程草稿 | `review-drafts.mjs` + `features.mjs:154,160,162,168` | `state.reviewDrafts[id]`，`draftBridge.changed` 800ms 防抖，`load/clear/flush`；`modal close` 时 flush |
| 草稿恢复 | `redo-workbench.mjs:269-278` `open()` | 读 localStorage + `ctx.loadDraft` 取较新者，校验 attemptId 未归档 |
| 纸卷计时（无关） | `app.js:18,468,706` | `zhijin.timer.v1`，`setInterval(updateTimer,1000)`；本次不接入 |
| 防作弊 | `redo-workbench.mjs:260` `commit()` | `if(draft.repairExposed && f.mode==='independent') throw`（守卫保留，触发条件改） |
| 内容初判 | `question-content.mjs:70-107` `precheckQuestionContent` | 实体缺失才 `needsAttention/gaps`；`contentComplete` 含 imageAnswerSafe/material 疑点 |
