# Stage 40 · P1.8 预审计报告：GLM 错误分类精确化与诊断链路完整性

- 审计时间：2026-11-30
- 基线：branch `main`、HEAD `2c6ed6b`、工作区 87 项未提交改动（P1.6/P1.7 成果全部保留）
- 方式：只读阅读代码与测试，未修改任何文件；未调用真实 GLM

## 1. 当前错误分类体系

| 层级 | 位置 | 现有内容 | 判定 |
| --- | --- | --- | --- |
| 统一错误码 | `agent-core/providers/errors.js:13` | 18 个 `ERROR_CODES`，含 `QUOTA_EXCEEDED` / `RATE_LIMITED` / `PROVIDER_ERROR` / `MODEL_UNAVAILABLE` / `CANCELLED` 等；`AppError` 对未知 code 静默降级为 `INTERNAL_ERROR` | **PASS**（P1.7 已补 `PROVIDER_ERROR`） |
| 模型层错误码 | `agent-core/model-errors.js:16` | `MODEL_ERROR_CODES`（API_KEY/PROVIDER_ERROR/QUOTA/TIMEOUT/NETWORK/INVALID_RESPONSE/RATE_LIMITED 等）+ `RETRYABLE` 集合 | **PARTIAL**：`normalizeModelError()` 未处理 `ERROR_CODES.RATE_LIMITED`，会落到 `PROVIDER_ERROR` |
| 诊断类别 | `agent-core/model-manager.js:302` | 9 类：AUTH/QUOTA/RATE/NETWORK/TIMEOUT/EMPTY/INVALID/MODEL_UNAVAILABLE/PROVIDER | **PARTIAL**：缺 `UNKNOWN_RATE_OR_QUOTA`；`status===429` 一律归 QUOTA |
| 知识层诊断 | `agent-core/knowledge/engine.js:128` | 失败时写 `failure_code/failure_category/failure_status/failure_codes` | **PASS**（已消费 P1.7 字段） |

## 2. GLM 真实错误解析方式

`agent-core/providers/glm.js:196` `ensureSuccess()`：

- 读 `json.error.code` / `json.code`、`json.error.message`；
- 先判 `OVERLOAD_CODES`（1305）→ `PROVIDER_HTTP_ERROR` + `details.overload=true`；
- 再判 `QUOTA_CODES`（**1113 欠费、1302 并发/限流、1308 用量上限**）或 `status===429` 或 `looksLikeQuotaMessage(message)` → 统一 `QUOTA_EXCEEDED`；
- 其余非 2xx → `PROVIDER_HTTP_ERROR` + `details.retryable = status>=500`；
- HTTP 200 但 `json.error` 存在时重复同一套判断。

**FAIL**：1302（频率/并发限流）与 1113/1308（额度）被折叠为同一 code，上层无法区分。

## 3. HTTP 状态码处理方式

- `response.status` 会写入 `AppError.status`，并在 `details` 中保留 `upstreamCode`；401/403 由 manager 归入 `AUTH_ERROR`（**PASS**）。
- **FAIL**：从未读取 `Retry-After` 响应头；429 无上游码时直接判 `QUOTA_EXCEEDED`，无“未知”分支。
- **FAIL**：`looksLikeQuotaMessage()` 仅做关键词匹配，却被当作确定性证据。

## 4. RATE_LIMITED 与 QUOTA_EXCEEDED 的判定依据

| 场景 | 现状 | 问题 |
| --- | --- | --- |
| 1302 | `QUOTA_EXCEEDED` | 应为限流 |
| 1113 | `QUOTA_EXCEEDED` | 正确（欠费） |
| 1308 | `QUOTA_EXCEEDED` | 正确（用量上限），但可细分 kind |
| 429 + 1302 | `QUOTA_EXCEEDED` | 应限流 |
| 429 + 无码 + 有 Retry-After | `QUOTA_EXCEEDED` | 应按限流，或至少保留证据 |
| 429 + 无码 + 无头 | `QUOTA_EXCEEDED` | 应 `UNKNOWN_RATE_OR_QUOTA` |
| 429 + 仅消息含“限流” | `QUOTA_EXCEEDED` | 关键词不可靠，应未知 |

结论：**FAIL**（不满足“不能确定时保留未知分类”）。

## 5. `error.attempts` 生成位置

`agent-core/model-manager.js:448` 起：每次 provider 尝试 `attempts.push({provider, code, status, category})`；全失败后写 `details`（`attemptCodeCount` 等标量）并挂 `error.attempts`（`Object.freeze`，字段仅 provider/code/status/category）。**PASS**（P1.7 已实现）。

## 6. `error.attempts` 传递路径

`adapter.complete` → `catch` → `normalizeAttemptError` + `providerErrorDetails` → `attempts` → `error.attempts` → `knowledge/engine.js` `catch` 读取 `error.attempts` 写 `failure_codes`。**PASS**（本批需补 `retryAfterMs` 与 `failure_attempts` 完整明细）。

