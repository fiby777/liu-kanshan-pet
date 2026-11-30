# Stage 40 · P1.9 只读审计：动态限流恢复与冷却优化

- 审计日期：2026-11-30
- 基线：`main` / HEAD `2c6ed6b` / 未提交 94 项（全部保留）
- 审计范围：`providers/glm.js`、`providers/errors.js`、`model-errors.js`、`model-manager.js`、`fallback.js`、`knowledge/engine.js`、`config.js`
- 只读：本报告写入前未修改任何产品代码

## 1. Retry-After 传递链路（当前实现）

```
GLM HTTP 响应
  └─ providers/glm.js: retryAfterMsOf(response)  ← 读 headers["retry-after"]
       └─ throttleError(...) → AppError("...RATE_LIMITED", { status, details: { upstreamCode, upstreamKind, retryAfterMs, retryable, quotaMessageHint } })
            └─ model-errors.js: normalizeModelError()  ← carry = { status, details }
                 └─ model-manager.js: providerErrorDetails() → attempts.push({ provider, code, status, category, retryAfterMs })
                      └─ error.attempts + details.lastRetryAfterMs
                           └─ knowledge/engine.js: model_info.failure_retry_after_ms / failure_attempts
                                └─ 仅诊断字段，未参与任何等待或冷却决策
```

判定：

| 检查项 | 结论 |
| --- | --- |
| `retryAfterMs` 是否生成 | 是（`glm.js:47 retryAfterMsOf`，支持秒与 HTTP 日期，clamp 0–300000） |
| 是否到达 Model Manager | 是（`attempts[].retryAfterMs`、`details.lastRetryAfterMs`） |
| 是否到达 Knowledge Engine | 是（`failure_retry_after_ms`） |
| 是否驱动冷却 | **否**（fallback 只用固定 `quotaCooldownMs`） |
| 是否驱动等待 | **否**（无任何等待逻辑） |

## 2. fallback 当前冷却逻辑（`fallback.js:150-260`）

- 状态存储：`createGenerateReply()` 闭包内 `const cooldowns = new Map()`，key 为 provider 名（`glm` / `zhihu`），value 为绝对到期时间戳。
- 判定：`isCoolingDown(name)` → `until <= now()` 时删除并返回 false。
- 触发：`shouldCoolDown(error)` 命中 `QUOTA_EXCEEDED` / `RATE_LIMITED` / `UNKNOWN_RATE_OR_QUOTA` → `cooldowns.set(name, now() + cooldownMs)`。
- 冷却时长：单一 `cooldownMs = deps.quotaCooldownMs ?? CHAT.quotaCooldownMs`（默认 60s），**不区分错误类别、不读 Retry-After**。
- 冷却跳过时的错误：固定构造 `QUOTA_EXCEEDED`「该模型额度不足，冷却中」——**限流也会被报成额度不足**。
- 覆盖行为：直接 `set`，**较短的冷却会覆盖仍在生效的较长冷却**。
- 隔离性：按 provider 名隔离，天然不串 provider；但也不区分同 provider 下的不同模型（当前每个 provider 只对应一个模型，实际无污染）。
- 持久化：仅进程内内存，服务重启即清空（属现有设计）。
- 取消：`CANCELLED` 不在冷却集合内；但 `attempt()` 在 `signal.aborted` 时直接返回 TIMEOUT，不触碰冷却（正确）。

## 3. 任务超时与取消机制

| 项目 | 现状 |
| --- | --- |
| 聊天总时限 | `CHAT.deadlineMs`（默认 30s），由 `server.js`/`agent-api` 的 AbortSignal 控制 |
| 知识分析单次调用 | `timeoutMs` 默认 90000（`engine.call`），由 Model Manager 传给 Provider |
| 知识分析重试 | `runJson` 仅对 `INVALID_RESPONSE`（含截断）重试一次，`shouldRetry` 统一判定 |
| 等待原语 | **不存在**（没有可取消 sleep） |
| AbortSignal | 贯穿 server → fallback / engine → Model Manager → Provider（P1.7 已验证） |
| 分块去重 | `shouldRetry` 与 `attempted` 计数保证最多一次重试；分块循环在 `analyzeContent` 外层，已有 `stopIfRequested`-类保护 |

