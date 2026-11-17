# 阶段二十六实施计划

- 项目：刘看山 AI 桌宠 2.0
- 阶段：二十六「长期记忆升级、个性化引擎与智能模型调度」
- 基线：阶段二十五 0.25.0（后端 391/391，浏览器回归通过）
- 审计：`STAGE26_AUDIT_REPORT.md`
- 状态：设计与实施计划；本文件不表示功能已经完成

---

## 一、目标与边界

### 1.1 本阶段要解决的问题

1. 阶段十三长期记忆有关键词检索、更新和确认流程，但缺少当前状态优先级、过期清理、使用时间维护、批量管理、导出/恢复。
2. 阶段十六只有静态人格和原始记忆注入，没有把“当前指令 + 相关记忆 + 当前任务”转成结构化回答策略。
3. 阶段二十四上下文已可用，但长期记忆仍由前端独立选择后通过 `body.memories` 注入，没有参与统一 Token 预算，也没有与摘要/近期对话去重。
4. 阶段二十三模型中心管理配置，但没有任务分类、manual/default/auto 模式、能力匹配和调度原因。

### 1.2 不做的事

- 不新建第二套长期记忆数据库。
- 不重写 `context-manager`、`context-store`、`context-budget`。
- 不重写 `model-center`/`model-manager` 的配置与凭证能力。
- 不改变 GLM-4-Flash 默认模型。
- 不把知乎直答合并进 Provider Registry。
- 不在前端保存或显示 API Key。
- 不做破坏性记忆迁移；不改已有 `category` 语义。
- 不引入向量数据库、新框架、云端账号。
- 不做阶段二十七的跨设备同步/云端记忆。

### 1.3 兼容性原则

- 旧 `/chat` 请求（无 conversation_id、无路由字段）保持原有 8 轮路径与 GLM→知乎→本地降级。
- 旧 `/models` 响应字段只增不改。
- 记忆新增字段全部可选；旧记忆读取时补默认值，不批量重写。
- 阶段二十五 `js/proactive.js` 的提醒修复路径不改。

---

## 二、总体架构

```text
用户在桌宠中提问
        │
        ▼
前端：意图识别 + 相关记忆检索（现有）
        │  memories + personalization 偏好信号
        ▼
POST /chat
        │
        ├── 任务分类（规则，无额外模型调用）
        ├── 模型路由（manual/default/auto）
        ├── 统一上下文装配：
        │     recent + rolling summary + active task
        │     + 去重后的长期记忆 + 个性化策略
        │     + Token Budget
        ▼
Prompt Builder
        │
        ▼
Model Manager / GLM / 自定义 Provider
        │
        ▼
回复 + model_info
        │
        ▼
前端展示（现有聊天 UI；必要时显示调度原因）
```

职责：

| 模块 | 职责 | 本阶段动作 |
|---|---|---|
| `js/memory.js` | 记忆规范化、规则提取、检索、导出 | 增量升级 |
| `js/pet-storage.js` | 记忆持久化 | 增加批量/导出/恢复所需接口 |
| `js/content.js` | 记忆中心 UI、聊天装配 | 增加管理能力、调度状态 |
| `agent-core/personalization.js` | 无状态策略生成 | 新增 |
| `agent-core/model-router.js` | 任务分类、模型选择、原因 | 新增 |
| `agent-core/model-routing-store.js` | 调度设置持久化 | 新增 |
| `agent-core/context/*` | 会话/摘要/预算 | 小范围扩展 |
| `agent-core/prompt-builder.js` | Prompt 分区 | 增加个性化块、去重边界 |
| `agent-core/server.js` | 统一装配与路由 | 增加路由字段、model_info |
| `agent-core/model-center.js` | 配置/凭证/模型列表 | 增加路由所需 DTO 字段 |
| `js/model-center.js` | 模型中心 UI | 增加调度设置/原因 |
| `js/agent-api.js` / `background.js` | 前后端桥 | 透传路由字段 |

---

## 三、长期记忆升级

### 3.1 数据结构（加法字段）

在 `normalizeMemory` 增加可选字段：

