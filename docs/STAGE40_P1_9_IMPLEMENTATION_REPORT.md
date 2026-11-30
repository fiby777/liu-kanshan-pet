# Stage 40 · P1.9 实施报告：动态限流恢复与模型降级冷却优化

- 执行日期：2026-11-30
- 基线：`main` / HEAD `2c6ed6b` / 批前 94 项未提交改动（全部保留）
- 审计：`docs/STAGE40_P1_9_PRE_AUDIT_REPORT.md`
- 未做：Git add/commit/push、模型/供应商变更、KB、历史任务、发布包、Stage 41

## 1. 审计结果

| 检查项 | 审计结论 | 判定 |
| --- | --- | --- |
| Retry-After 是否生成 | `providers/glm.js:retryAfterMsOf()`，支持秒与 HTTP 日期 | PASS |
| 是否到 Manager/Engine | `attempts[].retryAfterMs`、`details.lastRetryAfterMs`、`model_info.failure_retry_after_ms` | PASS |
| 是否驱动冷却 | 否（固定 `quotaCooldownMs`） | FAIL → 已修 |
| 是否驱动等待 | 否（无等待原语） | FAIL → 已修（仅知识分析） |
| 冷却是否区分类别 | 否（三类错误同一时长） | FAIL → 已修 |
| 短冷却是否覆盖长冷却 | 是（直接 `set`） | FAIL → 已修（取更晚到期） |
| 冷却跳过错误码是否正确 | 否（一律报额度不足） | FAIL → 已修 |
| 取消是否会冷却 | 否（原逻辑已正确） | PASS |
| 是否有可取消等待 | 否 | 已新增 `sleepWithSignal()` |
| 是否需要重构 | 不需要 | — |

审计期间还发现 GLM 的 Retry-After 解析对非标准值过于宽松：`Date.parse("-5")` / `Date.parse("1.5")` 会被当成 2001 年前后的日期，得到 `0ms` 而不是“不可用”。已按 RFC 7231 收紧为“整数秒”或三种标准 HTTP-date。

## 2. 修改文件

| 文件 | 修改 |
| --- | --- |
| `agent-core/rate-limit-recovery.js`（新增） | `parseRetryAfterHeader()`、`cooldownForError()`、`mergeCooldown()`、`planRateLimitedWait()`、`sleepWithSignal()` |
| `agent-core/config.js` | 新增 `rateLimitCooldownMs`(15s)、`unknownRateCooldownMs`(10s)、`maxCooldownMs`(300s) |
| `agent-core/fallback.js` | 冷却状态改为 `{untilMs, durationMs, source, reason}`；按类别 + Retry-After 计算；合并取更晚；冷却跳过错误码与真实原因一致；日志记录冷源/时长 |
| `agent-core/knowledge/engine.js` | `call()` 抽出 `recordFailure()`；对 `RATE_LIMITED`（按 `details.lastCategory` 识别，因 Manager 外层码是 `MODEL_UNAVAILABLE`）在 ≤8s 且预算内可取消等待一次后重试一次；记录 `retry_reason/retry_wait_ms/rate_limit_wait_skipped` |
| `agent-core/providers/glm.js` | `retryAfterMsOf()` 收紧：仅整数秒或标准 HTTP-date |
| `agent-core/package.json` | 注册 3 个新测试 |
| `agent-core/test/test-retry-after.js` | 新增 23 条 |
| `agent-core/test/test-fallback-cooldown.js` | 新增 9 条 |
| `agent-core/test/test-rate-wait.js` | 新增 7 条 |
| `agent-core/test/test-retry-policy.js` | 1 条用例改用 60s Retry-After 覆盖“超上限不等待”分支（预算内等待由新测试覆盖），注释说明契约变化 |

## 3. Retry-After 解析实现

- 入口：`parseRetryAfterHeader(value, now)`（纯函数，注入 `now`）。
- 合法输入：纯整数秒（≥0）、三种标准 HTTP-date（IMF-fixdate / RFC 850 / asctime，必须含 GMT）。
- 上限：`RETRY_AFTER_MAX_MS = 300_000`；负数/小数/任意字符串 → `null`（不伪造等待）。
- 过期日期 → `0`；无头 → `null`。
- Provider 侧 `retryAfterMsOf()` 采用同一规则，避免两份实现给出不同结论。

## 4. 动态冷却策略

| 错误类别 | 冷却时长 | source |
| --- | --- | --- |
| `QUOTA_EXCEEDED` | `quotaCooldownMs`（默认 60s） | `default_quota` |
| `RATE_LIMITED` + 可信 Retry-After | `min(Retry-After, maxCooldownMs)` | `provider_header` |
| `RATE_LIMITED` 无头 | 15s | `default_rate_limit` |
| `UNKNOWN_RATE_OR_QUOTA` + 头 | `min(头, max)` | `provider_header` |
| `UNKNOWN_RATE_OR_QUOTA` 无头 | 10s | `default_unknown` |
| `CANCELLED` / `TIMEOUT` / 网络 / 鉴权 | 不冷却 | — |

- 每次写入都经 `mergeCooldown()`：**短冷却不会覆盖仍在生效的长冷却**。
- 冷却期内跳过时，错误码与 `reason` 对应（限流不再被报成“额度不足”），并带 `cooldownRemainingMs`。
- 冷却仍只在进程内（重启清空），与既有设计一致；不同 Provider 各自独立 Map 键。

