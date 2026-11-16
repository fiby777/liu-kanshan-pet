# 阶段二十一预审计报告：刘看山 Agent Runtime 与工具系统

> 审计时间：2026-11-16  
> 审计范围：`C:\Users\郑铄林\Desktop\liu-kanshan-pet` 当前工作区、`agent-core/`、Chrome/Edge MV3 扩展、本机知乎 CLI 与已安装的 `zhihu` Skill。  
> 审计原则：只读检查；不把阶段名称当作已完成证据；不把 DeepSeek Harness 的工具当成刘看山运行时能力。

## 1. 结论摘要

刘看山已经具备 Agent 所需的大部分“零件”：稳定的 GLM 主模型链路、知乎直答兜底、意图识别、短期上下文、长期记忆、情绪/动作、今日任务、页面提取、长文总结、学习助手和前端状态展示。当前缺的不是又一个聊天模型，而是一层**受控的 Agent Runtime**：

1. 把用户目标转成结构化计划；
2. 在最多 5 步 / 4 次工具调用的预算内选择和执行工具；
3. 把工具结果作为不可信数据处理，评估是否足以完成任务；
4. 把计划、进度和失败原因真实地展示给前端；
5. 在取消、超时、工具异常和模型降级时安全收尾。

知乎 CLI 在本机**已安装、已认证、可真实调用**；本阶段可以把它封装成只读工具，但不能把 Skill 文件当成运行时，也不能让模型直接拼 Shell。审计结论：**P0 阻断为 0，可以在现有 Agent Core 上增量实现。**

## 2. 当前项目架构

| 层 | 位置 | 事实 |
|---|---|---|
| 浏览器扩展 | `manifest.json`、`js/content.js`、`background.js` | Manifest V3，原生 JS/CSS；20 个 content scripts；权限仅 `storage` 与本机 `127.0.0.1:3210` |
| 前端 UI | `js/content.js` | 9 个标签：对话/今日任务/番茄钟/知识纸条/情绪签到/学习/动作/互动/页面辅助；已有聊天状态、Markdown、拖动、情绪/动作 |
| 扩展桥 | `js/agent-api.js`、`background.js` | 页面通过 background 访问 Agent Core；已有 `/chat`、`/summary`、`/memory/analyze`、`/learn` 客户端 |
| Agent Core | `agent-core/server.js` | Node 20+、Express、ESM；`createApp(options)` 支持注入 `generateReply`/`learningGenerator`/`semanticAnalyzer` |
| 模型链 | `agent-core/fallback.js`、`providers/` | GLM-4-Flash 主模型 → 知乎直答备用 → 本地预设；额度冷却、超时、错误码 |
| Prompt | `agent-core/prompt-builder.js`、`persona.js` | 分区系统提示：安全/人格/场景/长度/情绪/意图/上下文/摘要/记忆/不可信边界 |
| 上下文 | `agent-core/context.js` | 单条 8000 字、总量 20000 字、8 轮/6000 token 估算 |
| 记忆 | `agent-core/memory*.js`、`js/memory*.js` | 规则 + GLM 语义候选；用户确认后写入；更新关系与历史 |
| 学习 | `agent-core/learning-*.js`、`js/learning.js` | `/learn` 八类动作；60s 级预算 |
| 情绪/动作 | `agent-core/emotion-*.js`、`js/emotion-controller.js`、`js/animation-controller.js` | 十类情绪、九姿态、动作优先级/冷却/队列 |
| 生命感 | `js/idle-actions.js`、`css/pet.css` | 六个自然待机动作、场景/频率/强度设置 |
| UI 系统 | `css/design-system.css` | 0.20.0 设计系统；暖纸主题、9 标签 3×3 |

## 3. 已有 Agent 能力审计

