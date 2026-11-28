# 阶段四十 P1.6-B 测试报告（来源获取与证据准入）

> 生成时间：2026-11-28
> 范围：B1 正文召回 → B2 相关性判定 → B3 内容形态与资格 → B4 统一检索统计 → B5 真实研究验证
> 区分：Mock 单测 / 真实网络（Bing、知乎）/ 真实模型（GLM-4-Flash）

## 1. 自动化测试

| 套件 | 用例 | 结果 | 覆盖内容 |
| --- | --- | --- | --- |
| `agent-core/test/test-relevance.js` | 16 | PASS | 五层相关性判定、泛词降权、CJK 二元组、拒绝/降级分级 |
| `agent-core/test/test-web-search-relevance.js` | 6 | PASS | 搜索层过滤、两字母技术词（AI/JS）、全拒绝时的错误语义 |
| `agent-core/test/test-source-insight.js` | 16 | PASS | 11 类内容形态、资格判定、形态与相关性经保存后保留、同来源只分析一次 |
| `agent-core/test/test-source-acquisition.js` | 19 | PASS | 配额预留、Web 优先、整形检索词、首页按摘要、查询去重、provider 配额独立计数 |
| `agent-core/test/test-source-stats.js` | 10 | PASS | 15 项统计口径、旧任务映射、缺失保持 null、三类去向互斥 |
| `agent-core/test/test-research-executor.js` | 23 | PASS | 执行器主流程、失败隔离、取消、报告生成 |
| 全后端 | **872** | PASS（0 fail） | 659 主 + 7 knowledge + 4 knowledge-server + 177 KB + 25 learning/agent |

浏览器回归（Mock Agent Core，`tests/browser`）：

| 套件 | 结果 |
| --- | --- |
| `stage37`（知识工作台/报告/来源/统计） | 8/8 PASS |
| `stage35`（知识空间/证据链/跨报告） | 8/8 PASS |
| `functional` | 28/28 PASS |

日志：`tests/backend-p1-6-b5-final.log`、`tests/browser/result-stage37-b5.log`、`result-stage35-b5.log`、`result-functional-b5.log`。

## 2. 真实网络校准（160 份已抓取页面语料）

脚本 `agent-core/scripts/p1-6-b2-calibrate.mjs`，对同一批真实页面分别用不同查询评估：

| 查询 | accept | degrade | reject | 说明 |
| --- | --- | --- | --- | --- |
| 补充 该子问题 资料（占位查询） | 0 | 0 | 164 | 占位查询不得命中任何页面 |
| Node.js 官方 文档 | 21 | 0 | 143 | 官方/社区页面可按主题命中 |
| 手机 评测 对比 | 3 | 8 | 150 | 强相关少量 |
| AI Agent 的主要技术架构及其局限性 | 22 | 52 | 87 | 主题内文章可命中，泛 AI 页面被降级或拒绝 |

输出：`tests/p1-6-b2-calibration.json`。

**B5 期间修复的相关性缺陷**（`agent-core/web/relevance.js`）：

1. `layerHits` 原要求 `matched>=2 && coverage>=0.2`。长问句把分词分母撑到 30，`nodejs.org` 命中 `node`/`js`（权重 4.5）时覆盖率只有 0.15，被稳定误杀。改为：命中 ≥2 个词且权重合计 ≥4 视为有效命中，否则再看覆盖率。
2. `scoreOf` 只用覆盖率算分，强词命中仍然低分。改为：任一层出现 `matched>=2 && weight>=4` 时给 55 分下限（accept 线）。
3. 复合词不分词：`Node.js` 只算一个词（权重 2），页面只写“Node”或“JS”时凑不满两个命中词。改为：拉丁复合名（含 `.`/`-`/`_`）额外拆出组成词，权重 1.5。

修复后 `nodejs.org/zh-cn` 从 `reject 7 / irrelevant` 变为 `accept 55 / title_match`，且占位查询仍为 0 命中（见上表）。

