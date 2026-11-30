# Stage 40 · P1.12 实施报告：半开探测生命周期与端到端并发可靠性验证

- 阶段：Stage 40 — P1.12
- 日期：2026-11-30
- 基线：`main` / HEAD `2c6ed6b` / 批量开始前未提交 **124** 项（全部保留）
- 结束状态：未提交 **130** 项，**未做任何 Git 写操作**（未 add/commit/push/stash/reset/clean/checkout/restore）
- 配套审计：`docs/STAGE40_P1_12_PRE_AUDIT_REPORT.md`

---

## 1. 审计结论摘要

- 状态机语义成立：到期后只放行一个探测、失败重新冷却、取消不冷却、GLM/知乎隔离、长短冷却合并。
- P1.11 版本的许可**所有权边界**有 4 个可复现缺陷（跨请求误释放、重复释放、成功清除过宽、返回值可篡改内部状态），另有 1 个由修复引入的回归（`ignoreCooldown` 成功无法清理冷却）。
- 三层调用点（`fallback.js`、`model-manager.js`、`summary/complete.js`）均成对 begin/end，无 `finally` 遗漏；**不存在双重许可**（summary 直连 Provider，不经过 Manager）。

## 2. 修改文件与逻辑

只改 `agent-core/provider-cooldown.js` 与 `agent-core/model-manager.js`（1 行 gate 调用），未改 Fallback/Summary/Knowledge 架构。

**`provider-cooldown.js`**

| 改动 | 说明 |
| --- | --- |
| token 增加 `probe/permitId/startedSeq/ended` | 许可可识别归属与生命周期 |
| `endCall` 只允许 `token.probe` 操作 `halfOpen` | 普通请求不再释放他人探测许可 |
| `token.ended` 前置检查 | 重复 `endCall` 返回 `false` 且无副作用 |
| 单调 `eventSeq`：`record()` 写 `recordSeq`，`beginCall` 记 `startedSeq` | 成功只清理“调用开始前”的冷却，探测期间新写入的冷却保留 |
| `get()` / `beginCall.entry` 返回副本；`record()` 结果 `Object.freeze` | 调用方不能篡改内部状态 |
| `beginCall(id, { bypass: true })` | 受控重试（已等待 Retry-After）不占探测许可，但保留清理锚点 |

**`model-manager.js`**

```js
const gate = cooldownRegistry.beginCall(adapter.id, { bypass: Boolean(ignoreCooldown) });
```

（原 `ignoreCooldown ? 假 token : beginCall()` 会让成功路径失去“清理调用前冷却”的能力。）

## 3. 许可生命周期（修复后）

```
CLOSED ──record(error)──▶ OPEN ──untilMs<=now──▶ HALF_OPEN(probeActive=false)
                                                   │ beginCall(probe)
                                                   ▼
                                          HALF_OPEN(probeActive=true)
   ┌──────────────┬──────────────┬────────────────┼───────────────┐
成功 endCall(true) 失败 endCall(false)+record   取消 endCall(false) 超时 endCall(false)
   │              │              │                │
   ▼              ▼              ▼                ▼
CLOSED        重新 OPEN       HALF_OPEN(空闲)   HALF_OPEN(空闲)
（清调用前冷却）                （下一个请求可再探测）
```

- 普通请求（`probe:false`）成功：只清理 `recordSeq <= startedSeq` 的冷却，**不触碰 HALF_OPEN**。
- `bypass` 许可：不占 `probeActive`，成功同样只清“调用前”的冷却。
- **探测许可泄漏路径检查：0 处**（三层成功/失败/取消/超时/提前退出全部走 `endCall`；知识分析的 JSON 失败发生在 Manager 已释放许可之后）。

## 4. 新增测试

