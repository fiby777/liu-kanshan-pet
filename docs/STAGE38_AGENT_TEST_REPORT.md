# 阶段三十八测试报告：自主 Agent 执行引擎与阶段三十六遗留清理

> 版本：0.38.0  
> 日期：2026-11-21  
> 范围：Agent Runtime、持久化任务、多任务队列、意图理解、结果验证、Bing Web、工作台 Agent 状态，以及 S36-01～S36-07 遗留项。

## 1. 结论摘要

阶段三十八完成了 Runtime 的一次真实升级：Agent 任务从内存单次执行变为持久化队列，支持暂停/恢复/重试、真实工具结果记录、关键写入读回验证、任务列表与工作台 Agent tab；并增加了受控公开网页搜索。阶段三十六的七项遗留问题都有明确状态，但**没有全部完成**，因此阶段整体为 **PARTIAL**，不能标记为全部 PASS。

| 项目 | 状态 |
| --- | --- |
| Runtime 持久化/队列/暂停/重试 | PASS |
| 真实工具结果与关键写入验证 | PASS（学习工具） |
| Agent 工作台任务列表 | PASS（Mock 专项 2/2） |
| 意图同义/歧义/多目标 | PARTIAL（规则层，未接模型语义分类） |
| Web 搜索 | PASS（Bing，真实搜索） |
| 多任务并发 | PASS（默认并发 1，3 任务排队） |
| 任务依赖 DAG | PARTIAL（仅步骤顺序，无跨任务依赖调度） |
| 工作台 Agent 真实 UI | PARTIAL（Mock 专项，无真实暂停/重试 UI 测试） |
| S36-01 任务详情资产关联 | PARTIAL（Mock UI 通过；真实关联未端到端） |
| S36-02 学习成果编辑/删除/沉淀 | PARTIAL（Mock UI + 后端单测；真实 UI 未专项） |
| S36-03 自动知识纸条与学习提醒 | PARTIAL（旧 proactive 机制；计划/复习自动触发不完整） |
| S36-04 复杂计划质量与自动重排 | PARTIAL（draft/确认可用；无自动重排） |
| S36-05 Agent 驱动番茄钟真实 E2E | NOT TESTED（工具与命令队列存在，无真实 Agent→UI 计时验证） |
| S36-06 加密备份与学习数据恢复 | PASS（后端隔离副本；浏览器备份 UI 未专项） |
| S36-07 知乎真实页面 A/B | BLOCKED（登录/网络/页面限制，未绕过） |

## 2. 架构变化

### 2.1 原架构

`agent-core/agent/runtime.js` 在请求内创建内存任务，生成一次计划后顺序执行工具，最后让模型生成回复；任务不持久化，无法跨请求恢复，也没有统一的写操作结果验证。任务状态只有 pending/running/completed/failed 等少量值。

### 2.2 新架构

1. **Task Store**：`.data/agent/tasks.json` 持久化；启动时把非终态任务标记 `interrupted`；任务状态进入 `queued`。
2. **Runtime**：`maxConcurrentTasks=1` 的队列闸门；`understanding → planning → running → verifying → completed/partial/failed`；支持 pause/resume/retry；每步前检查暂停。
3. **Intent**：规则归一化同义表达、检测歧义和多目标；歧义任务返回 `awaiting_confirmation` 和澄清问题。
4. **Verifier**：学习任务/计划/专注的写操作执行后读回业务状态；失败不能被模型文本覆盖。
5. **Web**：`web_search`（Bing HTML 主、DuckDuckGo 备用）与 `web_fetch`（协议、DNS、私网、重定向、大小、超时防护）。
6. **API/UI**：`/agent/tasks`、pause/resume/retry；工作台第 6 个 Agent tab 展示任务、步骤、工具与真实状态。

## 3. 测试结果

### 3.1 后端

- 主测试 **469/469 PASS**
- knowledge **7/7 PASS**
- HTTP **4/4 PASS**
- KB **8/8 PASS**
- Agent/learning **12/12 PASS**
- 合计 **500/500 PASS**

关键新增/覆盖：

- `test-agent-runtime` 12/12：持久化任务、queued 状态、暂停/恢复、写操作验证 hook、失败不伪装完成。
- `test-agent-tools` 8/8：31 个工具白名单、Web 工具、学习工具。
- `test-learning-server` 4/4：学习记录 PATCH/DELETE。
- `test-learning-service` 6/6：计划/任务/专注/复习/持久化。

### 3.2 浏览器专项

- `stage38` 2/2 PASS：Agent tab 多任务/步骤/工具；暂停/继续/重试调用真实控制接口（Mock Agent Core）。
- `stage37` 8/8 PASS：六 tab 工作台、知识发现、研究报告、知识库、设置、向导、360 宽。
- `stage36-learning` 5/5 PASS：计划确认、复习、专注记录、学习记录编辑/沉淀/删除、任务关联知识弹窗。
- `stage35` 5/5、`stage34` 3/3、`functional` 28/28、`edge-cases` 7/7 全部 PASS。

### 3.3 真实环境

