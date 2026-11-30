# STAGE40 · P1.11 实施报告：全局 Provider 冷却一致性与长文本调用链收敛

- 阶段：Stage 40 · P1.11
- 日期：2026-11-30
- 基线：`HEAD 2c6ed6b`、分支 `main`、审计前未提交改动 117 项（全部保留，未做任何 Git 写操作）
- 结论：**P1 核心 3 项 FAIL 已修复并验证（长文本共享冷却、到期半开恢复、取消语义）；22 项验收 20 PASS / 2 PARTIAL（真实 429、Service Worker 断连）；未进入 P1.12 / Stage 41。**

---

## 1. Provider 调用入口清单与覆盖结论

完整表格见 `docs/STAGE40_P1_11_PRE_AUDIT_REPORT.md` 第 1 节。摘要：

| 路径 | 经 Model Manager | 共享冷却（修复后） |
| --- | --- | --- |
| `/chat` 降级链（`fallback.js`） | 否（直连 provider，保留原有设计） | 是 |
| 知识分析（`knowledge/engine.js`） | 是 | 是 |
| 上下文滚动摘要（`context/context-summary.js`） | 是 | 是 |
| Agent 规划/收尾（`agent/completer.js`） | 是 | 是 |
| 阅读分析（`reading-engine.js`） | 是 | 是 |
| **长文本分块/综合（`summary/complete.js`）** | 否 → **仍直连，但接入共享冷却** | **是（本次修复）** |
| 模型连接测试（`model-center.js`） | 是 | 是（管理面，允许被冷却拦截） |

说明：长文本链路没有强行改造成 `ModelManager.complete()`，因为 `createSummaryCompleter` 的 provider 选择顺序、逐 provider 尝试、`fallback_level` 语义与 Manager 路由不是同一抽象；直接复用共享注册表即可满足“同一份冷却事实”，避免重写 Pipeline。

## 2. 修改文件

1. `agent-core/provider-cooldown.js`
   - 新增半开状态 `halfOpen` 与 `beginCall(providerId)` / `endCall(token,{success})` / `halfOpenState()`。
   - `beginCall` 语义：冷却中 → `{ok:false,reason:"cooling",entry}`；冷却到期首个请求 → `{ok:true,probe:true}`；其余并发 → `{ok:false,reason:"half_open_busy"}`；正常 → `{ok:true,probe:false}`；未知 Provider → 放行（`known:false`）。
   - `endCall`：成功结束半开并清除冷却；失败仅释放探测标记（冷却由 `record()` 写入）。
2. `agent-core/model-manager.js`
   - 冷却检查由 `get()` 改为 `beginCall()`；`ignoreCooldown` 仍可跳过（受控重试）。
   - 成功 `markSuccess` + `endCall(success)`；取消 `endCall(false)` 后抛 `CANCELLED`；失败 `record` + `endCall(false)`。
   - 被拦截时 attempts 记录冷却原因与 `remainingMs`。
3. `agent-core/fallback.js`
   - `attempt()` 接入 `beginCall()`；`cooling` 保持冷却原因，`half_open_busy` 记 `RATE_LIMITED` + `details.recovering=true`。
   - **取消语义**：`signal.aborted` 的 attempt 由 `TIMEOUT` 改为 `CANCELLED`。
   - `generateReply` 在 `signal.aborted || primary.error.code === CANCELLED` 时**跳过备用模型**，直接进入本地预设。
4. `agent-core/summary/complete.js`
   - 选项 `cooldown`（默认 `createCooldownRegistry()`），生产由 `server.js` 注入 `sharedCooldownRegistry`。
   - 每个 provider 调用前 `beginCall`；冷却中跳过；成功 `markSuccess + endCall(success)` 并返回 `finishReason`；失败 `record + endCall(false)`；`TIMEOUT` 仍上抛；取消不写冷却、不再尝试下一个 provider。
5. `agent-core/server.js`
   - `createSummaryCompleter({ cooldown: sharedCooldownRegistry, logger })`，并 import 共享注册表。
6. 测试：新增 3 个文件、更新 1 个旧断言（见 §5）。

## 3. 长文本调用链结果

- 分块算法、顺序、重叠、prompt、`maxTokens`、`chunkRetries`、部分成功与本地整合**均未改动**（`summary/pipeline.js` 无 diff）。
- 冷却期：`summary/complete.js` 不再请求 GLM，改用知乎；两者都不可用时抛错，由 pipeline 走原有“分块失败/部分成功/本地整合”，不会把本地预设伪装成完整文章摘要（`localAggregate` 仍标 `provider="local"`）。
- 分块失败：失败块记 `null`，成功块保留，最终 `coverage_status: partial` + warning。
- 取消：块间检查 `signal.aborted` 立即抛；completer 层也不再在取消后尝试下一个 provider。
- 取消不写冷却（`cooldownForError` 对 `CANCELLED/TIMEOUT` 返回 `cool:false`）。

