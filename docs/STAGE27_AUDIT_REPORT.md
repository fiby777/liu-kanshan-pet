# 阶段二十七前置审计报告

## 1. 审计范围

本报告审计阶段二十七所需的现有实现，不修改运行代码。

- 项目：刘看山 AI 桌宠 2.0
- 版本基线：0.26.0
- 技术栈：MV3 原生扩展 + 本地 Agent Core（Node.js/Express/ESM）
- 本阶段不新增框架、数据库或第二套 Agent Core。

## 2. 当前架构

```text
桌宠 content script
  → Background Service Worker
  → 本地 Agent Core (/chat /learn /agent /memory/analyze /models)
  → ModelRouter → ModelManager → Provider
  → 响应解析与降级
  → 桌宠 UI / 学习 UI
```

已有能力：

| 模块 | 现状 |
|---|---|
| 普通聊天 | `/chat`、上下文、个性化、模型调度、三级降级 |
| 学习助手 | `/learn` 阶段十五结构化接口，8 个 action；前端第 8 标签 |
| 上下文 | 阶段二十四 `agent-core/context/*`，conversation_id、滚动摘要、动态预算 |
| 长期记忆 | 阶段十三/二十六，前端 `chrome.storage.local`，语义候选 + 用户确认 |
| 个性化 | `agent-core/personalization.js` + prompt-builder 分区 |
| 模型路由 | `agent-core/model-router.js`，manual/default/auto；`/chat` 已接入 |
| 模型中心 | `agent-core/model-center.js`、`/models`，GLM 为默认 |
| 今日任务 | 前端 `taskState`，`chrome.storage.local` 持久化 |
| 番茄钟 | 前端 `pomodoro` 模块，独立状态机 |
| 主动交互 | 阶段十六 `proactive.js`，含提醒；阶段二十五已修复同步刷新 |
| 知乎 | 独立 `zhihu` provider/CLI，不进入普通模型 Registry |

## 3. 阶段十五学习助手现状

### 3.1 后端

- `agent-core/learning-config.js`
  - actions：`explain/tutor/practice_generate/practice_evaluate/summarize/organize/plan/weakness`
  - explain modes：`basic/system/exam/advanced`
  - tutor modes：`hint/step/full/check`
  - 学科、难度、输入上限、超时。
- `agent-core/learning-engine.js`
  - 严格 JSON 解析、字段归一化、题干/答案/历史/已有任务；
  - GLM → 知乎 → 本地安全提示；
  - 结构化结果：讲解、引导、练习、批改、笔记、计划、薄弱点。
- `agent-core/learning-prompts.js`
  - 各 action 的 JSON schema 与教学规则；
  - 明确把学习材料当不可信输入。
- `POST /learn`
  - 独立于 `/chat`，36KB body，45s deadline，错误不伪装成功；
  - **尚未接入 model-router、context-manager、长期记忆和个性化**。

### 3.2 前端

- `js/learning.js`（约 973 行）
  - 6 个学习模式：讲解、引导、练习、整理、计划、进度；
  - 学习会话、知识卡片、薄弱点、进度统计；
  - 计划可加入今日任务；薄弱点可标记掌握；
  - 数据键：`learningSessions/learningNotes/learningWeaknesses/learningProgress`，上限 10/100/50；
  - 没有错题本、学习目标、复习计划、知识点掌握度、学习记录列表、错题筛选。
- `js/content.js` 负责挂载、任务回调、学习情绪联动。

## 4. 可复用与缺口

### 可以直接复用

- `/learn` 的结构化 JSON、错误降级、Prompt 防注入；
- 现有讲解/辅导/练习/批改/计划/薄弱点动作；
- `agent-core/model-router.js` 与 `model-manager.js`；
- `context-manager` 的 conversation_id/预算接口；
- `js/memory.js` 的记忆检索、个性化设置；
- 今日任务 `addLearningTasks`、番茄钟 `pomodoro.start`；
- 现有 UI 设计系统和学习标签。

### 需要扩展

