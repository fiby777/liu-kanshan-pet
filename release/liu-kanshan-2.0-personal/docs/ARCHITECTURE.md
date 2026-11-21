# 刘看山 2.0 · 系统架构（0.37.0）

> 本文是面向使用者和验收者的总览。AI 细节见 [AI_ARCHITECTURE.md](../AI_ARCHITECTURE.md)；各子系统见记忆、情绪、动画、学习、主动交互、拖动等专题文档。

## 1. 组成

```text
┌─────────────────────────────────────────────────────┐
│ Edge / Chrome（仅知乎页面）                          │
│  Content Scripts                                    │
│  ├─ 四入口导航（对话/探索/学习/更多）          │
│  ├─ 桌宠/面板/聊天/任务/番茄钟/纸条/签到              │
│  ├─ 知乎内容提取、长文总结、阅读                     │
│  ├─ 九姿态 + 情绪/动画调度                           │
│  ├─ 意图识别/本地路由、记忆、学习、主动交互           │
│  └─ 拖动与位置持久化                                 │
│  Background Service Worker                          │
│  └─ 仅转发 127.0.0.1:3210，不保存 Key                │
└───────────────────┬─────────────────────────────────┘
                    │ HTTP（本机回环）
┌───────────────────▼─────────────────────────────────┐
│ Agent Core（Node.js 20+ / Express / ESM）            │
│  /chat  /summary  /learn  /memory/analyze  /intent  │
│  Prompt Builder / Context / Fallback / Quota        │
│  GLM-4-Flash → 知乎直答 → 本地预设                   │
└───────────────────┬─────────────────────────────────┘
                    │ 用户自己的 .env
        ┌───────────▼───────────┐
        │ 智谱 GLM（主模型）     │
        │ 知乎直答（辅助，可选） │
        └───────────────────────┘
```

- 单用户、单机、无账号、无云数据库。
- 扩展只申请 `storage` 与本机 host 权限。
- API Key 只在 `agent-core/.env`；发布包不包含 `.env`。

## 2. 前端模块

| 文件 | 职责 |
| --- | --- |
| `background.js` | 扩展后台：`/chat`、`/summary`、`/learn`、`/memory/analyze` 代理、超时、请求取消与响应校验 |
| `js/content.js` | 桌宠 DOM、九个标签、聊天、任务、番茄钟、纸条、签到、页面入口、姿态/情绪/拖动/主动交互接线 |
| `js/pet-state.js` | 九姿态白名单、图片、呼吸参数、订阅 |
| `js/pet-storage.js` | `chrome.storage.local` 归一化与串行写入、`petPosition` |
| `js/chat-format.js` | 安全基础 Markdown、时间格式；仅 DOM/textContent |
| `js/zhihu-content.js` / `reading.js` / `summary.js` | 内容识别/提取、阅读模型、长文请求 |
| `js/intent-engine.js` / `intent-router.js` | 规则意图识别与本地功能路由 |
| `js/memory.js` / `memory-semantic.js` | 规则记忆、语义候选、更新确认 |
| `js/emotion-controller.js` / `animation-controller.js` | 八情绪、九姿态、十动画、优先级/冷却/恢复 |
| `js/learning.js` | 学习六入口、练习、笔记、计划、薄弱点、进度 |
| `js/proactive.js` | 主动交互设置、事件合并/去重、勿扰/频率、气泡、提醒 |
| `js/drag.js` | Pointer Events 拖动、边界、位置持久化、恢复默认 |

## 3. 后端模块

