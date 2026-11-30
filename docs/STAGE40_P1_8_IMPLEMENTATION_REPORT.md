# Stage 40 · P1.8 实施报告：GLM 错误分类精确化与诊断链路完整性

- 执行日期：2026-11-30
- 基线：`main` / HEAD `2c6ed6b` / 批前 87 项未提交改动（全部保留）
- 审计：`docs/STAGE40_P1_8_PRE_AUDIT_REPORT.md`
- 未做：Git 提交 / push、模型或供应商变更、KB、历史任务、发布包、Stage 41

## 1. 审计结果：原有问题是否仍然存在

| 编号 | 问题 | 现状 | 判定 |
| --- | --- | --- | --- |
| A | 1302（限流）与 1113/1308（额度）都归 `QUOTA_EXCEEDED` | 三码同属 `QUOTA_CODES` | 已修复：拆分三组码 |
| B | 429 一律判额度不足 | `status===429` 直接进 quota 分支 | 已修复：仅在有上游码/`Retry-After` 时给出类别，否则未知 |
| C | 从不读取 `Retry-After` | 代码中无该响应头解析 | 已修复：`retryAfterMsOf()` |
| D | 关键词命中即判额度 | `looksLikeQuotaMessage()` 有否决权 | 已修复：降级为提示（`quotaMessageHint`），不再决定分类 |
| E | `RATE_LIMITED` 错误在模型层被归一为 `PROVIDER_ERROR` | `normalizeModelError()` 无该分支 | 已修复 |
| F | 管理器缺“未知限流/额度”类别 | 9 类 | 已修复：新增 `UNKNOWN_RATE_OR_QUOTA` |
| G | 引擎只存 `failure_codes` | 无逐条明细/等待时间 | 已修复：`failure_attempts` + `failure_retry_after_ms` |

仍存在（有意保留）：`AppError.details` 不接受数组（`sanitizeDetails()` 安全职责不变），逐条明细挂 `error.attempts`。

## 2. 修改文件

| 文件 | 修改 |
| --- | --- |
| `agent-core/providers/errors.js` | 新增 `UNKNOWN_RATE_OR_QUOTA` 错误码与安全文案 |
| `agent-core/providers/glm.js` | `QUOTA_CODES` 拆为 `BILLING_CODES(1113)` / `USAGE_LIMIT_CODES(1308)` / `RATE_LIMIT_CODES(1302)`；新增 `retryAfterMsOf()`、`throttleError()`；429/额度分支改走精确分类；`details` 增加 `upstreamCode/upstreamKind/retryAfterMs/retryable/quotaMessageHint` |
| `agent-core/model-errors.js` | `MODEL_ERROR_CODES` 增 `UNKNOWN_RATE_OR_QUOTA`；`normalizeModelError()` 增 `RATE_LIMITED` / `UNKNOWN_RATE_OR_QUOTA` 分支；`QUOTA` 文案改为“额度不足” |
| `agent-core/model-manager.js` | `ERROR_CATEGORIES` 增 `UNKNOWN_RATE_OR_QUOTA`；`categorizeErrorCode()` 用 `upstreamKind` 细化、429 无码归未知；`providerErrorDetails()` 增 `upstreamCode/upstreamKind/retryAfterMs`；attempts 增 `retryAfterMs` 并冻结每条；`details.lastRetryAfterMs` |
| `agent-core/fallback.js` | `shouldCoolDown()` 同时接受 `RATE_LIMITED` / `UNKNOWN_RATE_OR_QUOTA`（保持 1302 原先的冷却与降级顺序） |
| `agent-core/knowledge/engine.js` | `model_info` 增 `failure_attempts`（≤8 条）与 `failure_retry_after_ms` |
| `agent-core/package.json` | 注册 3 个新测试 |
| `agent-core/test/test-glm-error-classification.js` | 新增 12 条 |
| `agent-core/test/test-diagnostic-chain.js` | 新增 9 条 |
| `agent-core/test/test-retry-policy.js` | 新增 10 条 |
| `agent-core/test/test-providers.js` | 2 条 GLM 期望由 `QUOTA_EXCEEDED` 改为 `RATE_LIMITED`（契约细化，注释说明） |
| `agent-core/test/test-error-diagnostics.js` | 429 无上游码期望由 `QUOTA_EXCEEDED` 改为 `UNKNOWN_RATE_OR_QUOTA`（不得强行分类） |

