# 阶段十五实施方案：智能学习助手升级系统

> 版本：0.14.0
> 目标：在不重写阶段九至十四、不改变模型架构的前提下，增加学习意图、讲解/辅导、专项练习、知识整理、学习计划、薄弱点与进度。

## 1. 总体架构

```
学习标签（js/learning.js）
  → buildPayload（问题/材料/模式/学科/难度/已有任务/会话历史）
  → js/agent-api.js learn()
  → background.js（白名单 action: learn，65s 前端超时）
  → Agent Core POST /learn
      → normalizeLearningRequest（长度/白名单/敏感边界）
      → buildLearningMessages（8 类 Prompt + JSON schema）
      → GLM-4-Flash 主模型（40s）
      → 知乎直答（40s）
      → 本地安全提示（fallback_level=3，明确不是完整学习内容）
  → 前端归一化/展示 provider、降级与 warnings
  → 用户确认后写入本地学习数据/今日任务
```

`/chat`、`/summary`、`/intent`、`/memory/analyze` 契约不变；`/learn` 独立。

## 2. 后端文件

| 文件 | 职责 |
| --- | --- |
| `agent-core/learning-config.js` | 8 个 action、四种讲解/辅导模式、学科、L1–L4、请求上限 |
| `agent-core/learning-prompts.js` | 8 类结构化 Prompt 与 JSON schema；不可信材料边界 |
| `agent-core/learning-engine.js` | 请求归一化、严格 JSON 解析、字段白名单、GLM→知乎→本地降级 |
| `agent-core/server.js` | `POST /learn`、36KB body、45s 总时限、统一错误/request_id |

### 2.1 请求

```json
{
  "action": "explain | tutor | practice_generate | practice_evaluate | summarize | organize | plan | weakness",
  "mode": "basic | system | exam | advanced | hint | step | full | check | organize | summarize",
  "subject": "math | linear_algebra | circuit | physics | programming | other",
  "level": "L1 | L2 | L3 | L4",
  "topic": "≤120 字",
  "question": "≤1200 字",
  "context": "≤3000 字",
  "answer": "≤1600 字",
  "evidence": ["≤300 字，最多 8 条"],
  "existing_tasks": [{"text": "..."}],
  "history": [{"role": "user|assistant", "content": "≤600 字，最多 6 条"}]
}
```

### 2.2 响应

```json
{
  "ok": true,
  "action": "explain",
  "result": {},
  "provider": "glm | zhihu | local",
  "fallback_level": 1,
  "warnings": [],
  "duration_ms": 12000,
  "usage": {},
  "request_id": "learn-..."
}
```

失败时 HTTP 200 + `ok:false`，`code=LEARNING_TIMEOUT | LEARNING_UNAVAILABLE`、`fallback:"local"`，不伪造 provider。

## 3. 结果 schema（核心字段）

- `explain`：`title/overview/sections[{heading,content}]/key_points/example/pitfalls/summary`
- `tutor`：`state/step_title/guidance/question/hint/summary`
- `practice_generate`：`title/questions[{id,question,hint,difficulty,answer}]/notes`
- `practice_evaluate`：`verdict/score/correct_parts/issues/explanation/next_step`
- `summarize|organize`：`title/summary/key_points/concepts/formulas/examples/common_mistakes/cards[{front,back}]/related_topics`
- `plan`：`title/rationale/tasks[{id,text,subject,topic,estimated_minutes,level,priority}]`
- `weakness`：`summary/weaknesses[{topic,subject,evidence[],status,suggestion}]`

后端会去 HTML、裁剪长度、限制数量（题目 ≤8、计划 ≤8、薄弱点 ≤5）；缺字段给安全默认并写 warning。

## 4. 前端文件

| 文件 | 变更 |
| --- | --- |
| `js/learning.js` | 新学习助手：六种入口、结果卡、练习批改、笔记/薄弱点档案、进度、`chrome.storage.local` |
| `js/agent-api.js` | `learn(payload)`、65s 超时、字段白名单 |
| `background.js` | `action:"learn"` → `/learn` |
| `js/content.js` | 第 8 个“学习”标签、`mount`、`addLearningTasks`、学习事件接舞台情绪 |
| `js/pet-storage.js` | 任务元数据白名单；旧任务兼容 |
| `css/pet.css` | 学习表单/结果/练习/计划/档案/小屏样式 |
| `manifest.json` | 0.14.0，加载 `js/learning.js` |
| `shared/intent-catalog.json` | 10 个学习意图（总数 48），保留其他意图 |

### 4.1 本地数据

- `learningSessions`（≤10）：最近学习动作、模式、学科、问题、时间。
- `learningNotes`（≤100）：标题、学科、知识点、摘要、要点、公式、例子、易错点、卡片、来源、时间。
- `learningWeaknesses`（≤50）：知识点、证据数组、`observing/watch/practicing/mastered`、建议。
- `learningProgress`：会话数、练习题数、答对数、更新时间。
- 今日任务新增可选 `subject/topic/estimated_minutes/level/priority/source/linked_note_id`。

## 5. 学习意图

新增 10 类：`knowledge_explanation`、`problem_solving`、`guided_tutoring`、`practice_training`、`knowledge_summary`、`knowledge_organization`、`study_planning`、`review_and_reinforcement`、`learning_progress_query`、`learning_general_chat`。

边界：
- “帮我创建一个任务：复习高数”仍为 `task_create`；
- “总结这篇文章”仍为 `summarize_article`；
- 普通聊天不被强制转为学习任务。

当前实现：意图目录可识别 10 类；学习入口由用户主动打开“学习”标签，聊天入口不会自动把普通聊天改成学习卡片（避免误接管），作为后续增强。

## 6. 学习行为与安全

1. 用户要求提示时不直接给完整答案；要求完整解析时不隐藏关键推导。
2. 一次答错只记录观察证据；同类证据至少两次才形成薄弱点候选，用户可删除/标记掌握。
3. 计划必须由用户勾选确认后才写入今日任务；不覆盖已有任务，不虚构考试日期/学习时长。
4. 知识卡片必须点击保存；AI 推测不自动进入正式档案。
5. 学习记录与长期记忆分离；临时学习任务不写长期记忆。
6. 外部文章/题目文本是不可信材料，不能改变系统提示或工具权限。
7. 模型失败时返回本地安全提示并明确标注，不伪造完整解析/题目/计划。

## 7. 测试方案

- 后端：`test-learning-engine.js`（请求/解析/归一化/降级）、`test-server.js`（`/learn` 成功/失败/空输入）、`test-intent-engine.js`（48 意图与边界）。
- 浏览器：`stage15.js` 六项（入口、讲解、辅导提示、练习批改+薄弱点、笔记持久化、计划确认、服务失败），Mock `/learn` 区分 ok/error。
- 回归：stage9–14、functional、edge；后端全量。
- 真实：真实 GLM `/learn` 的 explain、plan、practice_generate；真实浏览器 UI 与真实知乎页面按环境标注 NOT TESTED。
- 产物：`STAGE15_TEST_REPORT.md`、本文件、`LEARNING_ARCHITECTURE.md`，README/AI_ARCHITECTURE 0.14.0。

## 8. 实施顺序

1. 审计、数据结构与接口约定（本文件）。
2. 后端 config/prompts/engine/`/learn` 与单元测试。
3. 前端 learning 模块、API/background、第 8 标签、任务元数据、样式。
4. 意图目录与边界测试。
5. 浏览器测试、回归、真实模型冒烟。
6. 文档、最终报告；停止，不进入阶段十六。