| 文件 | 用例 | 结果 | 类型 |
| --- | --- | --- | --- |
| `test/test-half-open-lifecycle.js` | L1–L10：成功/失败/超时/取消/未分类异常/提前退出/重复释放/无许可不释放/普通成功不结束他人探测/迟到成功不清新冷却 | **10/10** | 单元（Mock） |
| `test/test-half-open-races.js` | R-A–R-H：20 并发单探测、失败后 20 并发、成功恢复、取消释放、双 Provider、长短冷却、探测期间新冷却、冷却中重复 beginCall | **8/8** | 单元（Mock，标 **MOCK PASS**） |
| `test/test-cooldown-registry-isolation.js` | I-1–I-10：白名单、隔离、钳制、到期清理、`get()` 不可变、冻结、`snapshot()` 安全与不可变、类别/时长、`clear` 契约、非冷却错误不建状态 | **10/10** | 单元 |
| `test/test-provider-permit-release.js` | P-1–P-10：Manager / `/chat` / 长文总结三层在成功、异常、取消下释放许可；调用前取消不占许可；期间新冷却不被成功清除 | **10/10** | 集成（真实 Manager/Fallback/Summary + 假 Provider） |
| `test/test-service-concurrency.js` | H-1–H-3：真实 `createApp()` + `listen(0)` 下的 20 并发 HTTP `/chat`：冷却期 0 上游、到期仅 1 探测、探测失败后重新冷却 | **3/3** | 本地 HTTP 集成 |

全部注册进 `agent-core/package.json` 的 test 串（紧跟 `test/test-chat-cancel-semantics.js`）。

## 5. 回归结果

| 范围 | 结果 |
| --- | --- |
| P1.9–P1.12 相关套件（含 provider-cooldown/recovery/fallback-consistency/fallback-cooldown/rate-wait/retry-after/summary-cooldown/cooldown-concurrency/chat-cancel-semantics） | **127/127 PASS** |
| 全量后端 `npm test`（`tests/backend-p112.log`） | **1284/1284 PASS**（1066 主 + 7 knowledge + 4 knowledge-server + 182 KB + 25 learning/agent） |
| `tests/browser/stage35.js` | **8/8 PASS** |
| `tests/browser/stage37.js` | **8/8 PASS** |
| `tests/browser/stage38.js` | **3/3 PASS** |
| `tests/browser/stage38-lifecycle.js`（真实服务） | **PASS**（planning → waiting_tool，刷新未取消） |

未删除任何原有断言。唯一契约相关改动：`test/test-fallback-cooldown.js` 的“取消不冷却”在 P1.11 已按新契约更新（`first.provider === "preset"` 且 `calls.zhihu === 0`，注释保留 P1.10 证据），本批未再改测试期望。

## 6. 取消与超时

- 调用前取消：`attempt()` 直接返回 `CANCELLED`，不 `beginCall`、不请求 Provider（P-6/H 验证 `calls === 0`）。
- 调用中取消：`endCall(false)` 释放探测许可、不写冷却；`generateReply` 跳过备用模型直接本地预设。
- 超时：`TIMEOUT` 不写冷却，许可释放（L3）。
- 取消与超时不会启动新的分块/备用请求。
- 前端断连与用户主动取消**仍无法可靠区分** → **NOT TESTED**（延续 P1.11 结论）。

## 7. 本地 HTTP 集成测试

| 用例 | 结果 | 说明 |
| --- | --- | --- |
| H-1 冷却中 20 并发 `/chat` | PASS | 200，全部 `provider=preset`，上游调用 0 |
| H-2 到期瞬间 20 并发 | PASS | 恰好 1 个 `provider=glm`，其余预设；`halfOpenState=null` |
| H-3 探测失败后 20 并发 | PASS | 首个探测 1 次调用后重新冷却，后续 0 次上游 |

这些是**本地 HTTP 集成测试**，使用受控假 Provider，**不是**真实 GLM 429。

## 8. 浏览器与 Service Worker

- 浏览器扩展套件（stage35/37/38/lifecycle）：PASS（见 §5）。
- Service Worker 断连、页面关闭、后台取消：当前环境无法稳定复现 → **NOT TESTED**，未冒充。

## 9. 真实模型测试

`agent-core/scripts/p1-7-c-p16-provider-probe.mjs`（一次廉价请求）：

- 直连：`finishReason="stop"`、`finishReasonAvailable=true`、1831ms；
- 知识分析：`finish_reason="stop"`、`available=true`、`retry_count=0`、`attempts=1`、`viewpoints=1`；
- 未记录 Key/请求头/正文。

