# 阶段二十四：实施报告

> 版本：0.24.0  
> 范围：上下文增强与连续对话系统，不包含阶段二十五长期记忆。

## 1. 交付结论

阶段二十四已完成并接入现有 `/chat`：

- 不再使用固定 8 轮作为唯一上下文窗口；
- 较早对话在超出预算时增量压缩为结构化滚动摘要；
- 当前任务状态可随摘要保存并注入 Prompt；
- Token 预算按当前默认模型窗口动态计算；
- 会话持久化到本地 `.data/conversations`，刷新/重启可恢复；
- 没有 `conversation_id` 的旧客户端完全走旧路径；
- 原有 GLM → 知乎 → 本地预设、模型中心、Agent、九姿态和全部桌宠功能保持。

## 2. 新增文件

| 文件 | 作用 |
| --- | --- |
| `agent-core/context/context-store.js` | 会话文件存储、结构归一化、原子写、损坏隔离 |
| `agent-core/context/context-budget.js` | Token 估算、模型窗口、预算分配、最近消息选择 |
| `agent-core/context/context-summary.js` | 摘要生成、合并、渲染、本地降级 |
| `agent-core/context/context-manager.js` | prepare/commit/异步摘要/取消/状态/清理 |
| `agent-core/test/test-context-manager.js` | 上下文管理器 8 项单测 |
| `agent-core/test/test-context-server.js` | `/chat` 集成 5 项测试 |
| `tests/browser/stage24.js` | 浏览器会话 id/持久化测试 4 项 |
| `tests/context/run-real-long.js` | 真实 50 轮脚本 |
| `tests/context/run-real-lengths.js` | 真实 5/8/15/30 轮脚本 |
| `STAGE24_ARCHITECTURE.md` | 架构与调用链 |
| `STAGE24_SUMMARY_SYSTEM.md` | 摘要系统 |
| `STAGE24_TOKEN_BUDGET.md` | 预算策略 |
| `STAGE24_TEST_REPORT.md` | 测试结果 |
| `STAGE24_IMPLEMENTATION_REPORT.md` | 本文件 |

审计与计划：

- `STAGE24_AUDIT_REPORT.md`
- `STAGE24_IMPLEMENTATION_PLAN.md`

## 3. 修改文件

| 文件 | 变更 |
| --- | --- |
| `agent-core/config.js` | 新增 `CONTEXT_MANAGEMENT` 配置 |
| `agent-core/server.js` | `/chat` 接入 conversation_id、prepare/commit、context_info、413 |
| `agent-core/prompt-builder.js` | 注入滚动摘要与任务状态，明确非指令 |
| `agent-core/fallback.js` | 内部降级上下文上限 64，入参仍 20 |
| `agent-core/package.json` | 测试脚本加入 context 测试，版本 0.24.0 |
| `js/pet-storage.js` | chatConversationId 持久化、清空轮换 |
| `js/content.js` | 确保/发送/接收 conversation id，保存 context_info |
| `js/agent-api.js` | 透传 conversation_id/context_info |
| `background.js` | 透传 conversation_id/context_info |
| `tests/browser/mock-agent-core.js` | 支持会话与 context_info 形状 |
| `scripts/build-release.js` | 发布文档列表与版本 0.24.0 |
| `tests/browser/stage18.js` | 版本断言 0.24.0 |
| `docs/INSTALL.md` / `README.md` / `AI_ARCHITECTURE.md` / `docs/ARCHITECTURE.md` | 版本与阶段说明 |

## 4. 使用方式

### 4.1 正常聊天

前端自动生成并持久化 `chatConversationId`，随每次 `/chat` 发送。用户不需要手工设置。

清空聊天时：

- 清空显示消息；
- 生成新的 conversation id；
- 旧会话文件保留在 `.data/conversations`，不会自动删除用户历史；如需彻底删除，见下方清理。

刷新页面后：

- 从 `chrome.storage.local` 恢复显示消息；
- 继续使用原 conversation id；
- 服务端从文件恢复上下文。

