# 阶段二十六前置审计报告

- 项目：刘看山 AI 桌宠 2.0
- 阶段：二十六「长期记忆升级、个性化引擎与智能模型调度」
- 审计日期：2026-11-17
- 状态：审计完成，尚未修改运行代码
- 基线：阶段二十五 0.25.0（后端 391/391、浏览器回归通过）

> 本报告只记录现有真实实现。标记为 MISSING 的模块不会在报告中写成已存在；没有实测的能力会明确写 NOT TESTED。

---

## 一、结论摘要

阶段二十六的四个基础系统中：

1. **阶段十三长期记忆**：已有一个可用的、以浏览器 `chrome.storage.local` 为存储的长期记忆系统；候选确认、语义更新、记忆中心和检索都已存在。但检索仍是关键词/bigram，不是语义检索；没有服务端记忆仓库；没有统一的当前状态/历史状态结构；没有批量删除、导出/恢复；过期只做读取过滤，不做生命周期清理。
2. **阶段十六个性化**：没有独立 Personalization Engine。现有能力是 `persona.js` 的静态人格、`prompt-builder.js` 的场景/长度/记忆注入，以及前端主动交互设置。回答风格、讲解深度、示例/表格/代码偏好、当前指令优先级都没有结构化策略。
3. **阶段二十四上下文**：完整可用。`context-manager`、`context-store`、`context-budget`、滚动摘要、active task、conversation_id、旧 8 轮兼容均已落地。但长期记忆仍由前端独立选择后通过 `body.memories` 传入，未进入 Context Budget/统一装配。
4. **阶段二十三模型管理**：完整可用。ModelManager/Registry/Provider/配置/DPAPI/测试/默认/启停均存在。但没有任务分类、没有 manual/default/auto 模式、没有能力匹配调度、没有调度原因展示；大量模型能力为 unknown。

因此本阶段应做**增量升级**，不新建第二套记忆库、不重写上下文、不替换模型中心。

---

## 二、阶段十三长期记忆审计

### 2.1 实际架构

```text
┌────────────────────────────────────────────────────────────┐
│ 扩展页面（Content Script）                                  │
│                                                            │
│  js/content.js                                             │
│    ├── 记忆中心 UI（覆盖层，#lks-memory-center）             │
│    ├── 记忆候选卡 / 更新卡                                   │
│    ├── extractMemoryForText() → js/memory.js               │
│    ├── MEMORY_API.retrieveMemories()                        │
│    ├── MEMORY_SEMANTIC.*（语义候选/更新）                    │
│    └── STORAGE_API.*（js/pet-storage.js）                  │
│                                                            │
│  js/memory.js（纯函数，不碰 DOM/storage）                    │
│    ├── normalizeMemory / categories / labels                │
│    ├── extractCandidate / detectSensitive                   │
│    ├── retrieveMemories / buildPromptMemories               │
│    └── buildConversationSummary                             │
│                                                            │
│  js/memory-semantic.js（纯函数）                            │
│    ├── normalizeRemoteResult                                │
│    ├── mergeCandidates / mergeUpdates                       │
│    └── applyUpdate（保留 history）                          │
│                                                            │
│  chrome.storage.local                                      │
│    ├── memories（最多 100）                                 │
│    ├── memoryCandidates（最多 5）                            │
│    ├── memorySettings                                       │
│    ├── memoryUpdates（最多 20）                              │
│    ├── memoryAnalyzed（最多 100）                            │
│    ├── memoryDismissed（最多 50）                            │
│    └── chatSummary / chatConversationId                     │
└───────────────────────────────┬────────────────────────────┘
                                │ POST /chat { memories }
                                ▼
┌────────────────────────────────────────────────────────────┐
│ Agent Core                                                  │
│  agent-core/memory.js                                       │
│    ├── normalizePromptMemories（最多 8 条、220 字）          │
│    └── formatMemoryBlock（作为 system 参考块）               │
│  agent-core/memory-semantic.js                              │
│    └── /memory/analyze：只返回候选/更新提案，不落库           │
│  agent-core/memory-update.js                                │
│    └── applyUpdate 纯函数（由前端确认后调用）                 │
└────────────────────────────────────────────────────────────┘
```

