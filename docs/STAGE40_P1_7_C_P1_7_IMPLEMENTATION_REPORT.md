# Stage 40 · P1.7-C P1.7：GLM 元数据透传与错误诊断修复

- 执行日期：2026-11-30
- 基线：branch `main`，HEAD `2c6ed6b`，工作区 70 项未提交改动（本批全部保留）
- 范围：GLM `finish_reason` 透传、Model Manager 错误分类与诊断、Knowledge Engine 兼容消费
- 未做：新功能、UI、模型/供应商变更、KB、历史数据、发布包、Stage 41

## 1. 审计结果：原始问题是否仍然存在

| 编号 | 历史问题 | 当前代码核对 | 结论 |
| --- | --- | --- | --- |
| A | GLM 未透传 `choices[0].finish_reason` | `agent-core/providers/glm.js` 的 `chat()`（`:396` 附近）与 `complete()`（`:413-422` 附近）均只返回 `text/provider/usage` | **仍然存在（FACT）** |
| B | Model Manager 把错误折叠成 `MODEL_UNAVAILABLE` | `agent-core/model-manager.js` 最终错误只带 `attemptCount/failedProviders`；HTTP 状态码、Provider 错误码未进入诊断 | **仍然存在（FACT）** |
| B2 | 错误归一会丢诊断字段 | `agent-core/model-errors.js:64` 的 `normalizeModelError()` 把 `PROVIDER_HTTP_ERROR` 折叠为 `PROVIDER_ERROR` 时未携带 `error.status` 与 `error.details` | **新发现（FACT）** |
| C | Knowledge Engine 无法利用结束原因 | `agent-core/knowledge/engine.js` 的 `runJson()` 已读取 `finishReason` 并做单次重试，但上游 GLM 永远给不出值 | **上游缺失导致能力空转（FACT）** |
| D | 错误码自身被静默降级 | `agent-core/providers/errors.js` 的 `ERROR_CODES` 缺少 `PROVIDER_ERROR`，`createModelError(PROVIDER_ERROR)` 被 `AppError` 构造器降级为 `INTERNAL_ERROR` | **新发现（FACT）** |

审计未发现需要重写 Model Manager 或 Knowledge Engine 的理由，最小修复即可。

## 2. 修改文件

| 文件 | 修改内容 |
| --- | --- |
| `agent-core/providers/glm.js` | 新增 `extractFinishReason()`；`raw/complete` 出口携带 `finishReason/finishReasonAvailable`；**`chat()` 返回契约保持不变** |
| `agent-core/providers/errors.js` | `ERROR_CODES` 增加 `PROVIDER_ERROR`，`PUBLIC_MESSAGES` 增加对应安全文案 |
| `agent-core/model-errors.js` | `normalizeModelError()` 增加 `carry`（provider/HTTP 状态/details），各分支传入，避免状态码与子原因丢失 |
| `agent-core/model-manager.js` | 新增 `ERROR_CATEGORIES`、`categorizeErrorCode()`、`providerErrorDetails()`；每次尝试记录 `{provider, code, status, category}`；`normalizeProviderResult()` 的 `reason` 改为放入 `details`；最终错误 `details` 保留 `codes/categories/last*`，并挂 `error.attempts` |
| `agent-core/knowledge/engine.js` | `call()` 捕获模型错误时写 `failure_code/failure_category/failure_status/failure_codes`；`failure_codes` 优先读 `error.attempts` |
| `agent-core/package.json` | 注册 `test-provider-metadata.js`、`test-error-diagnostics.js`、`test-knowledge-diagnostics.js` |
| `agent-core/test/test-provider-metadata.js` | 新增 8 条 |
| `agent-core/test/test-error-diagnostics.js` | 新增 12 条 |
| `agent-core/test/test-knowledge-diagnostics.js` | 新增 8 条 |

## 3. GLM 元数据

实现方式：

1. `extractFinishReason(json)` 读取 `choices[0].finish_reason`：非空字符串 → `{finishReason: 原值(≤60), finishReasonAvailable: true}`；缺失/null/非字符串/空串 → `{finishReason: null, finishReasonAvailable: false}`。
2. `complete()`（`raw: true`）返回 `{ text, provider, usage, finishReason, finishReasonAvailable }`。
3. `chat()` 保持原有 `{ reply, pet_state, provider, usage }` 结构，不新增字段（避免 `/chat` 响应契约变化；测试 36/36 验证）。
4. 不伪造 `stop`：未知值原样保留（如 `content_filter`），缺失一律 `null + available=false`。