| 项 | 方案 |
|---|---|
| 讲解模式 | 增加 `compare`（对比）和 `example`（例题）模式 |
| 解题 | 复用 `tutor` 的 `hint/step/full/check`，补结构化步骤与验证说明 |
| 模型调度 | `/learn` 可选 model_mode/model_id，接入 router；默认保持 GLM |
| 个性化/记忆 | 学习请求可带学习偏好摘要；不把全部记忆写入 |
| 学习数据 | 新增前端学习数据层：错题、目标、记录、复习、掌握度 |
| 错题本 | 独立列表/筛选/编辑/删除/掌握/重练；用户确认后保存 |
| 复习 | 基于错题和掌握度的本地间隔复习；不引入后端数据库 |
| 任务/番茄钟 | 复用既有回调和数据结构 |

### 需要新增

- `js/learning-data.js`：学习数据模型、持久化、筛选、掌握度、复习调度。
- `js/learning.js` 中的错题本/目标/复习/记录视图与联动。
- `tests/browser/stage27.js`、必要的后端/单元测试。
- `STAGE27_IMPLEMENTATION_PLAN.md` 与 4 份阶段文档。

## 5. 架构冲突与风险

1. **不新建数据库**：学习数据继续使用 `chrome.storage.local`，与阶段十三一致；不引入 SQLite。
2. **不重写 `/learn`**：扩展 action/mode 字段，保持原请求兼容。
3. **模型调度**：`/learn` 当前固定 GLM→知乎；改为可选 router，默认路径不变，避免破坏阶段十五测试。
4. **上下文污染**：学习 UI 使用自己的会话/记录，不自动把每次讲解写入长期记忆；长期记忆只保存用户确认的偏好。
5. **错题自动保存风险**：只提供用户确认入口，不根据模型判断自动落库。
6. **数据量**：错题/记录需要上限和按需读取，避免启动时全量渲染。
7. **阶段二十五/二十六保护**：提醒同步、记忆个性化、模型调度、上下文旧路径不得修改契约。

## 6. 数据持久化方案

新增键（均 `chrome.storage.local`）：

- `learningMistakes`：最多 500 条；
- `learningGoals`：最多 50 条；
- `learningRecords`：最多 500 条；
- `learningReviews`：最多 500 条；
- `learningMastery`：最多 200 个知识点。

每条错题包含：id、subject、chapter、topic、question、user_answer、reference_answer、error_type、reason、solution、created_at、updated_at、last_reviewed_at、review_count、mastery、next_review_at、notes。

学习目标：id、title、subject、topic、target、progress、status、created_at、updated_at、due_at。

学习记录：id、date、subject、topic、action、duration_minutes、completed、feedback、created_at。

复习记录：id、mistake_id、knowledge_key、result、reviewed_at、next_review_at、interval_days。

掌握度：knowledge_key、subject、topic、status、score、evidence_count、last_evidence_at、updated_at。

学习数据通过版本号与规范化读取兼容旧数据；不迁移/不覆盖旧键。

## 7. 前端入口

保留学习标签，增加以下视图：

- 学习对话（现有讲解/引导/练习/整理/计划）；
- 错题本（筛选、搜索、编辑、删除、掌握、重练）；
- 学习目标与复习（目标 CRUD、待复习列表、复习反馈）；
- 进度/掌握度（基于实际记录，不伪造完成率）。

操作即时刷新，失败回滚并提示；删除二次确认。

## 8. 实施顺序

1. 后端：扩展 explain 模式；`/learn` 可选 router；测试。
2. 前端：`learning-data.js` 数据层与单测。
3. 学习 UI：错题本、目标、复习、记录、掌握度。
4. 联动：今日任务、番茄钟、长期记忆偏好、上下文会话。
5. 全量回归、文档、0.27.0、release、最终报告。

## 9. 验收边界

- 真实模型：使用已配置 GLM；第三方模型未配置则 NOT TESTED。
- Mock：错题/目标/复习/掌握度/任务联动/浏览器 UI。
- 不实现图片 OCR、视频理解、自动批改所有题型、云端同步。
- 本阶段完成后停止，不进入阶段二十八。