### 2.2 逐项审计

| 项目 | 实际实现 | 状态 | 说明 |
|---|---|---|---|
| Memory Manager | 无独立类；`js/content.js` 的记忆中心状态与 `js/memory.js` 纯函数共同承担 | PARTIAL | 职责分散在 UI 与纯函数中，但没有第二套存储 |
| Memory Store | `chrome.storage.local`，`js/pet-storage.js` 统一读写 | PASS | 数据完整、可读、可写；不是服务端数据库 |
| Memory Extractor | `js/memory.js` 规则提取 + `js/memory-semantic.js` / `/memory/analyze` 语义提案 | PARTIAL | 语义提取只提案，用户确认才写入；不是自动落库 |
| Memory Retriever | `retrieveMemories`：关键词 + 中文 bigram + 类别 + importance + confidence + 最近使用 | PARTIAL | 没有向量/embedding；`last_used_at` 只读不更新 |
| Memory Classifier | `preference/learning/project/interaction/task` + 标签 | PARTIAL | `task` 承担临时信息，但没有独立的临时/长期边界 |
| Memory Updater | `memory-semantic.js` 的 add/replace/refine/conflict + `applyUpdate` | PARTIAL | 支持保留 history（最多 5 条）；没有当前状态/历史状态的显式字段 |
| Memory Deduplicator | `isDuplicate` 文本相似度 0.72；候选按 key 合并 | PARTIAL | 跨类别、语义近似、当前状态更新未覆盖 |
| Memory Lifecycle | `status=active/expired`、`expires_at`、读取时 `isExpired` | PARTIAL | 没有自动标记过期、批量删除、备份/恢复 |
| Memory API | 前端 `MEMORY_API` + `/memory/analyze` | PARTIAL | 没有服务端长期记忆 CRUD；数据仍由前端持有 |
| Memory UI | `js/content.js:1325` 起记忆中心：增删改、清空、候选确认、更新确认 | PARTIAL | 缺批量选择删除、导出/恢复、过期筛选 |
| Memory Tests | stage13 / stage13-semantic 浏览器测试、后端 memory 语义测试 | PASS | 已有测试可回归；跨系统测试仍缺 |

### 2.3 数据结构

`js/memory.js` / `js/pet-storage.js` 当前字段：

```text
id, category, content(≤300), summary(≤80),
source(user_explicit|user_confirmed|inferred|manual|semantic_model|local_rule|fallback),
confidence(0-1), importance(0-1),
created_at, updated_at, last_used_at, expires_at,
status(active|expired),
history[{content,summary,updated_at,reason}](≤5)
```

限制：

- 最多 100 条正式记忆、5 条候选、20 条待确认更新、50 条 dismissed、100 条 analyzed。
- 候选默认只保留最近 5 条；用户不确认不会写入正式记忆。
- 敏感信息正则覆盖 API Key/密码/证件/住址/手机号/健康/家庭等；命中即不生成候选。
- 语义更新必须带 `target_memory_id`，前端确认后才 apply。

### 2.4 发现的问题

1. **服务端不持有长期记忆**：跨会话依赖同一浏览器 profile 的 `chrome.storage.local`；换浏览器/清扩展数据后记忆消失。阶段二十六不能为此新建第二套服务端数据库，应在现有存储上做兼容升级。
2. **检索是词面匹配**：中文 bigram 对同义表达（“高数”/“高等数学”、“桌宠”/“宠物”）召回有限。
3. **没有“当前状态”优先级**：项目进度、默认模型、学习阶段可能同时存在旧值；`applyUpdate` 保留 history，但检索仍可能注入旧内容。
4. **过期不清理**：`isExpired` 仅在读取时过滤，`status` 不会自动改为 expired；UI 仍显示旧条目。
5. **检索不更新 last_used_at**：排序中的“最近使用”加成实际上几乎不生效。
6. **无批量删除/导出/恢复**：只有单条编辑/删除与“清空全部”。
7. **任务类混合**：`task` 既表示临时任务又有长期价值判断，缺少明确的临时信息策略。
8. **后端 `agent-core/memory.js` 只清洗 Prompt**，不做存储/检索；`/memory/analyze` 只提案。这与“服务端 Memory Manager”的直觉不同，必须在文档中说清。