真实 GLM 验证（1 次低成本请求 + 1 次知识分析，`agent-core/scripts/p1-7-c-p16-provider-probe.mjs`）：

```json
{ "provider": "glm", "finishReason": "stop", "finishReasonAvailable": true,
  "latencyMs": 1212, "textLength": 2, "empty": false }
{ "finish_reason": "stop", "finish_reason_available": true,
  "retry_count": 0, "attempts": 1, "invalid_response_kind": null,
  "selected_model_id": "glm", "viewpoints": 0, "warnings": [] }
```

结论：上游确实返回 `finish_reason`，本批修复后已可靠透传（此前恒为 `null`）。

## 4. 错误分类

`categorizeErrorCode(code, details)` 的判定依据与顺序：

| 类别 | 判定依据 | 能准确区分 | 仍无法区分 |
| --- | --- | --- | --- |
| `AUTH_ERROR` | `INVALID_API_KEY` / `PROVIDER_NOT_CONFIGURED` / HTTP 401 / 403 | 是 | 上游 200 但语义鉴权失败（GLM 无此形态） |
| `QUOTA_EXCEEDED` | `QUOTA_EXCEEDED` 码 / HTTP 429 | 是 | 余额与限流在码相同（GLM 1113/1302 已分别归一） |
| `RATE_LIMITED` | `RATE_LIMITED` 码 | 是 | GLM 实际把限流归入 `QUOTA_EXCEEDED`（既有行为，未改） |
| `TIMEOUT` | `TIMEOUT` / `QUEUE_TIMEOUT` | 是 | 与取消的边界（取消不走失败归类） |
| `NETWORK_ERROR` | `NETWORK_ERROR` | 是 | DNS 与连接重置不细分 |
| `EMPTY_RESPONSE` | `INVALID_RESPONSE` + `details.reason="empty_content"` | 是 | 空内容与“只有 tool_calls”共用空文本判据 |
| `INVALID_RESPONSE` | `INVALID_RESPONSE`（其他 reason） | 是 | JSON 语法错误与字段缺失由 `invalid_response_kind` 细分 |
| `MODEL_UNAVAILABLE` | `MODEL_UNAVAILABLE` / `MODEL_NOT_FOUND` | 是 | 所有 Provider 都失败时只保留 last 类别，单次细节在 `error.attempts` |
| `PROVIDER_ERROR` | 其他/有 HTTP 状态码的其他错误 | 是 | 5xx 与业务码不细分 |

保护措施：`details` 仅保留标量（`attemptCount/failedProviders/codes/categories/last*`）；`error.attempts` 只含 `provider/code/status/category`；不含请求头、Authorization、正文、堆栈；`toPublicJSON()` 不暴露这些字段。

已知限制：

- `AppError.details` 的 `sanitizeDetails()` 会剔除数组（`agent-core/providers/errors.js:80-91`），因此数组改挂 `error.attempts`。
- 多 Provider 全失败时，`details` 只保留 `last*` 与逗号拼接的 `codes/categories`，逐条细节需读 `error.attempts`。

## 5. Knowledge Engine 的影响

- 读取 `finish_reason`：`normalizeFinishReason()` → `route.modelInfo.finish_reason / finish_reason_available`；缺失为 `unavailable`。
- 截断判定：仅当 `finish_reason === "length"` 时归类 `truncated`；`unavailable` 不推断截断。
- 重试：沿用既有单次策略（`shouldRetry`），截断时 `nextRetryBudget()` 降到 0.6 倍（下限 512，不提高）。
- AUTH/QUOTA：不重试，错误直接抛给上层。
- 取消：`signal.aborted` 时不重试，错误码保持 `CANCELLED`（取消测试 7/7）。
- 降级：重试失败仍走原有 `fallback`（本地摘要）路径，未改变降级条件。
- 分块：本层不涉及分块调度，`test-research-executor` 23/23 通过。

## 6. 测试结果

