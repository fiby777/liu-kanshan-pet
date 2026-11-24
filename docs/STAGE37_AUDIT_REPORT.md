# STAGE37 审计报告：知识探索工作台与完整用户体验

版本：0.37.0（阶段三十七）  
审计范围：`js/`、`background.js`、`agent-core/`、`tests/`、现有发布包。  
审计结论：阶段三十一至三十六的能力真实存在，但入口分散在桌宠四入口、多个覆盖层与模型中心中；缺少统一工作台、首次启动向导、可配置的 GLM Key，以及统一的研究/报告/知识库导航。

## 1. 当前项目架构

```
知乎/普通网页 content script
  js/content.js（桌宠面板、四入口、覆盖层协调）
  js/zhihu-content.js / web-content.js / reading.js
  js/zhihu-explore.js / knowledge.js / research.js
  js/knowledge-space.js / learning-center.js
  js/model-center.js / security-center.js
        │ chrome.runtime
background.js（消息白名单、超时、Agent Core 请求）
        │ HTTP 127.0.0.1:3210 + 本地 Token
Agent Core（Node.js / Express / ESM）
  server.js
  research / kb / zhihu / knowledge / learning / models / security / agent
  .data/{models,credentials,research,knowledge-base,learning,conversations}
```

- 前端是原生 MV3 扩展，没有 React/Vue/Electron。
- 后端只监听 `127.0.0.1:3210`；模型链仍为 GLM 主、知乎直答辅助、本地预设兜底。
- 模型调用、工具权限与凭证只在 Agent Core；前端不保存 API Key。

## 2. 已有能力与真实接口

| 能力 | 真实模块/接口 | 结论 |
| --- | --- | --- |
| 聊天 / Agent 双模式 | `/chat`、`/agent/run`、`background.js` | 可复用；工作台不复制聊天 |
| 知乎搜索/热榜/内容 | `/zhihu/search|hot|content`、9 个知乎工具 | 可复用；部分正文状态真实 |
| 研究任务 | `/research/tasks` create/decompose/plan/start/pause/resume/cancel/deposit | 可复用；缺 DELETE，已补 |
| 研究报告 | task.report、13 节、来源/证据/引用 | 可复用；工作台直接展示 |
| 知识分析 | `/knowledge/*`、`knowledge.js` | 可复用；仍是单独覆盖层 |
| 个人知识库 | `/kb/*`、`knowledge-space.js` | 可复用；统一入口 |
| 学习闭环 | `/learning/*`、`learning-center.js` | 可复用；学习中心不重写 |
| 模型中心 | `/models/*` + DPAPI | 可复用；GLM 内置 Key 原不可配置，已补 |
| 安全 | `/security/*`、`.lksbak`、DPAPI | 可复用，不新增第二套安全系统 |
| 首次启动 | 无 | 新增向导 |

### 已知缺口

1. 没有 `workspace/status` 聚合，工作台需要多次请求才能知道模型/知乎/研究/KB 状态。
2. `/research/tasks/:id` 没有 DELETE；报告没有独立管理接口，只能跟随任务。
3. GLM 内置模型使用 `process.env.GLM_API_KEY`，用户无法通过模型中心配置；首次向导无法保存 GLM Key。
4. 研究步骤未形成统一时间线；现有 `research.js` 展示了部分状态，但工作台需要自己的真实轮询。
5. 现有四个一级入口和多个覆盖层入口分散；知识探索没有“发起研究—发现—报告—知识库”的完整主路径。
6. 知乎能力来自本机 `zhihu-cli`，没有独立 Key；向导不能强制知乎 Key。
7. 删除研究报告必须与关联知识资产解耦，不能级联删除知识库资产。

## 3. 需要新增的模块

- 后端：`workspace/status` 聚合、research DELETE、GLM Key 安全写入/清除。
- 前端：`js/knowledge-workspace.js`（全屏工作台）+ `css/knowledge-workspace.css`。
- 前端：首次启动向导（同一工作台内，不新建第二套配置系统）。
- 测试：`tests/browser/stage37.js`；更新 `stage18` 内容脚本/版本断言。

## 4. 依赖关系

```
content.js
  ├─ LiuKanshanKnowledgeWorkspace (new)
  │    ├─ agent-api research/zhihu/kb/models/workspace
  │    └─ LiuKanshanKnowledgeSpace / LiuKanshanKnowledge (reuse)
  ├─ LiuKanshanResearch (existing, unchanged business)
  └─ LiuKanshanKnowledgeSpace / LearningCenter / ModelCenter (existing)

Agent Core
  ├─ /workspace/status (new aggregation)
  ├─ /research/tasks/:id DELETE (new)
  ├─ /models/glm-key (new; DPAPI + GLM verify)
  └─ existing services/tools
```

## 5. 数据与安全风险

- Key 只能经 background → Agent Core；不得写入 localStorage、前端配置、日志或模型对话。
- GLM Key 验证失败时不得覆盖旧 Key；删除需要显式操作。
- 工作台只展示真实接口返回；Mock 测试不得写成真实网络已验证。
- 删除研究任务前必须确认，且不能级联删除知识库资产；执行中的任务先取消。
- `.env` 继续供开发者使用；用户配置优先于环境配置，具体优先级在 `STAGE37_ARCHITECTURE.md` 说明。
- 不读取 Cookie、Authorization 或浏览器凭证；不绕过登录/付费限制。

## 6. 实施顺序与测试方案

1. 后端聚合/删除/GLM Key。
2. 工作台五区 + 首次向导 + 真实 API。
3. 桌宠入口与状态同步。
4. `stage37` 浏览器测试 + 真实 HTTP/Key 冒烟。
5. 全后端/全浏览器/stage18/发布。
6. 文档与最终验收，明确 PASS/PARTIAL/NOT TESTED/BLOCKED。

审计结论：可在现有模块上增量实现，不需要框架或数据迁移；主要风险集中在 GLM Key 的覆盖保护和工作台真实状态同步。