## 4. 并发恢复结果（Mock 并发，非真实 429）

`test-cooldown-concurrency.js` 8/8：

| 场景 | 观测 |
| --- | --- |
| 冷却中 20 并发 | 上游调用 **0** 次，全部拒绝 |
| 到期瞬间 20 并发 | 上游调用 **恰好 1** 次，1 个成功、19 个 `half_open_busy` |
| 探测成功后 20 并发 | 全部放行（累计 21 次） |
| 探测失败 | 重新写入冷却，后续 10 并发 **0** 次上游调用 |
| 多 Provider | `glm` 冷却不影响 `zhihu`；他方成功不清除 `glm` 冷却 |
| 取消/超时结束探测 | 不残留 `probeActive`，后续可正常调用（无永久锁） |
| 长冷却 | 60s 额度冷却不被 3s 限流冷却覆盖 |

设计说明：单机 Node 进程，用“单 Provider 半开 + 单探测”而非分布式锁；不串行化普通请求；探测失败自动回到冷却；状态仅进程内存（重启清空，与 P1.10 一致，按任务书不默认修复）。

## 5. 取消语义结果

`test-chat-cancel-semantics.js` 5/5：

| 用例 | 结果 |
| --- | --- |
| 调用前已取消 | 0 次 provider 调用；`CANCELLED`；本地预设；不写冷却 |
| 主 Provider 请求中取消 | 不调用备用模型；不计普通失败；不写冷却 |
| 请求超时 | 仍为 `TIMEOUT`，允许走原有备用链，不写冷却 |
| 信号透传 | Provider 收到的 `signal.aborted === true` |
| 并发隔离 | 一个取消不影响另一个正常请求 |

客户端断开（页面关闭/网络中断）无法与用户主动取消可靠区分，如实记 **NOT TESTED**，未伪造 `CLIENT_DISCONNECTED`。

## 6. 测试结果

- 新增：`test-summary-cooldown.js` **6/6**、`test-cooldown-concurrency.js` **8/8**、`test-chat-cancel-semantics.js` **5/5**（均已注册进 `agent-core/package.json`）。
- 相关套件 **108/108**（provider-cooldown / provider-recovery / fallback-consistency / fallback-cooldown / rate-wait / retry-policy / model-retry / knowledge-diagnostics / summary / 三个新套件）。
- **全量后端 1243/1243 PASS**（1025 主 + 7 knowledge + 4 knowledge-server + 182 KB + 25 learning/agent），日志 `tests/backend-p111.log`，EXIT=0。
- 浏览器：`stage37` **8/8**、`stage35` **8/8**、`stage38` **3/3**（`tests/browser/result-*-p111.log`）；`stage38-lifecycle` 对真实服务 **PASS**（真实任务 planning→waiting_tool，刷新未取消）。

旧断言更新（保留原始行为证据）：`test-fallback-cooldown.js`「取消不冷却」原断言 `first.provider === "zhihu"`（P1.10 及以前行为：取消后仍请求备用）。P1.11 契约明确要求“取消后不再发起新的 Provider 请求”，故改为 `preset` + `calls.zhihu === 0`，并在测试内注释说明原行为，未删除用例。

## 7. 真实模型测试

`agent-core/scripts/p1-7-c-p16-provider-probe.mjs`（单次，不记录 Key/请求头/正文）：

- 直连：`provider=glm`、`finishReason="stop"`、`finishReasonAvailable=true`、`latencyMs=515`、`textLength=2`。
- 知识分析：`finish_reason="stop"`、`available=true`、`retry_count=1`、`retry_reason="json_format"`、`attempts=2`、`invalid_response_kind=null`、`viewpoints=0`、`degraded=false`、`partial=false`。
- 说明：真实调用出现了一次 JSON 格式失败并**只重试一次**后成功，符合 P1.5 的有限重试设计；未制造 429、未消耗额外额度。

## 8. 工作区与历史数据完整性