## 4. 可复用模块

- `providers/glm.js:retryAfterMsOf()`：Retry-After 解析（已导出）。
- `model-errors.js`：错误码归一与 `carry`（保留 status/details）。
- `model-manager.js`：`attempts[].retryAfterMs`、`details.lastRetryAfterMs`、`categorizeErrorCode`。
- `knowledge/response-diagnostics.js`：`nextRetryBudget`、`shouldRetry`（重试决策基础）。
- 无需新增依赖、无需数据库、无需新 Provider。

## 5. 需要修改的文件（最小方案）

| 文件 | 修改 |
| --- | --- |
| `agent-core/rate-limit-recovery.js`（新增） | 纯函数：`parseRetryAfterSeconds`（复用既有语义的规范化封装）、`cooldownForError()`（按类别给出时长与来源）、`mergeCooldown()`（取更晚到期）、`planRateLimitedWait()`（预算/上限/取消）、`sleepWithSignal()`（可中止等待） |
| `agent-core/fallback.js` | 冷却由“固定时长”改为“按类别 + 可信 Retry-After”；存 `{until, reason, source, durationMs}`；合并取更晚；冷却跳过错误码与真实原因一致；`CANCELLED` 不冷却；日志记录 reason/duration/source（无敏感信息） |
| `agent-core/config.js` | 新增 `rateLimitCooldownMs`（默认 15s）、`unknownRateCooldownMs`（默认 10s）、`maxCooldownMs`（默认 300s，硬上限） |
| `agent-core/knowledge/engine.js` | `call()` 捕获 `RATE_LIMITED` 时按 `planRateLimitedWait()` 决策：在预算内且 ≤8s 时**可取消等待一次**后重试一次；否则不等待直接抛（交给既有降级）；记录 `retry_reason="rate_limited_wait"`、`retry_wait_ms` |
| 测试 | `test-retry-after.js`、`test-fallback-cooldown.js`、`test-rate-wait.js` |

不改：Model Manager 主干、Fallback 优先级（仍 glm→zhihu→preset）、Knowledge Engine 结构、Provider 契约、KB、历史任务。

## 6. 兼容性风险与对策

| 风险 | 对策 |
| --- | --- |
| 等待拉长用户可见时延 | 仅在知识分析路径、且 `retryAfter ≤ min(8s, 剩余预算)` 时等待一次；聊天路径**不等待**，只冷却 |
| 取消后仍等待 | `sleepWithSignal` 监听 `abort`，立即以 `CANCELLED` 结束，不再发起请求 |
| 短冷却覆盖长冷却 | 冷却写入用 `mergeCooldown()` 取更晚到期 |
| 异常 Retry-After 造成超长冷却 | 解析侧 clamp 0–300000，冷却侧再 clamp 到 `maxCooldownMs` |
| 单次取消导致 Provider 冷却 | `CANCELLED` 明确不进入冷却分支（保持原语义） |
| 限流被误报为额度不足 | 冷却跳过时按记录的 `reason` 返回对应错误码 |
| 重启后冷却丢失 | 属现有设计（内存态），本阶段不引入持久化 |

## 7. 审计结论

| 项目 | 判定 |
| --- | --- |
| Retry-After 是否已采集 | PASS |
| Retry-After 是否驱动冷却 | FAIL（待本阶段修复） |
| 冷却是否区分错误类别 | FAIL |
| 冷却是否防止短覆盖长 | FAIL |
| 是否存在可取消等待 | FAIL（本阶段新增，限知识分析路径） |
| 取消机制是否可用作等待中断 | PASS（AbortSignal 已贯通） |
| 任务级预算是否可复用 | PARTIAL（有 timeoutMs，但无“剩余预算”显式变量，本阶段按 timeoutMs 近似） |
| 是否需要重构 | 不需要（全部为最小增量） |

最小实施方案即第 5 节；无 Schema、无新依赖、无新 Provider、无 UI。