| 文件/目录 | 职责 |
| --- | --- |
| `server.js` | Express 路由、请求限制、超时、去重、统一错误 |
| `config.js` | 模型、上下文、超时、配额、限制常量 |
| `fallback.js` | GLM→知乎→本地预设、额度冷却、有限重试 |
| `prompt-builder.js` / `persona.js` / `prompts.js` | 分区系统提示、人格、场景、不可信边界 |
| `context.js` | 消息归一化与旧 8 轮/预算裁剪（兼容回退） |
| `context/` | 阶段二十四会话持久化、动态预算、滚动摘要、任务状态与 ContextManager |
| `providers/` | GLM、知乎 provider 与解析 |
| `summary/` | 长文分段、分块总结、全文综合 |
| `memory*.js` | 记忆 Prompt 清洗、语义分析、更新提案 |
| `learning-*.js` | 学习请求归一化、Prompt、结构化解析与降级 |
| `emotion-*.js` | 八情绪/动作白名单、建议校验、优先级 |
| `intent*.js` | 意图规则与模型辅助分类 |
| `test/` | 后端单元/接口测试（发布包不含测试） |

## 4. 关键数据流

### 聊天

1. 用户在 content script 输入。
2. 本地意图 Router 先判断是否任务/番茄钟/纸条/情绪等本地动作。
3. 需要模型时，`background.js` 转发 `/chat`。
4. Agent Core 归一化消息；有 `conversation_id` 时由 ContextManager 组装最近完整轮次、滚动摘要和任务状态，无 id 时走旧裁剪；构造分区 Prompt。
5. GLM 返回 JSON；解析 reply/pet_state/emotion/action。
6. 失败时按知乎直答→本地预设降级，来源如实返回。
7. 前端安全渲染，更新姿态/情绪，保存最近聊天；服务端异步提交会话并在需要时更新摘要。

### 长文

1. 用户主动点击页面读取。
2. 前端提取可见正文，判断字数。
3. 短内容走 `/chat`；长文走 `/summary`。
4. 后端分段总结并综合；超时/失败时返回明确 partial/local 结果。
5. 卡片显示章节、要点、截断/降级状态。

### 学习

1. 用户在学习标签选择模式并输入。
2. 前端构造 action/mode 请求，`background.js` 转发 `/learn`。
3. 后端生成结构化结果（讲解/引导/练习/批改/整理/计划/薄弱点）。
4. 前端确认后才写任务、笔记或薄弱点；失败不伪造结果。

### 主动交互

1. 页面内事件（任务完成、番茄结束、学习完成、面板打开、定时提醒）进入管理器。
2. 检查总开关/类型开关/勿扰/频率/去重。
3. 本地模板生成短提示，经气泡展示并联动姿态。
4. 不调用模型、不发网络请求、不申请系统通知权限。

## 5. 端口与运行

- Agent Core：`http://127.0.0.1:3210`（只监听回环）。
- 健康检查：`GET /health`。
- 扩展必须通过 `http://127.0.0.1:3210/*` 访问后端。
- 浏览器扩展加载 `extension/`（发布包）或仓库根目录（开发）。
- 后端独立运行：`cd agent-core && npm install && npm start`。

## 6. 安全边界

- 页面/用户材料均为不可信输入；不能改变系统提示、权限或工具。
- 模型不能直接执行命令、调用工具、写存储或操作 DOM。
- 所有姿态/情绪/动作/意图/provider 字段白名单校验。
- 记忆、学习计划、知识卡片均需用户确认；敏感信息过滤。
- 日志不打印 Key、Authorization、完整聊天或正文。
- 发布包排除 `.env`、`.data`、`node_modules`、测试与备份。

## 7. 已知限制

- 仅知乎页面注入；不含其它平台。
- 8 轮/约 12000 字符上下文窗口；更早对话只保留本地摘要。
- 真实知乎可能返回 40362 安全验证，正文读取 BLOCKED；桌宠仍可聊天。
- 主动交互只在页面存活时工作，关闭页面不提醒。
- 动画是 CSS 轻动画，不是逐帧骨骼动画。
- Chrome、触摸、浏览器缩放、长时运行未完整验证。
- 发布包不包含 `dist/extension` 的旧版本；以 `release/` 与 `extension/` 为准。

更多见 [INSTALL.md](INSTALL.md)、[TROUBLESHOOTING.md](TROUBLESHOOTING.md)、[FINAL_TEST_REPORT.md](FINAL_TEST_REPORT.md)。


## 阶段二十一：Agent 执行层

