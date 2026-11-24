# STAGE21_TOOL_SYSTEM.md

版本：0.21.0  
实现：`agent-core/agent/tools.js`、`agent-core/agent/config.js`

## 1. 设计原则

- 统一注册、统一描述、统一参数校验、统一权限、统一结果格式。
- 模型只能选择已注册工具，不能生成任意命令。
- 所有工具仅只读；写入类工具本阶段不开放。
- 工具结果视为不可信数据，只能作为分析材料。

## 2. 工具定义

每个工具：

```js
{
  name,
  description,
  permission: "read",
  inputSchema,
  timeoutMs,
  enabled,
  handler
}
```

## 3. 当前工具

| 工具 | 说明 | 参数 | 权限 | 来源 |
| --- | --- | --- | --- | --- |
| `zhihu_search` | 知乎站内搜索 | `query` 1–200，`count` 1–8 | read | 知乎 CLI |
| `zhihu_global_search` | 全网搜索 | `query` 1–200，`count` 1–8 | read | 知乎 CLI |
| `zhihu_hot` | 知乎热榜 | `limit` 1–20 | read | 知乎 CLI |
| `tasks_list` | 当前任务快照 | 无 | read | 前端 context |
| `memory_search` | 当前相关记忆 | `query` 可选 | read | 前端 context |
| `page_context` | 当前知乎页面 | 无 | read | 前端 context |

## 4. 参数规则

- 未知工具 → `UNKNOWN_TOOL`
- 参数不是对象 → 空对象处理或报错
- query 去空白、长度校验
- count/limit 整数化并限制
- 不把用户输入拼接为 shell 命令
- 不执行工具未声明的子命令

## 5. 执行结果

成功：

```json
{
  "ok": true,
  "data": {
    "items": [{ "title": "", "url": "", "summary": "", "author": "" }],
    "count": 3
  },
  "duration_ms": 1200
}
```

失败：

```json
{
  "ok": false,
  "error": { "code": "TOOL_TIMEOUT", "message": "工具执行超时" },
  "duration_ms": 25000
}
```

## 6. 错误码

- `UNKNOWN_TOOL`
- `TOOL_UNAVAILABLE`
- `TOOL_TIMEOUT`
- `TOOL_AUTH_REQUIRED`
- `TOOL_BAD_OUTPUT`
- `TOOL_EMPTY`
- `PAGE_NOT_AVAILABLE`
- `TOOL_CANCELLED`

错误信息不包含 Cookie、Token、API Key 或完整命令行。

## 7. 执行安全

- `execFile` 数组参数，`shell: false`
- 固定子命令白名单
- `windowsHide: true`
- 输出上限 2MB
- 单次超时 25s
- 支持 AbortSignal
- 非零退出码/CLI `Code != 0` 统一映射
- URL 仅保留 http(s)
- 文本去 HTML、控制字符、长度限制

## 8. 扩展方式

新增工具需要：

1. 在 `TOOL_DEFS` 注册定义与 handler。
2. 在 `AGENT_TOOLS` 白名单加入名称。
3. 增加参数校验、超时、输出限制。
4. 增加单元测试（成功、参数非法、超时、注入）。
5. 更新本文档与 Agent 架构文档。

未来可增加：
- 搜索类（更多来源）
- 内容处理类（复用现有长文总结）
- 学习类（计划/笔记/进度）
- 本地桌宠功能（任务、番茄钟、纸条）
- 记忆类（只读查询/候选创建）

高影响操作（删除、发布、评论、点赞、关注、私信）必须另行设计权限与确认，不在本阶段开放。

## 9. 已知限制

- 知乎 CLI 仅验证了 search/hot，问题/回答详情能力尚未接入。
- 工具无并行执行。
- 工具结果只保留摘要与来源，不做全文缓存。
- 本地工具依赖前端传入 context，不能自行读取浏览器存储。
