# STAGE40 · P1.11 预审计报告：全局 Provider 冷却一致性与长文本调用链

- 阶段：Stage 40 · P1.11
- 审计时间：2026-11-30
- 基线：`HEAD 2c6ed6b`、分支 `main`、未提交改动 117 项（审计前实测，全部保留）
- 结论摘要：长文本分块链路 **FAIL（绕过 Model Manager 与共享冷却）**，并发到期恢复 **FAIL（无半开保护）**，`/chat` 取消语义 **PARTIAL（取消被记为 TIMEOUT，且会继续调用备用模型）**，其余路径 **PASS**。

---

## 1. Provider 调用入口总表

| # | 文件:行 | 函数 | Provider | 经 Model Manager | 查共享冷却 | 写冷却 | 清冷却 | 支持 signal | 重试 | 独立超时 | Token 预算 | 降级路径 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `fallback.js:223-301` | `attempt()`（`/chat`） | glm / zhihu | 否（直连 provider） | 是（P1.10） | 是 | 是 | 是 | 每级 1 次 | 是（provider 内） | 是 | 本地预设 |
| 2 | `knowledge/engine.js:173` | `call()` | 经 manager | 是 | 是（P1.10） | 是 | 是 | 是 | 限流/JSON 各 1 次 | 是 | — | 纯文本摘要 |
| 3 | `context/context-summary.js:248` | 滚动摘要 | 经 manager | 是 | 是 | 是 | 是 | 是 | 否 | 是 | 是 | 保留旧摘要 |
| 4 | `agent/completer.js:37,58` | 规划/收尾 | 经 manager | 是 | 是 | 是 | 是 | 是 | 否 | 是 | 是 | 抛出由 Runtime 兜底 |
| 5 | `reading-engine.js:282` | 阅读分析 | 经 manager | 是 | 是 | 是 | 是 | 是 | 否 | 是 | 是 | 本地规则 |
| 6 | `summary/complete.js:30` | `createSummaryCompleter()` | glm→zhihu 直连 | **否** | **否** | **否** | **否** | 是 | 有（逐 provider） | 是 | 是 | 知乎 → 本地分块摘要 |
| 7 | `model-center.js:131/285/305/345` | 连接测试 | 任意 | 是（`complete`） | 是 | 是 | 是 | 是 | 否 | 是 | 是 | 无（返回测试结果） |
| 8 | `providers/glm.js:540` / `providers/zhihu.js:342` | provider 自身 HTTP | — | — | — | — | — | 是 | 否 | 是 | 是 | — |

说明：第 7 项是**健康检查/连接测试**，不参与业务降级，冷却跳过只影响“测试按钮”，不视为缺陷（记录 PASS）。知乎直答仍为独立服务，`knowledge/engine.js` 不引用知乎（`grep` 无命中），因此不属于本阶段统一范围。

## 2. 直接调用 Provider 的位置

`agent-core/summary/complete.js`：

```js
for (const name of providers) {
  const provider = this.providers[name];
  const result = await provider.complete({ messages, maxTokens, signal });
  ...
}
```

- 直接使用 `providers`（`glmProvider`、`zhihuProvider`），**不经过 `ModelManager`**。
- 因此不读共享冷却、不写冷却、不参与 `MODEL_UNAVAILABLE` 归并、不共享 `Retry-After` 分类。
- 结论：**FAIL**（P0）。

`model-center.js` 的连接测试会调用 `modelManager.complete()`，属于管理面功能；受冷却影响但不会污染业务冷却事实，记录 PASS。

## 3. 绕过 Model Manager 的路径清单

| 路径 | 状态 |
| --- | --- |
| `summary/complete.js`（长文分块 + 综合） | 唯一业务性绕过，本次修复对象 |
| `model-center.js` 连接测试 | 管理面，保持现状 |
| `providers/*` 内部 HTTP | 底层实现，不属于“绕过” |

## 4. 共享冷却覆盖情况

| 路径 | 修复前 | 修复后 |
| --- | --- | --- |
| `/chat` 降级链 | 覆盖（P1.10） | 覆盖 + 半开 |
| 知识分析 | 覆盖（P1.10） | 覆盖 + 半开 |
| 上下文滚动摘要 | 经 manager，覆盖 | 覆盖 + 半开 |
| Agent 规划/收尾 | 经 manager，覆盖 | 覆盖 + 半开 |
| 阅读分析 | 经 manager，覆盖 | 覆盖 + 半开 |
| **长文分块/综合** | **未覆盖** | **覆盖 + 半开** |
| 模型连接测试 | 覆盖（但不参与业务） | 保持 |

## 5. 长文本分块调用链（`summary/pipeline.js`）

