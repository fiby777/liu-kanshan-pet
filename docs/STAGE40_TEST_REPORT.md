# 阶段四十测试报告：通用知识探索引擎

版本：0.40.0  
日期：2026-11-22  
结论：代码与真实乒乓球拍研究样例通过；比赛最终评分/外部评委未验证，完整全文获取受知乎限制。

## 1. 测试范围

- 探索结构：观点、前提、适用范围、关系、缺口、证据链、研究类型、自适应轮次。
- Research 执行器：自适应补充搜索、逐篇分析、正式报告、引用校验、质量指标。
- KB 沉淀：报告、卡片、观点节点与关系。
- 工作台：多观点、证据链、自适应轮次/停止原因。
- 真实 Agent Core + 真实知乎搜索 + 真实模型报告。
- 旧功能关键回归。

## 2. 自动化测试

| 项 | 结果 | 说明 |
| --- | --- | --- |
| test-exploration | PASS 9/9 | 观点规范化/提取、关系、缺口、证据链、研究类型、预算与停止 |
| test-citation-verification | PASS 12/12 | 空摘录/空格/缺 sourceId/URL/正文/历史/多引用 |
| test-research-executor | PASS 12/12 | 含自适应补充搜索、轮次保存、无来源/全失败、摘要回退 |
| test-knowledge-engine | PASS 7/7 | 13 节报告、引用、模型非 JSON 降级 |
| test-agent-tools | PASS 8/8 | 31 工具白名单、research_generate_report 参数 |
| test-kb-service | PASS 7/7 | 含观点资产与 conflicts→opposes 关系 |
| 全后端 `npm test` | PASS 539/539 | 493 主 + 7 knowledge + 4 HTTP + 10 KB + 25 learning/agent（最终复跑） |
| stage37 UI | PASS 8/8 | 多观点、证据链、自适应轮次、报告操作 |
| stage37-real | PASS 1/1 | 真实工作台、真实报告详情，含自适应轮次/多观点/证据链断言 |
| stage38 | PASS 3/3 | Agent 列表/步骤/暂停/重试/取消 |
| stage34 / stage35 | PASS 3/3 / 6/6 | 研究、沉淀、KB 专题 |
| functional | PASS 28/28 | 旧功能 |
| stage21 | PASS 6/6（修复后复跑） | Agent 取消提示回归已修 |
| 全浏览器回归 | PASS | functional 28、stage9 16、stage10 9、stage11 10、stage12 8、stage13 6、semantic 6、stage14 9、stage15 7、stage16 11、stage17 10、chat 8、stage19 8、stage20 7、stage21 6、stage23 8、stage24 4、stage25 5、stage26 7、stage27 8、stage28 7、stage29 3、stage30 7、stage32 4、stage33 4、stage34 3、stage35 6、stage36 8、stage36-learning 5、stage37 8、stage38 3、edge-cases 7（stage21 取消提示单独修复后复跑） |

## 3. 真实乒乓球拍样例

- 任务：`research_a9ffc02e11734f4781e185c4`
- 查询：2025 主流乒乓球拍底板结构与适合人群（商品探索）
- 结果：
  - 6 个来源；全部为 PARTIAL_TEXT（知乎官方搜索返回有限正文）。
  - 6 条逐篇分析：5 成功、1 失败（模型对该篇返回不可解析结果，已显示警告）。
  - 自适应：2 轮，累计新增 1 个来源、1 条分析；第 2 轮无新来源后停止，`no_new_sources`。
  - 研究类型：`commodity`（商品），维度包含型号/材质/参考价格/适用人群/优点/缺点/性价比。
  - 观点 4 条、观点关系 6 条、证据链 4 条（已验证 3、争议 0、未验证 0、来源组 6）。
  - 正式报告存在；历史数据中 6 条引用字段为 verified，但 P0-1 复核发现 6 条 excerpt 均为空；当前 validator/UI 不再认可，标 unverified/missing_excerpt，整体 `completion=partial`。
  - 质量 score 66；`fullTextRate=0`、`effectiveTextRate=100`、`analysisRate=83`、`citationRate=100`。
  - 价格：没有电商价格 API；不把讨论中的价格当实时报价，价格结论标 BLOCKED/待核验。
- 真实 UI 截图：`tests/browser/shots/37-workspace-real.png`、`37-workspace-real-exploration.png`、`37-workspace-real-evidence.png`。

## 4. 未完成/限制

- 真实 URL 全文：知乎 CLI 无按 URL 取正文端点；未在浏览器打开的页面只能获得部分正文，完整全文获取为 NOT TESTED/BLOCKED。
- 官方搜索偶尔返回摘要或空正文；本次 6 条均为部分正文，不是完整页面。
- 一项逐篇分析失败；任务仍生成报告，但准确标记 partial 与警告。
- 价格数据无官方 API；未接入电商实时价格，未验证真实报价。
- 题目/赛事规则、评委评分标准未接入，未测试。
- 全浏览器回归（functional、stage9–38、stage36-learning、edge-cases）在原回归中发现 stage21 取消提示缺失；已修复（取消后追加“已取消当前 Agent 任务。”）并单独复跑 6/6。
- `stage18` 在 0.40.0 发布包上 **6/6 PASS**。
- 0.40.0 安装器已构建（`LiuKanshan-Setup-0.40.0-x64.exe`，SHA 见 `release/SHA256SUMS.txt`），包含 0.40 扩展；静默安装复测被系统取消，标 **NOT TESTED**。0.39.0 安装器安装/升级/卸载测试仍有效。

## 5. 结论

- 37.3 多观点、37.4 证据链、37.5 自适应探索、37.6 通用主题研究已达到可演示水平。
- 乒乓球拍 Demo 可真实运行并展示观点/证据/缺口/轮次。
- 价格与全文能力受外部限制，必须按 BLOCKED/PARTIAL 展示，不能宣称已获取完整数据。

## P0-1 引用真实性修复测试

- `test/test-citation-verification.js`：12/12 PASS（空摘录、空格、匹配、不匹配、缺 sourceId、URL 不匹配、无正文、无 contentRef、证据无 sourceIds、证据 source 无效、历史空摘录、多条引用独立验证）。
- `test/test-exploration.js`：新增 source_missing 用例；合并 21/21 PASS。
- `test/test-research-executor.js`：12/12 PASS；本地综合报告的空摘录引用现在正确计为未验证（citationRate 0），不改写历史。
- `stage37`：8/8 PASS；Mock 历史空摘录显示“无摘录”，引用区显示“已验证 0 · 无摘录 1 · 来源缺失 0 · 未通过 2”。
- `stage37-real`：1/1 PASS；真实历史报告中的空摘录不再显示绿色“已验证”，降级为“无摘录”。
- 后续执行完整 `npm test`；新真实模型报告生成未重跑，标 NOT TESTED。
