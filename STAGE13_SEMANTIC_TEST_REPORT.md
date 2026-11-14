# 阶段十三语义记忆专项 · 测试报告

> 版本：0.12.1
> 范围：语义记忆提取、旧记忆更新候选、确认 UI、降级与安全
> 测试环境：Microsoft Edge 无头模式 + 扩展源码；Agent Core 本机 `127.0.0.1:3210`
> 结论：**核心功能完成，Mock 全绿，真实 GLM-4-Flash 的 add/replace/refine 实测通过**。上下文指代、外部引用、conflict 真实调用与临时指令端到端覆盖仍有限，详见第 10 节。

---

## 1. 原有问题与根因

### 1.1 只靠规则，无法理解含蓄表达

`js/memory.js extractCandidate()` 依赖显式词（“记住/以后都”）、五类关键词和问句/情绪过滤。它没有调用任何模型，因此：

- “如果直接给完整答案，我反而学不到”只能命中“答案”等词，无法归纳为“偏好逐步引导”；
- “还是像刚才那样”无法结合上下文理解指代；
- 规则只能保存用户原话的摘要，不能理解真实语义。

### 1.2 没有旧记忆关系判断

原流程只在候选保存时做“同分类 + 相似度 ≥0.72”去重，没有：

- 检索与当前表达相关的旧记忆；
- 判断新增、替换、补充、冲突或临时要求；
- 生成带 `target_memory_id` 的更新候选；
- 展示旧内容与新内容的差异；
- 在替换时保留历史。

用户改变说法后，只能自己打开记忆中心找到旧记忆手动编辑。

### 1.3 根因

缺少“语义理解”和“关系判断”两层能力，而不仅是界面缺按钮。修复必须复用现有 Agent Core 模型调用、Prompt Builder、记忆存储与记忆中心，不能另建一套记忆系统。

---

## 2. 技术架构

```text
用户消息
  │
  ├─ 规则初筛 shouldAnalyzeText()
  │    ├─ 寒暄/空文本/短句/纯问句/“不要记住”/敏感信息 → 不调用模型
  │    └─ 可能含稳定偏好/项目决策/明确改口 → 继续
  │
  ├─ 检索相关旧记忆（最多 8 条，复用 retrieveMemories）
  │
  ├─ POST /memory/analyze（Background 代理，不直连模型）
  │    └─ Agent Core：memory-semantic.js
  │         ├─ 独立语义 Prompt（只输出 JSON）
  │         ├─ GLM complete()（现有 Key/队列/超时）
  │         ├─ 本地校验：类别、置信度、敏感、目标 ID、去重
  │         └─ memory-update.js：add/replace/refine/conflict
  │
  ├─ 候选/更新提案写入 memoryCandidates / memoryUpdates
  │
  ├─ 用户确认
  │    ├─ 新增候选 → 写入 memories
  │    ├─ replace/refine → 修改目标记忆并写 history
  │    └─ conflict → 用户选择“改为新内容”或“保持旧记忆”
  │
  └─ 模型失败 → 本地规则候选（source=local_rule），聊天不受影响
```

模型只负责“提案”；正式写入始终由前端本地业务逻辑在用户确认后执行。

---

## 3. 语义提取实现

### 3.1 后端模块

`agent-core/memory-semantic.js`：