### 4.2 旧客户端

不发送 `conversation_id` 的请求保持原有行为：服务端仅做入参校验 + 8 轮 `trimMessages`，不读写上下文文件。

### 4.3 调试

`/chat` 成功且启用上下文时返回：

```json
"context_info": {
  "managed": true,
  "summary_version": 2,
  "summary_due": false,
  "dropped_messages": 40,
  "messages_used": 59,
  "estimated_context_tokens": 3091,
  "persisted": true
}
```

可通过 `contextManager.getStatus(conversationId)`（后端内部）查看消息数、摘要版本、覆盖数、摘要来源、任务状态和字符数。

### 4.4 配置

环境变量（均可选）：

- `CONTEXT_MANAGEMENT=off`：关闭上下文管理；
- `CONTEXT_STORE_DIR`：会话目录；
- `CONTEXT_MAX_MESSAGES`、`CONTEXT_MAX_CONVERSATIONS`；
- `CONTEXT_DEFAULT_WINDOW`、`CONTEXT_DEFAULT_OUTPUT`；
- `CONTEXT_MAX_PROMPT_MESSAGES`、`CONTEXT_SUMMARY_TRIGGER_MESSAGES`；
- `CONTEXT_SUMMARY_TRIGGER_TOKENS`、`CONTEXT_SUMMARY_TIMEOUT_MS`。

## 5. 兼容与回退

- 入参限制不变：最多 20 条消息、单条 8k、总量 20k、body 64KB。
- 内部降级上下文放宽到 64 条，避免长对话在 fallback 内被误判为非法。
- 上下文 prepare 失败（非 413）：记录 warn，回退旧 8 轮路径。
- 摘要/commit 失败：不影响本轮回复，只标记 `persisted=false`。
- 主链路仍是 GLM → 知乎 → 本地预设；上下文系统不改变 Provider 顺序。

## 6. 数据与清理

- 默认目录：`agent-core/.data/conversations/`。
- 每个会话一个 JSON；原始消息在生成摘要后仍保留。
- 发布包排除 `.data`。
- 测试产生的 `conv_real_*` 会话在交付前清理；不会清理用户正常会话。
- 手动清理：停止 Agent Core 后删除对应 `<conversationId>.json`，或清空整个 `.data/conversations`。

## 7. 已知限制

1. Token 是字符估算，不是供应商精确 token。
2. 模型窗口未知时使用 8192/1200 保守值，不能声称是 GLM 真实上限。
3. 摘要模型真实超时/断网未制造，只有单元 Mock。
4. 多进程并发写同一会话未测试；当前只有进程内串行锁。
5. 当前任务状态在真实 50 轮测试中为 `null`，任务识别仍主要依赖摘要模型；没有独立的任务分类器。
6. 前端没有上下文状态面板，仅返回 `context_info`。
7. 摘要长度上限 1800 字，极长多主题对话可能丢失低优先级细节。
8. 阶段二十五的跨会话长期记忆未实现，`relevantMemories` 只是预留参数。

## 8. 验证摘要

- 后端：386/386 PASS；
- 浏览器：functional 28、stage9 16、stage10 9、stage11 10、stage12 8、stage13 6、stage13-semantic 6、stage14 9、stage15 7、stage16 11、stage17 10、stage17-chat 8、stage19 8、stage20 7、stage21 6、stage23 8、stage24 4、edge 7，全部 PASS；
- 真实 GLM：5/8/15/30/50 轮全部 PASS，50 轮 50/50、全 GLM、117s、早期事实保留；
- 真实摘要：50 轮产生 `source=model`、`coveredCount=94` 的摘要；
- 真实摘要失败/超时：NOT TESTED；
- Chrome：NOT TESTED（Edge Headless）。

发布包大小与 SHA-256 以 `release/SHA256.txt` 为准。

## 9. 停止点

阶段二十四到此结束。不自动进入阶段二十五，不提前实现跨会话长期记忆、用户画像或多模型任务调度。