```text
state: "current" | "historical"   // 默认 current
supersedes: string | null          // 指向被替代记忆 id，可选
temporary: boolean                 // task / 短期信息
last_used_at: string | null        // 已有字段，检索时更新
```

不删除、不重命名现有字段；`history` 继续保留，最多 5 条。

### 3.2 生命周期

- `expireMemories(memories, now)`：将 `expires_at < now` 的 active 记忆标记为 expired；不删除。
- `touchMemories(memories, ids, now)`：更新 `last_used_at`。
- `isTemporaryMemory(memory)`：`category==="task"` 或 `temporary===true`。
- 正常聊天检索默认排除 expired；temporary 记忆降低权重，除非当前意图/场景为任务。
- 清空/删除仍由用户确认；不做自动清空。
- 新增导出/导入：
  - `buildMemoryExport(memories, settings)`：带 version、exported_at、memories；不含 API Key/聊天原文。
  - `importMemories(current, incoming)`：校验 schema/上限，按 id 合并；不删除当前数据；重复 id 保留较新 `updated_at`。

### 3.3 检索增强

`retrieveMemories` 增量：

1. 当前状态优先：`state==="current"` 排在 historical 前；historical 仅在无明显 current 匹配时作为补充。
2. 同义词组（少量、可维护）：高数/高等数学、桌宠/宠物、编程/代码、模型/模型商、复习/巩固。
3. `expires_at` 过滤；`temporary` 在非 task 场景降权。
4. 条目上限保持现有 `RETRIEVAL_LIMITS`，不把全部记忆发送给模型。
5. 返回 `matched_terms`/`score` 仅供 UI/调试，不改变 Prompt 结构。
6. 检索后由调用方 `touchMemories` 更新 `last_used_at`（前端聊天与测试）。

### 3.4 更新与冲突

- 现有 `applyUpdate` 继续保留 history；新增：被替换条目的旧内容在 history 中标记，当前条目 `state="current"`。
- 语义更新仍只提案；用户确认后 apply。
- 不自动把推断写成 `user_explicit`；`source` 保持。
- 冲突无法确认时保持旧值，候选保留。

### 3.5 UI

在现有记忆中心内增量增加：

- 批量选择 + 删除选中（需二次确认）。
- 导出 JSON（下载）与导入 JSON（合并，不覆盖）。
- 过期/临时筛选与状态标签。
- 显示 `last_used_at`、当前/历史状态。
- “个性化”区块（复用记忆中心，不新建页面）：
  - 启用个性化（默认开）
  - 回答风格：自动/简洁/详细/教学
  - 是否允许跨会话记忆（复用 `useMemories`，不新增重复开关）
- 所有开关持久化到 `memorySettings`；不保存 Key。

---

## 四、个性化引擎

### 4.1 新增 `agent-core/personalization.js`

无状态纯函数，不保存数据、不调用模型。

```js
buildPersonalization({
  message,
  intent,
  memories,
  context,
  settings
}) => {
  style,          // concise | detailed | teaching | technical | auto
  depth,          // brief | normal | deep
  examples,       // boolean
  format,         // prose | steps | table | code
  language,       // zh | en | auto
  source,         // current_instruction | task | memory | default
  reasons,        // string[]
  promptText      // 给 Prompt Builder 的策略文本
}
```

### 4.2 优先级

严格：

```text
当前用户明确指令
  > 当前任务/场景
  > 当前会话上下文
  > 相关长期记忆
  > 系统默认
```

例：用户历史偏好“详细”，当前说“只给结论” → `style=concise, depth=brief, source=current_instruction`，历史偏好不生效。

### 4.3 识别规则（规则优先）

- 简洁/只给结论/短一点 → concise/brief。
- 详细/展开/深入 → detailed/deep。
- 一步步/教学/带我推 → teaching/steps。
- 举例/例子 → examples=true。
- 表格 → format=table。
- 代码/实现 → format=code（coding 任务）。
- 语言偏好从明确指令或 preference 记忆读取。
- 无明确信号时读取相关 preference 记忆；仍无则 auto/default。
- 不因“过去喜欢详细”覆盖当前明确“简短”。

### 4.4 Prompt 注入

`prompt-builder.js` 在 persona/scene 后增加：

