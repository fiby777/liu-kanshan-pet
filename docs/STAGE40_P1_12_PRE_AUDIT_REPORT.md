# Stage 40 · P1.12 预审计报告：半开探测生命周期与并发可靠性

- 阶段：Stage 40 — P1.12
- 日期：2026-11-30
- 基线：分支 `main`，HEAD `2c6ed6b`，批量开始前未提交改动 **124** 项（全部保留，未做任何 Git 写操作）
- 范围：`agent-core/provider-cooldown.js`、`model-manager.js`、`fallback.js`、`summary/complete.js`、`knowledge/engine.js`、`server.js` 及全部 `beginCall()` / `endCall()` 调用点
- 方法：只读审计 → 以 Mock/本地 HTTP 复现 → 仅修可复现缺陷 → 回归

> 本报告只记录审计事实与修复点；测试结果与验收见 `STAGE40_P1_12_IMPLEMENTATION_REPORT.md`。

---

## 1. 现有状态机的真实表示

代码里没有显式枚举 `CLOSED/OPEN/HALF_OPEN`，而是两组结构：

| 逻辑状态 | 代码表示 | 判定 |
| --- | --- | --- |
| CLOSED | `entries` 无该 Provider，`halfOpen` 无该 Provider | `isCooling=false`、`halfOpenState=null` |
| OPEN | `entries.get(id).untilMs > now()` | `beginCall` 返回 `{ok:false, reason:"cooling", entry}` |
| OPEN→到期 | `beginCall` 读到 `untilMs <= now()` 时删除条目并写入 `halfOpen.set(id,{probeActive:false})` | 下一次 `beginCall` 会认领探测 |
| HALF_OPEN（空闲） | `halfOpen.get(id).probeActive === false` | `beginCall` 置 `probeActive=true`，返回 `probe:true` |
| HALF_OPEN（探测中） | `halfOpen.get(id).probeActive === true` | 其余请求得到 `{ok:false, reason:"half_open_busy"}` |
| 恢复 CLOSED | `endCall(token,{success:true})` 且 `token.probe` | 删除 `halfOpen` 条目 + 清除调用开始前的冷却 |
| 重新 OPEN | `endCall(token,{success:false})` + `record(error)` | `halfOpen` 保留但 `probeActive=false`，下一次请求重新探测 |

关键事实：**HALF_OPEN 只在“冷却到期后的第一次 beginCall”时创建**，因此“到期瞬间 20 并发”天然只有一个请求能拿到 `probe:true`，其余要么 `half_open_busy`，要么（知识分析路径已等待后）走 `bypass`。

---

## 2. 调用点全表

| 文件 | 位置 | 角色 | 是否在 `finally` 外成对 |
| --- | --- | --- | --- |
| `fallback.js` | `attempt()`：`beginCall` → try/成功 `endCall(success)` → catch `endCall(false)` + `record` | /chat 主/备 Provider | 是 |
| `model-manager.js` | 每次候选：`beginCall(id,{bypass})` → 成功 `endCall(success)` → 取消/CANCELLED `endCall(false)` 后抛 → 其它 `record` + `endCall(false)` | 所有经 Manager 的调用 | 是 |
| `summary/complete.js` | 每个 Provider：`beginCall` → `!ok` 时 `continue`（发生在 `begin` 之后前无泄漏）→ 成功 `endCall(success)` → 取消 `endCall(false)` 后抛 → 其它 `record` + `endCall(false)` | 长文分块 | 是 |

知识分析（`knowledge/engine.js`）不直接调用 `beginCall`，它经 `modelManager.complete()`；限流等待后重试用 `ignoreCooldown:true`（现为 `bypass` 许可）。

**结论：不存在“先 begin 再 continue”的泄漏点；也没有 `finally` 遗漏。**

---

## 3. 生命周期逐项追踪

| 场景 | 修复前行为 | 判定 |
| --- | --- | --- |
| Provider 正常返回 | 成功 `endCall(success)`；但**普通请求（非探测）也会清 `halfOpen`** | FAIL（跨请求误释放） |
| Provider 抛异常 | `endCall(false)` + `record` | PASS |
| 用户取消 | `endCall(false)`，不 `record` | PASS |
| 请求超时 | 归为 `TIMEOUT`，不 `record`（不写冷却） | PASS |
| JSON 解析失败 | 在 `engine` 层发生，Manager 已返回成功并 `endCall(success)` | PASS（许可已释放，随后由引擎判 INVALID_RESPONSE） |
| Provider 返回空内容 | `normalizeProviderResult` 抛 `INVALID_RESPONSE` → `endCall(false)` | PASS |
| 提前退出（调用方 return） | 无 early-return 绕过 `endCall` | PASS |
| 重复 `endCall` | `token.ended` 之前**未检查** | FAIL（重复调用会二次操作 halfOpen） |
| 未获许可的请求释放他人许可 | 普通 token 成功即 `halfOpen.delete` | FAIL（严重） |
| 探测期间写入新冷却后探测“成功” | 成功无条件 `entries.delete` | FAIL（清掉他人更长冷却） |

---

## 4. 双重许可分析

