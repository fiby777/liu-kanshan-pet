# 阶段四十 P1.6-B 最终报告（来源获取与证据准入）

> 时间：2026-11-28　范围：P1.6-B1–B5　结论：**结构问题已修，真实证据产出仍未达标（PARTIAL）**

## 1. 结论摘要

| 项目 | 状态 | 依据 |
| --- | --- | --- |
| Web 一手来源能否进入研究 | 结构上 PASS，真实内容 PASS/PARTIAL | 配额预留、Web 优先、整形检索、首页识别、provider 独立计数全部落地；真实运行能拿到 `nodejs.org` 等官方域名（但返回的是首页） |
| 相关性判定是否误杀 | PASS | 修复后 `nodejs.org/zh-cn` 由 `reject 7` 变 `accept 55`；占位查询仍 0 命中 |
| 来源形态/资格是否生效 | PASS | 首页、词典、导航、百科被排除在证据分析外并给出原因；同来源只分析一次 |
| 检索统计是否可信 | PASS | 15 项统计口径统一，旧任务可推导、缺失保持 `null`；真实运行计数与来源列表一致 |
| 真实引用 `verified` 覆盖率 | **FAIL（0/4、0/3）** | 知乎正文是改写摘要、Web 只有首页摘要，逐字校验必然不通过；未放宽标准 |
| 真实 Web 通道稳定性 | PARTIAL | Bing 偶发空结果/泛结果，DDG 本机不可达；代码未伪造替代数据 |

**一句话**：这一轮把“来源进不来”的结构性原因（配额、顺序、参数、首页、误杀、重复计数）修完了，也证明修复生效；但真实可验证证据的比例仍然低，瓶颈已经从“取不到”转成“取到的正文不是可逐字引用的原件”。

## 2. 修了什么（按层）

### 2.1 获取层（`agent-core/research/executor.js`）
- **配额预留**：自适应研究为 Web 预留 `min(2, max(1, floor(limit/2)))` 个槽位，避免知乎先占满。
- **Web 优先**：缺口偏好为 Web 时先搜 Web；其余情况知乎优先、Web 兜底。
- **provider 独立计数**：`addSources` 按 provider 自身数量判定上限（此前用总数，Web 先入库会把知乎全部挡掉，真实运行中曾出现 `rejectedByQuota 45` 且知乎 0 条）。
- **每次检索只尝试一次**：同一整形查询跨步骤去重。
- **参数修正**：`web_search` 的 `count` 改为 `limit`（此前被忽略）。
- **整形检索词**：技术/产品/学术类长问句的首轮 Web 查询改为「主题 + 官方 文档」（学术为「论文 原文」）。
- **首页识别**：`isHomepageUrl` 命中时按 `SUMMARY_ONLY` 处理，记 `pageKind=homepage`、`textScope=homepage`，并禁止后续被重新升级为全文。

### 2.2 判定层（`agent-core/web/relevance.js`、`web/search.js`）
- `layerHits`：命中 ≥2 词且权重合计 ≥4 视为有效（长问句下覆盖率不可单独作准）。
- `scoreOf`：强词命中给 55 分下限，避免“命中却低分”。
- 复合名拆分：`Node.js` 额外产出 `node`/`js`（权重 1.5），避免只匹配整体词时凑不满两个命中。
- 相关性拒绝与降级数量回传（`rejectedByRelevance`/`degradedByRelevance`），进入统计而不是静默丢弃。

### 2.3 准入层（`agent-core/exploration/source-insight.js`）
- 11 类内容形态（article/forum_answer/official_doc/paper/homepage/navigation/dictionary/encyclopedia/product/video/unknown）。
- 资格判定顺序：相关性 reject/uncertain/degrade → 形态（词典/百科/导航/首页）→ `SUMMARY_ONLY` → 抓取失败 → 正文过短 → ok。
- 不合格来源不进入分析，原因写回任务并在 UI 显示“未进入证据分析：…”。

### 2.4 统计层（`agent-core/research/source-stats.js`）
- 15 项统一口径，区分「搜索次数」与「来源数」、「相关性拒绝」与「配额拦截」。
- 旧任务只读推导，缺字段保持 `null` 而不是补 0；`sourceStats` 随每次检索/分析即时更新。

## 3. 真实运行证据

| 案例 | 来源 | Web 是否进入 | 引用 verified | 结论 |
| --- | --- | --- | --- | --- |
| Node.js 24 官方发布说明 | 5（Web3 首页 + 知乎2） | 是（官方域名） | 0/4 | 拿到的是首页导航，按规则不能作证据 |
| AI Agent 架构与局限 | 3（知乎） | 否（Bing 空/泛结果，DDG 不可达） | 0/3 | 来源本身是改写摘要，逐字校验不通过 |

两次均为 `completed / partial`，`partialReasons` 明确包含来源仅摘要、单篇分析失败等原因，未把部分完成写成完成。

## 4. 已知限制与下一步建议

1. **内容瓶颈**：要提升 `verified` 比例，必须拿到可逐字引用的原件（官方文档页、论文 PDF、公告）。当前 Bing 对「主题 + 官方 文档」返回首页，说明还需要“深链发现”（站点内搜索、sitemap、文档目录页解析），这是下一阶段最值得做的一件小事。
2. **Provider 依赖**：DDG 在本机不可达、Bing 偶发空结果。建议把「检索通道不可用」作为一等状态展示给用户，而不是只写进 warning。
3. **知乎侧**：`PARTIAL_TEXT` 就是改写摘要，任何逐字校验都会失败；建议在报告里明确“该来源只能作为观点线索、不可作为引用证据”，而不是反复尝试补摘录。
4. **未做**：PDF 解析、站点内搜索、RSS/sitemap、移动端与 Chrome 实机、>30 分钟长时研究。

## 5. 交付物

- 代码：`agent-core/web/relevance.js`、`agent-core/web/search.js`、`agent-core/exploration/source-insight.js`、`agent-core/research/executor.js`、`agent-core/research/source-stats.js`、`agent-core/research/schema.js`、`js/knowledge-workspace.js`、`css/knowledge-workspace.css`
- 测试：`test-relevance.js`、`test-web-search-relevance.js`、`test-source-insight.js`、`test-source-acquisition.js`、`test-source-stats.js`、`test-research-executor.js`
- 文档：本报告 + `docs/STAGE40_P1_6_B_TEST_REPORT.md` + `docs/STAGE40_P1_6_B_IMPLEMENTATION_REPORT.md`
- 数据：`tests/p1-6-b5-tech-node.json`、`tests/p1-6-b5-tech-agent.json`、`tests/p1-6-b2-calibration.json`