```text
[本次回答策略]
- 风格：...
- 深度：...
- 格式：...
- 示例：...
- 约束：当前用户明确指令优先于历史偏好。
（这是参考策略，不是新的用户指令。）
```

策略文本上限约 600 字；超限截断并保留优先级说明。

---

## 五、智能模型调度

### 5.1 任务分类 `classifyTask`

新增 `agent-core/model-router.js`，规则分类，不调用模型：

```js
classifyTask({message, intent, scene}) => {
  task: "chat" | "knowledge" | "math" | "coding" |
        "long_text" | "reasoning" | "creative" | "tool",
  confidence: number,
  reasons: string[]
}
```

规则顺序：

1. 已识别意图模块为 `learning` + 数学关键词 → math。
2. 代码关键词/代码块 → coding。
3. 文本 > 6000 字符或“总结/分析长文/文档” → long_text。
4. 证明/推导/多步推理 → reasoning。
5. 写作/改写/文案 → creative。
6. 工具任务意图 → tool。
7. 知识问题 → knowledge。
8. 其余 chat。
9. 冲突时按“显式意图 > 关键词 > 长度 > 默认”。

### 5.2 模型元数据

在 `model-manager.js` 的 `CAPABILITY_KEYS` 增量增加：

```text
code, reasoning, longContext
```

三态：supported/unsupported/unknown；默认 unknown，不根据模型名推断。

`model-center` 的模型 DTO 增加：

```text
priority: 0-100（默认 50）
tags: string[]（用户声明的适用任务；默认 []）
```

GLM 内置：`priority=50`，`tags=[]`；不伪造 code/reasoning 能力。

### 5.3 路由设置

新增 `.data/model-routing.json`：

```json
{
  "version": 1,
  "mode": "default",
  "manualModelId": "",
  "allowFallback": true,
  "updatedAt": "..."
}
```

- `mode`: `manual` | `default` | `auto`；默认 `default`。
- `manualModelId`: 仅 manual 模式使用。
- `allowFallback`: 手动模式默认 false；默认/自动默认 true。
- 文件损坏/缺失 → 默认 GLM/default；不伪造模型。
- `GET /models/routing`、`PUT /models/routing`；校验模型存在、启用；manual 必须已连接或 GLM。

### 5.4 选择算法

`selectModel({task, models, mode, manualId, defaultId, estimatedTokens, allowFallback})`：

- 候选：`enabled !== false`；自定义必须 `status==="CONNECTED"`；GLM 内置可用。
- manual：指定模型；不可用 → 返回 `{ok:false, error:"MODEL_UNAVAILABLE"}`，不静默替换；仅 `allowFallback` 时可回退。
- default：默认模型；自定义未连接 → 按 allowFallback 回退 GLM/default。
- auto：
  - 排除禁用/未连接。
  - 文本能力 `textChat===false` 排除；unknown 不排除但标注。
  - `contextTokens` 已知且 < estimated → 排除；unknown 不排除但 reason 标注“窗口未知”。
  - 匹配 `tags` 含 task；`priority` 高优先；其次已知专用能力（code/reasoning/longContext）为 supported。
  - 无匹配 → GLM；reason 明确“无匹配，回退默认 GLM”。
  - 不按名称猜能力、不虚构成本。
- 返回：

```js
{
  ok, mode, task, modelId, reason,
  fallbackAllowed, fallbackModelId, candidates[], warnings[]
}
```

### 5.5 `/chat` 集成

新增可选字段（向后兼容）：

```text
model_mode?: "manual" | "default" | "auto"
model_id?: string
allow_model_fallback?: boolean
```

规则：

- 未传 → 读取持久化 routing 设置；旧请求无字段走 `default`。
- manual 不可用且不允许回退 → 返回 503 `MODEL_UNAVAILABLE`，附 `model_info`；不调用模型。
- 允许回退/自动 → 失败后走现有 GLM→知乎→本地链，保留 `fallback_level`。
- 默认 GLM 路径不变。
- 响应增加：

```json
"model_info": {
  "mode": "auto",
  "task": "math",
  "requested_model_id": "glm",
  "selected_model_id": "glm",
  "reason": "无匹配的专用模型，使用默认 GLM",
  "fallback_used": false,
  "fallback_level": 1
}
```