---

## 三、阶段十六个性化审计

### 3.1 实际架构

```text
┌────────────────────────────────────────────────────────────┐
│ Agent Core                                                 │
│  persona.js（静态人格）                                     │
│    ├── DEFAULT_PERSONA                                      │
│    ├── traits / sceneStyles / responseLength                │
│    ├── getPersonaPrompt()                                   │
│    └── updatePersona()（仅内存，无 API/UI/持久化）           │
│                                                            │
│  prompt-builder.js                                         │
│    ├── 人格 + 场景 + 长度 + 意图                             │
│    ├── context（rolling_summary / active_task）              │
│    └── formatMemoryBlock(memories)（原始记忆文本）            │
└───────────────────────────────┬────────────────────────────┘
                                │
┌───────────────────────────────▼────────────────────────────┐
│ 扩展页面                                                   │
│  proactive.js：主动交互开关/提醒/频率（阶段十六/二十五）      │
│  memory.js：preference/interaction 记忆（阶段十三）           │
│  无“回答风格/讲解深度/示例/表格/代码”的结构化设置             │
└────────────────────────────────────────────────────────────┘
```

### 3.2 逐项审计

| 项目 | 实际实现 | 状态 | 说明 |
|---|---|---|---|
| 用户偏好配置 | 只有 `memorySettings`（autoCapture/useMemories/maxPerChat） | MISSING | 没有风格、深度、示例、表格、代码、语言等结构化配置 |
| 回答风格识别 | 无 | MISSING | 依赖模型从原始记忆自行理解 |
| 学习偏好识别 | 有 learning 记忆与 learning 场景 prompt | PARTIAL | 不是策略引擎；不保证当前指令优先 |
| 项目背景识别 | 有 project 记忆 | PARTIAL | 原始文本注入，无当前进度/已完成阶段的显式状态 |
| 偏好调整提示词 | 只把记忆原文放入 system block | PARTIAL | 没有“策略 → 指令”的转换与冲突消解 |
| 用户行为分析 | 无 | MISSING | 没有统计/习惯画像 |
| 主动交互策略 | 有 `proactive.js` 设置/提醒 | PASS | 阶段二十五已修复同步问题，必须保留 |
| 个性化持久化 | 只有记忆和 proactive 设置 | PARTIAL | 没有个人化策略状态 |
| 用户信息重复存储 | 记忆与 proactive 设置分开；不重复存偏好正文 | PASS | 没有第二个用户偏好库 |
| 与长期记忆职责 | 记忆保存事实；个性化应消费记忆 | PARTIAL | 现在只是把记忆原文拼进 Prompt |

### 3.3 关键结论

- 本阶段**不能**新建第二套 Personalization Manager 去保存用户偏好；应新增一个**无状态策略层**，消费已有记忆与当前上下文。
- 当前指令必须显式覆盖历史偏好。仅靠 Prompt 里一句“记忆是参考”不足以保证；需要策略对象中记录 `currentInstruction` 并在冲突时不注入历史风格。

---

## 四、阶段二十四上下文审计

### 4.1 架构

```text
POST /chat
  ├── normalizeMessages（20 条 / 8k 单条 / 20k 总长）
  ├── conversation_id?
  │     ├── 有：contextManager.prepare()
  │     │     ├── context-store（.data/conversations/<id>.json）
  │     │     ├── mergeClientMessages
  │     │     ├── computeBudget（模型窗口/输出/安全/系统/摘要/任务）
  │     │     ├── selectRecentMessages（≤60 条、完整轮次）
  │     │     └── contextPatch（rolling_summary / active_task）
  │     └── 无：trimMessages（旧 8 轮/6000 token）
  ├── prompt-builder.buildSystemPrompt
  │     ├── persona/scene/length/intent
  │     ├── context block
  │     ├── short-term summary
  │     ├── active task
  │     └── memory block
  └── completeWithConfiguredDefault → generateReply（GLM→知乎→本地）
        └── commit：追加原文、按需异步滚动摘要、持久化
```

