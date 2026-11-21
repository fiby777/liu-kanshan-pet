# 知乎原文获取与深度研究报告专项报告

版本：0.36.2 · 日期：2026-11-21

## 1. 根因

此前研究报告出现“来源 6、全文 0、摘要 6、质量 100”，不是单一 UI 问题，而是数据链路缺口：

1. 知乎官方搜索接口实际返回 `ContentText`（实测约 1k 字），但 `agent-core/zhihu/content.js` 的 `contentToSearchItem` 只保留 500 字 `snippet`，丢弃了 `content`。
2. 官方 CLI 没有按 URL 获取正文的端点；`zhihu/service.js` 的 `getContent` 只读浏览器页面缓存。
3. `research/executor.js` 只保存 snippet 并标记为 `summary`，分析阶段拿 URL 取正文时因缓存缺失降级为摘要。
4. 质量公式不含全文/摘要比例，只有摘要也能得到 100 分；报告只把最多 5 条摘要交给一次综合，缺少逐篇分析和引用验证。
5. 搜索结果与页面缓存的合并会覆盖页面全文，长文缓存也可能被摘要覆盖。

## 2. A 部分：原文获取与质量管理

- `zhihu/content.js` 新增内容状态：`FULL_TEXT`（已验证页面/选区正文）、`PARTIAL_TEXT`（官方搜索正文片段）、`SUMMARY_ONLY`、`FAILED`、`PENDING`。
- 搜索项保留 `content`、`contentLength`、`isTruncated`、`extractionMethod` 等字段；官方搜索正文明确标记为部分正文，不冒充全文。
- `zhihu/store.js` 合并来源时页面 DOM 正文优先；`upsertMany` 不再用搜索摘要覆盖页面全文。
- 新增 `research/content-store.js`：正文按内容哈希持久化到 `.data/research-content/`，任务只保存 `contentRef`，避免正文塞进任务 JSON。
- 来源增加 `contentStatus`、`contentOrigin`、`contentLength`、`contentHash`、`contentRef`、`analysisStatus` 等字段。
- 搜索正文、页面缓存、用户选区分别来源；获取失败保留明确错误，不合成正文。

验证：

- `GET /zhihu/search` 真实调用返回 3 条 `PARTIAL_TEXT`，正文长度 958/7479/888，`snippet` 仍为 500；正文已能进入任务与内容缓存。
- 研究任务创建支持 `maxSources`（3–40，默认 12），避免一次研究无限膨胀。
- 正文缓存默认最多 200k 字符/条，按 URL 与内容哈希去重；任务 JSON 只存引用。

## 3. B 部分：逐篇分析与正式报告

- `research/executor.js` 对每条来源独立分析：
  - 优先从 `contentRef` 读取已保存正文；
  - 缺失时尝试知乎回答/专栏正文工具；
  - 只有摘要时明确 `summaryOnly`；
  - 分析结果保存到 `task.sourceAnalyses`，每篇完成后落盘。
- 分析按来源顺序执行，单篇失败重试一次，避免并发触发模型限流；默认研究来源上限 12。
- 报告通过 `research_generate_report` 生成 13 节 JSON，包括摘要、背景、方法、来源质量、逐篇分析、核心发现、比较、证据、讨论、结论、局限、后续与参考来源。
- 引用校验：来源 ID/URL/摘录匹配；无来源、URL 不符、摘录不符分别标记；摘要来源无法验证正文摘录时明确 `unverified`。
- 质量指标：全文数、部分正文数、摘要数、失败数、全文率、有效正文率、分析率、引用率、证据数。无全文封顶 79 分；无来源不生成确定性报告。
- 报告保存到研究任务，可在 UI 重新打开；知识库沉淀使用 Markdown 全文与摘要；支持 Markdown 导出。

## 4. 真实测试

### 4.1 A 部分

- 真实知乎搜索：PASS，`ContentText` 已进入工具层。
- 真实 6 来源任务：6/6 来源均为 `PARTIAL_TEXT`，正文长度约 1k 字，`contentRef` 存在；状态链路 PASS。
- 完整正文/页面 DOM 场景：代码支持，但本次未在真实知乎页面取得 `FULL_TEXT`，标记 `NOT TESTED`。

### 4.2 B 部分

任务 `research_677944fb84a64c4b9192585b`：

- 6 个来源，全部为 `PARTIAL_TEXT`；6/6 篇独立分析完成；toolCalls=25。
- 正式报告已生成，`generationMethod=local_analysis_fallback`（报告模型超时后基于逐篇分析本地综合，未伪造模型输出）。
- 6 条 references **全部 verified**（checked 6 / verified 6 / unverified 0）；证据矩阵 6 条；quality score=62、effectiveTextRate=100、analysisRate=100、citationRate=100、summaryOnly=false、partial=true。
- 结论：A 正文状态链路 PASS；B 逐篇分析/证据/引用/报告链路 PASS；因仅取得部分正文，整体质量仍为 **PARTIAL**。
- 已知原因：官方搜索仅提供约 1k 字部分正文，完整页面全文真实场景未测；4 个无来源方向步骤未完成，报告模型本次超时，已使用可追溯的本地综合回退。

### 4.3 自动化测试

- A/B 相关后端测试合计 **48/48 PASS**：`test-research-executor.js` 11/11、`test-research-content.js` 3/3、`test-knowledge-engine.js` 7/7、`test-agent-tools.js` 8/8、`test-agent-runtime.js` 12/12、`test-kb-service.js` 5/5、`test-research-server.js` 2/2。
- 浏览器 `stage34.js` 3/3（新报告结构、来源质量、引用、Markdown 导出）。
- 0.36.2 发布包 `stage18` **6/6 PASS**；全后端 **491/491 PASS**（462 主 + 7 knowledge + 4 server + 8 KB + 10 learning）；浏览器全量回归全部 PASS（edge-cases 单独复跑 7/7）。
- 最终发布包 `release/liu-kanshan-2.0-personal-release.zip`，字节数与 SHA-256 以 `release/SHA256.txt` 为准。

## 5. UI

`js/research.js` 已适配：

- 来源徽章：全文 / 部分正文 / 仅摘要 / 不可用；
- 质量卡：全文、部分正文、摘要、失败、全文率、有效正文率、分析率、引用率；
- 正式报告 13 节、逐篇分析折叠区、证据矩阵、引用验证；
- “导出 Markdown”；
- 无报告时明确失败，不把部分完成显示成完整研究。

## 6. 限制与未完成

- 真实 `FULL_TEXT` 页面场景未验证（`NOT TESTED`）。
- 真实 6 来源取得 6/6 部分正文分析、6/6 已验证引用与 6 条证据；因未取得完整正文，整体质量仍为 `PARTIAL`，完整页面全文真实场景 `NOT TESTED`。
- 引用率 100% 为“已验证引用数/来源数”口径；只覆盖报告列出的引用，不保证所有正文观点都被引用。
- 长文分块分析只覆盖研究分析层；极端长文尚未压测。
- 知乎权限/登录/验证码限制不绕过；受限内容只能标 `BLOCKED`。

## 7. 验收结论

- A 部分：**PARTIAL PASS**。正文状态、缓存、持久化、真实搜索正文进入链路；完整页面全文真实场景未测。
- B 部分：**PARTIAL PASS**。逐篇分析、正式报告、引用校验、质量指标、UI 与保存链路可用；真实 6 来源完成 6/6 部分正文分析与 6/6 已验证引用，但未取得完整正文。
- 不进入阶段三十七。
