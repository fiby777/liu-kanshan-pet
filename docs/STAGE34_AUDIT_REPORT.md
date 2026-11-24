# 阶段三十四前置审计报告：自主知识探索 Agent

## 1. 审计范围

本报告基于当前工作区实际代码与测试结果，不依据历史提示词推断已完成能力。审计覆盖：

- `agent-core/agent/`：Agent Runtime、工具注册、任务存储、规划提示。
- `agent-core/zhihu/`：阶段三十二知乎搜索、热榜、问题摘要、统一内容与缓存。
- `agent-core/knowledge/`：阶段三十三单篇理解、多观点比较、证据与报告。
- `agent-core/context/`：阶段二十四上下文、滚动摘要、Token 预算。
- `agent-core/security/`：阶段二十九配对认证、DPAPI、加密备份。
- `agent-core/server.js`：HTTP 路由、模型调度、双模式、知识/知乎接口。
- `js/agent-api.js`、`background.js`、`js/content.js`、`js/knowledge.js`、`js/zhihu-explore.js`：前端入口与实时状态。
- 测试：`agent-core/test/` 与 `tests/browser/`。

## 2. 已具备且可复用的能力

### 2.1 Agent 执行骨架

- `agent-core/agent/runtime.js` 已有受控多步骤执行器：
  - 规则预分类；
  - 模型生成 JSON 计划；
  - 工具白名单、步数/调用次数/超时/输出长度限制；
  - 任务快照、步骤状态、取消控制器；
  - Agent Persona 注入。
- `agent-core/agent/tool.js`/`tools.js`：13 个工具，包含知乎搜索/热榜/问题/回答/文章、页面上下文、任务快照、记忆检索、知识分析。
- `agent-core/agent/config.js`：工具白名单和硬上限。

可复用，但当前 `task-store.js` 是**进程内内存**，不能满足研究任务的持久化、暂停恢复和历史查看。

### 2.2 知乎内容获取

- `agent-core/zhihu/service.js`：搜索、热榜、问题回答摘要、统一内容、缓存、来源。
- `agent-core/zhihu/cli.js`：本机官方 CLI 封装；无全文 API，回答/文章全文必须来自页面缓存。
- `js/zhihu-explore.js`：前端搜索/热榜和“交给刘看山”。
- `tests/browser/zhihu-fallback.js`、`stage9`：回答/专栏 DOM 与手动选区回归。

可复用，不新增第二套知乎工具。

### 2.3 知识分析

- `agent-core/knowledge/engine.js`：单篇分析、比较、报告、证据、来源。
- `schema.js`：`normalizeViewpoint`、`dedupeViewpoints`、`normalizeComparison`、`normalizeEvidence`、`normalizeReport`。
- `/knowledge/*` 与 4 个只读 Agent 工具。
- `stage33` 4/4，真实 GLM 单篇通过；真实多回答 NOT TESTED。

可复用于研究报告的“理解与综合”环节，但研究任务拆解、缺口判断和循环决策还没有。

### 2.4 上下文、记忆、安全、双模式

- 上下文：`context-manager`、`context-budget`、持久化会话。
- 记忆：前端 `chrome.storage.local` + 后端 Prompt 清洗；不新建第二套记忆。
- 安全：本地配对 Token、DPAPI、加密备份、日志脱敏。
- 双模式：`/chat` 强制 chat，`/agent/run` 强制 agent；Agent 与 Chat 上下文隔离。

这些必须保持。

## 3. 当前缺失能力

1. 没有“研究任务”领域对象和持久化存储；现有 `agent/task-store.js` 只是进程内 Agent 快照。
2. 没有研究目标解析器：主题、范围、重点、深度、输出形式、约束、歧义。
3. 没有子问题拆解模型（当前 Agent Runtime 只生成 1–5 个执行步骤，不是研究问题树）。
4. 没有可执行的探索计划结构（步骤与子问题、工具、预期信息、依赖）。
5. 没有多轮自主探索状态机（SEARCHING → ANALYZING → EVALUATING → CONTINUING）。
6. 没有每个子问题的质量评估、信息缺口和补充搜索步骤。
7. 没有研究报告 Schema 与持久化；阶段三十三报告是单次分析结果，不是多轮研究档案。
8. 前端没有研究任务面板、进度展示、暂停/恢复/取消。
9. 没有研究预算配置与停止条件测试。

## 4. 新增/修改文件计划

### 新增

- `agent-core/research/config.js`：状态、预算、上限。
- `agent-core/research/schema.js`：研究任务/子问题/计划步骤规范化。
- `agent-core/research/goal-parser.js`：目标解析（规则优先，保持可测试）。
- `agent-core/research/task-store.js`：`.data/research-tasks` 原子持久化。
- `agent-core/research/service.js`：创建/读取/列表。
- `agent-core/test/test-research-task.js`：目标解析、任务创建、存储、HTTP。
- `STAGE34_AUDIT_REPORT.md`、`STAGE34_IMPLEMENTATION_PLAN.md`。

### 修改

- `agent-core/server.js`：创建 ResearchService，增加 `/research/tasks` 路由。
- `agent-core/package.json`：加入研究测试。
- 后续批次再修改 Agent Runtime/工具/前端。

## 5. 风险与保护

- 不重建知乎获取或知识分析。
- 不把研究任务写入用户长期记忆。
- 不把知乎全文/外部文本当系统指令。
- 研究任务只保存必要元数据与来源，默认不复制全文。
- 不改变 `/chat`、`/agent/run`、`/knowledge/*` 既有契约。
- 34.1 只创建任务，不启动搜索/模型循环，避免提前实现 34.4–34.7。

## 6. 34.1 实施顺序

1. 定义研究任务 Schema 和硬上限。
2. 实现确定性目标解析器（主题、范围、重点、深度、输出、约束、歧义）。
3. 实现持久化 Task Store（原子写、损坏隔离、最多 100 条）。
4. 实现 Service 与 `POST/GET /research/tasks`。
5. 单测：普通主题、复杂主题、歧义、跨实例持久化、损坏文件、HTTP。
6. 跑后端全量；暂停等待确认，不进入 34.2。