真实限流（429/1302）、真实欠费（1113）、真实半开恢复：**NOT TESTED**（不人为制造）。

## 10. 工作区与历史数据完整性

| 检查项 | 结果 |
| --- | --- |
| 分支 / HEAD | `main` / `2c6ed6b`（未变） |
| 未提交改动 | 124 → 130（新增 5 个测试文件 + 2 份 P1.12 文档；`package.json` 已在 124 中） |
| `agent-core/.data/research-tasks` | 68 个文件，聚合 `ecc41916e59cddcd5def3bced89a7d02`（与 P0-1/2/3 基线一致） |
| KB `state.json` | `a62038dea2f42fb95c1d7445512e98cb`，`version 1`、11 资产、2 关系（未变） |
| 历史报告 / Stage 35 数据 | 未修改 |
| Git 写操作 | 0（无 add/commit/push/stash/reset/clean/checkout/restore） |
| 0.40 发布包 | 未重建；Stage 41 未进入 |

## 11. 22 项验收

| # | 项目 | 状态 |
| --- | --- | --- |
| 1 | 半开状态机已完整审计 | PASS |
| 2 | 每个许可都有明确释放路径 | PASS |
| 3 | 未获许可请求不会错误释放他人许可 | PASS（L8/L9/R-C 修复验证） |
| 4 | 重复释放安全 | PASS（L7） |
| 5 | 取消释放许可 | PASS（L4/P-3/P-9/R-D） |
| 6 | 超时释放许可 | PASS（L3） |
| 7 | Provider 异常释放许可 | PASS（L5/P-2/P-8） |
| 8 | 探测成功恢复正常 | PASS（L1/R-C/H-2） |
| 9 | 探测失败重新冷却 | PASS（L2/R-B/P-8/H-3） |
| 10 | 探测取消不误判成功 | PASS（R-D） |
| 11 | 不同 Provider 完全隔离 | PASS（I-2/R-E） |
| 12 | 到期不产生无界并发 | PASS（R-A/H-2，**MOCK PASS**） |
| 13 | 不存在双重许可 | PASS（审计 + 调用点核对） |
| 14 | snapshot 不可修改内部状态 | PASS（I-5/I-6/I-7） |
| 15 | 长文本总结继续遵守共享冷却 | PASS（test-summary-cooldown S2/S3） |
| 16 | 普通聊天与知识分析无回归 | PASS（127/127、1284/1284） |
| 17 | Agent 任务不会因许可泄漏永久卡住 | PASS（lifecycle + permit-release；真实长任务 NOT TESTED） |
| 18 | 本地 HTTP 集成结果明确 | PASS（H-1–H-3） |
| 19 | 真实与 Mock 严格区分 | PASS（MOCK PASS 标注；真实限流 NOT TESTED） |
| 20 | 工作区已有改动完整保留 | PASS（124 → 130，仅新增文件；无删除/回滚） |
| 21 | 历史研究任务与 KB 未修改 | PASS（哈希/mtime 证据） |
| 22 | 文档与实现一致 | PASS（本报告与代码同步） |

## 12. 遗留问题

1. 真实 429/欠费条件下的半开恢复仍 **NOT TESTED**（不人为制造额度消耗）。
2. Service Worker 断连、页面关闭路径 **NOT TESTED**。
3. 冷却与半开状态是**进程内存**，多进程/重启不共享（架构既定）。
4. 前端断连与用户主动取消仍不可区分（记录为 NOT TESTED，不伪造）。
5. `bypass` 许可只在“已等待 Retry-After”的路径使用；未来若扩大使用需复核探测语义。

## 13. 结论与建议

- 半开探测机制在真实业务调用生命周期中可用：许可有明确所有权、可重复安全释放、取消/超时/异常都能恢复、到期不会产生无界并发。
- P1.12 目标达成，建议 **不进入 P1.13**，先由用户审阅本报告与两份审计/实施文档；0.40 发布包保持未重建，Stage 41 未进入。

**回滚方式**：仅回退 `agent-core/provider-cooldown.js` 的 5 处改动与 `agent-core/model-manager.js` 的 1 行 gate 调用即可；新增测试与文档可保留（不影响运行时）。