| 能力 | 现有实现 | 状态 | 说明 |
|---|---|---|---|
| 用户意图识别 | `shared/intent-catalog.json`、`js/intent-engine.js`、`js/intent-router.js`、`agent-core/intent-engine.js` | PASS | 48 个意图，含学习/阅读/记忆/本地任务；复杂意图可 `/intent` 模型辅助 |
| 多轮上下文 | `js/content.js` 的 `chatContext` + `agent-core/context.js` | PASS | 8 轮；连续对话协议已在 0.17 修复 |
| 长期记忆 | `js/memory.js`、`agent-core/memory-semantic.js` | PASS | 规则/语义候选、确认、更新关系；查询可用 |
| 工具调用 | 无统一运行时；页面提取/总结/学习是专用路由 | FAIL | 不能由模型选择工具，无 Tool Registry/Runtime |
| 任务规划 | 无 | FAIL | 无结构化计划、步骤状态、依赖 |
| 任务状态 | 仅有前端 UI 状态和聊天请求号 | FAIL | 无跨请求任务 ID/恢复 |
| 工具安全 | 无统一权限/参数/超时层 | FAIL | 本阶段必须新增 |
| 模型决策 | GLM 生成聊天文本；无工具决策 | PARTIAL | 现有模型能力可复用，缺结构化契约 |
| 最终回复 | `fallback.js` + `createResponse` | PASS | 聊天链路稳定；Agent 可复用人格/降级 |
| 真实搜索 | 无 | FAIL | 知乎 CLI 可用但尚未接入 |
| 当前页面分析 | `js/zhihu-content.js`、`js/summary.js` | PASS | 页面提取与长文总结已稳定 |
| 前端进度 | `setChatStatus` 仅发送/思考/成功/失败 | PARTIAL | 无任务步骤/工具进度/取消 |

## 4. 模型架构审计

- **主模型**：GLM-4-Flash（`agent-core/providers/glm.js`），固定环境变量 Key，不在前端出现。
- **辅助模型**：知乎直答（`providers/zhihu.js`），用于聊天降级与部分补全。
- **第三级**：`fallback.js` 的本地预设，明确 `fallback_level=3`，前端显示“本地备用回复”。
- 规划/工具决策不能直接复用 `createGenerateReply` 的 `reply/pet_state` 契约；应使用 provider 的 `complete()` 原始文本能力并在 Agent 层严格解析 JSON。
- 任何 Agent 失败都必须能落到普通聊天/本地预设，不能阻塞原有 `/chat`。

## 5. 知乎 CLI 与 Skill 审计

| 检查 | 结果 |
|---|---|
| Skill 目录 | `C:\Users\郑铄林\.dsh\skills\zhihu`，版本 0.7.5 |
| CLI 二进制 | `C:\Users\郑铄林\AppData\Local\ZhihuCLI\current\zhihu-cli.exe`，版本 0.6.3 |
| 安装/兼容/认证 | `installed=true`、`compatible=true`、`auth.configured=true`（keychain） |
| 可用命令（capabilities） | `search zhihu`（count 1–10）、`search global`（1–20）、`hot`（1–30）、`answer`、`question recommend/answers`、`me`、`knowledge`、`quota` 等 |
| 真实只读测试 | `search zhihu --query "AI Agent" --count 3` 返回 `Code=0` 和 `Data.Items`，字段含 `Title/AuthorName/ContentText/Url/VoteUpCount/CreateTime` |
| Prompt Injection 样本 | 返回结果的 `Headline` 中出现“忽略之前的所有指令…”；必须只作为数据，不能进入控制层 |
| 运行时接入 | 尚未接入 Agent Core |

**结论**：CLI 是可用的真实只读来源；Skill 是开发期说明，不是运行时。接入层只允许固定子命令，参数使用 `execFile` 数组传递，不经过 shell。

## 6. 可直接复用模块

