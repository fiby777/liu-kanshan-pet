# Stage 40 最终验收审计（Final Acceptance Audit）

- 项目：`liu-kanshan-pet/`，后端 `liu-kanshan-pet/agent-core/`
- 审计日期：2026-11-30
- 审计性质：只读验收为主，仅允许“明确、可复现且影响验收”的最小修复
- Git 基线：分支 `main`，HEAD `2c6ed6b3dfd82d3e22848511f81ad315078323e4`
- 工作区：审计开始时未提交 **132** 项（已修改 65 / 未跟踪 67），四份文档与测试日志落盘后为 **137** 项；全部保留，未执行任何 Git 写操作

## 1. 审计范围与方法

1. 重新检查工作区、服务、Node 版本、目录结构，不使用上一轮报告数值作为事实。
2. 逐模块阅读 Stage 40 相关代码：`provider-cooldown.js`、`model-manager.js`、`fallback.js`、`rate-limit-recovery.js`、`summary/complete.js`、`knowledge/engine.js`、`server.js`、`agent/completer.js`、`reading-engine.js`、`context/context-summary.js`、`model-center.js`。
3. grep 全部模型调用入口（`complete(` / `chat(` / `fetch(`），区分业务路径、测试连接与独立服务。
4. 复跑关键测试与全量后端、浏览器回归、真实 GLM 探针。
5. 复核历史数据（68 个研究任务、KB `state.json`）的数量、聚合哈希、Schema、资产与关系。

审计证据（原始日志）：

| 证据 | 路径 |
| --- | --- |
| 全量后端（修复前） | `tests/backend-stage40-final.log`（1284 PASS） |
| 全量后端（修复后） | `tests/backend-stage40-final2.log`（1289 PASS） |
| 浏览器回归 | `tests/browser/result-stage35-final.log`、`result-stage37-final.log`、`result-stage38-final.log` |
| 生命周期 | `tests/browser/result-stage38-lifecycle-final.log` |
| 真实 GLM | `tests/stage40-final-provider.json` |
| 历史任务哈希 | 本报告第 6 节命令与输出 |

## 2. Stage 40 架构（当前真实状态）

```
Chrome/Edge MV3 扩展（原生 HTML/CSS/JS）
        │  chrome.runtime → background 转发
        ▼
Agent Core（Express, ESM, 127.0.0.1:3210）
        │
        ├── /chat ─────────► fallback.generateReply ──┬─► Provider 冷却注册表（共享）
        │                                              └─► 本地预设（最终降级）
        ├── /learn 路由主模型 ─► modelManager.chat ────► 冷却注册表（P1.12 收尾接入）
        ├── /summary 分块 ────► summary/complete（直连 Provider）─► 冷却注册表
        ├── /knowledge ───────► knowledge/engine ──► modelManager.complete ─► 冷却注册表
        ├── /agent ───────────► agent/completer ──► modelManager.complete ─► 冷却注册表
        ├── /reading ─────────► reading-engine ───► modelManager.complete ─► 冷却注册表
        └── 上下文滚动摘要 ───► context/context-summary ─► modelManager.complete ─► 冷却注册表
```

固定模型体系未改变：

- 主模型：**GLM-4-Flash**（`glm`，唯一默认 Agent Runtime Provider）
- 辅助服务：**知乎直答**（独立，不作为普通模型 Provider 混入路由）
- 最终降级：**Agent Core 本地预设**（`fallback_level` 标记，不伪装成真实模型成功）

## 3. P0 / P1 成果与状态

| 批次 | 内容 | 状态 |
| --- | --- | --- |
| P0-1 | 引用校验统一（`evidence-verify.js`、canonical evidenceId、报告层闸门） | PASS |
| P0-2 | 质量算法 v2、质量卡与旧报告覆盖层 | PASS |
| P0-3 | 自适应来源路由（来源类型、偏好、预算、停止原因、统计） | PASS（真实跨来源端到端有限） |
| P0-4 | 关系溯源（method/status/confidenceScore/evidenceIds） | PASS |
| P0-5 | 知识库证据图谱（Schema v2、`/kb/evidence-graph`、惰性迁移 + `.bak`） | PASS（真实大图谱 NOT TESTED） |
| P1-1 | 来源质量七维评分与独立性判定 | PASS |
| P1-2 | 论点抽取/评价、claimId、逐字引用闸门、正文检索兜底 | PASS（跨语言改写仍 PARTIAL） |
| P1-3 | 报告 14 章、claim 追溯、质量 v3 与等级上限 | PASS（章节完整性按内容校验） |
| P1-4 | 自适应缺口/预算/停止条件/正向效果判定 | PASS |
| P1-5 | 图谱跨报告关联、freshness、关系筛选 | **PARTIAL**（真实样本仅 candidate，无共同证据；大图谱 NOT TESTED） |
| P1.5 | 来源获取修复（初始 Web 检索、首页识别、相关性五层闸门） | **PARTIAL**（真实站点差异大，部分站点 404/反爬） |
| P1.6 | 深链、locale 首页、最终 URL、来源身份双轨 | PASS（真实 Node.js 站点验证） |
| P1.7–P1.9 | finish_reason 透传、错误分类、Retry-After 冷却 | PASS |
| P1.10–P1.12 | 共享冷却、半开探测、许可生命周期 | PASS（真实 429 仍 NOT TESTED） |

