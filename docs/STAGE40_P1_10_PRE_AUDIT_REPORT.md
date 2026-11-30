# Stage 40 · P1.10 审计报告：模型降级链路一致性与恢复机制

- 审计时间：2026-11-30
- 审计方式：只读阅读代码 + 实测调用点枚举（未修改产品代码、未调用真实模型）
- 分支：`main`；HEAD：`2c6ed6b`
- 工作区：未提交 109 项（48 未跟踪 / 61 已修改），全部保留
- 基线：P1.9 全后端 1196/1196；历史研究任务 68 个；KB `a62038de…`（v1 / 11 资产 / 2 关系）

## 1. 结论摘要

| # | 验收关注点 | 结论 |
|---|---|---|
| 1 | P1.9 冷却机制是否被后续链路真正使用 | **FAIL（结构性）** |
| 2 | 冷却状态能否被查询 | **FAIL（不存在查询接口）** |
| 3 | 调用前是否都做冷却检查 | **FAIL（仅 /chat 一条链路）** |
| 4 | 不同 Provider 冷却是否隔离 | PASS（按 provider 名为 key） |
| 5 | 短冷却是否覆盖长冷却 | PASS（`mergeCooldown` 保留更晚到期） |
| 6 | 冷却到期后能否恢复 | PARTIAL（仅在 /chat 内惰性删除，其他链路无状态） |
| 7 | 取消/鉴权/网络/超时是否误写限流冷却 | PASS（`cooldownForError` 返回不冷却） |
| 8 | 限流与额度是否混淆 | PASS（P1.8/P1.9 已区分，含未知类） |
| 9 | 是否会重复降级或取消后继续调用备用模型 | PASS（`fallback.js` 单请求内 3 级、aborted 提前返回） |
| 10 | 安全：Provider 名可控写入冷却表 | **PARTIAL（无白名单，当前调用方固定传 glm/zhihu）** |
| 11 | 冷却上限是否生效 | PASS（`DEFAULT_COOLDOWNS.max 300s` + `cooldownForError` 钳制） |

## 2. 事实：冷却状态只存在于 /chat 的闭包里（核心问题）

`agent-core/fallback.js:149`：

```js
const cooldowns = new Map();
```

该 Map 定义在 `createGenerateReply()` 闭包内部，只有 `attempt()`（同一文件 `:236` 读、`:269-281` 写）能访问。

后果：

1. **无法查询**：没有任何导出函数能回答“GLM 现在是否在冷却”。
2. **无法共享**：`agent-core/knowledge/engine.js`、`agent-core/agent/completer.js`、`agent-core/reading-engine.js`、`agent-core/context/context-summary.js`、`agent-core/summary/complete.js` 都是直接调用 `modelManager.complete()` 或 `provider.complete()`，**完全不读冷却状态**。
3. **行为不一致**：同一进程内，/chat 刚刚把 GLM 冷却 60 秒，知识分析仍会立刻向 GLM 发请求（再次撞 429/欠费），并各自走自己的降级。
4. **恢复不可验证**：没有 `now` 之外的入口能证明“冷却到期 → 重新选中 GLM → 真实发起请求”。

## 3. 事实：ModelManager 不感知冷却

`agent-core/model-manager.js:394` 起的 `createModelManager().complete()` 逐 provider 尝试，只跳过：

- `adapter.enabled === false`（`:466`）
- 能力不足（`:469`）
- 未配置 Key（`:473`）

**没有冷却检查**。因此 `MODEL_UNAVAILABLE` 的聚合只反映“刚发生过的失败”，不反映“已知需要等待”。

同时 `:479-509` 的失败分支只是记录 `attempts`，不写任何冷却；这意味着除 /chat 外的所有路径都**只失败不冷却**。

## 4. 事实：冷却写入缺少 Provider 白名单

`cooldowns.set(providerName, merged)`（`fallback.js:273`）接受任意字符串 key。当前 `providerName` 来自 `router.getPrimaryProvider()`，只可能是 `glm` / `zhihu`，因此现实风险低；但任务书安全项 5/6 要求“不允许任意 Provider 名称创建冷却状态”，需要显式白名单兜底。

