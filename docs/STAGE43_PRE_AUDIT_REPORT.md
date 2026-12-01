# 阶段四十三 · 项目审计报告（STAGE43_PRE_AUDIT_REPORT）

- 审计时间：2026-12-01
- 分支：`main`；HEAD：`0e8f8db520e6e85d17c6ff1ab586cda6f57eab2e`
- 工作区：已修改 46 项、未跟踪 10 项（审计开始时）；本阶段新增 UI 修复与文档，未做任何 Git 写操作
- 后端规模：`agent-core` 1284 项测试、25 个测试文件组；前端为 MV3 原生扩展
- 数据基线：历史研究任务 68 个（聚合 `ecc41916e59cddcd5def3bced89a7d02`）；知识库 `v1`、11 资产、2 关系（`a62038dea2f42fb95c1d7445512e98cb`）

## 1. 当前真实架构
- 前端：MV3（原生 HTML/CSS/JS）+ 后台 Service Worker + 桌宠页面注入；聊天/研究/知识库入口全部经 `background.js` 转发到本地 Agent Core（`127.0.0.1:3210`）。状态：**PASS**
- 后端：`agent-core/`（Node 20+/Express/ESM），模型链 GLM-4-Flash → 知乎直答 → 本地预设，统一由 `ModelManager` + `ProviderCooldown` 管理。状态：**PASS**
- 知识探索工作台：`js/knowledge-workspace.js`（六 tab），研究任务由 `agent-core/research/{service,executor,schema}.js` 生产。状态：**PASS**
- 数据：`.data/research-tasks`（68 任务）、`agent-core/.data/knowledge-base/state.json`、DPAPI 凭证；本阶段未写入历史数据。状态：**PASS**

## 2. 阶段四十一、四十二的实际代码状态
- 阶段四十一：来源分类 v2（`SOURCE_CLASSIFICATION_VERSION="source-classification-2.0"`）、Web 查询模板（`exploration/query-templates.js`）、引用/背景分层（`citationAllowed`）、web 槽位 `ceil(limit/2)≤4`、配额内替换（`isEvictableSource`）、故障注入 e2e（`test-fault-injection-e2e.js` 6/6）。状态：**PASS**（关系分类仍是缺口，见 §4）
- 阶段四十二：GLM 运行时 Key（`setRuntimeGlmApiKey`，聊天偏好链 = 显式参数 → UI 保存 → `process.env`）、分层 `/health` 与 `GET /diagnostics`、`resolveDataDir()` 统一数据目录、错误文案可操作化。状态：**PASS**
- 回归基线：`npm test` 1284/1284（Stage 42 交付时）；本次阶段结束前重跑记录见 `STAGE43_TEST_REPORT.md`。状态：**PASS**

## 3. 报告自动定位问题（遗留问题 A）
- 结构：报告列表 `#lks-ws-report-list`（`button.lks-ws-report-row`）与详情容器 `#lks-ws-report-detail` 是兄弟节点；滚动容器是 `main.lks-ws-main`（`overflow-y:auto`），导航 `nav.lks-ws-nav` 在其外，无固定遮挡。状态：**PASS（结构已确认）**
- 根因 1：点击处理器在 `getResearch()` 返回后仅调用 `renderReportDetail(full)` + `detail.hidden = false`，**没有滚动、没有高亮、没有请求序号**。状态：**FAIL（修复前）**
- 根因 2：详情是异步渲染，同步滚动会落在旧内容高度上。状态：**FAIL（修复前）**
- 根因 3：快速连点不同报告时无序号保护，旧响应可覆盖新目标。状态：**FAIL（修复前）**
- 根因 4：加载失败时静默回退列表缓存，无提示。状态：**FAIL（修复前）**

## 4. 观点卡片展示问题（遗留问题 B）
- 现状：`renderViewpoints()` 平铺 `content`、论据、`explanation`、`premises`、`scope` 以及全部 relations（最多 4 条），关系标签与核心观点同权重。状态：**FAIL（修复前）**
- 关系语义（后端真实枚举，`agent-core/exploration/relations.js`）：`conflicts`、`different_scope`、`different_premises`、`supplements`、`unrelated`，另有 `opposes`/`supports`/`contradicts`/`evidence_against` 兼容读取；状态 `verified/inferred/candidate/unsupported/rejected`；nuance `qualifies/partially_supports/extends/depends_on`。状态：**PASS（语义已核对）**
- 真实缺口：关系分类基准 15 条仅 9 条正确（`r05/r06/r07` 期望 `different_scope` 被判 `conflicts`；`r09` 单侧条件句被判 `conflicts`；`r13/r14` 跨领域/不同对象被判 `supplements`）。状态：**FAIL**

