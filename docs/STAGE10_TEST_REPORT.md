# 阶段十测试报告：长文本智能总结系统

日期：2026-11-13
阶段：阶段十（长文本智能总结）
测试环境：Windows + Node.js v24.22.1 + 本机 Edge headless（未打包 MV3 扩展）+ 本机 Agent Core / Mock Agent Core
结论口径：**代码完成不等于测试通过；Mock 通过不等于真实模型通过。**

## 1. 完成情况

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 文本长度分析（字符/段落/章节/代码块/重复/估算 token） | PASS | `agent-core/summary/segmenter.js`，单元测试覆盖 |
| 短/中/长策略选择 | PASS | direct / chunked_medium / chunked_long；单元测试覆盖 |
| 章节、标题、段落、句子、字符级分段 | PASS | `segmentText()`；章节定位失败时不伪造标题 |
| 分块独立总结 | PASS | 串行调用；每块输出摘要/要点/概念/案例/结论 |
| 分块失败记录与有限重试 | PASS | `chunkRetries=1`；失败块写入 `failed_chunk_ids`，已成功块不重复 |
| 全文二次归纳 | PASS | aggregate 调用合并分块摘要，不直接拼接 |
| 一句话概括、全文摘要、章节、观点、概念、案例、结论、反思问题 | PASS | 结构化结果与长文卡片均已接入 |
| 完整性状态（complete/partial） | PASS | 由真实失败块与汇总结果生成，不伪造成功 |
| 调用预算（块数/调用数/超时/重试） | PARTIAL | 上限已实现；边界值未逐项做破坏性测试 |
| 取消长文任务 | PASS | 前端取消 → Background → `/summary` → AbortController；迟到响应不显示 |
| 重复点击防重 | PASS | 浏览器测试只发起一次 `/summary` |
| 长文结构化卡片 | PASS | 章节、概念、案例、结论、完整性、截断提示 |
| 逐块真实进度展示 | PARTIAL | 当前只显示“正在分段阅读并综合全文…”，未逐块显示 N/M |
| 知识纸条保存长文总结 | NOT IMPLEMENTED | 阶段十验收未强制；现有知识纸条未接长文结果 |
| 阶段九多类型提取兼容 | PASS | stage9 16/16 |
| 原有桌宠功能回归 | PASS | functional 28/28 |
| 真实 GLM 短文本（direct） | PASS | 2026-11-13 真实调用默认 `glm-4-flash`：191 字符、1 次调用、10.2 秒、`provider=glm`、`fallback_level=1` |
| 真实 GLM 长文（chunked） | PARTIAL | 5091 字符、6 块全部成功、8 次调用、58.9 秒；全文综合调用超时，按设计回退本地规则整合并标记 `partial` |
| 真实知乎直答 | BLOCKED | 当前无可用额度/未做真实调用 |
| 真实知乎长页面 | NOT TESTED | 仅使用本地构造的多章节长文夹具 |

## 2. 文件修改情况

### 新增文件

| 文件 | 作用 |
| --- | --- |
| `agent-core/summary/segmenter.js` | 文本统计、策略选择、章节/段落/句子/字符分段、估算 token |
| `agent-core/summary/parser.js` | 从模型文本中提取 JSON，校验分块与全文结构 |
| `agent-core/summary/complete.js` | GLM → 知乎直答的原始文本调用与降级 |
| `agent-core/summary/pipeline.js` | 分块总结、二次归纳、失败块、重试、本地兜底、完整性 |
| `agent-core/test/test-summary.js` | 分段、策略、解析、流水线、`/summary` 路由单元测试 |
| `tests/browser/stage10.js` | 阶段十浏览器集成测试（短/长/partial/local/错误/离线/取消/防重/回归） |
| `tests/browser/results-stage10.json` | 浏览器测试结果（生成物） |
| `STAGE10_AUDIT_REPORT.md` | 阶段十审计报告 |
| `STAGE10_IMPLEMENTATION_PLAN.md` | 阶段十开发计划 |
| `STAGE10_TEST_REPORT.md` | 本报告 |

### 修改文件

