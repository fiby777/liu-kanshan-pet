# 阶段二十七实施计划

## 1. 目标

在阶段二十六基线上，将现有 `/learn` 与学习标签扩展为可用的 AI 学习助手：

- 知识讲解、例题、对比、分步骤解题、引导、提示、答案检查；
- 错题本、学习目标、学习记录、知识点掌握度、个性化复习；
- 与今日任务、番茄钟、长期记忆、上下文和模型调度协作；
- 不新建第二套 Agent Core、模型中心、记忆库或上下文系统。

## 2. 后端改动

### 2.1 `learning-config.js`

- `LEARNING_MODES.explain` 增加 `compare`、`example`。
- 保持旧 4 个模式兼容。
- 输入上限不变；新增可选的 `model_mode/model_id/allow_model_fallback` 归一化。

### 2.2 `learning-prompts.js`

- `EXPLAIN_STRUCTURE.compare`：对比维度、相同点、差异、适用条件、典型例题、总结。
- `EXPLAIN_STRUCTURE.example`：题目分析、已知、思路、知识点、步骤、答案、方法总结、同类拓展。
- `schemaFor("explain")` 增加 `comparison`、`steps`、`answer`、`method_summary` 可选字段；保持旧字段。
- 继续使用不可信输入边界。

### 2.3 `learning-engine.js`

- `normalizeLearningResult` 的 explain 增加：
  - `comparison` 表格行（列名 + rows）；
  - `steps`（标题+内容）、`answer`、`method_summary`。
- 保留旧字段与 warnings。
- `/learn` 支持可选模型调度：
  - `model_mode/model_id/allow_model_fallback` 进入 `resolveLearningRoute`；
  - 默认仍走 GLM→知乎→本地；
  - 非 GLM 且手工/自动选中时，经 `ModelManager.chat`；失败按允许降级策略；
  - 返回 `model_info`，不伪造 provider。

### 2.4 `server.js`

- `POST /learn` 读取可选模型字段；通过现有 `modelRouter` 选择；记录 `model_info`。
- 不改变旧请求/响应字段；新增字段向后兼容。
- 不把学习全文写日志。

## 3. 前端数据层

新增 `js/learning-data.js`（IIFE，`window.LiuKanshanLearningData`）：

- 常量：键名、上限、错误类型、掌握状态、复习间隔。
- `load/save`：只读写学习数据键，失败返回错误不伪装。
- 错题：
  - `normalizeMistake`、`addMistake`（重复检测）、`updateMistake`、`removeMistake`、`markMastered`、`filterMistakes`。
- 目标：
  - `normalizeGoal`、`addGoal`、`updateGoal`、`removeGoal`。
- 记录：
  - `addRecord`、`listRecords`（按日期/学科）。
- 复习：
  - `scheduleReview`、`recordReview`、`dueReviews`、`applyReviewFeedback`。
- 掌握度：
  - `computeMastery`（证据计数、正确/错误、复习反馈），数据不足返回 `unknown`。
- 导出：`exportData`/`importData`（可选；不覆盖旧数据，按 id 合并）。

所有数据本地持久化，版本号 `version:1`，异常数据跳过并记录 warning。

## 4. 前端 UI

扩展 `js/learning.js`：

- 顶部模式增加“错题本”“目标复习”。
- 错题本视图：
  - 搜索、按学科/章节/知识点/错误类型筛选；
  - 列表：题目摘要、错误类型、掌握状态、下次复习；
  - 详情：用户答案、参考答案、错误原因、解法、备注；
  - 编辑、删除（二次确认）、标记已掌握、再次练习。
- 目标/复习视图：
  - 新建目标（标题、学科、知识点、目标日期）；
  - 目标进度/完成/删除；
  - 待复习列表、复习反馈（完全掌握/基本掌握/仍不熟/重新讲解）；
  - 一键加入今日任务。
- 学习结果：
  - 讲解/解题后显示“加入错题本”按钮；
  - 练习批改后预填题目/用户答案，用户确认后保存；
  - 记录每次学习（action/subject/topic/duration）。
- 进度视图：
  - 实际学习记录数、错题数、待复习数、掌握分布；
  - 无数据时显示“暂无足够数据”。
- 联动：
  - `callbacks.addTasks` 加入今日任务；
  - `callbacks.startPomodoro(minutes,label)` 启动番茄钟；
  - `callbacks.getMemories` 读取学习偏好摘要（最多 3 条），不写回；
  - 学习会话继续使用现有 history，不自动写长期记忆。

## 5. 接入

- `manifest.json` content_scripts 在 `learning.js` 前加载 `learning-data.js`。
- `js/content.js` 挂载时增加：
  - `startPomodoro` 回调；
  - `getMemories` 回调（可选，来自 MEMORY_API）；
- `/learn` 可选携带学习会话 id/历史；不改变旧调用。
- 今日任务复用 `addLearningTasks`，按文本去重。
- 番茄钟只调用现有 `start()`，不改状态机。

## 6. 测试

- 后端：
  - explain compare/example 结构；
  - `/learn` 旧请求兼容；
  - 可选路由/model_info；
  - 坏 JSON/空内容/降级。
- 前端数据层：
  - 错题增改删、重复检测、筛选；
  - 目标 CRUD；
  - 记录/掌握度证据；
  - 复习调度与反馈；
  - 异常数据/上限。
- 浏览器 `stage27.js`：
  - 学习助手入口与模式；
  - 错题添加/编辑/删除/筛选；
  - 目标创建/复习反馈；
  - 学习记录/掌握度显示；
  - 今日任务联动；
  - 刷新持久化；
  - 不出现真实 Key。
- 回归：stage15 7/7、stage23/24/25/26、全浏览器、后端全量。
- 真实 GLM：讲解/解题/练习/批改；失败/超时 PARTIAL。

## 7. 文档与发布

- 新增 `STAGE27_ARCHITECTURE.md`、`STAGE27_LEARNING_DATA.md`、`STAGE27_TEST_REPORT.md`、`STAGE27_IMPLEMENTATION_REPORT.md`。
- 更新 README/AI_ARCHITECTURE/docs/ARCHITECTURE/docs/INSTALL。
- 版本 0.27.0；构建 release，stage18 6/6、package-smoke。
- 最终报告后停止，不进入阶段二十八。
