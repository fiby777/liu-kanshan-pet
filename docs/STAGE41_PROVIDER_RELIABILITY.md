# Stage 41 第六阶段：Provider 可靠性与故障注入

## 1. 目的

Stage 40 的最后几批把冷却、半开探测、错误分类、取消语义都补齐了，但验证主要停留在单元与 Mock 层。本阶段用**真实 GLM Provider 的响应解析 + 真实 ModelManager + 真实 HTTP 服务**做端到端故障注入，确认这些机制在组合起来之后仍然成立。

## 2. 测试形态

`agent-core/test/test-fault-injection-e2e.js`（6/6 PASS）：

- `createGlmProvider({ fetchImpl })`：假 `fetch` 返回真实格式的 GLM 响应体与 HTTP 状态，**不访问外网、不消耗额度**；
- 真实 `createProviderAdapter` / `createModelRegistry` / `createModelManager`；
- `createApp({ generateReply })` 起真实 HTTP 服务（`app.listen(0)`），用 `fetch` 打 `/chat`；
- 请求体：`{ message, scene: "chat", messages: [{ role: "user", content }] }`（当前 `/chat` 要求 `scene` 与 `messages` 数组，缺一即 400）。

## 3. 覆盖场景与结果

| 编号 | 注入 | 期望 | 实测 |
| --- | --- | --- | --- |
| F1 | 429 + `retry-after: 2` + code 1302 | 降级 preset；冷却 `source=provider_header`、`durationMs ≥ 1500`；第二次请求 0 次上游调用 | PASS |
| F2 | 429 + code 1113（欠费） | `source=default_quota`、`durationMs = 60000` | PASS |
| F3 | 401 | 只调用 1 次（不重试），不写冷却 | PASS |
| F4 | 网络断开（`ECONNRESET`） | 降级 preset，不写冷却 | PASS |
| F5 | 500 | 降级 preset，不写冷却 | PASS |
| F6 | 已过期冷却 + 3 个并发请求 | 至少一个请求恢复真实模型，成功后冷却被清除 | PASS |

## 4. 结论

- 冷却写入只发生在限流/额度/未知限流三类，鉴权、网络、5xx 不会误冷却；
- `Retry-After` 真正驱动冷却时长（F1 的 `durationMs ≥ 1500`）；
- 冷却期内不会重复触达上游（F1 第二次请求 0 调用）；
- 半开探测在 HTTP 层只放行有限请求，成功后恢复（F6）。

## 5. 未覆盖

- 真实 429 / 真实欠费：仍 **NOT TESTED**（不制造真实限流，不消耗额度）；
- Service Worker 断连与“客户端断开 vs 用户取消”的区分：**NOT TESTED**；
- 跨进程冷却（多实例同时请求）：**NOT TESTED**，当前冷却为进程内存；
- 长文本分块链的 HTTP 层并发：由 `test-summary-cooldown.js` 与 `test-service-concurrency.js` 覆盖，未重复做真实模型验证。