# Stage 40 · P1.10 实施报告：模型降级链路一致性与恢复机制

- 实施时间：2026-11-30
- 分支 / HEAD：`main` / `2c6ed6b`（未变化）
- 工作区：开始 109 项未提交 → 结束 116 项（全部保留，未 add / commit / stash / clean）
- 审计报告：`docs/STAGE40_P1_10_PRE_AUDIT_REPORT.md`

## 1. 审计发现（要点）

1. **冷却只存在于 /chat 闭包**：`fallback.js` 的 `cooldowns` Map 是 `createGenerateReply()` 内部状态，无法查询、无法共享。
2. **ModelManager 不感知冷却**：`complete()` 只跳过 disabled / 能力不足 / 未配置 Key，冷却期间仍会请求；失败也不写冷却。
3. **行为不一致**：/chat 冷却 GLM 时，知识分析、Agent、阅读、上下文摘要仍会立刻打 GLM。
4. **写入无白名单**：冷却 key 接受任意字符串。
5. **成功不显式清除**：只在读取时惰性删除到期条目。
6. 其余（隔离、短不覆盖长、上限钳制、取消不冷却、无限重试不存在）审计为 PASS。

详见审计报告 11 项结论。

## 2. 实际修改

### 新增 `agent-core/provider-cooldown.js`

- `KNOWN_PROVIDER_IDS = ["glm","zhihu"]`：非白名单 Provider 的写入被忽略（返回 `ignored: "unknown_provider"`）。
- `createCooldownRegistry({ now, defaults })` 提供 `get / isCooling / record / markSuccess / clear / snapshot`；写入复用 `cooldownForError()` + `mergeCooldown()`，不重复实现时长策略。
- `snapshot()` 只返回 `provider / reason / source / durationMs / remainingMs`，不含请求内容、Key、头部原文。
- 导出进程级 `sharedCooldownRegistry`。

### `agent-core/fallback.js`

- 冷却来源改为 `deps.cooldownRegistry ?? createCooldownRegistry({now, defaults})`（测试保持实例隔离）；
- 生产入口 `createDefaultGenerateReply()` 注入 `sharedCooldownRegistry`；
- 成功调用后 `markSuccess(providerName)`；
- 失败写冷却改为 `cooldownRegistry.record(appError, providerName)`，日志字段不变。

### `agent-core/model-manager.js`

- `createModelManager({ ..., cooldown })`；默认实例级注册表，`createDefaultModelManager()` 注入 `sharedCooldownRegistry`；
- `complete()` 在能力/Key 检查之后加冷却检查：冷却中则记录 attempt（`code = 冷却原因`，`category = RATE_LIMITED / QUOTA_EXCEEDED / UNKNOWN_RATE_OR_QUOTA`，附 `remainingMs`）并跳过，不发起请求；
- 成功 `markSuccess`；失败 `cooldown.record(error, adapter.id)`；
- 新增 `ignoreCooldown` 参数（仅用于“已按策略等待过再重试”的受控场景）；
- 聚合错误的 `lastCode / lastCategory` 因此能如实反映“冷却中”的原因。

### `agent-core/knowledge/engine.js`

- 等待过一次后的重试传 `ignoreCooldown: waitedMs > 0`，避免被自己刚写入的冷却拦住；其余逻辑（等一次、单次重试、取消立即抛）不变。

### `agent-core/package.json`

- 注册 `test/test-provider-cooldown.js`、`test/test-provider-recovery.js`、`test/test-fallback-consistency.js`。

## 3. 文件清单

| 类型 | 文件 |
|---|---|
| 新增 | `agent-core/provider-cooldown.js` |
| 新增测试 | `agent-core/test/test-provider-cooldown.js`（12）、`test-provider-recovery.js`（8）、`test-fallback-consistency.js`（8） |
| 新增文档 | `docs/STAGE40_P1_10_PRE_AUDIT_REPORT.md`、本报告 |
| 修改 | `agent-core/fallback.js`、`agent-core/model-manager.js`、`agent-core/knowledge/engine.js`、`agent-core/package.json` |