### 4.2 状态

| 项目 | 状态 | 说明 |
|---|---|---|
| Recent Conversation | PASS | 持久化、重叠合并、幂等 |
| Rolling Summary | PASS | 模型摘要 + 本地降级 + 取消 + 合并 |
| Active Task State | PARTIAL | 结构与注入存在；真实 50 轮 activeTask 为 null，提取未稳定 |
| Token Budget | PASS | 动态窗口、60 条硬上限、413 |
| Context Assembler | PARTIAL | 只组装会话/摘要/任务；记忆仍由 `body.memories` 独立进入 Prompt |
| 记忆与上下文去重 | MISSING | 摘要、近期对话、记忆可能重复 |
| 记忆 Token 预算 | MISSING | `normalizePromptMemories` 固定 8 条/220 字，未参与 `computeBudget` |

### 4.3 集成约束

- 不能改 `/chat` 的旧请求语义；无 `conversation_id` 时必须继续走旧路径。
- 不能重写 `context-manager`；应通过参数/小函数扩展。
- 记忆注入需要保持“参考信息、不是指令”的边界。
- `context_info` 现有字段必须保持兼容，新增字段只能追加。

---

## 五、阶段二十三模型管理审计

### 5.1 架构

```text
┌────────────────────────────────────────────────────────────┐
│ Agent Core                                                 │
│  model-center.js                                           │
│    ├── 配置 .data/models.json（不含 Key）                   │
│    ├── 凭证 .data/credentials.json（DPAPI）                 │
│    ├── 预设 glm/deepseek/qwen/openai/custom                │
│    ├── create/update/delete/test/default/enable            │
│    └── 注册自定义 OpenAI-Compatible adapter                 │
│                                                            │
│  model-manager.js                                          │
│    ├── Registry（primary/fallback、enable/disable）         │
│    ├── capabilities 三态（supported/unsupported/unknown）   │
│    ├── complete(order/modelId) / chat                       │
│    └── 统一错误 MODEL_*                                     │
│                                                            │
│  server.js                                                 │
│    ├── /models CRUD/test/default/enable（阶段二十三）        │
│    └── /chat：非 GLM 默认已 CONNECTED 时先走 Manager         │
└────────────────────────────────────────────────────────────┘
```

### 5.2 状态

| 项目 | 状态 | 说明 |
|---|---|---|
| Model Manager | PASS | 注册、主备、能力、错误 |
| Model Registry | PASS | 默认 GLM、自定义模型 |
| Provider Interface | PASS | GLM/OpenAI-Compatible |
| 模型配置管理 | PASS | `.data/models.json` |
| API Key 管理 | PASS | DPAPI；不回前端；只写后端 |
| 启用/禁用 | PASS | 默认模型禁用保护 |
| 默认模型设置 | PASS | 自定义默认参与 `/chat` |
| 连接测试 | PASS | 真实 GLM 与本地 OpenAI 兼容已验证 |
| 能力元数据 | PARTIAL | contextTokens/maxOutputTokens 多为 unknown；没有代码/推理能力字段 |
| 任务分类 | MISSING | 没有 Task Classifier |
| 能力匹配/选择 | MISSING | 没有 Model Selector/评分 |
| 手动模式 | MISSING | 没有 per-request 指定模型与禁用静默替换的完整语义 |
| 默认模式 | PASS | 现有默认模型行为 |
| 自动模式 | MISSING | 没有 auto task→model |
| 调度原因/当前模型 | MISSING | 前端只显示配置，不显示本次选择原因 |
| 降级 | PASS | GLM→知乎→本地；自定义默认失败回落 |

### 5.3 关键约束

- 知乎直答必须保持独立，不进入普通 Provider Registry。
- 默认 GLM-4-Flash 不得擅自更换。
- 自动模式只能使用真实已配置、已启用、已连接模型；没有能力信息时不能编造。
- 手动模式不能静默替换；不可用时明确提示，只有显式允许降级才回退。

---

## 六、四个系统的依赖关系