## 3. B5 真实研究验证

脚本 `agent-core/scripts/p1-6-b5-all.mjs`（真实知乎搜索 + 真实 Bing 搜索 + 真实 GLM 分析），结果文件 `tests/p1-6-b5-tech-*.json`。

### 3.1 案例一：技术主题（Node.js 24 官方发布说明与性能基准数据）

- 任务：`research_p1-6-b5-tech-node`（实际 taskId 见结果文件），maxSources 5，adaptve。
- 耗时 617s，`completed / partial`。
- 来源 5：Web 3（`nodejs.org`、`node.org.cn`、`nodejs.cn`，全部 `SUMMARY_ONLY` 78–127 字，`contentKind=homepage`）、知乎 2（`PARTIAL_TEXT` 1169/586 字）。
- 检索统计：初始 15 / 自适应 3 / 知乎 15 / Web 3 / 成功 17 / 失败 1 / 相关性拒绝 0 / 配额拦截 16 / 接受 5。
- 资格判定：3 条 Web 首页标记 `content_kind_homepage` 不进入证据分析；2 条知乎中 1 条 `degrade low_relevance`、1 条 accept。
- 分析 5/5 完成（0 失败）；引用 4 条 checked、**0 verified**、4 `missing_excerpt`；证据 4 checked、0 verified。
- 结论：Web 通道打通到官方域名，但 Bing 对该查询返回的是**站点首页**而非文档页；首页按设计只作摘要，不能作为证据。

### 3.2 案例二：争议主题（AI Agent 的主要技术架构及其局限性）

- 耗时 461s，`completed / partial`。
- 来源 3（全部知乎，`PARTIAL_TEXT` 1014/1098/1102 字）；Web 6 次尝试全部失败。
- 检索统计：初始 7 / 自适应 7 / 知乎 8 / Web 6 / 成功 8 / 失败 6 / 相关性拒绝 0 / 配额拦截 21 / 接受 2。
- 分析 done 2 / failed 1（模型输出未能解析）；引用 3 checked、**0 verified**、3 `missing_excerpt`；证据 5 checked、0 verified。
- 结论：Bing 对该查询返回泛 AI 页面（AI 工具导航、Google AI、Kimi）被判无关，随后 `fetch failed`（DDG 备用不可达），Web 通道整体不可用。

### 3.3 修复前对照（保留证据）

| 运行 | 症状 | 已修 |
| --- | --- | --- |
| 首次（`tests/p1-6-b5-run1.log`） | 15 个检索步骤各发一次相同 Web 查询；`acceptedSourceCount` 重复计 3 次；来源缺 `contentKind/relevance/evidenceEligible` | schema 白名单补齐；同来源只分析一次；查询去重 |
| 第二次（`run3.log`） | 浏览器可正常渲染，但 Web 全部 `fetch failed` | 定位为相关性闸门误杀 + 双 provider 失败叠加 |
| 第四次（`run4/run5.log`） | 相关性修复后 Web 可入库，但 Web 先入库时知乎来源被误判配额已满（`rejectedByQuota` 45、知乎 0 条） | `addSources` 改为按 provider 独立计数 |

## 4. 明确未通过 / 未测试

- **未通过**：两个真实案例的引用 `verified` 都是 0。知乎 `PARTIAL_TEXT` 的正文是改写摘要，模型给的摘录与正文不是逐字一致 → `missing_excerpt`；Web 首页只有 78–127 字导航摘要。这一层属于「来源正文质量」，不是验证规则被放宽就能解决。
- **未测试**：真实官方**文档页**（非首页）进入分析；PDF 论文正文；RSS/站点地图深链发现；Chrome 与移动端；长时间（>30 分钟）连续研究；真实用户点击路径。
- **环境限制**：本机到 DuckDuckGo 长期 `fetch failed`，Bing 偶发返回 0 条或泛结果，导致 Web 通道在某些主题上完全不可用 —— 属外部依赖，代码未用任何伪造数据填补。