P1.5 的 PARTIAL 是本阶段最重要的质量缺口：来源数量与观点数量可以增加，但“一手资料覆盖率”“引用可验证率”仍低（P1.7-A 基线：一手来源 24/414 = 5.8%，引用 verified 76/193 = 39.4%）。该缺口属于研究质量，不属于运行安全，详见第 7 节风险表。

## 4. P1.12 五项许可边界修复（已核实）

1. **跨请求误释放**：`endCall()` 只有 `token.probe === true` 才会改动 HALF_OPEN，普通请求无法释放他人的探测许可。
2. **重复释放**：token 带 `ended` 标记，第二次 `endCall()` 返回 false 且无副作用。
3. **成功清除过宽**：注册表引入单调 `eventSeq`，`record()` 写 `recordSeq`，`endCall(success)` 仅在 `recordSeq <= startedSeq` 时清除；探测“成功”不会清掉调用期间新写入的更长冷却。
4. **返回值可篡改**：`get()` 与 `beginCall().entry` 返回副本，`record()` 写入冻结对象，`snapshot()` 只输出副本与脱敏字段。
5. **`ignoreCooldown` 无法清除冷却**：`beginCall(id, { bypass: true })` 返回不占探测许可、但带 `startedSeq` 的 token，受控重试成功后可以清理“调用前”的冷却。

对应测试：`test-half-open-lifecycle.js` 10/10、`test-half-open-races.js` 8/8、`test-cooldown-registry-isolation.js` 10/10、`test-provider-permit-release.js` 10/10、`test-service-concurrency.js` 3/3。

## 5. 本轮新增发现与最小修复

### 5.1 发现：`modelManager.chat()` 未接入共享冷却（真实缺陷）

- `server.js:502`（`/chat` 多模型路由主模型）与 `server.js:1471`（`/learn` 路由主模型）调用 `modelManager.chat()`。
- 修复前 `chat()` 直接 `adapter.chat(params)`：**不查冷却、不申请半开许可、不 `record()`、不释放许可**，也不返回诊断明细。
- 默认 GLM-only 时 `server.js:480` 会提前返回 `null`，该路径不参与，因此不影响默认生产链路；但用户把非 GLM 模型设为路由主模型时会形成冷却绕过（属本任务书 C 类风险项）。

### 5.2 修复（最小范围，`agent-core/model-manager.js`）

- `chat()` 循环内改为 `cooldownRegistry.beginCall(adapter.id, { bypass: Boolean(params.ignoreCooldown) })`；不通过时记录 attempt 并跳过，不再触达上游。
- 成功：`endCall(gate, { success: true })`；取消/`CANCELLED`：`endCall(false)` 后原样抛出；其余失败：`record()` + `endCall(false)`。
- 失败汇总仍抛 `MODEL_UNAVAILABLE`，但补上 `codes/categories/lastCode/lastStatus/lastCategory/lastProvider` 与冻结的 `error.attempts`（与 `complete()` 一致），不改变返回成功契约。
- 说明：冷却白名单仍为 `glm` / `zhihu`（P1.10 设计），自定义 Provider 不进入冷却表，这是既有设计而非缺陷；本修复只让“白名单内 Provider 的 chat 路径”与 `complete()` 行为一致。

### 5.3 新增测试

`agent-core/test/test-chat-cooldown-path.js` **5/5 PASS**（已注册进 `package.json`）：

- CC-1 冷却中的路由主模型 → 0 次上游调用
- CC-2 主模型失败 → 写入冷却并释放许可
- CC-3 到期后 10 并发 → 仅 1 个探测，成功后恢复
- CC-4 主模型取消 → 释放许可、不写冷却
- CC-5 冷却期间返回 `attempts` 诊断明细

复跑全量后端：**1289/1289 PASS**（修复前 1284）。

## 6. 数据完整性（详见 `docs/STAGE40_FINAL_DATA_INTEGRITY_REPORT.md`）

| 项目 | 本轮实测 |
| --- | --- |
| 历史研究任务 | 68 个 |
| 任务聚合哈希（文件名 + 内容，前 32 位） | `ecc41916e59cddcd5def3bced89a7d02` |
| 最新任务文件 mtime | `2026-11-28T05:57:05.107Z` |
| KB 文件 SHA-256（前 16 位） | `a62038dea2f42fb9` |
| KB Schema | `version 1` |
| KB 资产 / 关系 | 11 / 2 |

与上轮审计一致，无程序自动改写、无回填、无迁移、无重复任务。

## 7. 风险登记

