# STAGE21_IMPLEMENTATION_REPORT.md

版本：0.21.0  
阶段：刘看山 3.0 自主 Agent 核心与工具调用系统

## 1. 完成内容

### 1.1 Agent Runtime

- `agent-core/agent/runtime.js`
- 任务分类：chat / tool_task / research
- 研究任务用 GLM 生成 JSON 计划，非法/失败回退确定性计划
- 最多 5 步、4 次工具、120 秒
- 工具结果记录为 sources，作为不可信资料
- 规则评估 + GLM 最终整理 + 本地模板降级

### 1.2 任务状态

- `agent-core/agent/task-store.js`
- 状态：pending / planning / running / waiting_tool / completed / failed / cancelled
- 每个任务独立 AbortController
- 内存最多 30 个，终态 TTL 30 分钟
- 取消可中止工具与后续步骤

### 1.3 工具系统

- `agent-core/agent/tools.js`
- 六个只读工具：
  - `zhihu_search`
  - `zhihu_global_search`
  - `zhihu_hot`
  - `tasks_list`
  - `memory_search`
  - `page_context`
- 固定子命令、`execFile` 无 shell、参数校验、超时、输出清洗
- 统一成功/失败结构

### 1.4 HTTP 接口

- `agent-core/server.js`
  - `GET /agent/tools`
  - `POST /agent/run` → 202 + task_id
  - `GET /agent/tasks/:id`
  - `POST /agent/tasks/:id/cancel`
- 32KB body、goal 1200 字、context 清洗、public task 脱敏

### 1.5 前端

- `js/agent-api.js`：run/get/cancel
- `background.js`：agent-run/task/cancel
- `js/content.js`：
  - 复杂目标判断
  - 真实任务卡
  - 900ms 轮询
  - 状态/步骤/来源/取消
  - 完成回复写入聊天上下文
  - focus / happy / concerned 动作联动
- `css/design-system.css`：Agent 卡片、步骤、来源链接

### 1.6 测试

- `agent-core/test/test-agent-tools.js`
- `agent-core/test/test-agent-runtime.js`
- `agent-core/test/test-server.js`
- `tests/browser/stage21.js`
- `tests/browser/mock-agent-core.js` 的 `/agent` Mock

## 2. 文件清单

新增：

```text
agent-core/agent/config.js
agent-core/agent/tools.js
agent-core/agent/runtime.js
agent-core/agent/task-store.js
agent-core/agent/completer.js
agent-core/test/test-agent-tools.js
agent-core/test/test-agent-runtime.js
tests/browser/stage21.js
STAGE21_PRE_AUDIT_REPORT.md
STAGE21_AGENT_ARCHITECTURE.md
STAGE21_AGENT_RUNTIME.md
STAGE21_TOOL_SYSTEM.md
STAGE21_ZHIHU_INTEGRATION.md
STAGE21_SECURITY_REPORT.md
STAGE21_TEST_REPORT.md
STAGE21_IMPLEMENTATION_REPORT.md
```

修改：

```text
agent-core/server.js
agent-core/package.json
js/agent-api.js
js/content.js
background.js
css/design-system.css
tests/browser/mock-agent-core.js
manifest.json
```

## 3. 启动与验证

```powershell
cd C:\Users\郑铄林\Desktop\liu-kanshan-pet\agent-core
npm install
npm start
```

健康检查：

```powershell
curl http://127.0.0.1:3210/health
```

工具列表：

```powershell
curl http://127.0.0.1:3210/agent/tools
```

启动任务：

```powershell
curl -X POST http://127.0.0.1:3210/agent/run `
  -H "Content-Type: application/json" `
  -d '{\"goal\":\"搜索知乎上关于 AI Agent 的讨论并整理 3 个观点\",\"context\":{\"tasks\":[],\"memories\":[],\"page\":null}}'
```

轮询：

```powershell
curl http://127.0.0.1:3210/agent/tasks/<task_id>
```

取消：

```powershell
curl -X POST http://127.0.0.1:3210/agent/tasks/<task_id>/cancel
```

## 4. 三个可测试场景

### 场景一：知乎搜索与总结

> 帮我搜索知乎上关于 AI Agent 的讨论，整理 3 个核心观点。

预期：任务卡出现，步骤完成，5 条左右来源，回复包含观点与来源。

### 场景二：多步骤研究

> 搜索知乎上关于 AI Agent 的讨论，提取核心技术，再帮我制定一个学习路线。

预期：规划器拆成搜索 → 整理；当前版本真实执行以单工具搜索 + 模型综合为主。

### 场景三：调用本地功能

> 查看我今天的任务，并结合学习偏好安排一下。

预期：Agent 读取 tasks/memories 上下文，规划任务步骤；本阶段工具只读，不自动写入任务。

## 5. 验收对照

| 验收项 | 状态 |
| --- | --- |
| 独立 Agent Runtime | PASS |
| 结构化任务计划 | PASS |
| 工具选择/执行 | PASS |
| 多步骤 | PARTIAL |
| 任务状态/取消 | PASS（取消 Mock + 后端） |
| 知乎 CLI 真实接入 | PASS |
| 桌宠功能封装为工具 | PARTIAL（tasks/memory/page 只读） |
| 前端进度/取消 | PASS |
| 动作联动 | PASS |
| 模型链保持 | PASS |
| 安全边界 | PARTIAL |
| 全部回归 | PASS（315→331 后端；stage9–21 通过） |
| 任务持久化 | NOT IMPLEMENTED |

## 6. 已知问题与后续建议

1. 任务状态持久化：当前仅内存，建议增加 `agentTasks` 存储与恢复策略。
2. 真实多步骤：补真实浏览器多工具任务与失败重试。
3. 安全红队：补注入样本、编码绕过、伪造工具输出、429/超时/未认证真实注入。
4. 意图融合：将前端正则判断接入统一意图引擎，减少漏判。
5. 结果质量：增加来源相关性与矛盾检测，避免“有结果即完成”。
6. 任务取消：真实长任务取消需补浏览器级测试。
7. 高影响操作：本阶段未开放，未来需独立权限与确认设计。

## 7. 发布与验收

- 版本 0.21.0；`release/liu-kanshan-2.0-personal/` 由构建脚本生成。
- ZIP 文件数与 SHA-256 以 `release/SHA256.txt` 为准。
- `stage18` 6/6、`package-smoke` PASS；无 `.env`/`.data`/`node_modules`/`tests`/`assets/backup`。

## 8. 最终状态

阶段二十一在“个人本地使用、只读工具、无自动发布”的边界内完成。  
核心 Agent 闭环 PASS；完整生产级 Agent 能力仍为 PARTIAL。
