# 阶段四十 P0-3：研究超时与 Web 来源未进入分析——只读审计

最后更新：2026-11-26

## 1. 问题现象

- 真实研究任务在 `searching/analyzing` 阶段长时间停留，`sourceAnalyses` 长期为 0。
- 任务取消后界面/API 仍可能显示 completed，或旧执行链覆盖 cancelled。
- 真实任务只出现知乎来源，Web 来源未进入主分析；自适应轮次可能为空。

## 2. 调用链审计

### 2.1 模型调用

- `agent-core/providers/glm.js`：`requestTimeoutMs=12000`、`queueTimeoutMs=12000`。
- `agent-core/knowledge/engine.js`：`call` 默认 90s；单篇分析/报告生成可能超过 provider 超时。
- `agent-core/research/executor.js` 的 `analyzeOneSource` 原先将最多 20000 字正文直接交给 `knowledge_analyze_content`，prompt 大、单篇耗时长。
- `executeAnalysis` 顺序执行来源；单篇连续超时会让整步长时间没有结果。

### 2.2 Web 来源时序

- `executeSearch` 原先只调用 `zhihu_search`。
- `adaptiveExplore` 在 `executeReport` 内运行，即 **所有分析完成之后**；如果分析阶段超时/取消，Web 自适应轮次不会发生。
- 因此“Web 来源未进入分析”不是搜索适配器不可用，而是调用时序问题。

### 2.3 取消竞态

- `executeAnalysis` 原先在 `save(current)` 之后才检查取消；取消状态可能被旧任务快照覆盖。
- 取消只阻止下一次工具调用，不立即中断正在进行的模型请求。

### 2.4 来源结构

- `research/schema.js` 已支持 `sourceProvider/sourceType/sourceTypeLabel`；`addSources` 已写 provider/type。
- `sourceText` 原先只对知乎 Article/Answer 拉正文；Web 来源无 `web_fetch` 路径。
- `web/search.js` 已清洗 HTML 实体，Bing HTML 主/DDG 备；`web/fetch.js` 有 SSRF/DNS/重定向/大小/超时保护。

## 3. 结论

- 根因是 **执行顺序 + 单篇分析输入过大 + 取消检查晚于保存 + 模型服务超时**，不是 Web 搜索工具不可用。
- 修复必须：初始搜索阶段加入 Web、限制单篇输入、在保存前检查取消；不得放宽 SSRF，不得伪造全文或模型结果。