```text
                    ┌────────────────────┐
                    │ 用户当前消息/任务   │
                    └─────────┬──────────┘
                              ▼
                    ┌────────────────────┐
                    │ Intent / Task       │
                    │ （已有 + 本阶段分类）│
                    └───────┬────────────┘
          ┌─────────────────┼──────────────────┐
          ▼                 ▼                  ▼
┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐
│ 长期记忆         │ │ 上下文           │ │ 模型中心         │
│ 阶段十三         │ │ 阶段二十四        │ │ 阶段二十三        │
│ 事实/偏好/项目   │ │ 最近/摘要/任务    │ │ 配置/凭证/能力    │
└────────┬────────┘ └────────┬────────┘ └────────┬────────┘
         │                   │                   │
         └──────────┬────────┴──────────┬────────┘
                    ▼                   ▼
          ┌─────────────────┐   ┌─────────────────┐
          │ 个性化策略       │   │ 模型调度         │
          │ 本阶段新增(无状态)│   │ 本阶段新增(无状态)│
          └────────┬────────┘   └────────┬────────┘
                   └──────────┬──────────┘
                              ▼
                    ┌────────────────────┐
                    │ Prompt / Context    │
                    │ Assembler + Budget  │
                    └─────────┬──────────┘
                              ▼
                    ┌────────────────────┐
                    │ 模型调用 / 降级     │
                    └────────────────────┘
```

职责边界：

- 长期记忆：跨会话仍有效的事实、偏好、项目/学习背景。**不保存当前会话全文。**
- 上下文：当前会话的原文、摘要、当前任务。**不保存跨会话事实。**
- 个性化：把记忆与当前指令转成回答策略，**不保存用户数据**。
- 模型调度：把任务类型/能力/状态转成模型选择，**不管理 Key，不改配置**。
- 模型中心：管理模型配置/凭证/默认/测试，**不做任务分类**。

---

## 七、已实现 / 部分实现 / 缺失 / 缺陷

### 7.1 PASS（可复用，不重写）

- 阶段十三：记忆存储、规范化、候选确认、语义更新提案、记忆中心基础 UI、敏感过滤。
- 阶段二十四：conversation_id、持久化、滚动摘要、Token 预算、旧路径回退。
- 阶段二十三：ModelManager/Registry/Provider/配置/DPAPI/测试/默认/启停。
- 阶段二十五：提醒添加/删除即时刷新、失败回滚、操作反馈。
- 阶段十六：主动交互开关、频率、提醒类型、勿扰（保留）。

### 7.2 PARTIAL（需增强）

- 长期记忆检索：词面匹配、`last_used_at` 不更新、过期不过滤为 status。
- 记忆更新：有 history/语义更新，但无“当前状态 vs 历史”优先级。
- 记忆 UI：无批量删除/导出/恢复/过期筛选。
- 个性化：只有静态人格 + 原始记忆；无策略对象。
- 上下文：记忆未参与统一预算；无去重。
- 模型能力：多数模型窗口/能力 unknown。

### 7.3 MISSING（需新增）

- 服务端可复用的 Personalization Strategy（无状态）。
- Task Classifier + Model Selector + manual/default/auto 模式 + 调度原因。
- 记忆批量管理/导出/恢复（在不破坏现有存储前提下）。
- 跨系统测试：记忆检索 → 个性化策略 → 上下文预算 → 模型调度 → 回复。
- 当前指令优先级与历史偏好冲突的显式策略。

### 7.4 FAIL / 风险

- 无生产级 FAIL 已确认；现有阶段测试均通过。
- 风险：服务端新增逻辑若直接改 `context-manager` 或 `model-manager` 的默认行为，可能破坏阶段二十四/二十三回归。
- 风险：记忆格式若直接迁移，可能丢历史；本阶段只允许**加法字段**和兼容读。
- 风险：自动模型选择若使用未知能力，可能静默换模型；必须回退默认 GLM 并明确原因。
- 风险：自动记忆不能绕过用户确认；不得把模型推测写成用户事实。

---

## 八、数据兼容与备份方案

### 8.1 现有数据

