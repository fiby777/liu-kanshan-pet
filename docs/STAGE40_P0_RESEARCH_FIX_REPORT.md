# 阶段四十 P0-3：研究超时与跨来源修复报告

最后更新：2026-11-26

## 1. 修复范围

本报告只修复研究执行链路，不修改 KB schema，不迁移数据，不执行 P0-5/P1。

## 2. 代码变更

### 2.1 初始 Web 来源进入主流程

`agent-core/research/executor.js` 的 `executeSearch`：

- 保持知乎官方搜索；
- 在 `adaptive` 开启、当前没有 Web 来源、且缺口偏好为 `web/mixed/any` 时，同一步调用 `web_search`；
- 结果以 `provider=web` 调用 `addSources`，加入同一子问题的来源列表，随后直接进入逐篇分析；
- Web 搜索失败写入 warning，不伪造来源。

这解决了 `adaptiveExplore` 位于分析之后，分析超时/取消时 Web 永远不进入研究的问题。

### 2.2 查询压缩

`agent-core/exploration/sources.js` 的 `normalizeQuery`：

- 长自然语言句子只保留第一个有意义分句，去掉“不同观点/需要核实/证据不足”等尾部标记；
- 限制 60 字符；不虚构关键词，不改变 provider 选择；
- 避免真实搜索把整句长文中的“不”等单字当作查询。

### 2.3 单篇分析输入限制

`analyzeOneSource`：

- 正文输入上限 12000 字符；
- `analyzedChars` 记录实际输入长度；
- 超长返回 `truncated: true`，不声称分析了全文。

### 2.4 取消不覆盖

`executeAnalysis` 在每次单篇分析保存前调用 `stopIfRequested(current)`；若任务已取消，直接返回取消状态，不再用旧快照覆盖。

### 2.5 来源类别

`sources.js` 增加 IBM、Google、Microsoft、AWS、docs.github.com 等官方域名；商业域名含 ai-bot.cn；仍按真实 URL/元数据判断，不看标题。

## 3. 测试

- `test-p0-research-timeout.js` **3/3 PASS**：
  - 初始搜索把 Web 来源并入主分析；
  - 单来源超时不影响后续来源并记录错误；
  - 取消后不再启动下一次分析。
- `test-research-executor.js` **13/13 PASS**（跨来源 Web 搜索/抓取、预算、回退、报告）。
- `test-adaptive-source-routing.js` **19/19 PASS**。
- `stage37` **8/8 PASS**（Mock）。
- 全后端结果见 `STAGE40_P0_CROSS_SOURCE_REAL_TEST_REPORT.md`。

## 4. 真实结果

真实 6 来源任务 `research_5d47054dd4734d659e3f0ada`：

- 3 个知乎 + 3 个 Web 来源进入统一列表；
- Web 来源类型在补规则前为 unknown；规则补后 IBM/Google 官方域名可识别；
- `/models/glm/test` 返回 `MODEL_UNAVAILABLE`，仅完成 3 篇分析后取消；
- 无报告；真实跨来源 **PARTIAL / BLOCKED**，不标 PASS。

## 5. 限制

- 模型服务不可用时，研究无法完成；不得无限重试或伪造。
- 单篇分析仍可能因模型队列/网络超时失败；失败会写入 source analysis 状态。
- 公开 Web 搜索质量受 Bing/DDG 限制。
- 未修改 KB schema、未做 P0-5。
