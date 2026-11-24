# 阶段二十六：长期记忆、个性化与智能模型调度架构

版本：0.26.0（开发中）  
范围：在阶段十三、十六、二十三、二十四基础上做增量整合，不新建第二套记忆库。

## 1. 总体结构

```
用户消息
  │
  ├─ ContextManager.prepare ── 最近对话 + 滚动摘要 + 当前任务 + Token 预算
  ├─ 前端 buildChatMemories ── 长期记忆检索（chrome.storage.local）
  ├─ personalization.js ───── 个性化策略（当前指令优先）
  ├─ model-router.js ──────── 任务分类 + manual/default/auto 选择
  │
  └─ server /chat
       ├─ resolveChatRoute：请求级模式覆盖 + 持久化默认
       ├─ completeWithRoutedModel：选中模型 / 明确降级
       └─ 原有 GLM→知乎直答→本地预设 兜底
```

长期记忆仍然保存在浏览器本地，Agent Core 不保存第二份用户记忆。服务端只接收当前请求需要的最多 8 条记忆，并做 Prompt 清洗。

## 2. 模块职责

| 模块 | 职责 | 阶段来源 |
| --- | --- | --- |
| `js/memory.js` | 记忆分类、规则提取、检索、去重、生命周期、导入导出 | 十三（升级） |
| `js/pet-storage.js` | `chrome.storage.local` 持久化与兼容归一化 | 十三 / 二十四 |
| `js/content.js` 记忆中心 | 查看/编辑/删除/批量删除/导入导出/个性化设置 | 十三（增强） |
| `agent-core/memory.js` | Prompt 记忆清洗（最多 8 条、220 字） | 十三 |
| `agent-core/memory-semantic.js` | 模型语义提案，不直接写库 | 十三 |
| `agent-core/personalization.js` | 将当前指令、任务、记忆转成回答策略 | 二十六（新增） |
| `agent-core/model-router.js` | 任务分类与模型选择 | 二十六（新增） |
| `agent-core/model-routing-store.js` | 调度模式持久化 | 二十六（新增） |
| `agent-core/model-center.js` | 模型配置、凭证、测试、默认、启停 | 二十三（复用） |
| `agent-core/model-manager.js` | Provider 调用、能力、备用顺序 | 二十二 / 二十三（复用） |
| `agent-core/context/*` | 最近对话、摘要、任务、预算 | 二十四（复用） |
| `agent-core/prompt-builder.js` | 统一组装 system prompt | 十二 / 二十四（扩展） |

## 3. 数据流

### 3.1 长期记忆

```
用户对话
  → 规则提取 / 语义分析提案
  → 用户确认候选或更新
  → chrome.storage.local.memories
  → 检索（关键词 + 类别 + 状态 + 过期过滤）
  → body.memories（≤8）
  → agent-core/memory.js 清洗
  → Prompt 记忆块
```

- 记忆状态：`current` / `historical`；`task` 类别默认视为临时。
- 删除是物理删除；过期只把 `status` 标为 `expired`，不删除内容。
- `last_used_at` 在聊天检索命中后更新。

### 3.2 上下文 + 记忆 + 个性化

```
ContextManager.prepare
  ├─ recent messages
  ├─ rolling summary
  ├─ active_task
  └─ budget（含 extraTokens）
         │
server /chat ─┬─ buildPersonalization
              └─ buildPromptMessages
```

记忆和个性化文本作为 `extraTokens` 从 Context Budget 中扣除；旧客户端没有 `conversation_id` 时继续走原 8 轮裁剪。

### 3.3 模型调度

```
/chat
  → classifyTask
  → selectModel(mode)
       manual  → 指定模型；不可用则按 allowFallback 提示/降级
       default → 模型中心默认；不可用回 GLM
       auto    → 启用 + 可用 + 能力/标签/窗口匹配；否则回 GLM
  → completeWithRoutedModel
       GLM/默认 → 原 GLM→知乎→本地链
       其他模型 → ModelManager.chat（可带备用顺序）
  → model_info 返回前端
```

## 4. 优先级

个性化回答策略：

1. 用户当前明确指令
2. 当前任务要求
3. 当前会话上下文
4. 相关长期记忆
5. 系统默认策略

模型选择：

1. 请求级手动模式
2. 持久化调度模式
3. 默认模型
4. GLM 兜底

以上优先级不可被旧记忆或旧偏好覆盖。

## 5. 兼容与隔离

- 默认模型仍是 GLM-4-Flash；模型中心默认配置不被自动修改。
- 知乎直答保持独立，不进入通用 Provider Registry。
- 未传 `model_mode` / `model_id` / `memory_settings` 的旧请求行为不变。
- 未传 `conversation_id` 时继续使用原 8 轮路径。
- 阶段二十五的提醒异步更新与反馈机制未改动。
- 记忆数据只做加法字段迁移，旧记录在读取时补默认值，不批量重写。

## 6. 故障边界

| 故障 | 行为 |
| --- | --- |
| 记忆存储读取失败 | 本次不注入记忆，普通聊天继续 |
| 记忆格式损坏 | `pet-storage` 归一化跳过非法项 |
| 个性化模块异常 | 回退默认回答策略 |
| 路由配置损坏 | 回退 `default` 模式 |
| 手动模型不可用 | 不静默替换；按 `allowFallback` 提示或降级 |
| 选中模型失败 | 保留当前上下文，进入既有降级链 |
| 上下文摘要失败 | 保留原文，本地摘要兜底 |

## 7. 已知限制

- 长期记忆仍以前端 `chrome.storage.local` 为主存储，服务端不能独立检索历史记忆。
- 检索为关键词/同义词/bigram，不是向量语义检索。
- 自动记忆仍采用“模型/规则提案 + 用户确认”，不自动写入。
- 智能调度目前接入 `/chat`；`/summary`、`/learn`、`/memory/analyze`、`/agent` 仍走各自原有模型路径。
- 自定义模型的能力元数据多来自用户配置或测试结果，未知能力不会被自动模式当作已知优势。
- 记忆导入是合并，不覆盖/不删除现有记忆；没有自动备份目录。
