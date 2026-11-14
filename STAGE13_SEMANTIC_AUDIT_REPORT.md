# 阶段十三专项审计报告：语义记忆提取与旧记忆更新候选

> 版本：0.12.0（阶段十三基线）
> 审计日期：2026-11-14
> 范围：现有长期记忆提取、检索、候选、存储、Prompt 注入、前端记忆中心、模型调用接口。
> 原则：只读审计；本报告完成后才进入实现。

## 1. 当前实际流程

1. 用户发送消息后，`js/content.js` 的 `sendMessage()` 先调用 `extractMemoryForText(text, null)`。
2. `js/memory.js` 的 `extractCandidate()` 使用：
   - 显式词正则（记住、以后都等）；
   - 5 类关键词提示（project/learning/interaction/preference/task）；
   - 问句、情绪、长度、敏感规则；
   - bigram 相似度去重（阈值 0.72）。
3. 命中后直接写入 `memoryCandidates`，展示最后一条候选卡，等待用户确认。
4. 用户确认后，`acceptMemoryCandidate()` 把它写入 `memories`；拒绝写入 `memoryDismissed`。
5. `/chat` 前，`buildChatMemories()` 调用 `retrieveMemories()`，按场景/关键词/重要性/新近度打分，注入最多 8 条到 `memories` 字段；后端 `normalizePromptMemories()` 再清洗，Prompt Builder 放在不可信边界之前。

## 2. 当前是否真正调用 GLM 做记忆提取

**没有。** 记忆提取完全在前端本地完成，不经过 Agent Core，不调用 GLM。GLM 只在：
- `/chat` 生成回复；
- `/summary` 生成长文总结；
- `/intent` 低置信度意图辅助。

## 3. 为什么含蓄表达无法识别

- 规则依赖固定关键词与类别提示；"最好不要一下子把答案全部告诉我"没有"记住/偏好/学习"等词时，会被 `not_memorable` 丢弃。
- `detectCategory()` 只做正则分类，无法区分"长期偏好"与"这道题先简单讲"。
- 指代（"还是像上次那样"）没有结合上下文做语义解释。
- 没有模型证据/置信度/语义摘要，候选内容基本是用户原话清洗。

## 4. 当前是否关联旧记忆

**只有重复检测，没有关系判断。**
- `isDuplicate()` 在相似度 ≥0.72 时认为重复，直接丢弃或提示"已在记忆里"。
- 没有 ADD / REPLACE / REFINE / SUPPLEMENT / CONFLICT / TEMPORARY 关系。
- 用户改口（"已经换成 GLM 了"）只会被当作新候选追加，无法定位旧记忆。
- 没有旧内容/新内容对比，没有更新历史，没有冲突确认。

## 5. 用户改口后没有更新候选的原因

1. 提取器没有把"旧记忆列表"作为输入。
2. 没有模型关系判断，只有文本相似度。
3. 候选数据结构没有 `target_memory_id` / `relation` / `old_content` / `new_content`。
4. 前端候选卡只有"保存/忽略"，没有更新确认。
5. 存储没有版本历史字段。

## 6. 可复用模块

| 模块 | 复用方式 |
| --- | --- |
| `js/memory.js` | 保留规则初筛、敏感检测、检索、摘要；增加语义候选/更新归一化入口 |
| `js/pet-storage.js` | 复用 `memories/memoryCandidates/memoryDismissed`；新增 `memoryUpdates`、`memoryAnalyzed`，扩展记忆 `history` |
| `js/content.js` | 复用记忆中心、候选卡、状态提示；增加更新候选卡与确认逻辑 |
| `agent-core/providers/glm.js` | 复用 `complete({messages,signal,maxTokens})`，走现有 Key、队列、超时 |
| `agent-core/prompt-builder.js` | 不改主流程；语义 Prompt 独立，不混入聊天 Prompt |
| `agent-core/server.js` | 新增 `POST /memory/analyze`，沿用 Host/CORS/JSON 限制/错误格式 |
| `js/agent-api.js` + `background.js` | 新增 action 转发；前端不直接请求模型 |
| 现有测试 | 保留 stage13；新增语义/更新专项测试，不删除旧断言 |

## 7. 需要新增/修改的文件

**新增**
- `agent-core/memory-semantic.js`：语义提取 Prompt、LLM 调用、JSON 解析与本地校验。
- `agent-core/memory-update.js`：关系判断结果校验、ADD/REPLACE/REFINE/CONFLICT/TEMPORARY 归一化、更新候选生成规则。
- `js/memory-semantic.js`：前端纯函数：候选/更新归一化、指纹、更新应用计划（不碰 DOM/storage）。
- `agent-core/test/test-memory-semantic.js`
- `agent-core/test/test-memory-update.js`
- `tests/browser/stage13-semantic.js`
- `STAGE13_SEMANTIC_TEST_REPORT.md`

**修改**
- `agent-core/server.js`：新增 `POST /memory/analyze`。
- `js/agent-api.js`、`background.js`：新增记忆分析请求 action 与白名单。
- `js/content.js`：异步语义分析、更新候选 UI、确认/忽略、幂等。
- `js/pet-storage.js`：`memoryUpdates`、`memoryAnalyzed`、记忆 `history`。
- `js/memory.js`：source 扩展、更新候选/指纹辅助、规则降级。
- `css/pet.css`：更新候选卡与差异展示。
- `tests/browser/mock-agent-core.js`：新增 `/memory/analyze` 可控 Mock。
- `README.md`、`AI_ARCHITECTURE.md`、`MEMORY_ARCHITECTURE.md`、`STAGE13_TEST_REPORT.md`：补充语义流程与测试。

## 8. 兼容与数据风险

- 旧记忆没有 `history`，读取时默认 `[]`，不丢数据。
- 新存储键独立，旧版本忽略即可；不迁移、不清空。
- 模型输出只进入候选，不直接写 `memories`。
- 语义调用失败时保留规则候选，`source=local_rule`；不得伪装成模型结果。
- 同一条消息按 `message_id + text hash` 幂等，避免刷新后重复调用。
- 模型只收到检索后的少量相关记忆（≤10 条），不发送整个记忆库。
- 更新确认后才修改目标记忆；忽略写入 dismissed 指纹，避免反复提示。

## 9. 结论

现有阶段十三记忆闭环可复用，但提取与更新能力停留在规则层。专项修复应采用"规则初筛 + GLM 语义提取 + 本地校验 + 用户确认 + 更新候选"的增量架构；不重写记忆管理器，不改变模型三级路由，不直接写库。