| 文件 | 修改 |
| --- | --- |
| `agent-core/config.js` | 新增 `SUMMARY` 配置（60000/6000/4200/180/14/18/700/1000/150000，`chunkRetries=1`） |
| `agent-core/server.js` | 新增 `POST /summary`、独立 256KB 解析、150s 超时、客户端断开取消、统计与 413/400 映射 |
| `agent-core/providers/glm.js` | 新增 `raw` 原始文本返回与 `complete()` |
| `agent-core/providers/zhihu.js` | 新增 `rawText` 原始文本返回与 `complete()` |
| `agent-core/stats.js` | `summary` 统计维度、`recordSummary()`、provider 分布、旧数据兼容 |
| `agent-core/package.json` | 版本 0.9.0；测试脚本加入 `test/test-summary.js` |
| `agent-core/test/test-stats.js` | 新增 `recordSummary` 统计测试 |
| `background.js` | 新增 `summary` action、160s 超时、请求/响应校验、取消复用 |
| `js/agent-api.js` | 新增 `summary()`、60000 上限校验、结构化响应校验、取消导出 |
| `js/content.js` | 6000 阈值分流、`/summary` 调用、长文状态、卡片章节/概念/案例/结论、取消与复制 |
| `js/zhihu-content.js` | 新增 `LONG_MAX_CHARS=60000`，提取上限可配置，默认仍 8000 |
| `css/pet.css` | 长文章节、概念、案例、反思区域样式 |
| `manifest.json` | 版本 0.9.0，描述加入长文总结 |
| `README.md` | 阶段十能力、`/summary`、配置、测试计数、已知问题 |
| `AI_ARCHITECTURE.md` | 版本 0.9.0，新增 4.5 长文总结架构、接口、统计与安全边界 |
| `STAGE10_IMPLEMENTATION_PLAN.md` | 补充 `chunkRetries` 与有限重试说明 |
| `tests/browser/mock-agent-core.js` | 新增 `/summary` Mock、`summaryMode`、summaryRequests |
| `tests/browser/mock-pages.js` | 新增 6 章节长篇夹具 `/p/9001`（含列表/引用/代码/公式/图注） |
| `tests/browser/functional.js` | 长文旧断言改为阶段十分段总结断言 |
| `tests/browser/results-*.json`、`tests/browser/shots/*.png` | 回归与截图产物 |

### 删除文件

无。

## 3. 长文本总结演示

> 说明：以下“模型调用次数”来自流水线真实调度；模型本身使用 Mock/假 Provider，不代表真实 GLM 调用。

### 案例 A：短文本

- 输入：模拟专栏 `/p/2001`，纯文本约 191 字符。
- 策略：`direct`。
- 分块：0。
- 模型调用：1 次（`/chat`，浏览器测试确认不触发 `/summary`）。
- 输出：一句话概括 + 全文摘要 + 核心观点/学习提示。
- 完整性：`complete`。

### 案例 B：中等长度文本

- 输入：单元测试构造 6750 字符、140 段。
- 策略：`chunked_medium`。
- 分块：2。
- 模型调用：3 次（2 个分块 + 1 次全文综合）。
- 输出：结构化全文总结，覆盖两块内容。
- 完整性：`complete`。
- 测试：`agent-core/test/test-summary.js`「中等长度分两段并综合」PASS。

### 案例 C：长篇多章节文章

- 输入：模拟专栏 `/p/9001`「用一年重建学习系统」，纯文本约 6494 字符，9 个标题/章节。
- 策略：`chunked_medium`。
- 分块：9（按章节边界，块序号 1–9，最后一块 `is_last=true`）。
- 模型调用：10 次（9 个分块 + 1 次全文综合）。
- 输出：一句话概括、全文摘要、章节总结、核心观点、重要概念、案例、全文结论、反思问题。
- 完整性：9/9 完成，`coverage_status=complete`，`summary_status=success`。
- 说明：浏览器集成测试中的 `/summary` Mock 固定返回 3 块/4 次调用，用于验证 UI；上面的 9 块/10 次是实际流水线在该夹具上的调度结果。

### 案例 D：真实 GLM 冒烟（非 Mock）