## 5. 任务级等待与降级

```
Model Manager 失败
  └─ engine.call() 记录诊断
       ├─ 类别 == RATE_LIMITED 且 attempt == 1
       │    ├─ planRateLimitedWait({retryAfterMs, remainingMs, maxWaitMs: 8000, signal})
       │    │     ├─ 无头 → missing_retry_after（不等待）
       │    │     ├─ > 8s → wait_too_long（不等待）
       │    │     ├─ > 剩余预算 → budget_exceeded（不等待）
       │    │     └─ within_budget → sleepWithSignal(可取消) → 重试一次
       │    └─ 非限流 / 第二次失败 → 原样抛出 → 既有降级
       └─ 其余错误立即抛出
```

- 聊天路径（`fallback.js`）**不等待**，只做冷却——避免把用户可见回复拖慢。
- 等待只发生一次（`attempt === 1`），且受 `timeoutMs` 剩余预算与 8s 双上限约束。
- `abort` 时 `sleepWithSignal` 立即以 `CANCELLED` 结束，不再发起请求。

## 6. 并发一致性

- 同一 Provider 并发失败时，冷却写入用“取更晚到期”合并，长冷却不会被后来更短的覆盖。
- 不同 Provider 使用不同 key，互不影响。
- 取消只影响当前请求，不清除其他任务写入的冷却。
- 未引入锁或数据库；`Map` 的赋值是同步的，合并是纯函数，不存在读写撕裂。

## 7. 取消机制兼容

- `sleepWithSignal` 监听 `AbortSignal`，并调用 `removeEventListener` 清理。
- 引擎在等待前后都不吞 `CANCELLED`。
- `test-cancel-chain` 7/7 保持通过；`stage38-lifecycle` 真实服务 PASS。

## 8. 测试结果

| 项目 | 结果 | 类型 |
| --- | --- | --- |
| `test-retry-after`（23） | PASS | 单元 |
| `test-fallback-cooldown`（9） | PASS | 本地集成（真实 fallback） |
| `test-rate-wait`（7） | PASS | 本地集成（真实 Manager/Engine） |
| 相关套件合计（117） | PASS | Mock |
| 全量后端 | **1196/1196 PASS**（978 + 7 + 4 + 182 + 25，`tests/backend-p19.log`） | 混合 |
| `stage35` / `stage37` / `stage38` / `functional` | 8/8 · 8/8 · 3/3 · 28/28 PASS | 浏览器 |
| `stage38-lifecycle` | PASS（真实服务，planning→planning） | 真实后端 |
| 真实 GLM 正常请求 | PASS（1 次直连 + 1 次知识分析，`finish_reason: stop`） | 真实 |

真实限流 / 额度不足响应：**NOT TESTED**（未人为制造 429，避免消耗额度）。
知乎直答：**NOT TESTED**（不在本批范围，未改动其映射）。

## 9. GLM 真实测试结果

```json
direct:    { "finishReason": "stop", "finishReasonAvailable": true, "latencyMs": 545 }
knowledge: { "finish_reason": "stop", "finish_reason_available": true,
             "retry_count": 0, "attempts": 1, "viewpoints": 0 }
errors: []
```

正常请求未进入冷却，模型选择仍为 GLM。

## 10. 工作区保护

| 项目 | 批前 | 批后 | 结论 |
| --- | --- | --- | --- |
| HEAD / 分支 | `2c6ed6b` / `main` | 同左 | 未变 |
| 未提交改动 | 94 | 108（新增模块/测试/文档/探针输出） | 原改动全部保留，无 reset/clean/checkout |
| Git 提交 | 0 | 0 | 未 add/commit/push |
| 历史任务 | 68，最新 mtime `2026-11-28T13:57:05` | 同左，15:00 后修改 **0** | 未变 |
| KB | `a62038dea2f42fb95c1d7445512e98cb`（v1/11/2） | 同左 | 未变 |
| 敏感信息 | — | 无 Key/请求头/正文 | 无泄露 |

## 11. 遗留问题

1. 真实 429/欠费样本 NOT TESTED；实际触发条件与时长仍取决于上游。
2. 聊天路径不做等待，只冷却：`RATE_LIMITED` 时用户当次可能直接得到知乎/预设回复（这是有意取舍）。
3. `Retry-After` 等待上限固定 8s；若未来任务预算模型更精细，可改为按任务剩余时间比例分配。
4. 冷却状态仍是进程内存，重启丢失（现有设计）。
5. 工作区 108 项改动未提交。

## 12. 最终验收结论

| 项目 | 判定 |
| --- | --- |
| 审计结论与最小方案 | PASS |
| Retry-After 解析（含非法值/上限） | PASS |
| 动态冷却（类别区分、取更晚、错误码正确） | PASS |
| 任务级等待（预算/上限/可取消/仅一次） | PASS |
| 并发一致性 | PASS（单进程内合并；跨进程不在范围） |
| 取消机制兼容 | PASS |
| P1.7 / P1.8 能力保持 | PASS（元数据、分类、attempts 均回归通过） |
| 全量回归 | PASS（1196/1196，浏览器 8/8、8/8、3/3、28/28、lifecycle） |
| 真实限流/额度 | NOT TESTED（未制造） |
| 可进入下一项 Stage 40 工作 | 可以；建议先决定是否提交当前工作区 |

本批完成即停止：未重建 0.40 发布包，未进入 Stage 41。