## 7. `sanitizeDetails()` 实际行为

`providers/errors.js:81`：只接受普通对象（数组直接返回 null）、只保留一层标量、按 `SECRET_KEY_PATTERN` 剔除 key/secret/token/authorization/cookie/password。**PASS**（安全职责有效，**不应取消**；数组继续挂 `error.attempts`，不进公开响应）。

## 8. Knowledge Engine 如何消费诊断信息

`engine.js:128-160`：失败写 `finish_reason="unavailable"`、`finish_reason_available=false`、`failure_code`、`failure_category=details.lastCategory||details.category`、`failure_status`、`failure_codes`（优先 `error.attempts`）。**PASS**；缺口：未保存 `retryAfterMs` 与逐条 attempts。

## 9. 当前错误公开响应结构

- `AppError.toPublicJSON()` → 仅 `{code, message}`（`providers/errors.js:117`）。
- `toModelErrorJSON()` → `code/message/providerId/modelId/status/retryable`。
- **PASS**：不含 details/attempts/堆栈/密钥；本批不得扩大该结构。

## 10. 可能受影响的 Provider

| Provider | 影响 |
| --- | --- |
| `glm` | 直接修改（本批目标） |
| `openai-compatible` | 已区分 429→`RATE_LIMITED`、402→`QUOTA_EXCEEDED`，无需改动；新增 code 需在 `model-errors` 兼容 |
| `zhihu` | 不改（独立辅助服务，429 语义为额度/频控合一，维持现状） |
| `spark` 等本地兼容 | 不改 |

## 11. 本阶段最小修改方案

1. `providers/errors.js`：新增 `UNKNOWN_RATE_OR_QUOTA` code + 安全文案（`AppError` 才认识它）。
2. `providers/glm.js`：
   - 拆分 `BILLING_CODES={1113}`、`USAGE_LIMIT_CODES={1308}`、`RATE_LIMIT_CODES={1302}`；
   - 新增 `retryAfterMs(response)`（秒/HTTP-date，clamp 0–300000）；
   - `describeThrottle()`：1302→`RATE_LIMITED`(kind=rate_limit)；1113→`QUOTA_EXCEEDED`(kind=billing)；1308→`QUOTA_EXCEEDED`(kind=usage_limit)；429 无码 + Retry-After→`RATE_LIMITED`；429 无码无头→`UNKNOWN_RATE_OR_QUOTA`；仅消息关键词→`UNKNOWN_RATE_OR_QUOTA`；`details` 增加 `upstreamCode/upstreamKind/retryAfterMs`。
3. `model-errors.js`：`MODEL_ERROR_CODES` 增 `UNKNOWN_RATE_OR_QUOTA`；`normalizeModelError()` 增 `RATE_LIMITED` / `UNKNOWN_RATE_OR_QUOTA` 分支；`retryable` 仅 `RATE_LIMITED`（未知类不重试）。
4. `model-manager.js`：`ERROR_CATEGORIES` 增 `UNKNOWN_RATE_OR_QUOTA`；`categorizeErrorCode()` 先看 `details.upstreamKind`，`code===UNKNOWN_RATE_OR_QUOTA` 或 `status===429` 无码 → 未知；`providerErrorDetails()` 增 `upstreamKind/upstreamCode/retryAfterMs`；attempts 增加 `retryAfterMs`，details 增加 `lastRetryAfterMs`。
5. `fallback.js`：`shouldCoolDown()` 同时接受 `RATE_LIMITED`（保持 1302 原先的冷却行为，不改变降级顺序）。
6. `knowledge/engine.js`：`modelInfo` 增加 `failure_retry_after_ms` 与 `failure_attempts`（≤8 条，字段仅 provider/code/status/category/retryAfterMs）。
7. 测试：新增 `test-glm-error-classification.js`、`test-diagnostic-chain.js`、`test-retry-policy.js`；更新 `test-providers.js`（1302/429+1302 期望改 `RATE_LIMITED`）与 `test-error-diagnostics.js`（429 无码期望改 `UNKNOWN_RATE_OR_QUOTA`），并在注释说明契约细化原因。

## 12. 审计结论汇总

| 项目 | 判定 |
| --- | --- |
| 错误分类体系存在且可用 | PASS |
| GLM 限流/额度是否已区分 | **FAIL** |
| HTTP 429 是否被过度归类 | **FAIL** |
| Retry-After 是否被使用 | **FAIL** |
| error.attempts 是否生成并传递 | PASS（待补字段） |
| sanitizeDetails 安全职责 | PASS |
| Knowledge Engine 消费能力 | PASS（待补明细） |
| 公开错误响应是否安全 | PASS |
| 是否可直接进入开发 | 可以，按第 11 节最小方案 |

本报告只读产出，未修改产品代码；开发与验证结果见 `docs/STAGE40_P1_8_IMPLEMENTATION_REPORT.md`。