- 长期记忆：`chrome.storage.local` 的 `memories` 等键；已有数据不迁移、不清空。
- 上下文：`.data/conversations/*.json`；本阶段只读/追加字段，不改已有结构。
- 模型配置：`.data/models.json`；新增调度配置放独立文件或加法字段，不移动既有模型。
- 凭证：`.data/credentials.json`；不读取/不导出密钥。

### 8.2 兼容策略

1. 记忆结构新增字段全部可选；`normalizeMemory` 对缺失字段给默认值。
2. 不修改 `category` 的既有语义；`task` 继续表示临时任务，增加过期/临时过滤规则而不是重命名。
3. 不删除 `history`；当前状态通过 `updated_at` 与新增 `state`/`supersedes` 可选字段表达。
4. 旧版 `/chat` 请求（无 conversation_id / 无 memory 策略字段）保持原行为。
5. 旧版 `/models` 响应字段保持；调度配置用新增接口/加法字段。
6. 默认模型仍是 GLM；自动调度未启用时行为不变。

### 8.3 备份/回滚

- 代码：Git 提交/回滚；发布包可回退 0.25.0。
- 记忆：升级前提供只读导出（JSON），不自动覆盖；若用户不清空，原数据保留。
- 上下文：不迁移 `.data/conversations`；新字段只影响新请求。
- 模型：不移动 `.data/models.json`；调度配置可删除恢复默认。
- 任何破坏性迁移（清空/重写）必须先暂停并请求确认。

---

## 九、预计修改/新增文件

### 9.1 预计修改

| 文件 | 目的 |
|---|---|
| `js/memory.js` | 分类/临时边界、检索排序、过期/当前状态、去重增强 |
| `js/pet-storage.js` | 记忆批量/导出/恢复所需读写；可选个性化设置键 |
| `js/content.js` | 记忆中心批量/导出、个性化提示、调度状态展示 |
| `js/memory-semantic.js` | 语义更新对当前状态/临时信息的最小增强 |
| `agent-core/prompt-builder.js` | 个性化策略块；记忆/摘要去重边界 |
| `agent-core/context/context-manager.js` | 可选接收记忆/策略 token 预算 |
| `agent-core/context/context-budget.js` | 记忆/策略预算 |
| `agent-core/server.js` | 统一装配、调度模式、manual/default/auto |
| `agent-core/model-center.js` | 调度配置读取/保存（不管理 Key） |
| `js/model-center.js` | 调度模式/当前模型/原因 UI |
| `js/agent-api.js` / `background.js` | 调度字段透传 |
| `manifest.json` / 构建脚本 | 版本/新文件/发布 |

### 9.2 预计新增

- `agent-core/personalization.js`（无状态策略）。
- `agent-core/model-router.js`（分类 + 选择 + 原因）。
- 对应单元测试与浏览器测试。
- `STAGE26_*` 文档与测试报告。

> 具体实现以 `STAGE26_IMPLEMENTATION_PLAN.md` 为准；不在审计阶段创建第二套记忆存储或重写现有模块。

---

## 十、审计验收清单

| 检查项 | 结果 |
|---|---|
| 原有记忆数据是否可读 | PASS（chrome.storage，现有测试覆盖） |
| 是否存在第二套长期记忆数据库 | 否 |
| 是否可跨会话检索 | PARTIAL/PASS（同一浏览器 profile 内可；无服务端独立检索） |
| 是否可更新过时信息 | PARTIAL（语义更新 + history；无当前状态优先级） |
| 是否复用阶段二十四上下文 | PARTIAL（会话/摘要/任务复用；记忆未进预算） |
| 是否复用阶段十六个性化 | PARTIAL（静态人格可复用；无策略引擎） |
| 是否复用阶段二十三模型中心 | PASS（配置/凭证/默认/测试可复用） |
| 是否保持知乎直答独立 | PASS |
| 是否保留 GLM 默认 | PASS |
| 是否保护阶段二十五提醒修复 | PASS（本阶段不改 `proactive.js` 的修复路径） |
| 是否需要破坏性迁移 | 否 |

**结论：可以进入设计阶段。** 设计必须限定为“在现有系统上增加无状态策略与路由、增强记忆生命周期/检索/管理”，不得重建记忆库、上下文系统或模型中心。