- `buildSemanticPrompt()`：独立 system 指令，要求理解语义、结合近期上下文、区分长期偏好/临时要求、不得把引用/假设/文章观点当作用户自身情况、只输出 JSON、`target_memory_id` 必须来自输入列表。
- `parseSemanticResult()`：去除 ```json 围栏，扫描第一个完整 JSON 对象，处理字符串转义。
- `normalizeSemanticResult()`：
  - 类别别名映射到 `preference/learning/project/interaction/task`；
  - `confidence` 限制 0–1，<0.35 丢弃；
  - `temporary`/`none` 丢弃；
  - 敏感内容丢弃并写 warning；
  - update 必须有合法 `target_memory_id`，否则降级为 add；
  - `old_content` 强制从本地旧记忆读取；
  - 生成候选/更新指纹并去重。
- `analyzeSemanticMemory()`：空文本/敏感直接返回空；调用 `complete({ messages, signal, maxTokens:700 })`；输出 `{ candidates, updates, warnings, source:"semantic_model", usage }`。

`agent-core/memory-update.js`：

- 关系别名归一化；
- `createUpdateCandidate()` 生成带旧记忆 ID 的更新提案；
- `validateUpdateCandidate()` 校验目标存在、内容 4–300 字；
- `applyUpdateToMemories()` 只改目标记忆，写 `history`（最多 5 条）与 `updated_at`，不改其他记忆。

### 3.2 接口

`POST /memory/analyze`：

```json
{
  "text": "如果直接给完整答案，我反而学不到，还是希望一步一步引导。",
  "recent_messages": [{ "role": "user", "content": "……" }],
  "memories": [{ "id": "mem_1", "category": "learning", "content": "……" }]
}
```

- `text` 必填、≤1000 字符；超长 413；
- 最近消息 ≤6 条 × 500 字；旧记忆 ≤10 条 × 220 字；
- 20 秒总时限，客户端断开可中止；
- 成功返回 `{ok:true, candidates, updates, warnings, source, usage}`；
- 模型失败/超时仍返回 HTTP 200 `{ok:false, code:"SEMANTIC_UNAVAILABLE"|"SEMANTIC_TIMEOUT", fallback:"local_rule"}`，由前端降级。

### 3.3 前端模块

- `js/memory-semantic.js`：触发判断、payload 构建、响应归一化、更新指纹、确认后应用、`history` 维护；不碰 DOM/storage。
- `js/content.js`：聊天成功后异步 `scheduleMemoryAnalysis()`；候选卡/更新卡/记忆中心渲染；确认/忽略；`memoryAnalyzed` 幂等。
- `js/agent-api.js` / `background.js`：只代理本机 `/memory/analyze`，前端不接触模型 Key。

---

## 4. 自动更新候选实现

### 4.1 关系

| 关系 | 判定 | 行为 |
| --- | --- | --- |
| `add` | 新信息，无相关旧记忆 | 新增候选 |
| `replace` | 明确改口/纠正旧信息 | 替换候选，带旧 ID |
| `refine` | 对旧记忆的场景补充 | 补充候选，保留旧记忆 |
| `conflict` | 与旧记忆矛盾但意图不明确 | 冲突候选，询问用户 |
| `temporary` | 只针对当前任务 | 不生成长期记忆 |

### 4.2 确认与历史

- 更新卡显示“原有记忆（删除线）/ 建议更新为（可编辑 textarea）/ 原因 / 置信度”。
- 替换/补充必须点击“确认更新”；冲突提供“确认改为新内容 / 保持旧记忆”。
- 确认后只修改目标记忆，`history` 保留旧内容、摘要、时间与原因；刷新后仍可追溯。
- “保持旧记忆”写入 `memoryDismissed` 指纹并移除提案，不反复提示。
- 正式记忆在确认前不变；模型输出不能直接写 storage。

---

## 5. 数据结构变化

### 5.1 记忆条目

```js
{
  id, category, content, summary,
  source: "semantic_model" | "user_confirmed" | "local_rule" | "fallback" | ...,
  confidence, importance, created_at, updated_at, last_used_at, expires_at, status,
  history: [{ content, summary, updated_at, reason }]
}
```

### 5.2 更新提案

```js
{
  id, action: "replace" | "refine" | "conflict",
  relation, target_memory_id, category,
  old_content, new_content, reason, confidence, evidence, source_text,
  source: "semantic_model" | "local_rule",
  needs_confirmation: true, status: "pending",
  created_at, fingerprint
}
```

### 5.3 新增存储键

| 键 | 上限 | 说明 |
| --- | --- | --- |
| `memoryUpdates` | 20 | 待确认更新提案 |
| `memoryAnalyzed` | 100 | 已分析消息指纹，防重复调用 |
| `memories[].history` | 5 | 替换/补充历史，不覆盖旧内容 |

旧 `memories/memoryCandidates/memorySettings/memoryDismissed/chatSummary` 键保持不变，读取时兼容缺失字段。

---

## 6. 前端界面变化

- 聊天流新增“记忆更新建议”卡：原内容、建议内容、原因、置信度、确认/取消编辑/保持旧记忆。
- 记忆中心新增“待确认的更新”区；统计显示待确认更新数量。
- 新保存候选的来源标签区分“语义记忆 / 本地规则 / 降级结果”。
- 更新卡与记忆中心在 320px 面板内滚动，不新增独立窗口。
- 确认替换后，旧内容保留在记忆条目的 `history` 中。

截图：

- `tests/browser/shots/13-memory-update.png`：替换候选卡，旧内容删除线、可编辑新内容。
- `tests/browser/shots/13-semantic-real.png`：真实 GLM 语义候选出现在聊天流。

---

## 7. 真实 GLM-4-Flash 调用记录

环境：本机 Agent Core，模型 `glm-4-flash`（项目既有默认），`POST /memory/analyze`。

| 用例 | 输入 | 结果 | 耗时 | usage |
| --- | --- | --- | --- | --- |
| 含蓄表达 | “如果直接给完整答案，我反而学不到，还是希望一步一步引导。” | 候选 `learning`：“用户偏好逐步引导的数学学习方式，而非直接给出完整答案”，confidence 0.9，`source=semantic_model` | 6.67s | prompt 464 / completion 116 / total 580 |
| 明确替换 | 旧记忆“当前主模型是 Spark。” + “我已经把 Spark 换成 GLM-4-Flash 了，以后 GLM 才是主模型。” | `updates[0]`：replace，`target_memory_id=mem_real_1`，`old_content` 来自本地，confidence 1 | 8.43s | prompt 485 / completion 146 / total 631 |
| 直接表达 | “以后讲数学时，请尽量详细推导。” | 候选 `preference`：“偏好详细推导的数学讲解方式”，confidence 1 | 3.81s | prompt 458 / completion 114 / total 572 |
| 场景补充 | 旧记忆“用户喜欢简洁回答。” + “数学题要详细推导，普通问题可以简洁一点。” | `updates[0]`：refine，`target_memory_id=mem_real_2`，new_content 合并为“数学题详细推导，普通问题简洁回答” | 7.55s | prompt 571 / completion 118 / total 689 |

真实浏览器端到端（Mock 知乎页面 + 真实 Agent Core）：

- 发送含蓄表达后，聊天流出现语义候选“用户偏好逐步引导的数学学习方式”；
- 截图 `13-semantic-real.png`；
- 真实聊天与 `/memory/analyze` 均成功，未出现重复候选。

首次 refine 复测（强化 Prompt 前）返回的是 add 而非 refine；已在语义 Prompt 中增加“同一偏好的场景细化必须 refine、add 只用于旧记忆没有同类信息”的规则并复测，第二次返回正确 refine。

未做：真实模型下的 conflict、上下文指代与外部引用测试；因此这些项在最终表中不写成真实 PASS。

---

## 8. 新增/修改文件

### 新增

| 文件 | 作用 |
| --- | --- |
| `agent-core/memory-semantic.js` | 语义 Prompt、解析、归一化、GLM 分析 |
| `agent-core/memory-update.js` | 更新关系、候选构建、确认后应用/history |
| `js/memory-semantic.js` | 前端触发、payload、响应归一化、指纹、更新应用 |
| `agent-core/test/test-memory-semantic.js` | 7 项语义单元测试 |
| `agent-core/test/test-memory-update.js` | 6 项更新单元测试 |
| `tests/browser/stage13-semantic.js` | 6 项端到端语义/更新测试 |
| `STAGE13_SEMANTIC_AUDIT_REPORT.md` | 专项审计 |
| `STAGE13_SEMANTIC_IMPLEMENTATION_PLAN.md` | 修改计划 |
| `STAGE13_SEMANTIC_TEST_REPORT.md` | 本报告 |

### 修改

| 文件 | 变化 |
| --- | --- |
| `agent-core/server.js` | `POST /memory/analyze`、32KB 限制、20s 超时、客户端断开中止、失败可降级 |
| `agent-core/config.js` | `MEMORY` 配置（1000 字、6 条、10 条、20s、0.35 阈值） |
| `agent-core/package.json` | 版本 0.12.1；测试脚本加入新测试 |
| `js/memory.js` | source 扩展、`history` 归一化 |
| `js/pet-storage.js` | `memoryUpdates/memoryAnalyzed`、更新/历史归一化与保存 |
| `js/agent-api.js` | `analyzeMemory()`、26s 超时、payload/响应校验 |
| `background.js` | `memory-analyze` 代理、30s 超时、失败映射 |
| `js/content.js` | 异步语义分析、更新卡、确认/忽略、清空边界、幂等 |
| `css/pet.css` | 更新卡与记忆中心更新列表样式、小屏适配 |
| `manifest.json` | 0.12.1；加载 `js/memory-semantic.js` |
| `tests/browser/mock-agent-core.js` | `/memory/analyze`、`memoryMode`、候选/更新 | 
| `tests/browser/stage13.js` | 旧用例改为 `memoryMode:"error"`，验证规则降级 |
| `README.md`、`AI_ARCHITECTURE.md`、`MEMORY_ARCHITECTURE.md` | 语义记忆说明、接口、存储、测试与限制 |

---

## 9. 测试命令与总结果

```bash
cd agent-core && npm test
node tests/browser/stage13-semantic.js
node tests/browser/stage13.js
node tests/browser/stage12.js
node tests/browser/stage11.js
node tests/browser/stage10.js
node tests/browser/stage9.js
node tests/browser/functional.js
node tests/browser/edge-cases.js
```

| 项目 | 结果 |
| --- | --- |
| 后端完整测试 | **289/289 PASS**（18 个测试文件；Mock Provider） |
| `stage13-semantic.js` | **6/6 PASS** |
| `stage13.js` | **6/6 PASS** |
| `stage12.js` | **8/8 PASS** |
| `stage11.js` | **10/10 PASS** |
| `stage10.js` | **9/9 PASS** |
| `stage9.js` | **16/16 PASS** |
| `functional.js` | **28/28 PASS** |
| `edge-cases.js` | **7/7 PASS** |
| 真实 GLM 语义提取 | **PASS**（含蓄/直接/替换/补充，见第 7 节） |
| 真实 GLM 替换关系 | **PASS**（见第 7 节） |
| GLM→知乎语义兜底 | **PASS（单元测试）**；真实知乎兜底未调用 |
| 真实浏览器端到端 | **PASS**（1 次含蓄表达） |
| 真实 refine | **PASS**（7.55s，生成 refine，目标正确） |
| 真实 conflict/上下文指代 | **NOT TESTED**（conflict 仅 Mock） |
| 真实知乎页面 | **NOT TESTED** |
| 知乎直答语义备用 | **PARTIAL**（链路已实现并有单元测试；真实调用 NOT TESTED） |

---

## 10. 用例逐项结果（A–L）

| 用例 | 结果 | 证据/说明 |
| --- | --- | --- |
| A 直接表达“讲数学请详细推导” | PASS | 真实 GLM 3.81s 生成 preference 候选“偏好详细推导的数学讲解方式” |
| B 含蓄表达“直接给答案我反而学不到” | PASS | 真实 GLM 6.67s 生成“逐步引导”候选；浏览器候选卡截图 |
| C 上下文指代“还是按刚才那种方式” | PARTIAL | Prompt 携带最近 6 条消息；无专门端到端用例/真实调用 |
| D 临时指令“这道题先简单讲” | PARTIAL | `normalizeSemanticResult` 丢弃 temporary；无浏览器专项用例 |
| E 外部引用“这篇文章认为…” | PARTIAL | Prompt 明确禁止；无专门对抗测试 |
| F 信息不足“这个方式好像不错” | PARTIAL | `shouldAnalyzeText`/短文本过滤；无端到端断言 |
| G 明确替换 Spark → GLM | PASS | 真实 `/memory/analyze` 返回 replace，目标 ID 正确 |
| H 场景补充“数学推导详细一些” | PASS | 真实 GLM 7.55s 生成 refine，目标旧记忆正确；首次返回 add，已修 Prompt 并复测 |
| I 明确改口“暂不做云端部署” | PASS（机制） | 与 G 同为 replace 机制；该原句未单独调用真实模型 |
| J 冲突“详细回答更好” | PASS | 浏览器专项：显示冲突候选，保持旧记忆不修改、不再提示 |
| K 临时要求不更新长期记忆 | PARTIAL | 后端 temporary 丢弃；无浏览器专项 |
| L 用户拒绝后不重复 | PASS | 浏览器专项：保持旧记忆后写入 dismissed 指纹，不再提示 |

安全验证：

| 检查 | 结果 |
| --- | --- |
| 未确认候选不写正式记忆 | PASS |
| 确认后才执行更新 | PASS |
| 编辑候选内容后保存编辑值 | PASS |
| 替换保留 history，不删除无关记忆 | PASS |
| 同一消息不重复分析 | PASS |
| 模型失败不影响聊天 | PASS |
| 模型失败规则降级 | PASS |
| 敏感信息不调用语义分析 | PASS |
| 旧记忆可正常读取 | PASS |
| 阶段九至十三原有功能回归 | PASS |

---

## 11. 已知限制

1. 真实调用覆盖 add（含蓄/直接各一次）、replace、refine；conflict、上下文指代、外部引用未做真实调用。
2. 模型置信度不等于真实准确率；所有正式写入仍需用户确认。
3. 语义分析每条消息最多一次，失败后不自动重试；同文指纹会阻止再次分析。
4. 相关旧记忆来自本地词面/分类检索，不是向量检索；可能漏掉语义相近但无关键词重叠的旧记忆。
5. 文章/网页文本若被用户直接粘贴到聊天，仍可能被语义分析；Prompt 已明确禁止把引用/外部观点当作用户偏好，但没有专门对抗测试。
6. 更新提案只在前端存储与确认，后端不持久化；换浏览器/清扩展数据会丢失待确认提案。
7. 真实知乎页面与知乎直答语义备用未测试；`dist/extension` 未重新打包。

---

## 12. 手动验收步骤

1. `cd agent-core && npm start`，确认 `GET /health` 返回 `{"ok":true}`。
2. 加载扩展，打开任意知乎页面，点击桌宠 → 对话。
3. 输入：“如果直接给完整答案，我反而学不到，还是希望一步一步引导。”
4. 等待回复后，聊天流应出现“学习记忆”候选；确认后打开记忆中心，应看到该条记忆。
5. 在记忆中心手动添加或保留一条旧记忆，例如“当前主模型是 Spark。”
6. 输入：“我已经把 Spark 换成 GLM-4-Flash 了，以后 GLM 才是主模型。”
7. 聊天流应出现“记忆更新建议”，旧内容为“当前主模型是 Spark。”；修改建议内容后点击“确认更新”。
8. 记忆中心应显示新内容，且该条记忆的 `history` 保留旧内容。
9. 再输入一条冲突表达，点击“保持旧记忆”，确认正式记忆未变，且不再反复提示同一候选。
10. 关闭 Agent Core 或制造 500，重发含蓄表达；应回退本地规则候选并标注“本地规则”，聊天仍可用。

---

## 13. 阶段十四建议

- 增加语义检索（embedding 或轻量向量索引），提升旧记忆召回。
- 为上下文指代、外部引用、conflict、temporary 增加真实模型对照集与回归。
- 增加候选导入/导出与加密选项，但需用户明确授权。
- 对语义分析做可配置开关与每日调用预算，避免高频聊天成本失控。
- 真实知乎页面与 `glm-4.7-flash` 稳定性验证。

---

## 14. 最终结论

| 验收项 | 状态 |
| --- | --- |
| 语义理解替代纯关键词 | **PASS**（Mock + 真实 GLM 含蓄表达） |
| 结合近期上下文 | **PARTIAL**（Prompt 已支持，缺专项真实测试） |
| 区分长期偏好/临时要求 | **PARTIAL**（temporary 过滤有单元测试，缺端到端） |
| 结构化候选 + 本地校验 | **PASS** |
| 模型不可用规则降级 | **PASS** |
| 模型不直接写正式记忆 | **PASS** |
| 检索相关旧记忆 | **PASS**（本地检索 + replace 实测） |
| 识别明确改口/纠正 | **PASS**（replace） |
| 识别补充/冲突 | **PASS**（refine、conflict 均真实/Mock 验证） |
| 更新候选带旧记忆 ID | **PASS** |
| 确认前不修改、忽略不重复 | **PASS** |
| 旧记忆不丢失/保留 history | **PASS** |
| 原有聊天/模型路由/阶段十三功能 | **PASS** |
| 真实知乎页面/知乎语义备用 | **NOT TESTED** |

**总体：核心专项完成；Mock 覆盖 add/replace/refine/conflict，真实 GLM 的 add/replace/refine 通过。上下文指代、外部引用、真实 conflict 与临时指令的端到端覆盖仍为 PARTIAL，未夸大为全部完成。**