未改前端、Manifest、聊天数据结构、模型顺序、默认模型、知乎定位、本地预设、评分、证据验证、KB Schema、历史任务。

## 4. Provider 冷却机制

| 错误 | 冷却时长 | 来源标记 |
|---|---|---|
| `QUOTA_EXCEEDED` | 60s 默认 | `default_quota` |
| `RATE_LIMITED` + 可信 Retry-After | 头部时间（≤300s） | `provider_header` |
| `RATE_LIMITED` 无头 | 15s | `default_rate_limit` |
| `UNKNOWN_RATE_OR_QUOTA` + 头 | 头部时间 | `provider_header` |
| `UNKNOWN_RATE_OR_QUOTA` 无头 | 10s | `default_unknown` |
| `CANCELLED` / `TIMEOUT` / `NETWORK_ERROR` / 鉴权 | 不冷却 | — |

- 同 Provider 多次失败取更晚到期（`mergeCooldown`），短冷却不覆盖长冷却；
- 不同 Provider 互不影响；
- 上限 300s 生效（超长 Retry-After 被钳制）。

## 5. Provider 恢复机制

- 冷却到期在读取时惰性删除（`get/isCooling`），无需定时器；
- 成功调用显式 `markSuccess` 清除；
- 恢复后可被重新选中并**真实发起请求**（测试 R2、C4 用假时钟验证）；
- 恢复不依赖进程重启（R8）。

## 6. 普通聊天降级行为（/chat）

- 主模型（GLM）冷却中：`attempt()` 直接返回带真实原因的 `AppError`，不再发请求；
- 备用（知乎）按既有额度检查与冷却表；
- 两级都失败 → 本地预设，`fallback_level: 3`，并如实标注 provider；
- 取消：`signal.aborted` 时不发主模型、不发备用、不写冷却（C5）；
- 单请求最多两次模型调用，无重复降级（C6）。

## 7. 知识分析降级行为

- `engine.call()` 现在与 /chat 共享冷却事实：GLM 冷却中，Manager 会跳过 GLM 并把 `RATE_LIMITED / QUOTA_EXCEEDED` 记入 `attempts`；
- 若确实拿到 `RATE_LIMITED` 且 `Retry-After` ≤ 8s 且预算允许，仍按 P1.9 等一次后重试一次（`ignoreCooldown`），否则立即走既有降级；
- `model_info` 中的 `finish_reason / retry_count / attempts / failure_*` 字段保持不变。

## 8. Agent 相关调用路径

`agent-core/agent/completer.js`、`context/context-summary.js`、`reading-engine.js`、`summary/complete.js`、`model-center.js` 均未改动代码：

- 前三者与知识分析一样经过 `modelManager.complete()`，因此**自动获得**冷却检查与写入；
- `summary/complete.js` 直接调 `provider.complete()`，仍不参与冷却（既有设计，见遗留风险）；
- `model-center.js` 的“测试连接/测试 Key”有意不接冷却，避免运维被冷却阻断。

## 9. 测试结果

| 套件 | 结果 |
|---|---|
| `test-provider-cooldown.js` | 12/12 PASS |
| `test-provider-recovery.js` | 8/8 PASS |
| `test-fallback-consistency.js` | 8/8 PASS |
| 相关旧套件（fallback-cooldown / rate-wait / model-retry / knowledge-diagnostics / retry-policy） | 49/49 PASS |
| 全量后端 `npm test` | **1224/1224 PASS**（1006 + 7 + 4 + 182 + 25），`tests/backend-p110.log` |
| `stage35` / `stage37` / `stage38` | 8/8 · 8/8 · 3/3 |
| `stage38-lifecycle`（真实服务） | PASS（`verifying → verifying`，刷新未取消） |

未改任何既有断言；新增测试均为 Mock，不调用真实模型。

## 10. 真实模型测试