## 5. 事实：成功路径不清理冷却

`coolingEntry()`（`fallback.js:159-167`）在**读取时**惰性删除已到期条目。成功调用后没有 `markSuccess`。

影响：到期后天然可恢复（读时就删），但“成功即清除”无法被观察到，也无法防御时钟回拨或异常 stale 条目。

## 6. 事实：取消在 /chat 中被记成 TIMEOUT

`fallback.js:225-234`：`signal.aborted` 时直接构造 `TIMEOUT` 错误（不是 `CANCELLED`）。它**不会**写冷却（`cooldownForError` 对 TIMEOUT 不冷却），满足“取消不冷却”的硬要求；但错误语义与 `model-manager` 的 `CANCELLED` 不一致，属可解释性问题。

本次按最小改动原则**不改**，只记录（改了会影响 /chat 的既有降级语义与前端文案）。

## 7. 事实：重复调用与重复降级

- `fallback.js`：单请求最多 2 次 Provider 调用（主 + 备），第 3 级为本地预设，无跨请求状态。
- `knowledge/engine.js`：`call()` 在 `RATE_LIMITED` 时最多等待+重试 1 次；`runJson()` 另有 1 次 JSON 重试（P1.7）。两者是有界叠加（≤2 次额外请求），不是无限重试。
- 取消：`attempt()` 与 manager 循环都检查 `signal.aborted`，取消后不会再发备用请求。
- **未发现**同一请求重复进入降级链的路径。

## 8. 其他事实

- `agent-core/summary/complete.js:30` 直接调 `provider.complete()`，绕过 manager，也绕过冷却。属既有设计（长文分块补齐），本次仅在报告中标注，不改。
- `agent-core/model-center.js:285/305/345` 是“测试连接/测试 Key”，不应被冷却阻断，保持不接入。
- `CHAT.maxProviderAttempts` 控制 /chat 级数，未改。

## 9. 最小修复方案（供实施）

1. 新增 `agent-core/provider-cooldown.js`：
   - `KNOWN_PROVIDER_IDS = ["glm","zhihu"]` 白名单；
   - `createCooldownRegistry({ now, defaults })` → `isCooling / get / record / markSuccess / clear / snapshot`；
   - 写入统一走 `cooldownForError` + `mergeCooldown`（不重复实现策略），非白名单 provider 直接忽略并返回原因；
   - 导出进程级 `sharedCooldownRegistry`。
2. `fallback.js`：默认使用可注入的 registry（生产传 `sharedCooldownRegistry`，测试保持实例级隔离），成功时 `markSuccess`。
3. `model-manager.js`：接受 `cooldown` 选项；`complete()` 在能力/配置检查后增加冷却检查，冷却中则记录 attempt 并跳过；失败时 `record`，成功时 `markSuccess`；全部跳过时聚合错误的 `lastCode/lastCategory` 反映冷却真实原因。
4. `createDefaultModelManager()` 与 `createDefaultGenerateReply()` 都接 `sharedCooldownRegistry`，实现 /chat 与知识分析等路径**共享同一冷却事实**。
5. 新增测试：
   - `test-provider-cooldown.js`：查询/隔离/短不覆盖长/到期恢复/未知 provider 忽略/上限钳制/成功清除；
   - `test-provider-recovery.js`：manager 级冷却跳过 → 到期重新选中 → 真实发起请求 → 成功写回；取消不冷却；AUTH 不写限流冷却；限流与额度分开；知识引擎在冷却期间不重复轰炸（调用次数断言）。

## 10. 明确不做

- 不改前端、Manifest、聊天数据结构；
- 不改模型顺序/默认模型/知乎定位/本地预设；
- 不改评分、证据、KB Schema、历史任务；
- 不引入新的等待或额外重试层；
- 不重建 0.40、不进 Stage 41、不做任何 Git 提交。