- 短文本：191 字符，`direct`，1 次调用，约 10.2 秒，`provider=glm`、`fallback_level=1`、`coverage_status=complete`。
- 长文本：5091 字符、6 个章节块；`chunked_long`，8 次调用（1 次 direct 失败 + 6 个分块 + 1 次全文综合），约 58.9 秒。6 个分块均由真实 GLM 返回；全文综合调用 12 秒超时，按设计回退本地规则整合，`provider=local`、`fallback_level=3`、`coverage_status=complete`、`summary_status=partial`，warning 明确“未经过全文综合模型”。
- 结论：真实短文本 direct **PASS**；真实长文分块 **PASS**，真实全文综合 **PARTIAL**，不能把本地整合当成真实模型全文综合。

## 4. 模型调用情况

| 项 | 结果 | 说明 |
| --- | --- | --- |
| GLM-4.7-Flash / `/summary` 真实调用 | NOT TESTED | 未切换 `GLM_MODEL=glm-4.7-flash`，不把默认模型结果当 4.7-flash |
| GLM 默认 `glm-4-flash` 短文本 `/summary` | PASS | 真实 Key、direct 策略、10.2 秒、provider=glm、fallback_level=1 |
| GLM 默认 `glm-4-flash` 长文 `/summary` | PARTIAL | 6 个分块真实成功；全文综合 12 秒超时，回退本地规则整合并标记 partial |
| 知乎直答 `/summary` 真实调用 | BLOCKED | 当前额度/可用性不足，未真实调用 |
| 本地预设降级 | PASS | Mock 与单元测试覆盖 `fallback_level=3`、`provider=local` |
| 分块失败重试 | PASS | 单元测试第一次失败、重试成功，`retried_chunks=1` |
| 全文综合失败本地整合 | PASS | 单元测试与浏览器测试均验证，明确标记本地/partial |
| Token 统计 | PARTIAL | 仅有字符估算（`token_estimate:"estimated"`）；真实 usage 缺失时标记 unavailable，不伪造 |
| Mock 测试通过数 | 248 个后端测试 + 9 个 stage10 浏览器测试 | 另有 functional 28、stage9 16、edge 7 |
| 真实模型通过数 | 短文本 direct 1 项 PASS；长文 chunked PARTIAL | 长文 6 块真实返回，全文综合超时后按设计本地整合 |

> 模型配置说明：Agent Core 当前 `GLM.model` 默认仍为 `glm-4-flash`（阶段八既有配置，用于避开高峰过载），可用 `GLM_MODEL` 切回 `glm-4.7-flash`。本阶段未修改主模型定位；真实 `glm-4.7-flash` 长文调用未测试，不能把默认 `glm-4-flash` 的 Mock 结果当作 4.7-flash 真实结果。

## 5. 测试结果汇总

| 测试 | 结果 |
| --- | --- |
| `cd agent-core && npm test` | **248/248 PASS**（14 个测试文件，Mock Provider） |
| `node tests/browser/stage10.js` | **9/9 PASS** |
| `node tests/browser/functional.js` | **28/28 PASS** |
| `node tests/browser/stage9.js` | **16/16 PASS** |
| `node tests/browser/edge-cases.js` | **7/7 PASS** |
| 真实 GLM 短文本 `/summary`（direct） | **PASS**（191 字符，1 次调用，10.2 秒） |
| 真实 GLM 长文 `/summary`（chunked） | **PARTIAL**（5091 字符，6 块成功，全文综合超时→本地整合） |
| 真实知乎长页面 | NOT TESTED |

阶段十浏览器用例覆盖：短文本不误触发长文、长文全文与章节发送、章节/概念/结论渲染、partial 标记、local 不冒充 AI、服务 500 回退、Agent Core 离线区分、取消不产生迟到结果、重复点击只发一次、阶段九想法回归。

## 6. 已知问题