- 真实 **Bing 搜索**：`webSearch("DeepSeek AI")` 返回 3 条，`source=bing_html`。
- 真实 **Agent Web 任务** `agent_8aa...`：`web_search` + `zhihu_global_search` 完成，6 来源，任务 completed。
- 真实 **并发队列**：3 个任务在 `maxConcurrent=1` 下依次 queued→completed。
- 真实 GLM Key：短 Key 400，无效 Key 400，`/models` 仍配置；有效替换/长稳测试未做（NOT TESTED）。
- 真实 Agent 番茄钟、真实工作台 Agent 暂停/重试、真实任务详情 KB 关联：NOT TESTED。

## 4. 阶段三十六遗留问题追踪

| 编号 | 遗留问题 | 状态 | 修复文件 | 证据/限制 |
| --- | --- | --- | --- | --- |
| S36-01 | 任务详情与知识资产关联 | PARTIAL | `js/content.js`、`js/pet-storage.js`、`js/knowledge-space.js`、`css/navigation.css` | Mock `stage36-learning` 5/5：任务“知识”弹窗→知识卡→知识空间详情；真实后端任务与真实 KB 关联未端到端 |
| S36-02 | 学习成果编辑、删除与知识库沉淀 | PARTIAL | `agent-core/learning/service.js`、`server.js`、`js/learning-center.js`、`css/learning-center.css` | 后端 4/4、Mock UI 通过；真实 UI 未专项；两步确认删除已实现 |
| S36-03 | 自动知识纸条与学习提醒 | PARTIAL | 既有 `js/proactive.js`、`js/content.js` | 已有学习完成/待办提醒；学习计划节点、到期复习自动提醒未完整接入 |
| S36-04 | 复杂计划质量与自动重排 | PARTIAL | `agent-core/learning/service.js`、`runtime.js` | draft+确认、dueDate 分配已用；无延期后自动重排/用户确认流程 |
| S36-05 | Agent 驱动番茄钟真实 E2E | NOT TESTED | `agent-core/agent/tools.js`、`agent-core/learning/service.js`、`js/content.js` | 工具、命令队列、UI ack 已有；未做真实 Agent→计时→状态验证 |
| S36-06 | 加密备份与学习数据恢复 | PASS（后端隔离副本） | `agent-core/security/backup-manager.js`、`test/test-learning-backup.js` | 临时目录备份→恢复学习 state/browser learningRecords PASS；错误密码失败不破坏现有；浏览器备份 UI 未专项 |
| S36-07 | 知乎真实页面 A/B | BLOCKED | 既有 zhihu 提取 | 受登录/网络/页面结构限制；未绕过限制 |

## 5. 已知问题与限制

1. **意图仍以规则为主**：同义改写覆盖有限，复杂语义/槽位依赖规则；模型语义分类未接入。
2. **多任务依赖未成 DAG**：步骤顺序与队列可运行，但跨任务的 depends_on 调度、并行独立任务、失败依赖传播未完成。
3. **Agent 工作台真实 UI 未专项**：暂停/恢复/重试只在 Mock 中验证；真实 Agent 任务列表/控制未做浏览器端到端。
4. **真实 Agent 番茄钟未测试**：工具与前端 ack 存在，但没有真实计时器启动/暂停/停止证据。
5. **SSRF 防护为应用层**：禁止私网/localhost/凭据、限制重定向与大小；未做完整 DNS rebinding 压测。
6. **搜索依赖 Bing HTML**：页面结构变化可能失效；无正式 API 保证。
7. **S36 遗留未全清**：S36-03/04 仍不完整，S36-05/06 NOT TESTED，S36-07 BLOCKED。
8. **成本统计**：模型/工具调用预算存在；真实 token 不可得时标 unavailable，不做伪造。

## 6. 文件清单

新增：`agent-core/agent/intent.js`、`verifier.js`、`agent-core/web/search.js`、`web/fetch.js`、`STAGE38_AGENT_AUDIT_REPORT.md`、`STAGE38_AGENT_IMPLEMENTATION_PLAN.md`、本报告。

修改：`task-store.js`、`runtime.js`、`config.js`、`test/test-agent-store.js`、`test/test-learning-backup.js`、`tools.js`、`server.js`、`background.js`、`js/agent-api.js`、`js/knowledge-workspace.js`、`css/knowledge-workspace.css`、`js/learning-center.js`、`css/learning-center.css`、`js/content.js`、`js/pet-storage.js`、`js/knowledge-space.js`、`css/navigation.css`、测试 mock/stage38/stage36-learning/stage18。

## 7. 停止条件

### 发布验收

- 版本 **0.38.0**；ZIP 与 SHA 以 `release/SHA256.txt` 为准（避免报告自引用）。
- `stage18` **6/6 PASS**：发布包静态验收、四入口、GLM 聊天、任务刷新、页面读取、拖动。
- 全后端 **499/499 PASS**（470 主 + 7 knowledge + 4 HTTP + 8 KB + 10 learning）；关键浏览器回归全部 PASS。
- Agent Core 最终启动于 3210，`/health` 需在交付时确认。

阶段三十八当前为 **PARTIAL**，不进入阶段三十九。后续需要继续完成 S36-03/04/05/06/07 和真实工作台 Agent UI 后再验收。