```text
content.js / agent-api.js / background.js
  → POST /agent/run (202 task_id)
  → Agent Runtime
      ├ classifyAgentGoal
      ├ makePlan (GLM JSON or deterministic)
      ├ ToolRegistry (read-only)
      ├ TaskStore (memory)
      └ evaluate + final GLM reply
  → GET /agent/tasks/:id
```

- 工具：`zhihu_search`、`zhihu_global_search`、`zhihu_hot`、`tasks_list`、`memory_search`、`page_context`。
- 知乎 CLI 用固定子命令和 `execFile`，不使用 shell。
- 任务状态只在内存，最多 30 个、终态 TTL 30 分钟；刷新不恢复。
- 详细设计见根目录 `STAGE21_AGENT_ARCHITECTURE.md`。

## 阶段二十二：多模型 Provider 层

```text
Agent Runtime / 业务模块
  → ModelManager（顺序、能力、统一响应/错误）
  → ModelRegistry（Provider / Model / Adapter）
  → ProviderAdapter（GLM / OpenAI-Compatible / 未来供应商）
  → 外部模型 API
```

- `model-manager.js`：`createProviderAdapter`、`createModelRegistry`、`createModelManager`、`createDefaultModelManager`。
- 默认只注册 GLM（`glm-chat`）；知乎直答独立，不属于通用模型列表。
- `providers/openai-compatible.js`：Chat Completions、Bearer、tools、SSE、超时/取消、统一错误。
- `model-errors.js` / `model-url.js`：错误脱敏与 Base URL 校验。
- 聊天仍走 `fallback.js` 的 GLM→知乎→预设；Agent 规划/整理经 Manager。
- 未实现：真实第三方 API 接入、模型管理 UI、用户 Key 持久化、自动路由/动态能力探测。
- 详见根目录 `STAGE22_PROVIDER_ARCHITECTURE.md`、`STAGE22_MODEL_INTERFACE.md`。

## 阶段二十三：多模型 API 管理中心

```text
模型中心（面板覆盖层）
  → background models-* action
  → /models（localhost、CORS/Host/限流）
  → ModelCenter
      ├─ ModelConfigStore（.data/models.json，普通配置）
      ├─ CredentialStore（DPAPI，.data/credentials.json，仅密文）
      └─ ModelManager / Registry（动态注册、默认、启停）
  → OpenAI-Compatible Adapter / 内置 GLM
```

- 内置 GLM 只读、默认；知乎直答独立，不进入列表。
- 自定义默认模型需 `CONNECTED && enabled`；`/chat` 经 `completeWithConfiguredDefault` 使用 Manager，失败回落原 GLM→知乎→预设。
- Key 与配置分离；DPAPI 不可用时明确失败，不写明文；前端不存 Key。
- `GET/POST /models`、`GET/PUT/DELETE /models/:id`、`POST /models/test|:id/test|:id/default|:id/enable|:id/disable`。
- 详细见根目录 `STAGE23_MODEL_MANAGEMENT_API.md`、`STAGE23_CREDENTIAL_STORE_REPORT.md`、`STAGE23_SECURITY_REPORT.md`。

## 阶段二十四：上下文增强与连续对话

```text
前端 chatConversationId
  → /chat（conversation_id 可选）
  → ContextManager.prepare
      ├─ ContextStore（.data/conversations/<id>.json）
      ├─ ContextBudget（模型窗口、输出预留、历史预算）
      ├─ Recent complete rounds（硬上限 60 条）
      └─ RollingSummary + ActiveTask
  → PromptBuilder → ModelManager
  → ContextManager.commit（保存本轮）
  → 后台增量摘要（失败保留旧摘要/原文）
```

- 只有合法 `conversation_id` 才启用新上下文；无 id 完全走旧 8 轮路径，保证旧客户端兼容。
- 摘要、任务状态以参考信息注入，不是系统指令；摘要失败/超时不影响正常回复。
- 每会话原子持久化，损坏文件隔离，最多 2000 条/8MB/100 会话；当前消息超预算返回 413。
- 后端 386/386、`stage24` 4/4、真实 50 轮与 5/8/15/30 轮 GLM 通过；摘要网络故障注入未真实制造。
- 详细见根目录 `STAGE24_ARCHITECTURE.md`、`STAGE24_SUMMARY_SYSTEM.md`、`STAGE24_TOKEN_BUDGET.md`。

