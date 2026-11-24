# 阶段二十六：实施报告

版本：0.26.0

## 1. 实施范围

本阶段以阶段十三长期记忆为基础做增量升级，复用阶段十六的主动交互、阶段二十三的模型中心、阶段二十四的上下文系统，新增：

- 长期记忆的状态/生命周期/导入导出/批量管理。
- 无状态个性化策略层。
- 任务分类与 manual/default/auto 三种模型调度模式。
- 记忆、个性化与上下文的统一 Token 预算接入。
- 记忆中心与模型中心的增量 UI。

没有新建第二套记忆数据库，没有删除已有数据，没有更换默认 GLM，没有把知乎直答合并进 Provider Registry，没有改动阶段二十五的提醒异步修复。

## 2. 新增文件

| 文件 | 职责 |
| --- | --- |
| `agent-core/personalization.js` | 当前指令/设置/任务/记忆 → 回答策略，纯函数 |
| `agent-core/model-router.js` | 任务分类、三模式模型选择，纯函数 |
| `agent-core/model-routing-store.js` | `.data/model-routing.json` 持久化 |
| `agent-core/test/test-stage26.js` | 分类/选择/路由/HTTP 测试 |
| `tests/browser/stage26.js` | 调度 UI、聊天 model_info、记忆个性化、批量删除、跨会话记忆、payload 安全 |
| `STAGE26_AUDIT_REPORT.md` | 四系统审计 |
| `STAGE26_IMPLEMENTATION_PLAN.md` | 实施计划 |
| `STAGE26_ARCHITECTURE.md` | 架构与数据流 |
| `STAGE26_MEMORY_UPGRADE.md` | 记忆升级说明 |
| `STAGE26_PERSONALIZATION.md` | 个性化说明 |
| `STAGE26_MODEL_SCHEDULING.md` | 调度说明 |
| `STAGE26_TEST_REPORT.md` | 测试矩阵与结果 |
| `STAGE26_IMPLEMENTATION_REPORT.md` | 本文件 |

## 3. 修改文件

### 记忆

- `js/memory.js`：新增 `state/supersedes/temporary`、同义词、过期/使用时间/导出/导入、检索状态与临时降权。
- `js/pet-storage.js`：归一化新增字段，旧数据补默认。
- `js/content.js`：记忆中心个性化设置、导出/导入/清理过期/批量删除；`memorySettings` 传入聊天；`touchMemories` 更新使用时间。

### 个性化

- `agent-core/personalization.js`（新增）。
- `agent-core/prompt-builder.js`：personalization 分区与 600 字限制。
- `agent-core/fallback.js`：`generateReply` 透传 personalization。

### 上下文/预算

- `agent-core/context/context-budget.js`：`extraTokens`。
- `agent-core/context/context-manager.js`：`prepare` 接收 `extraTokens`，`estimatedTokens` 含额外预算。

### 模型调度

- `agent-core/model-router.js`、`model-routing-store.js`（新增）。
- `agent-core/model-manager.js`：新增 `code/reasoning/longContext` 能力键。
- `agent-core/model-config-store.js`：`priority`、`tags`。
- `agent-core/model-center.js`：DTO 返回 priority/tags。
- `agent-core/server.js`：`resolveChatRoute`、`completeWithRoutedModel`、`/models/routing`、`model_info`、路由缓存键。
- `js/agent-api.js`：聊天调度字段、路由 API、model_info。
- `background.js`：调度/记忆字段透传、路由请求 dispatch。
- `js/model-center.js`：智能调度卡、priority/tags 编辑、模型卡调度摘要。
- `js/content.js`：聊天读取调度设置、发送 mode/model/fallback、显示 model_info。
- `css/model-center.css`、`css/design-system.css`、`css/pet.css`：对应 UI。

### 测试/版本

- `tests/browser/mock-agent-core.js`：`/models/routing`、`/chat.model_info`、模型 priority/tags。
- `tests/browser/stage26.js`：7 项。
- `agent-core/test/test-stage26.js`：7 项。
- `manifest.json`、`agent-core/package.json`、`package-lock.json`、`tests/browser/stage18.js`、`scripts/build-release.js`、`docs/INSTALL.md`：0.26.0。

## 4. 数据兼容与迁移

- 没有破坏性迁移：旧记忆字段读取时补默认值。
- 新字段：`state`、`supersedes`、`temporary`、`personalize`、`personalStyle`。
- 路由配置独立文件；旧版本没有该文件时使用 default 模式。
- 模型配置新增 `priority`、`tags`；旧配置读取时补默认。
- 备份：记忆中心“导出”生成 JSON（version 2）；没有自动备份目录。
- 回滚：删除/停用 `.data/model-routing.json` 即回 default；旧版本读取模型配置时忽略新字段；旧记忆数据向后兼容。

## 5. 接口变化

兼容新增，不破坏旧字段：

- `/chat` 可选 `model_mode`、`model_id`、`allow_model_fallback`、`memory_settings`。
- `/chat` 新增响应 `model_info`。
- `GET/PUT /models/routing`。
- `/models` 模型 DTO 新增 `priority`、`tags`。
- `memorySettings` 新增 `personalize`、`personalStyle`。

## 6. 使用方式

1. 打开桌宠 → 记忆中心，设置“根据记忆调整回答方式”和风格；可导出/导入/批量删除。
2. 打开模型中心，配置模型；在“智能调度”选择：
   - 默认：使用模型中心默认模型；
   - 手动：固定模型，可关闭降级；
   - 自动：按任务/能力/优先级选择，无法判断回 GLM。
3. 正常聊天；聊天卡片下方显示本次任务、模式、实际模型；降级会标注。
4. 跨会话：聊天会携带当前相关记忆，不依赖同一 conversation_id。

## 7. 限制与未迁移项

- 智能调度只接 `/chat`；`/summary`、`/learn`、`/memory/analyze`、`/agent` 仍走各自原有路径。
- 长期记忆主存储仍在前端，服务端不能独立检索全部历史。
- 检索不是向量检索。
- 自动记忆仍是“提案 + 用户确认”。
- 自定义模型能力依赖用户配置/测试；真实第三方模型未测试。
- 无成本数据，auto 不做费用优化。
- 没有记忆备份目录；导出为手动。
- 真实跨会话记忆注入只有浏览器 Mock 测试；真实 GLM 已测调度，但未单独验证长期记忆对真实回复的影响。

## 8. 最终结论

核心链路已实现并测试；真实 GLM 的 default/manual/auto 与本地 OpenAI-Compatible 自动选择通过。版本 0.26.0 发布包通过 `stage18` 6/6 与 `package-smoke`。阶段二十六完成，可停止并等待验收，不进入阶段二十七。

发布物：`release/liu-kanshan-2.0-personal/`（213 文件）、`release/liu-kanshan-2.0-personal-release.zip`；ZIP 大小与 SHA-256 以 `release/SHA256.txt` 为准。