## 5. 研究 Agent 当前工作流程
- 创建 → 拆解（`research/planner`）→ 执行（`research/executor.js`：知乎检索 / Web 检索 / 深链 / 抓取 / 分析 / 证据链 / 关系 / 报告）→ 校验（`evidence-verify.js` 报告层闸门）→ 质量（`exploration/quality.js` v2/v3）→ 归档（KB 沉淀）。状态：**PASS**
- 自适应：`adaptive.js` 逐轮规划、缺口驱动、预算/配额/超时/取消停止，写 `adaptiveRounds` 与停止原因。状态：**PASS（机制存在）**，真实正向增益 **PARTIAL**（历史 51 轮中 0 轮被判正向）

## 6. 搜索、证据与引用处理机制
- 搜索：Bing 主 / DDG 备（`web/search.js`），相关性与类型闸门（`web/relevance.js`、`exploration/source-insight.js`），来源分类按域名/内容形态/provider 三证据（`classifySource`）。状态：**PASS**
- 证据：`evidence-verify.js` 逐字校验、`extractionStatus`、`excerptRaw` 隐藏、来源 ID 白名单、`canonicalSourceId` 双轨身份。状态：**PASS**
- 引用：报告层确定性 `references`（`research/report-references.js`）+ 引用闸门 + `citationChecks` 计数。状态：**PASS**
- 真实质量：历史 68 任务一手来源 24/414（5.8%）、引用 verified 76/193（39.4%）；缺口来源分类与查询意图，而非校验算法。状态：**PARTIAL**

## 7. 当前研究质量评价体系
- v2（`exploration/quality.js`）：完整度 / 证据可信度 / 主题覆盖 / overall，缺失指标 `unavailable`、不按满分计。
- v3：四维（完整度、证据可信度、分析深度、来源覆盖）+ `partialReasons` + 等级钳制（高严重度 partial 不得 high）。
- 状态：**PASS（可解释、不虚构）**；仅合成/历史对照，无新真实模型对照 → 真实提升 **NOT TESTED**

## 8. 可复用模块（不重写）
- 关系分类：`agent-core/exploration/relations.js`（本轮只做增量规则）。
- 报告层：`renderReportDetail`、`renderViewpoints`、`relationLabel`/`relationStatusLabel`（本轮只做定位与分层）。
- 质量与证据：`exploration/quality.js`、`research/evidence-verify.js`、`research/report-references.js`。
- 状态：**PASS**

## 9. 需要修改的文件（最小集）
- `js/knowledge-workspace.js`：报告定位（序号、等待渲染、容器滚动、高亮、失败提示）、观点卡片分层。
- `css/knowledge-workspace.css`：高亮动画、证据状态行、冲突区、折叠区样式。
- `agent-core/exploration/relations.js`：范围短语、条件句、跨领域主体、动词对象判定（修复 6 条基准缺口）。
- `tests/browser/mock-agent-core.js`：补充冲突观点与关系（仅供 UI 专项）。
- `tests/browser/stage43.js`：新增 UI 专项。
- 状态：**PASS（已按最小集实施）**

## 10. 潜在兼容性风险
- 关系分类顺序调整可能改变既有单测期望：已回归 `test-conflict-detection` 17/17、`test-relation-provenance` 12/12、`test-exploration`、`test-arguments`，合计 72/72。状态：**PASS**
- 观点卡片 DOM 结构变化可能影响 stage37 既有断言：已复跑 stage37 8/8。状态：**PASS**
- `mock-agent-core.js` 新增 vp3/rel2 可能影响其他浏览器测试：stage35/37/38 全部复跑。状态：**PASS**
- 报告定位依赖 `.lks-ws-main` 作为滚动容器，若未来改为窗口滚动需同步调整：已记录为维护注意项。状态：**NOT TESTED（未来变更）**

## 结论
- 遗留问题 A（报告定位）：修复前 **FAIL** → 修复后 **PASS**
- 遗留问题 B（观点卡片层级）：修复前 **FAIL** → 修复后 **PASS**
- 研究 Agent：关系分类 **FAIL → PASS**；搜索/证据/引用/质量机制 **PASS**；真实一手来源与自适应正向增益 **PARTIAL / NOT TESTED**
- 无历史数据写入，无 Git 写操作。