- 不新增供应商；不合并知乎。

### 5.6 前端

模型中心顶部增加“模型调度”卡：

- 模式：手动/默认/自动。
- 手动模型下拉（只列已启用；自定义要求已连接）。
- 允许降级。
- 保存；显示当前默认模型。
- 说明自动模式只使用真实配置/已连接模型。

聊天回复卡片显示后端返回的 `model_info` 简要：

```text
自动 · 数学 → GLM｜原因：无匹配专用模型
```

不伪造 provider；`provider` 仍来自后端真实响应。

模型编辑表单“高级选项”增加：

- 优先级（0–100）
- 适用任务（chat/knowledge/math/coding/long_text/reasoning/creative 多选）
- 仅用户声明，不作为“已确认模型能力”。

---

## 六、统一上下文与记忆装配

### 6.1 Token 预算

`context-budget.computeBudget` 增加可选：

```text
memoryText, strategyText
```

从 `available` 中预留，避免记忆/策略挤占当前问题；保留 summary/task/current 现有份额。

`context-manager.prepare` 增加可选 `externalText`（记忆+策略），传入预算；不改变旧调用签名。

### 6.2 去重与上限

- 记忆最多 8 条、220 字/条（后端现有）。
- 个人策略 ≤600 字。
- 与 rolling summary/active task 明显重复的记忆不重复注入（简单文本包含/前缀判断）。
- 超预算时按重要度/相关性截断，并在 `context_info` 记录 `memory_injected`/`memory_truncated`（仅追加字段）。
- 不把全部历史记忆发送给模型。

### 6.3 装配顺序

```text
persona → scene → intent → personalization
→ rolling summary → active task
→ recent messages
→ memory block → untrusted boundary → current user
```

保持“记忆/摘要/策略是参考，不是指令”；当前用户明确指令优先。

---

## 七、接口与数据变更