## 3. GLM 错误分类结果

| 上游信号 | code | upstreamKind | retryable | 备注 |
| --- | --- | --- | --- | --- |
| 1302（并发/频率） | `RATE_LIMITED` | `rate_limit` | true | 可结合 `Retry-After` 等待 |
| 1113（欠费） | `QUOTA_EXCEEDED` | `billing` | false | 明确的账户额度问题 |
| 1308（用量上限） | `QUOTA_EXCEEDED` | `usage_limit` | false | 日/月额度 |
| 429 + 1302 | `RATE_LIMITED` | `rate_limit` | true | 状态码与码一致 |
| 429 + 无码 + `Retry-After` | `RATE_LIMITED` | `rate_limit` | true | 证据来自响应头 |
| 429 + 无码 + 无头 | `UNKNOWN_RATE_OR_QUOTA` | `unknown` | false | 不猜测 |
| 429 + 仅关键词 | `UNKNOWN_RATE_OR_QUOTA` | `unknown` | false | 关键词仅记 `quotaMessageHint` |
| 1305（过载） | `PROVIDER_HTTP_ERROR` | — | true | 维持原语义（overload） |
| 1301（审核） | `PROVIDER_HTTP_ERROR` | — | false | 不误判为额度/限流 |
| 401/403 | `PROVIDER_HTTP_ERROR` | — | — | 由 Manager 归 `AUTH_ERROR` |
| 5xx | `PROVIDER_HTTP_ERROR` | — | true | 保持原状 |

仍无法准确区分：GLM 若只返回 429 且既无错误码也无 `Retry-After`，则只能 `UNKNOWN_RATE_OR_QUOTA`（不伪造成额度或限流）。

真实样本情况：本次未人为制造限流/欠费，以上均为 Mock 与代码路径验证（真实 429 标注 NOT TESTED）。

## 4. attempts 诊断链路

- 生成：`model-manager.js` 每次 Provider 尝试 `attempts.push({provider, code, status, category, retryAfterMs})`。
- 传递：失败后写 `error.attempts`（数组元素 `Object.freeze`）+ `details.lastCode/lastStatus/lastCategory/lastProvider/lastRetryAfterMs`。
- 防丢失：`AppError.details` 经 `sanitizeDetails()` 会丢数组，因此数组独立挂在 `error.attempts`；`normalizeModelError()` 对已是模型错误的输入原样返回（不重建），实测 attempts 仍可读。
- 限制与过滤：attempts 仅 4+1 个标量字段；`sanitizeDetails()` 仍剔除 key/secret/token/authorization/cookie/password；不记录请求头、正文、堆栈。
- 引擎消费：`knowledge/engine.js` 读取 `error.attempts` → `model_info.failure_attempts`（≤8 条）与 `failure_codes`，并记 `failure_retry_after_ms`。
- 公开响应：`toPublicJSON()` / `toModelErrorJSON()` 仍只有 code/message/provider/model/status/retryable，不含 attempts 与 details；测试断言已覆盖。

## 5. 重试策略

| 类别 | 是否重试 | 说明 |
| --- | --- | --- |
| `AUTH_ERROR` | 否 | 知识分析层不重试；鉴权失败换模型也无意义 |
| `QUOTA_EXCEEDED`（billing/usage） | 否 | 不做无意义短时重试 |
| `RATE_LIMITED` | 否（同 Provider） | 记录 `retryAfterMs`；由上层决定是否稍后再来；不盲目连续请求 |
| `UNKNOWN_RATE_OR_QUOTA` | 否 | 保守处理，等下一次用户请求 |
| `NETWORK_ERROR` / `TIMEOUT` | 否（同 Provider） | 保持原策略：单次尝试后交给降级链 |
| `INVALID_RESPONSE` | 是（仅一次） | 解析失败/截断时按原逻辑重试 1 次，截断降预算 |
| `CANCELLED` | 否 | `signal.aborted` 立即停止，不发起新请求 |

未增加无限重试、未改变模型优先级、未改变降级顺序（`fallback.js` 仅扩展“冷却判定”集合）。