1. **真实模型只完成冒烟，未完成真实知乎页面验收**：短文本 direct 与长文 6 个分块为真实 GLM 调用；真实知乎页面、真实 `glm-4.7-flash`、真实全文综合仍未验收，章节识别与摘要质量仍需真实页面/模型复核。
2. **长文硬上限**：60000 字符、14 块、18 次调用、150 秒；超长文章会截断或 partial，不会静默伪装完整。
3. **无逐块进度**：只显示“正在分段阅读并综合全文…”，未显示“第 N/M 段”，因为当前接口是一次性响应而非流式。
4. **章节定位为启发式**：按标题文本在正文中的顺序定位；重复标题或标题不在正文中时，可能合并/回退到段落分段，不会伪造章节。
5. **Token 为估算值**：未接入真实 tokenizer；供应商 usage 缺失时标记 unavailable。
6. **知识纸条未接长文总结**：属于阶段十三学习助手的衔接项，本阶段未实现。
7. **公式只保留可见文本**，无 OCR；视频仍只处理页面已有文字稿。
8. **`dist/extension` 未重新打包**：当前验证使用源码目录加载扩展。
9. **浏览器测试使用 Edge headless**，非真实 Chrome + 真实知乎页面。
10. **GLM 单请求 12 秒、并发 1**：长文分块串行时，极端情况下可能接近 150 秒总时限。真实长文冒烟中，全文综合调用在 12 秒超时，系统按设计回退本地规则整合并标记 partial；如需真实模型完成全文综合，建议提高单请求超时或降低 aggregate 输出预算，并在真实 Key 下复测。
11. **真实长文只验证到分块与本地整合**：6 个分块由真实 GLM 返回，但全文综合未由真实模型完成，“真实长文全文综合”仍为 PARTIAL，不是 PASS。

## 7. 下一阶段建议

阶段十一可在本阶段基础上做“智能阅读交互界面”：

1. 阅读大纲与章节跳转：把 `sections` 的块偏移映射回原文，支持点击章节定位。
2. 逐块进度：将 `/summary` 改为可轮询任务或 SSE/流式，展示真实的 N/M、失败块与重试。
3. 结果分区折叠：一句话概括、章节、观点、概念、案例、结论分栏/折叠，避免长卡片。
4. 引用溯源：为观点/案例保留 chunk_id 与原文偏移，支持“查看原文”。
5. 知识纸条衔接：用户主动把长文总结保存为纸条（标题/概括/观点/概念/URL/时间），不默认保存全文。
6. 成本面板：展示本次分块数、模型调用数、估算 token、耗时，区分 GLM/知乎/本地。
7. 真实环境验收：用真实 Key 与多篇真实知乎长文回归章节覆盖、partial 判定与总时延。

## 8. 最终结论

1. **是否可以总结长篇知乎专栏？** 可以，代码与 Mock 集成已验证；真实长文本 API 冒烟完成分块（6/6 真实 GLM），但真实知乎长页面尚未验收、全文综合未由真实模型完成，因此状态为 **PARTIAL**。
2. **是否覆盖不同章节？** 可以按章节边界分段并生成章节摘要；章节定位是启发式，真实页面质量待验证，状态 **PARTIAL**。
3. **是否能全文综合归纳？** 可以，分块后执行二次归纳；Mock/假 Provider 下 **PASS**，真实 GLM 下全文综合调用超时、按设计回退本地整合，真实质量 **PARTIAL / NOT TESTED**。
4. **是否能识别不完整总结？** 可以，partial、失败块、本地整合、截断均有明确标记，**PASS**。
5. **是否能控制调用成本？** 有块数/调用数/超时/重试上限与统计，但边界未穷举、token 为估算，状态 **PARTIAL**。
6. **是否保留阶段九全部功能？** 是，stage9 16/16、functional 28/28、edge 7/7，**PASS**。
7. **是否可以进入阶段十一？** 功能与 Mock 验收已完成，代码层面可以进入；但建议先用真实 Key 与真实知乎长文完成一次验收，再正式进入阶段十一。当前结论：**有条件可以**。

## 9. 最终状态

- 阶段十开发：**完成**。
- 阶段十 Mock/本地验收：**PASS**。
- 阶段十真实模型验收：**PARTIAL**（短文本 direct PASS；长文分块 PASS；全文综合超时→本地整合；真实知乎 BLOCKED；真实 `glm-4.7-flash` NOT TESTED）。
- 阶段九与原有桌宠回归：**PASS**。
- 未进入阶段十一，未开始长期记忆/学习计划开发。