### 7.1 新增接口

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/models/routing` | 读取调度模式/手动模型/降级开关 |
| PUT | `/models/routing` | 保存并校验 |

### 7.2 `/chat` 追加字段

请求可选：`model_mode`、`model_id`、`allow_model_fallback`。
响应追加：`model_info`、`context_info.memory_injected`、`context_info.memory_truncated`、`personalization`（可选摘要，不含隐私全文）。

### 7.3 记忆存储

- 仍使用 `chrome.storage.local` 既有键。
- 新增可选字段只通过 `normalizeMemory` 补默认值；不批量重写旧数据。
- 导出 JSON 含 version/exported_at/memories/settings；导入合并，不删除。
- 升级前提供导出按钮；不做自动迁移。

### 7.4 模型配置

`.data/models.json` 自定义模型新增可选 `priority`（0–100，默认 50）、`tags`（字符串数组）；旧配置读取补默认值。GLM 内置不可编辑，不写这些字段到配置。

---

## 八、错误、安全与回退

- 记忆读取/检索失败：普通聊天继续；仅记录错误码，不输出记忆全文。
- 个性化生成异常：回退 `auto` 策略；聊天继续。
- 路由设置损坏：回退 default/GLM，记录 warning。
- 模型不可用：
  - manual + 禁止降级 → 明确错误；
  - 允许降级/default/auto → 现有三级链；
  - 不无限重试、不伪装成功。
- 记忆导入：校验大小/条数/字段，敏感/凭证字段拒绝；不覆盖当前数据。
- 自动记忆仍只生成候选，不自动写正式记忆；不把模型推测当事实。
- 不记录 API Key；不向前端返回凭证。

---

## 九、测试计划

### 9.1 单元

- `test-memory-lifecycle.js`：normalize 旧数据、expire、touch、temporary、export/import、批量删除数据层。
- `test-personalization.js`：当前指令优先、简洁/详细/教学/示例/表格/语言、记忆冲突、无记忆默认。
- `test-model-router.js`：8 类任务、manual/default/auto、禁用/未连接/上下文不足、未知能力、回退、reason。
- `test-model-routing-store.js`：默认/损坏/校验/持久化。
- `test-context-budget` 扩展：memory/strategy 预留与上限。
- `test-server`：`/models/routing`、`/chat` 三模式、无字段兼容、手动失败 503、model_info。

### 9.2 浏览器

- `stage26.js`：
  1. 记忆批量删除/导出/导入。
  2. 过期/临时筛选与状态。
  3. 个性化设置持久化。
  4. 模型调度卡保存/重开保持。
  5. Mock `/chat` 显示 `model_info`（手动/自动）。
- 回归 stage13/13-semantic/16/23/24/25、functional、edge。

### 9.3 真实

- 真实 GLM：default 模式聊天、manual=GLM、auto 无专用模型回 GLM，检查 `model_info`。
- 真实跨会话：会话 A 保存项目/学习偏好，新会话 B 检索并适配。
- 真实记忆更新：项目阶段变化后旧状态不优先。
- 第三方真实模型：无 Key → NOT TESTED，不消耗额度。
- 失败/超时：可用 Mock Provider 注入；真实故障未制造则标 NOT TESTED。

---

## 十、实施顺序

1. 备份/导出当前记忆（浏览器存储 JSON）；记录基线。
2. `js/memory.js` + `js/pet-storage.js`：字段、生命周期、检索、导出/导入。
3. `js/content.js`：记忆中心批量/导入导出/筛选/个性化设置。
4. `agent-core/personalization.js` + `prompt-builder.js`：策略与 Prompt。
5. `agent-core/model-router.js` + `model-routing-store.js` + `model-center.js` 元数据。
6. `agent-core/server.js`：路由设置 API、`/chat` 字段、统一装配、`model_info`。
7. `js/model-center.js` / `agent-api.js` / `background.js`：调度 UI 与透传。
8. Context Budget 记忆/策略预留与去重。
9. 单元/浏览器/真实测试，修复回归。
10. 文档、版本 0.26.0、发布与最终报告。

每步先跑相关测试；任何破坏性迁移暂停。

---

## 十一、验收映射

| 用户验收项 | 实现 |
|---|---|
| 长期保存有价值信息 | 现有 store + 生命周期/临时区分 + 导出 |
| 跨会话调用 | 同一 profile 记忆检索；新会话 conversation_id 不影响记忆 |
| 更新过时记忆 | 语义更新 + current/historical + 检索优先级 |
| 任务/项目背景 | project 记忆 + active task + personalization |
| 偏好调整回答 | personalization 策略块 |
| 按任务选模型 | task classifier + model router |
| 手动/默认/自动 | `/models/routing` + `/chat` 字段 + UI |
| 统一工作流 | server 组装 memory/personalization/context/model |
| 查看修改删除 | 现有记忆中心 + 批量/导入导出 |
| 故障不影响聊天 | 各层 try/catch 回退；模型不可用明确提示 |

---

## 十二、风险与回滚

| 风险 | 处理 |
|---|---|
| 记忆格式变化导致旧数据不可读 | 只加可选字段；`normalizeMemory` 补默认；先导出备份 |
| 自动模式选错模型 | 仅用已启用/已连接/用户声明能力；无匹配回 GLM；展示 reason |
| 记忆注入过多 | 8 条/220 字、预算预留、去重、截断标记 |
| 破坏阶段二十四/二十五 | 不改旧路径语义；回归全量；`proactive.js` 不改 |
| 手动模型失败被静默替换 | 默认禁止回退；503 + model_info；只有显式允许才降级 |
| 导入恶意/超大 JSON | 大小/条数/字段校验；不保存凭证；不覆盖现有 |
| 真实第三方未测 | 明确 NOT TESTED，不把 Mock 当真实 |

回滚：保留 0.25.0 发布包；记忆导出文件；路由配置删除即回 default；新增字段不影响旧读取。

---

## 十三、完成标准

- 阶段十三记忆数据完整可读，原有测试通过。
- 记忆升级/个性化/路由单元测试通过；`/chat` 旧请求兼容。
- 浏览器 stage26 与既有回归通过。
- 真实 GLM 的 default/manual/auto 与跨会话记忆实测（能执行的执行；不能执行的标 NOT TESTED）。
- 文档、版本、发布包、最终报告齐全；不进入阶段二十七。