- `summary/complete.js` 直接调用 `providers[name].complete()`，**不经过 ModelManager**，因此不存在“summary 一次 + Manager 一次”的嵌套许可。
- `ModelManager.complete()` 内部对每个候选只 `beginCall` 一次；`ignoreCooldown` 传入 `bypass` 许可，不占用 `probeActive`。
- 结论：**不存在双重许可**；唯一“同一请求两次拿许可”的风险点是调用方在 Manager 外层再包一层 `beginCall`，仓库内无此用法（grep 已核对）。
- `bypass` 仍保留 `startedSeq`，使“等待后受控重试成功”可以清理调用前的冷却，同时不参与半开竞争。

---

## 5. 竞态与并发

| 场景 | 修复前 | 修复后 |
| --- | --- | --- |
| 到期瞬间 20 并发 | 1 探测 + 19 `half_open_busy`（结构上正确） | 保持，并新增 R-A/H-2 验证 |
| 探测失败后 20 并发 | `record` 后短冷却，理论不再触达 | 保持，R-B/H-3 验证 |
| 探测成功 | `halfOpen` 删除，但普通请求可能提前删除他人探测许可 | 修复为仅 probe token 可操作 HALF_OPEN |
| 探测取消 | 释放 `probeActive`，不写冷却 | 保持，R-D/P-3/P-9 验证 |
| 双 Provider | 各自独立 Map 键 | 保持，R-E/I-2 验证 |
| 长短冷却竞争 | `mergeCooldown` 保留更晚到期 | 保持，R-F 验证 |

---

## 6. 取消与超时责任层

| 责任 | 归属 |
| --- | --- |
| 创建 `AbortController` | 路由/调用方（`server.js` 的 `/chat`、研究执行器、前端请求） |
| 合并超时与外部取消 | `providers/openai-compatible.js#requestSignal`、`glm.js` 的请求封装 |
| 判定 `CANCELLED` | Manager（`signal.aborted` 或 `error.code===CANCELLED`）、Fallback（`attempt` 入口 + `generateReply` 的 `cancelled`） |
| 判定 `TIMEOUT` | Manager/Provider 的错误归一（`TIMEOUT` 不写冷却） |
| 释放探测许可 | 三层各自的 `endCall`（成功/失败/取消三条路径） |
| 写冷却 | 仅失败路径 `record`（取消/超时/4xx 参数错误不冷却） |

多层没有对同一失败重复写冷却：`fallback` 写一次、`manager` 写一次，但二者不在同一请求链上同时发生（/chat 走 fallback，知识分析与总结走 manager/summary）。

---

## 7. Registry 与快照安全

- 白名单：`KNOWN_PROVIDER_IDS = ["glm","zhihu"]`，未知 Provider 的 `record` 返回 `ignored:"unknown_provider"`，`beginCall` 放行但 `known:false`，`endCall` 返回 false，不建任何状态。
- `snapshot()` 返回 `{at, entries:[{provider, reason, source, durationMs, remainingMs}]}`，不含 untilMs、请求头、正文、Key。
- 修复后 `get()` 与 `beginCall` 的 `entry` 都是副本；`record()` 写入的对象被 `Object.freeze`。
- `clear(providerId)` 只按 Provider 清理；无参数 `clear()` 返回 false（不是“清空全部”接口，测试已固化该契约）。

---

## 8. 发现并可复现的缺陷（已修，最小范围）

1. **跨请求误释放**：`endCall` 对所有 `known` token 都清 `halfOpen` → 普通请求成功会释放他人探测许可。修复：`halfOpen` 只由 `token.probe===true` 操作；token 增加 `probe/permitId/startedSeq/ended`。
2. **重复释放**：同一 token 二次 `endCall` 会再次操作。修复：`token.ended` 前置检查，重复调用返回 `false` 且无副作用。
3. **成功清除过宽**：探测“成功”会删掉探测期间其他请求刚写入的更长冷却。修复：单调 `eventSeq`，`record()` 写 `recordSeq`，`beginCall` 记 `startedSeq`，`endCall(success)` 仅当 `entry.recordSeq <= token.startedSeq` 才删除。
4. **返回值可篡改内部状态**：`get()`/`beginCall.entry` 直接暴露内部对象。修复：返回副本 + 写入冻结。
5. **受控重试成功后无法清理冷却（回归）**：移除 `markSuccess` 后 `ignoreCooldown` 路径没有可清理的 token。修复：`beginCall(id,{bypass:true})` 生成不占探测但带 `startedSeq` 的许可。

未修改：冷却时长策略、`cooldownForError`/`mergeCooldown`、Provider 白名单语义、ModelManager 候选顺序、Summary 分块算法、Knowledge Engine 重试策略。

---

## 9. 结论

- 状态机语义本身成立（到期单探测、失败重冷却、Provider 隔离、长短冷却合并），但**许可所有权边界**在 P1.11 版本中没有被 token 约束，存在跨请求误释放与成功清除过宽的缺陷；已在 `provider-cooldown.js` 内以最小改动修复，未触碰上层架构。
- 三层调用点均成对，无 `finally` 遗漏；不存在双重许可。
- 取消/超时/异常都能释放许可；取消与超时均不写冷却。
- Registry 白名单、隔离、钳制、快照安全可用；快照与 get 的不可变性在修复后成立。

**审计判定：PARTIAL → 修复后 PASS（待实现报告的测试证据）**