## 6. 测试结果

| 项目 | 结果 | 类型 |
| --- | --- | --- |
| `test-glm-error-classification`（12） | **PASS** | Mock（假 fetch） |
| `test-diagnostic-chain`（9） | **PASS** | 本地集成（真实 Manager/Engine） |
| `test-retry-policy`（10） | **PASS** | Mock Provider |
| `test-providers` + `test-error-diagnostics`（48） | **PASS** | Mock |
| P1.7 相关套件（provider-metadata / knowledge-diagnostics / model-retry / response-diagnostics / cancel-chain） | **PASS** | Mock |
| 全量后端 | **1157/1157 PASS**（939 + 7 + 4 + 182 + 25，`tests/backend-p18.log`） | 混合 |
| `stage35` / `stage37` / `stage38` | **8/8 · 8/8 · 3/3 PASS** | 浏览器 + Mock |
| `stage38-lifecycle` | **PASS**（真实服务，planning→planning，未取消） | 真实后端 |
| 真实 GLM 正常请求 | **PASS**（1 次直连 + 1 次知识分析） | 真实 |

真实 GLM 结果：

```json
direct:    { "finishReason": "stop", "finishReasonAvailable": true, "latencyMs": 983, "textLength": 2 }
knowledge: { "finish_reason": "stop", "finish_reason_available": true,
             "retry_count": 0, "attempts": 1, "invalid_response_kind": null, "viewpoints": 3 }
```

真实限流/欠费响应：**NOT TESTED**（未人为制造 429，避免消耗额度）。
知乎直答：**NOT TESTED**（不属于本批范围，未改动其映射）。

## 7. 工作区保护

| 项目 | 批前 | 批后 | 结论 |
| --- | --- | --- | --- |
| Git HEAD | `2c6ed6b` | `2c6ed6b` | 未变 |
| 分支 | `main` | `main` | 未变 |
| 未提交改动 | 87 | 94（新增测试/审计/报告/探针输出） | 原有改动全部保留，无 reset/clean/checkout |
| Git 提交 | — | 0 | 未执行 commit/push/add |
| 历史任务 | 68 个，最新 mtime `2026-11-28T13:57:05` | 68 个，同 mtime，批内被修改 **0** | 未变 |
| KB | `a62038dea2f42fb95c1d7445512e98cb`（v1 / 11 资产 / 2 关系） | 同左 | 未变 |
| 敏感信息 | — | 探针与测试输出无 Key/请求头/正文 | 无泄露 |

## 8. 遗留问题

1. 真实 429/欠费响应未验证（NOT TESTED）；GLM 若返回“429 无码无头”，只能落到 `UNKNOWN_RATE_OR_QUOTA`。
2. `RATE_LIMITED` 不做同 Provider 自动重试；若未来要实现 `Retry-After` 等待，需要在调用层（非本批范围）增加等待与预算控制。
3. `fallback.js` 的冷却仍为固定时长（`quotaCooldownMs`），未按 `Retry-After` 动态调整（改动会影响聊天时延，未纳入本批）。
4. 逐条明细只在 `error.attempts`，`details` 仅最后一个的摘要（受 `sanitizeDetails` 限制）。
5. 工作区 94 项改动未提交，等你决定提交时机。

## 9. 最终结论

| 结论 | 判定 |
| --- | --- |
| GLM 错误分类是否更准确 | **PASS**（1302/1113/1308 分离；429 有证据才分类） |
| 是否能区分限流与额度不足 | **PASS（有证据时）/ PARTIAL（无证据时保留未知）** |
| attempts 是否完整传递 | **PASS**（生成、冻结、跨层可读、引擎消费） |
| 重试策略是否正确 | **PASS**（AUTH/QUOTA/RATE/UNKNOWN 不重试；INVALID_RESPONSE 仅一次） |
| 取消机制是否保持 | **PASS**（cancel-chain 7/7、lifecycle 真实 PASS） |
| 全量回归 | **PASS**（后端 1157/1157，浏览器 8/8、8/8、3/3、lifecycle） |
| 是否可进入下一项 Stage 40 工作 | 可以；建议先决定是否提交当前工作区 |

本批完成即停止，未重建 0.40 发布包，未进入 Stage 41。