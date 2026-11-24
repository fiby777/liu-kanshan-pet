# 阶段三十八实施计划：自主 Agent 执行引擎

## 1. 目标与非目标

### 目标

在中低成本、最小权限、可验证前提下，把现有单任务工具执行器升级为：

- 能理解复杂/同义目标；
- 能生成带依赖的结构化计划；
- 能管理多个任务并持久化；
- 能调用白名单工具并读回验证；
- 能处理失败、重试、暂停/恢复；
- 能进行知乎优先 + 公开 Web 补充的研究；
- 在工作台展示真实任务状态。

### 非目标

- 不做任意 Shell/JS/SQL/本地文件操作。
- 不做无限自主循环。
- 不更换 GLM 主模型/知乎辅助/本地降级链。
- 不重写学习、知识库、研究、知乎模块。
- 不进入阶段三十九。

## 2. 新增/修改架构

```
POST /agent/tasks (new)         POST /agent/run (compatible)
        ↓                              ↓
        └──────── Agent Scheduler ─────┘
                     ↓
            Persistent Task Store (.data/agent)
                     ↓
          Intent Resolver → Planner → Validator
                     ↓
        Executor (dependencies, retries, pause)
                     ↓
        Tool Registry v2 → Existing services
                     ↓
        Result Verifier (read-back)
                     ↓
        Finalizer (GLM/Persona/local) → Workspace / chat
```

### 新增文件

| 文件 | 职责 |
|---|---|
| `agent-core/agent/intent.js` | 结构化意图、槽位、置信度、歧义澄清 |
| `agent-core/agent/plan.js` | 计划 schema、依赖拓扑、预算 |
| `agent-core/agent/verifier.js` | 关键写操作读回验证 |
| `agent-core/agent/scheduler.js` | 持久化队列、并发、暂停/恢复/重试 |
| `agent-core/agent/persistent-store.js` | `.data/agent/tasks.json` 原子持久化 |
| `agent-core/web/search.js` | 安全 Web 搜索 |
| `agent-core/web/fetch.js` | 安全 URL 抓取/正文提取 |
| `js/agent-tasks.js` | 工作台 Agent 任务视图 |

### 修改文件

- `agent-core/agent/runtime.js`：接入 intent/plan/verifier/scheduler；保持 API。
- `agent-core/agent/task-store.js`：扩展状态、依赖、验证、持久化 hook。
- `agent-core/agent/tools.js`：新增 web_search/web_fetch；增加输出 schema/验证。
- `agent-core/agent/config.js`：预算、状态、工具清单。
- `agent-core/server.js`：list/retry/pause/resume 路由、持久化 store。
- `background.js`、`js/agent-api.js`：Agent 任务 API。
- `js/knowledge-workspace.js`、`css/knowledge-workspace.css`：Agent 任务 tab。
- `js/content.js`：桌宠多任务状态。
- `agent-core/learning/*`、`js/learning-center.js`：S36-02 编辑/删除/沉淀。
- `agent-core/proactive.js` 或 `js/proactive.js`：S36-03 学习/复习/成果提醒。

## 3. 数据模型

```json
{
  "taskId": "agent_xxx",
  "goal": "用户目标",
  "intent": {"name":"learning_plan","confidence":0.9,"slots":{},"missing":[]},
  "status": "queued|running|paused|completed|partial|failed|cancelled|interrupted",
  "steps": [{
    "id":"step-1","title":"...","tool":"...", "args":{},
    "dependsOn":[], "status":"pending|running|completed|failed|skipped",
    "attempts":0,"maxRetries":1,"resultRef":"...","verification":null
  }],
  "budget": {"maxSteps":12,"maxToolCalls":10,"maxDurationMs":180000},
  "verification": {"ok":true,"checks":[]},
  "researchTaskId": null
}
```

## 4. 执行规则

1. 简单聊天不进入 Agent。
2. 单工具任务最多 3 步、3 工具调用。
3. 复杂任务最多 12 步、10 工具、180s。
4. 默认并发 1；独立任务排队。
5. 不可重试错误直接失败；网络/超时/限流最多重试 1 次。
6. 写操作必须用户明确请求；删除/批量修改需确认。
7. 关键写工具成功后必须读回验证；验证失败 → partial/failed。
8. 任务重启后：已完成保留、running→interrupted、queued 保留。
9. 最终回复只基于真实 step/验证结果；没有成功工具不得声称完成。

## 5. 工具与权限

复用现有 29 工具；新增：

- `web_search`（只读、公开网络）
- `web_fetch`（只读、公开 HTTP，SSRF 防护）

权限等级：

- read：搜索、读取、分析、查询；
- write：学习任务/计划/专注/记录/复习、KB 保存；
- destructive：删除 KB/研究/任务（需确认，Agent 默认不直接调用）。

所有工具必须来自 `TOOL_DEFS`；模型不能指定任意函数。

## 6. Web 安全

- 仅 https/http；拒绝 localhost、私网、链路本地、云元数据 IP。
- DNS 解析后再次检查 IP；禁止重定向到私网。
- 15s 超时、2MB 响应、5 次重定向、仅 text/html/plain。
- 不执行 JS；不下载文件；HTML 清洗为文本。
- 搜索结果保留真实 URL/标题/摘要；无法抓取正文时明确摘要级。
- 如果 Web 搜索被禁用/网络失败，返回 `TOOL_UNAVAILABLE`，不得伪造结果。

## 7. 前端

工作台新增 `Agent` tab：

- 多任务列表、状态、真实步骤、工具名、失败原因；
- 暂停/恢复/取消/重试；
- 查看关联研究/知识资产；
- 轮询来自 `/agent/tasks`，不伪造进度；
- 桌宠 chip 显示同一任务状态；
- 聊天保留轻量任务摘要，复杂任务引导到工作台。

## 8. 阶段三十六七项

| 编号 | 方案 |
|---|---|
| S36-01 | 任务详情显示关联 KB 资产，点击打开；缺失提示 |
| S36-02 | 学习记录 PATCH/DELETE；一键沉淀 KB + 关联 |
| S36-03 | 本地规则提醒：计划节点、到期复习、研究成果；遵守开关/去重 |
| S36-04 | 延期/完成触发重排建议；确认后更新；保留原计划 |
| S36-05 | 真实 Agent→learning_focus→pomodoro 状态 E2E |
| S36-06 | 独立测试副本加密备份/恢复 learning 数据 |
| S36-07 | 真实知乎页面；不可访问标 BLOCKED |

## 9. 测试

- 单元：intent 同义表达、plan 依赖、scheduler、verifier、web SSRF。
- 后端 HTTP：多任务/暂停/恢复/重试/重启恢复。
- 浏览器：Agent tab、多任务、状态、工具、重试；旧回归。
- 真实：GLM 学习计划/任务、番茄钟、Web 搜索、知乎研究样例。
- 文档：`STAGE38_AGENT_AUDIT_REPORT.md`、`STAGE38_AGENT_IMPLEMENTATION_PLAN.md`、`STAGE38_AGENT_TEST_REPORT.md`。

## 10. 分批交付

1. 持久化 store + scheduler + 状态 API。
2. intent + plan 依赖 + verifier。
3. web search/fetch + tools。
4. runtime 集成 + tests。
5. workspace Agent UI + content 状态。
6. 阶段三十六专项。
7. 全回归/文档/0.38.0 发布。