| 项目 | 结果 | 说明 |
| --- | --- | --- |
| `test-provider-metadata`（8） | **PASS** | stop/length/content_filter 透传；缺失与 null → unavailable；choices 异常沿用 `INVALID_RESPONSE`；chat 契约不变 |
| `test-error-diagnostics`（12） | **PASS** | 401/403/429/5xx/网络/超时/空响应/非对象/内部异常/未配置 Key/取消/敏感信息 |
| `test-knowledge-diagnostics`（8） | **PASS** | 正常不重试、length 降预算重试、unavailable 不伪造截断、AUTH/QUOTA 不重试、网络、取消、重试成功 |
| 相关套件（82） | **PASS** | model-retry / response-diagnostics / cancel-chain / conflict-detection 等 |
| 全量后端 | **1126/1126 PASS** | 908 + 7 + 4 + 182 + 25，`tests/backend-p17c-p17b.log`，EXIT=0 |
| `stage35` | **PASS 8/8** | `tests/browser/result-stage35-p17c17.log` |
| `stage37` | **PASS 8/8** | `tests/browser/result-stage37-p17c17.log` |
| `stage38` | **PASS 3/3** | `tests/browser/result-stage38-p17c17.log` |
| `stage38-lifecycle` | **PASS** | 真实服务；`tests/browser/result-stage38-lifecycle-p17c17.log` |

真实 GLM vs Mock：

- 真实 GLM：`finish_reason=stop`、`available=true`（1 次直连 + 1 次知识分析，合计约 8.4s）。
- 其余错误分类与截断重试均为 Mock，不调用真实接口。
- 知乎直答未参与本批，`NOT TESTED`（不改变其定位）。

未测试项（NOT TESTED）：

- 真实上游返回 `length` 的行为（GLM 正常情况下不会触发）。
- 真实 429/欠费/额度不足的真实响应（避免消耗额度）。
- 真实 Provider 5xx 与业务码混合场景。

## 7. 数据保护

| 项目 | 批前 | 批后 | 结论 |
| --- | --- | --- | --- |
| Git HEAD | `2c6ed6b` | `2c6ed6b` | 未变 |
| 分支 | `main` | `main` | 未变 |
| 工作区变更 | 70 | 87（新增测试/报告/临时调试文件） | 原有改动全部保留，无删除 |
| 历史任务 | 68 个，最新 mtime `2026-11-28T13:57:05` | 68 个，最新 mtime `2026-11-28T13:57:05`，批内被修改文件数 **0** | 未变 |
| KB | `a62038dea2f42fb95c1d7445512e98cb`，v1、11 资产、2 关系 | 同左 | 未变 |
| 敏感信息 | — | 未记录 Key/Authorization/Cookie/正文 | 无泄露 |

说明：任务聚合哈希本轮复算为 `bf2192f7…`（按“文件名 + 内容”拼接口径为 `7515733a…`），与上一批记录的 `ecc41916…` 口径不同，未发现任何文件被写入（mtime 证据：批内被修改文件数 0）。

## 8. 遗留问题

1. `MODEL_UNAVAILABLE` 在外层仍是统一码；逐条错误在 `error.attempts`，前端不暴露（符合要求，但调试需要读该字段）。
2. `RATE_LIMITED` 与 `QUOTA_EXCEEDED` 对 GLM 仍同码（GLM 把 429 与 1302/1113 都归入额度类）；若要区分需改 Provider 判定，本批未动。
3. 真实 `length` 截断未在真实环境复现（NOT TESTED），仅 Mock 覆盖。
4. `AppError.details` 无法保存数组，诊断数组只能挂在 `error.attempts` 上（已在文档与代码注释说明）。
5. 未提交 Git；工作区 87 项改动待你决定是否提交。

## 9. 最终结论

| 结论项 | 判定 |
| --- | --- |
| GLM `finish_reason` 可靠透传 | **PASS**（真实 GLM 返回 `stop`，Mock 覆盖缺失/异常） |
| Model Manager 保留错误分类 | **PASS**（9 类归类 + 状态码 + Provider 标识） |
| Knowledge Engine 消费诊断信息 | **PASS**（截断识别、单次重试、不伪造、不破坏取消） |
| 全量回归 | **PASS**（后端 1126/1126，浏览器 8/8、8/8、3/3、lifecycle） |
| 可进入下一批工作 | 可以，但建议先决定是否提交本批改动 |

本批完成即停止，未重建 0.40 发布包，未进入 Stage 41。