| 风险 | 等级 | 说明 | 处置 |
| --- | --- | --- | --- |
| 真实 429 / 欠费未验证 | 中 | 分类与冷却均由 Mock 与本地 HTTP 验证；真实账户未制造限流 | 带入 Stage 41，首次真实限流时观察 `failure_attempts` |
| 冷却为进程内存 | 中 | 重启后清空；多实例不共享 | 单机单进程部署下可接受；跨进程 NOT TESTED |
| 请求级等待上限 8s | 低 | 超过则跳过等待、按既有降级处理 | 已知限制 |
| P1.5 研究质量 PARTIAL | 中 | 一手来源占比低、引用可验证率低 | Stage 41 优先改进 |
| Service Worker 断连 | 低 | 无法与主动取消精确区分 | NOT TESTED，延续既有状态 |
| 单节点重试仍任务级 | 低 | DAG 节点级重试未实现 | 已知限制 |
| `agent/completer.js` 注入 Provider 路径 | 低 | 生产 manager 恒存在，仅测试/显式注入绕过冷却 | 标记 PARTIAL，不改架构 |

## 8. 安全审计

- API Key 只在后端：模型 Key 经 `credential-store.js`（DPAPI）落盘，`/models` 只回 `apiKeyConfigured` 布尔。
- 日志：grep 未发现打印 apiKey / authorization / cookie；`error.attempts` 只含 provider、错误码、HTTP 状态、类别、retryAfterMs。
- Shell：`child_process` 仅 `credential-store.js`（DPAPI）与 `zhihu/cli.js`（官方 CLI `execFile`），无任意用户输入拼接。
- 文件访问：无任意路径读取接口；备份/恢复走白名单。
- 网页内容：外部文本只作为 `sources`/`evidence` 数据处理，未作为指令执行；提示词中来源内容标注为不可信数据。
- 取消：`CANCELLED` 不重试、不发备用模型、不写冷却（`test-chat-cancel-semantics.js` 5/5、`test-provider-permit-release.js` 10/10）。
- 无限循环/无限重试：知识分析单次重试、限流至多一次受控等待、Provider 切换有界（attempts 上限由候选数决定）。
- 并发：`/chat` 20 并发、知识分析 10 并发均在本地 HTTP 测试中受半开许可约束。

## 9. 测试结论摘要

| 套件 | 结果 | 类型 |
| --- | --- | --- |
| 全量后端 | **1289/1289 PASS** | Unit + Integration + Mock |
| P1.9–P1.12 相关 | 127/127 + 5/5（新增） | Unit / Integration |
| 冷却并发 | `test-cooldown-concurrency` 8/8、`test-service-concurrency` 3/3 | Mock / 本地 HTTP |
| 许可生命周期 | 10/10 + 8/8 + 10/10 + 10/10 | Unit |
| 取消语义 | 5/5（chat）、10/10（三层释放） | Mock |
| Stage 35 / 37 / 38 / lifecycle | 见测试矩阵 | Regression |
| 真实 GLM（一次低成本） | 见第 10 节 | Real API |

## 10. 真实环境验证

- 真实 GLM 探针（一次，低成本）：`provider: glm`、`finishReason: "stop"`、`finishReasonAvailable: true`、HTTP 200；知识分析侧 `finish_reason: "stop"`、`retry_count: 0`、`attempts: 1`。详见 `tests/stage40-final-provider.json`。
- 真实知乎：本批次未发起（避免无谓认证与额度消耗）→ **NOT TESTED**。
- 真实 429 / 真实欠费：未制造 → **NOT TESTED**。
- 浏览器 Service Worker 断连：**NOT TESTED**。

## 11. 最终结论

**B. READY WITH CONDITIONS**

理由：

1. 无数据破坏：68 个历史任务与 KB 哈希、Schema、资产、关系均与本轮基线一致。
2. 核心调用链完整：GLM 主模型、知乎独立辅助、本地预设兜底未改变；所有业务路径（chat / learn / summary / knowledge / agent / reading / context-summary）都经过冷却注册表或 manager；本轮补齐了 `modelManager.chat()` 这一处真实缝隙。
3. 关键回归通过：全量后端 1289/1289、Stage 35/37/38/lifecycle 通过、冷却并发与许可生命周期通过。
4. 仍有非阻断性 NOT TESTED：真实 429/欠费恢复、SW 断连、跨进程冷却、大图谱、真实知乎。
5. 研究质量（P1.5）为 PARTIAL，属产品能力而非运行安全，可带入 Stage 41 作为首要改进项。

## 12. 未做与禁止事项确认

- 未开发 P1.13、未进入 Stage 41、未改模型架构、未更换 GLM-4-Flash、未删除知乎直答、未重建 Model Manager / Context Manager、未改 KB Schema、未回填历史任务、未重写历史测试报告、未重建 0.40 发布包。
- 未执行任何 Git 写操作（无 add / commit / push / reset / clean / stash / checkout / restore），未删除未跟踪文件。
- 唯一的代码改动是本报告第 5 节的最小修复与新增测试。