| 项目 | 结果 |
| --- | --- |
| 分支 / HEAD | `main` / `2c6ed6b3dfd82d3e22848511f81ad315078323e4`（未变） |
| 未提交改动 | 117 → **123** 项（新增 3 测试 + 2 报告 + 代码改动，全部保留） |
| 历史研究任务 | **68** 个，聚合哈希 `ecc41916e59cddcd5def3bced89a7d02`（与 P1.10 一致），最新 mtime `2026-11-28T13:57:05` |
| 知识库 | SHA `a62038dea2f42fb95c1d7445512e98cb`、`version 1`、11 资产、2 关系（未变） |
| Git 写操作 | 无 `add/commit/push/reset/clean/checkout/stash` |
| 发布包 / Stage 41 | 未重建 0.40、未进入 Stage 41 |

## 9. 22 项验收

| # | 验收项 | 结论 |
| --- | --- | --- |
| 1 | 所有模型调用入口已审计 | PASS |
| 2 | 直接绕过 Model Manager 的路径已识别 | PASS |
| 3 | 长文本分块纳入共享冷却（或说明原因） | PASS（保留直连但接共享注册表，原因见 §1） |
| 4 | 已冷却 Provider 不会被无条件调用 | PASS |
| 5 | 已成功分块不会被重复总结 | PASS（pipeline 未改，块级成功即缓存于本次结果） |
| 6 | 分块失败不会静默丢弃 | PASS |
| 7 | 冷却到期恢复行为已验证 | PASS |
| 8 | 并发恢复不造成无界请求 | PASS（单探测） |
| 9 | 不同 Provider 互相隔离 | PASS |
| 10 | 成功恢复不覆盖新的冷却 | PASS |
| 11 | `/chat` 取消语义已审计并按能力修复 | PASS（取消=`CANCELLED`；断连 NOT TESTED） |
| 12 | 取消不误触发模型降级 | PASS（取消直接本地预设，不请求备用） |
| 13 | 取消不记录 Provider 冷却 | PASS |
| 14 | 等待与重试不会无限执行 | PASS（各层有界，最多 1 次受控重试） |
| 15 | Token 预算不重复扣减 | PASS（`maxTokens` 语义未改） |
| 16 | GLM-4-Flash 仍为默认主模型 | PASS |
| 17 | 知乎直答仍为独立辅助服务 | PASS |
| 18 | 本地预设仍有效 | PASS |
| 19 | 原有功能无回归 | PASS（全后端 1243、浏览器 8/8·8/8·3/3、lifecycle） |
| 20 | 工作区已有改动完整保留 | PASS |
| 21 | 历史任务与 KB 未被修改 | PASS |
| 22 | 文档与真实实现一致 | PASS |

## 10. NOT TESTED / PARTIAL

- 真实 429 / 真实欠费下的冷却与恢复：**NOT TESTED**（未人为制造，不耗额度）。
- 浏览器/Service Worker 断连与主动取消的区分：**NOT TESTED**（当前协议无可靠标识，未伪造状态）。
- 冷却状态跨进程/重启保持：**PARTIAL**（按任务书不默认修复；进程内存，重启清空）。
- 真实并发（多 HTTP 请求同时到达 3210）下的半开行为：**PARTIAL**（单测用并发 Promise 验证同一注册表，未做真实 HTTP 压测）。

## 11. 遗留问题

1. `/chat` 取消时若前端只断开连接（不发取消请求），后端仍会记录一次 `CANCELLED`（由 abort 触发），但无法区分“主动取消/断连”。
2. `summary/complete.js` 仍直连 provider（保序与 `fallback_level` 语义），若未来新增 Provider 需同步维护 `order`。
3. 半开探测无超时熔断：探测请求自身依赖 provider 超时；若 provider 超时配置很长，半开窗口会持续较久（期间其他请求走备用，不会阻塞）。
4. 真实限流恢复、真实并发压测、跨进程冷却仍为已知缺口。

## 12. 是否建议进入 P1.12

建议：**先由用户审阅本报告与 22 项验收**。若要求继续加固，P1.12 的合理范围是：真实 429 可控注入（测试账号/本地假上游）、真实 HTTP 并发压测、断连与取消的协议级区分；不建议在本批继续扩大改动面。

## 13. 回滚方式

```bash
# 仅回滚本阶段改动（不使用 reset/clean）
git checkout -- agent-core/provider-cooldown.js agent-core/model-manager.js agent-core/fallback.js agent-core/summary/complete.js agent-core/server.js
rm -f agent-core/test/test-summary-cooldown.js agent-core/test/test-cooldown-concurrency.js agent-core/test/test-chat-cancel-semantics.js
# package.json 中的三处注册与 test-fallback-cooldown.js 的注释改动需手工还原
```

（本次未执行任何回滚命令。）