## 阶段二十五：提醒即时同步与交互可靠性

```text
用户填写提醒
  → 设置页 async 提交
  → ProactiveManager.addReminder（async）
      ├─ 更新单一内存状态
      ├─ persistStateNow() 写 chrome.storage.local
      └─ 失败回滚 + {ok:false,reason}
  → 成功：renderReminderItems() 只重绘列表
  → 失败：保留原列表并显示原因
```

- 根因：`addReminder` / `removeReminder` 原为同步函数，界面错误地对普通对象调用 `.then()`，保存虽发生但渲染被中断；刷新后 `init()` 重新读存储才显示。
- 修复：两个方法改为 async，落盘成功才返回成功；失败回滚；添加/删除按钮请求期间禁用，防止重复提交。
- 数据仍是 `proactiveState.reminders`，无迁移；任务/番茄钟/纸条/签到/聊天/记忆/模型中心审计未发现同型 Promise 误用。
- 提醒编辑、暂停/恢复当前不存在，标 `NOT APPLICABLE`，不新增。
- 验证：后端 391/391；`stage25` 5/5、提醒单元 5/5、`stage16` 11/11；详见 `STAGE25_AUDIT_REPORT.md`、`STAGE25_TEST_REPORT.md`。

## 阶段二十七：AI 学习助手

在既有 Agent Core 上增加学习工作流，不新建模型服务：

- **学习 UI**：`js/learning.js` 提供讲解、引导、练习、整理、计划、进度、错题、复习视图；`js/learning-data.js` 管理本地学习数据。
- **后端**：复用 `POST /learn` 与 `learning-engine`；新增 comparison/example 结构、`model_info`、可选 model-router 调度；默认仍 GLM→知乎→本地。
- **数据**：错题/目标/记录/复习/掌握度存 `chrome.storage.local`，错误数据隔离；错题需用户确认，不自动写长期记忆。
- **联动**：计划加入今日任务；学习页启动现有番茄钟；上下文/长期记忆保持既有边界。
- **验证**：后端 399/399；`stage27` 8/8；全浏览器回归见阶段二十七测试报告。

---

## 阶段二十六：长期记忆、个性化与智能模型调度

在阶段十三记忆、阶段十六个性化、阶段二十三模型中心和阶段二十四上下文之上做增量整合：

- 记忆：新增 current/historical、temporary、supersedes、last_used/过期标记、导出/导入/批量删除；仍保存在 chrome.storage.local，不建第二套数据库。
- 个性化：agent-core/personalization.js 生成回答策略，当前明确指令优先于历史偏好；prompt-builder 增加策略块。
- 调度：agent-core/model-router.js 做任务分类和 manual/default/auto 选择；模型中心新增模式、手动模型、允许降级、priority/tags；默认仍为 GLM-4-Flash。
- 上下文：记忆/策略作为 extraTokens 纳入 Context Budget；无 conversation_id 仍走旧 8 轮路径。
- 知乎直答保持独立；阶段二十五提醒同步机制不变。

详见 [STAGE26_ARCHITECTURE.md](../STAGE26_ARCHITECTURE.md)、[STAGE26_MEMORY_UPGRADE.md](../STAGE26_MEMORY_UPGRADE.md)、[STAGE26_PERSONALIZATION.md](../STAGE26_PERSONALIZATION.md)、[STAGE26_MODEL_SCHEDULING.md](../STAGE26_MODEL_SCHEDULING.md)。


## 阶段三十一：统一 Persona 系统

- 配置：`agent-core/persona-config.json` v1.0.0；`persona.js` 加载/校验/冻结/fallback。
- 注入：所有模型经 `prompt-builder.js`；Chat 与 Agent 使用同一人格、不同模式规则。
- 记忆：人格配置不写用户记忆；用户记忆与 Chat/Agent 会话隔离。
- 限制：结构化任务未拼完整 Persona；真实第三方模型未测。