`agent-core/scripts/p1-7-c-p16-provider-probe.mjs`（复用廉价探针，输出 `tests/p1-7-c-p16-provider.json`，日志 `tests/p110-probe.log`）：

- 直连：`finishReason: "stop"`、`finishReasonAvailable: true`、979ms；
- 知识分析：`finish_reason: "stop"`、`retry_count: 0`、`attempts: 1`、`viewpoints: 0`、无 warning；
- 未进入冷却（正常调用不写冷却）。

## 11. NOT TESTED

1. 真实 429/欠费响应（未人为制造，未耗额度）→ **NOT TESTED**。
2. 真实并发下“冷却到期瞬间多请求同时恢复”→ **NOT TESTED**。
3. Service Worker / 前端断连场景下的取消与恢复 → **NOT TESTED**。
4. 多进程/重启后的冷却持久化（当前设计为进程内存）→ **NOT TESTED**。
5. `summary/complete.js` 长文分块路径的冷却一致性 → **PARTIAL（未接入，见遗留）**。

## 12. 遗留风险

1. **冷却不跨进程**：进程重启清空，符合既有设计，但多实例部署会各算各的。
2. **summary 分块路径**仍直连 Provider，不共享冷却；实际影响有限（长文摘要失败会走既有降级）。
3. **`/chat` 取消仍记 TIMEOUT**（`fallback.js:230`），不冷却但语义与 `CANCELLED` 不一致；本次按最小改动未改。
4. **等一次重试的上限固定 8s**，未按剩余预算比例调整（P1.9 遗留）。
5. 冷却注册表是内存 Map，无容量上限；白名单只有两个 Provider，实际不会膨胀。

## 13. 验收对照（25 项）

| # | 项目 | 结论 |
|---|---|---|
| 1 | P1.9 冷却机制审计完成 | PASS |
| 2 | 普通聊天调用链已审计 | PASS |
| 3 | 知识分析调用链已审计 | PASS |
| 4 | 其他模型调用路径已审计 | PASS |
| 5 | 冷却状态可查询 | PASS（`provider-cooldown`） |
| 6 | 调用前冷却检查 | PASS（/chat + Manager） |
| 7 | 短冷却不覆盖长冷却 | PASS |
| 8 | 不同 Provider 隔离 | PASS |
| 9 | 到期后能重新选择 Provider | PASS |
| 10 | 到期后能实际发起受控请求 | PASS（R2/C4，假时钟） |
| 11 | 请求成功正常恢复 | PASS（`markSuccess`） |
| 12 | CANCELLED 不写冷却 | PASS |
| 13 | AUTH 不写限流冷却 | PASS |
| 14 | NETWORK/TIMEOUT 不误写冷却 | PASS |
| 15 | RATE_LIMITED 与 QUOTA 不混淆 | PASS |
| 16 | UNKNOWN 不伪装成确定额度错误 | PASS |
| 17 | 无无限重试 | PASS |
| 18 | 无重复降级 | PASS |
| 19 | 取消后不调用备用模型 | PASS |
| 20 | 全量回归通过 | PASS（1224 + 浏览器） |
| 21 | 真实 GLM 正常调用 | PASS |
| 22 | 历史研究任务未修改 | PASS（68 个，最新 mtime 2026-11-28T13:57:05） |
| 23 | KB 未修改 | PASS（`a62038de…`，v1/11/2） |
| 24 | 工作区修改全部保留 | PASS（109 → 116） |
| 25 | 未进行 Git 提交 | PASS（无 add/commit/push） |

## 14. 回滚方式

只涉及 4 个已修改文件与 1 个新模块：

```bash
git diff -- agent-core/fallback.js agent-core/model-manager.js agent-core/knowledge/engine.js agent-core/package.json
```

回滚时删除 `agent-core/provider-cooldown.js` 与 3 个新测试，并还原上述 4 个文件的对应 hunk（`fallback.js` 的 registry 接线、manager 的冷却检查、engine 的 `ignoreCooldown`、package.json 的 test 注册）。不涉及数据迁移，可直接回退。