```
summarizeLongText()
  → analyzeText / chooseStrategy
  → 逐块 clip(chunkChars=4200, overlap=180)
  → complete({ messages:[{role:"user", content:分块提示}], maxTokens, signal })   ← summary/complete.js
  → chunkRetries 次重试（默认 1）
  → 失败块记 null，继续下一块
  → 全部块完成后 aggregate（同一 completer）
  → aggregate 失败 → localAggregate（本地整合，provider="local"，fallback_level=3）
```

保留要求核对：

- 分块算法/顺序/重叠：`pipeline.js` 未改动 → PASS
- 分块摘要格式：`complete.js` 只改“怎么调用 provider”，不改 prompt → PASS
- 失败块记录 + 部分成功：`pipeline.js` 原有 `coverage_status: partial` + warning → PASS
- 取消：`pipeline.js` 在块前/块后检查 `input.signal?.aborted` 并 throw → 已 PASS；修复后 completer 也不再把取消当普通失败
- Token 预算：`complete.js` 不改 `maxTokens` 传递 → PASS

## 6. 取消与超时机制

| 场景 | 修复前 | 修复后 |
| --- | --- | --- |
| 用户取消（AbortSignal） | attempt 在 `signal.aborted` 时返回 `TIMEOUT`，并**继续调用备用模型** | 返回 `CANCELLED`，**跳过备用模型**，直接本地预设 |
| 请求超时（provider 内部） | `TIMEOUT` | `TIMEOUT`（原型不变，允许走备用） |
| 客户端断开 | 无法与用户取消可靠区分 | 无法区分，如实记 `NOT TESTED`（前端/浏览器侧） |
| 取消写冷却 | 不写（`cooldownForError` 对 CANCELLED/TIMEOUT 返回 `cool:false`） | 不写，且结束半开探测 |

## 7. 重试机制

| 层级 | 重试行为 | 结论 |
| --- | --- | --- |
| `fallback.js` attempt | 每 provider 1 次，最多 2 个 provider | 保留 |
| `knowledge/engine.js` | 限流等待 1 次 + JSON 失败 1 次 | 保留 |
| `summary/complete.js` | 每 provider 1 次 | 保留（有界） |
| `pipeline.js` 分块 | `chunkRetries` 默认 1 | 保留（有界） |

修复后统一原则：**同一 Provider 的一次业务调用最多 2 次尝试（原请求 + 一次受控重试）**；不新增第三方重试层。

## 8. 现有测试覆盖

- `test-provider-cooldown.js` 12/12、`test-provider-recovery.js` 8/8、`test-fallback-consistency.js` 8/8（P1.10）。
- `test-summary.js`（分块/取消/预算）、`test-fallback-cooldown.js` 9/9、`test-rate-wait.js` 7/7、`test-retry-policy.js`、`test-model-retry.js`、`test-knowledge-diagnostics.js`。
- 缺口：长文分块遵守共享冷却、到期并发恢复、/chat 取消语义 → 本阶段新增 3 个测试文件。

## 9. 需要修复的问题

| 编号 | 问题 | 级别 | 结论 |
| --- | --- | --- | --- |
| P-1 | `summary/complete.js` 绕过共享冷却，冷却期仍可连续请求 GLM | P0 | FAIL → 已修 |
| P-2 | 冷却到期瞬间多请求同时通过检查（无半开/探测） | P0 | FAIL → 已修 |
| P-3 | `/chat` 取消被记为 `TIMEOUT`，且取消后仍调用备用模型 | P1 | PARTIAL → 已修 |
| P-4 | 跳过冷却的错误原因在 fallback 与 manager 中表达不一致 | P2 | PARTIAL → 统一为冷却原因 |

## 10. 最小兼容实施方案

1. `provider-cooldown.js`：新增 `beginCall()` / `endCall()` / `halfOpenState()`；冷却到期只放行一个探测请求，其余返回 `half_open_busy`；成功共享 `markSuccess`。
2. `summary/complete.js`：注入共享注册表，按 provider 申请许可；成功清冷却；失败按 `cooldownForError` 记录；取消不记录、不换 provider。
3. `model-manager.js`：冷却检查由 `get()` 改为 `beginCall()`，保留 `ignoreCooldown`；成功/失败对称 `endCall()`。
4. `fallback.js`：同样接入 `beginCall()`；`signal.aborted` 记 `CANCELLED`；取消时跳过备用模型。
5. `server.js`：`createSummaryCompleter({ cooldown: sharedCooldownRegistry })`。
6. 新增测试：`test-summary-cooldown.js`、`test-cooldown-concurrency.js`、`test-chat-cancel-semantics.js`。

不新增数据库、不引入分布式锁、不串行化普通聊天、不改模型优先级、不改 Summary Pipeline 算法。