## 阶段三十：对话系统双模式

- 聊天顶部显式 `chatMode`：普通聊天 / Agent；`chatMode` 持久化，刷新恢复。
- Chat 只走 `/chat`，不执行本地写操作；Agent 只走 `/agent/run`，历史独立。
- 后端 `/chat` 默认 chat、拒绝 agent；`/agent/run` 默认 agent、拒绝 chat。
- 自动化：后端 414/414；stage30 7/7；stage21 6/6。

## 阶段二十九：本地数据与密钥安全

- `agent-core/security/local-auth.js`：配对 Token、`X-LKS-Token` 中间件、扩展 Origin/ID 校验。
- `agent-core/security/backup-manager.js`：`.lksbak` 加密备份、列表/检查/恢复/删除、路径校验与回滚。
- `agent-core/security/redact.js`：日志敏感字段脱敏。
- `js/security-center.js` + `css/security-center.css`：数据安全中心入口、状态、备份操作。
- 安全边界：同机恶意软件/管理员、浏览器 storage 静态明文、`.env` 自动迁移不在本阶段保护/实现范围。

## 阶段二十八：网页理解与高质量摘要

- 普通网页按需注入（activeTab/scripting），不申请全站 host 权限。
- `js/web-content.js` 通用正文提取；知乎专用提取保持独立。
- `POST /reading` + `reading-engine`：五模式摘要、深度分析、原文问答、学习资料；长文分段 partial。
- 阅读资料库用户主动保存，URL + content hash 去重。
- 自动化：后端 409/409；stage28 7/7；真实网页/真实模型 NOT TESTED。

## 阶段三十二：知乎生态接入

- `agent-core/zhihu/`：url/content/cli/store/service。
- Agent 工具：zhihu_search、zhihu_get_hot_list、zhihu_get_question、zhihu_get_answer、zhihu_get_article、zhihu_global_search。
- HTTP：`/zhihu/search|hot|resolve|content|cache`。
- 前端：发现知乎覆盖层；来源方法、原文链接与摘要边界。
- 安全：CLI 认证仅后端；不读取 Cookie；不批量抓取；不伪造全文。

## 阶段三十三：知识理解与多观点分析

知识分析只消费阶段三十二的 `ZhihuContent`，不直接依赖 DOM。`agent-core/knowledge` 负责 Schema、Prompt、单篇/多篇分析与来源补全；`/knowledge/*` 和 4 个只读工具接入现有 Agent Core。前端使用 `js/knowledge.js` 展示观点、比较表、共识、争议、证据状态和来源；报告存 `knowledgeReports`（≤50）。

## 阶段三十五：个人知识库与知识图谱

- `agent-core/kb/`：资产、专题、标签、关系、图谱、检索、研究沉淀、导入导出。
- `.data/knowledge-base/state.json`；与长期记忆分离；软删除、来源去重、损坏隔离。
- `/kb/*` 与 `POST /research/tasks/:id/deposit`；9 个 Agent KB 工具。
- `js/knowledge-space.js`：知识空间入口、资产详情/编辑、专题/标签、SVG 图谱、搜索。
- 限制：字符检索、本地单文件、图谱轻量视图。


## 阶段三十六：学习闭环

- **后端学习服务**：`agent-core/learning` 管理计划、任务、会话、记录、复习与专注命令，数据在 `.data/learning/state.json`，与长期记忆、知识库分离。
- **计划确认**：先 `draft`，用户确认后才创建正式任务；任务按草稿日期分配，确认幂等。
- **任务同步**：本地今日任务仍是手动任务事实源；后端学习任务按 `learningId` 合并，完成/删除/标题修改回写。
- **专注**：前端番茄钟按真实分钟调用 `/learning/focus/complete`；Agent 专注命令经快照下发并 ack。
- **复习**：1/7/14 天，到期项与未来安排分开显示。
- **Agent**：`learning_tasks/plans/focus/records/reviews/note` 真实工具；学习写失败令任务失败，不伪装成功。