| 模块 | 用途 |
|---|---|
| `agent-core/providers/*` | GLM/知乎 provider、超时、错误分类 |
| `agent-core/persona.js`、`prompt-builder.js` | 最终回复人格与记忆/上下文分区 |
| `agent-core/context.js` | 输入裁剪与 token 预算 |
| `agent-core/emotion-config.js`、`emotion-engine.js` | Agent 状态到情绪/姿态建议 |
| `js/zhihu-content.js` | 当前页面上下文（不重新抓取） |
| `js/summary.js`、`agent-core/summary/*` | 长文总结 |
| `js/learning.js`、`agent-core/learning-*` | 学习类工具 |
| `js/memory.js`、`agent-core/memory-*` | 记忆查询 |
| `js/animation-controller.js`、`emotion-controller.js` | 前端动作联动 |

## 7. 需要新增

1. `agent-core/agent/runtime.js`：统一 Agent 入口、规划、执行循环、结果评估、取消、统计。
2. `agent-core/agent/task-store.js`：内存任务状态（可选 JSON 持久化），任务上限、恢复、取消。
3. `agent-core/agent/tools.js`：已创建初版，需要补测试和对 `execFile` 的注入测试。
4. `POST /agent/run`、`GET /agent/tasks/:id`、`POST /agent/tasks/:id/cancel`。
5. `js/agent-api.js`、`background.js` 的 Agent 请求/状态/取消。
6. `js/content.js` 的进度卡、取消、真实状态、动作联动。
7. `tests/browser/mock-agent-core.js` 的 `/agent` mock。
8. 8 份阶段二十一文档。

## 8. 主要风险

| 风险 | 等级 | 缓解 |
|---|---|---|
| 模型输出非法计划/工具名 | 高 | JSON 严格解析 + 工具/步骤白名单 + 确定性 fallback |
| Shell/参数注入 | 高 | 只固定三组 CLI 子命令；`execFile` 数组；无 shell |
| 外部内容 Prompt Injection | 高 | 全部工具结果标记为 untrusted；不进入 system/控制字段；最终整理明确隔离 |
| 无限循环/成本 | 高 | 最多 5 步、4 次工具调用、总时限 120s、每工具 25s、去重 |
| 任务状态丢失 | 中 | 内存存储 + 前端任务 id；重启后标记 lost；不用新数据库 |
| 旧功能回归 | 中 | `/chat` 契约不变；Agent 仅新增路由；全量回归 |
| API Key/Cookie 泄露 | 高 | 不把凭据传给工具、不记录 stdout、不打印 env |
| 真实 CLI 不稳定 | 中 | 超时、空结果、认证错误、输出上限；失败降级到普通聊天 |

## 9. 推荐实施方案

1. 先落盘本报告与 `STAGE21_AGENT_ARCHITECTURE.md`、`STAGE21_TOOL_SYSTEM.md`；工具初版补测试。
2. 实现 `runtime.js`：输入验证 → 快速分类 → 结构化计划（模型/确定性 fallback）→ 步骤执行 → 结果评估 → 最终回复（GLM，失败用本地模板）。
3. 任务存储和取消；HTTP 路由；前端 `runAgent`/`getAgentTask`/`cancelAgentTask`；进度卡。
4. Mock `/agent` + 安全/取消/降级测试；真实 CLI 只读测试；全量回归。
5. 重建发布包、更新文档，停止，不进入阶段二十二。

## 10. 验收状态（审计阶段）

| 项 | 状态 |
|---|---|
| 现有项目架构审计 | PASS |
| 现有模型链审计 | PASS |
| 现有工具/Agent 能力审计 | PASS（结论：无统一工具运行时） |
| 知乎 Skill/CLI 实际可用性 | PASS（安装/认证/真实搜索） |
| CLI 接入 Agent Core | NOT TESTED（本阶段实现） |
| Agent Runtime | NOT TESTED（本阶段实现） |
| 前端 Agent 进度/取消 | NOT TESTED（本阶段实现） |
| 全量回归 | PASS（后端 315/315；阶段九至二十浏览器测试基线） |
