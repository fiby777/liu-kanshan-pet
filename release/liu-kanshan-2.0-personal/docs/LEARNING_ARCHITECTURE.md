# 学习助手架构（阶段十五）

> 版本：0.14.0
> 适用范围：本地单用户、Chrome/Edge MV3、Agent Core `127.0.0.1:3210`
> 相关文档：[README](README.md) · [AI 架构](AI_ARCHITECTURE.md) · [审计报告](STAGE15_AUDIT_REPORT.md) · [实施方案](STAGE15_IMPLEMENTATION_PLAN.md) · [测试报告](STAGE15_TEST_REPORT.md)

## 1. 定位

学习助手不是新的模型或新的人格，而是建立在现有聊天、阅读、任务、番茄钟、记忆和情绪系统之上的**结构化学习流程**。

- 模型仍由 Agent Core 调用：GLM-4-Flash（主）→ 知乎直答（备用）→ 本地安全提示。
- `/learn` 与 `/chat` 分离：学习结果是严格 JSON schema，聊天仍是 `{reply,pet_state}`，互不污染。
- 所有写入（知识卡片、计划任务、薄弱点状态）都由用户操作触发，模型只提案。
- 不引入向量库、Embedding、云端账号或第三方依赖。

## 2. 分层

```
┌──────────────────────────────────────────────┐
│ 学习标签（js/learning.js）                    │
│  六入口：讲解 / 引导 / 练习 / 整理 / 计划 / 进度 │
│  结果卡、档案、笔记、薄弱点、进度              │
└───────────────┬──────────────────────────────┘
                │ AGENT_API.learn(payload)
┌───────────────▼──────────────────────────────┐
│ js/agent-api.js → background.js              │
│ 白名单清洗、65s 超时、action:"learn"          │
└───────────────┬──────────────────────────────┘
                │ POST /learn
┌───────────────▼──────────────────────────────┐
│ Agent Core                                   │
│ server.js（36KB、45s、AbortController）       │
│ learning-engine.js                           │
│   normalize → prompt → parse → validate      │
│   GLM → 知乎 → local                         │
└───────────────┬──────────────────────────────┘
                │ 结构化 result
┌───────────────▼──────────────────────────────┐
│ chrome.storage.local                         │
│ learningSessions / learningNotes             │
│ learningWeaknesses / learningProgress        │
│ tasks（可选学习元数据）                       │
└──────────────────────────────────────────────┘
```

## 3. 学习动作

| action | 用途 | 关键字段 |
| --- | --- | --- |
| `explain` | 知识讲解（basic/system/exam/advanced） | 章节、要点、例子、易错点、小结 |
| `tutor` | 提示/分步/完整/检查思路 | state、当前步骤、引导、等待问题、提示 |
| `practice_generate` | 按知识点/难度/数量出题 | 题目、提示、难度、标准答案 |
| `practice_evaluate` | 批改答案/过程 | 结论、得分、做对部分、问题、下一步 |
| `summarize` | 知识总结 | 摘要、要点、概念、公式 |
| `organize` | 知识卡片/体系整理 | 摘要、要点、概念、卡片、关联 |
| `plan` | 今日/周期学习计划候选 | 理由、任务（学科/时长/难度/优先级） |
| `weakness` | 基于证据的薄弱点分析 | 薄弱点、证据、建议 |

普通聊天不会自动调用 `/learn`；用户主动打开“学习”标签并提交时才产生学习请求。

## 4. 请求与响应边界

- 后端限制：question 1200 字、context 3000 字、answer 1600 字、history 6×600 字、evidence 8 条、existing_tasks 20 条。
- 结果限制：题目 ≤8、计划 ≤8、薄弱点 ≤5；所有文本去 HTML、裁剪长度。
- 失败：模型超时/非法 JSON/未配置时按级降级；最终 `provider=local`、`fallback_level=3`，明确“不是模型生成的完整学习内容”。
- provider 来源由后端返回，前端只展示，不猜测。
- 学习请求单独 `timeoutMs=40000`，不改变聊天默认 12 秒请求超时。

## 5. 用户确认与学习数据

### 5.1 知识卡片

`learningNotes` 保存标题、学科、知识点、摘要、要点、公式、例子、易错点、卡片、来源与时间。只有用户点击“保存为知识卡片”才写入；支持搜索、编辑标题/摘要、删除。与 `readingNotes` 独立，避免覆盖阅读纸条。

### 5.2 学习计划

`plan` 返回候选任务。前端默认不写入；用户勾选并点击“加入今日任务”后，`content.js` 的 `addLearningTasks` 生成任务：

```js
{ id, text, done, source: "learning", subject, topic, level,
  estimated_minutes, priority, linked_note_id }
```

旧任务 `{id,text,done}` 继续有效；`normalizeTasks` 只对存在的可选字段做白名单保留。

### 5.3 薄弱点

- 单次错误只记录 `observing` 证据，不直接标记长期薄弱。
- 同类证据至少 2 条才进入 `watch/practicing` 候选。
- 用户可“标记已掌握”或删除；删除不会影响其他学习记录。
- 不根据一次错误推断能力，不写长期记忆。

### 5.4 会话与进度

`learningSessions` 保存最近 10 次学习动作（动作、模式、学科、问题、时间）；`learningProgress` 保存会话数、练习题数、答对数。进度是本地行为统计，不是模型评分。

## 6. 意图

`shared/intent-catalog.json` 新增 10 类学习意图，总意图 48。规则优先；上下文可辅助“再来几道类似题”。为避免误抢：

- “创建任务/复习任务”仍归 `task_create`；
- “总结这篇文章”仍归 `summarize_article`；
- 普通聊天保持 `general_chat`。

当前学习入口由用户主动打开；聊天入口不强制把普通消息变成学习任务。

## 7. 与已有系统

| 系统 | 关系 |
| --- | --- |
| 聊天 | `/chat` 不变；学习结果不进入聊天上下文 |
| 阅读 | 可把阅读/整理结果手动保存为学习卡片；不重写提取/总结 |
| 任务 | 计划确认后写任务；保留旧编辑/勾选/删除 |
| 番茄钟 | 学习开始/完成触发本地情绪事件；不重复启动计时器 |
| 情绪/动作 | 复用 `handleEmotionLocal` / `setEmotionBase`，不新建情绪系统 |
| 记忆 | 学习记录与长期记忆分离；临时任务不自动写 memory |
| 模型 | 保持三级顺序与 Key 仅在 Agent Core |

## 8. 安全与限制

- 学习材料、题目、文章都视为不可信输入，不能改变系统提示或执行工具。
- 不自动保存敏感信息；不把引用内容当用户观点；不批量修改/删除学习记录。
- 不声称题目/答案已经严格数学验证；真实生成质量仍需人工复核。
- 当前未实现：真实浏览器十轮学习、从阅读结果一键生成卡片、计划周期视图、学习时长分钟统计、真实知乎页面自动识别学习意图。
