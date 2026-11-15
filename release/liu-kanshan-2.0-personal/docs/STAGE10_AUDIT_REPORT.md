# 阶段十审计报告：长文本智能总结系统

日期：2026-11-13
审计范围：阶段九实际代码、Agent Core 现有摘要调用链、阶段八统计机制、现有测试。
原则：以实际代码为准，不假设提示词中的示例结构与限制。

## 1. 当前文本处理流程

1. Content Script（`js/content.js`）在用户主动点击后调用 `js/zhihu-reader.js`。
2. `js/zhihu-reader.js` 是兼容包装，实际委托 `js/zhihu-content.js` 的 `extractZhihuContent()`。
3. 提取结果统一为 `content_type/title/author/publish_time/url/content/sections/images/warnings/is_truncated/...`。
4. `js/content.js` 的 `beginPageRead()` 记录 extract，`runPageSummary()` 调用 `CONTENT_API.buildSummaryRequest()` 生成一条 `scene: "zhihu"` 的用户消息。
5. 消息经 `js/agent-api.js` → `background.js` → `POST /chat` → Agent Core 路由/降级 → 返回 `reply`。
6. 前端解析纯文本 `reply`，渲染知识卡片；失败时回退 `SUMMARY_API.generateLocalSummary()`。

## 2. 当前模型输入限制

| 项 | 实际值 | 位置 |
| --- | --- | --- |
| Agent Core 请求体 | 64KB | `config.js` `LIMITS.bodyLimitBytes` |
| 单条消息 | 8000 字符 | `LIMITS.maxMessageChars` |
| 消息总字符 | 20000 | `LIMITS.maxTotalChars` |
| 上下文预算 | 6000 tokens | `CONTEXT.budgetTokens` |
| /chat 总时限 | 30s | `CHAT.deadlineMs` |
| 回复上限 | 1000 字符 | `LIMITS.maxReplyChars` |
| 知乎提取上限 | 8000 字符 | `js/zhihu-content.js` `MAX_CHARS` |
| 发送模型正文 | 7200 字符 | `SUMMARY_CONTENT_LIMIT` / `ZHIHU_CONTENT_LIMIT` |

阶段九在超过 8000 字符时按块截断，并提示「正文已截断」；超过 7200 时只发送前 7200 字符。这正是阶段十要解决的「只总结开头」。

## 3. 当前摘要接口

- 唯一模型接口：`POST /chat`。
- 请求：`{scene, messages, request_id?, session_id?}`。
- 响应：`{reply, pet_state, intent, provider, fallback_level, metadata, usage}`。
- Provider 统一要求：模型返回 JSON 对象 `{reply, pet_state}`，`reply` 为非空字符串且 ≤1000 字符（`providers/parse.js`）。
- GLM Provider 以 `response_format: json_object` 请求，经 p-queue 并发 1、排队/请求各 12s。
- 知乎 Provider 只发送 model/messages/stream，不支持 `max_tokens`。
- 三级降级：GLM → 知乎直答 → 本地预设，全部由 `fallback.js` 处理。

结论：现有 `/chat` 的「单次、1000 字、30 秒」契约无法直接承载多分块长文总结，也无法表达章节、分块状态和完整性。需要一个独立的总结接口与结构化结果，同时保持 `/chat` 原契约不变。

## 4. 当前内容数据结构

阶段九 `extractZhihuContent()` 实际输出：

```js
{
  platform, content_type, title, author, publish_time, url,
  content, sections, images, topics, selected_text, source,
  is_truncated, extraction_status, warnings, char_count,
  confidence, sourceType, message,
  // 兼容字段：success, truncated
}
```

- `content`：纯文本，段落以 `\n\n` 连接、列表以 `\n` 连接。
- `sections`：`{index, title, level, char_count, block_start, block_end}`，保存标题层级与块索引；不含绝对字符偏移。
- `images`：`{alt, caption, section}`。
- `is_truncated`：提取是否因 8000 字符上限被截断。
- 没有段落级绝对偏移、没有代码块标记、没有 Token 统计。

## 5. 长文本处理存在的问题

1. 提取阶段先截到 8000，导致文章后半部分在进入模型前就丢失。
2. 发送阶段再截到 7200，且只有一句警告，没有分段。
3. `/chat` 只允许一条 user 消息、总预算 6000 tokens，无法容纳全文。
4. 模型协议强制 `reply`，无法返回章节/分块/概念等结构化字段。
5. 没有分段器、分块总结、汇总器、完整性校验。
6. 没有单篇文档的调用预算、分块状态、失败块记录。
7. `stats.js` 只统计聊天请求，缺少长文本/分块/调用次数维度。
8. 前端只有单次状态文案，无法展示真实的分段/汇总进度；现有卡片也没有章节、概念、案例、结论区域。
9. 没有取消长任务的协议；现有 `background` 只支持 /chat 取消。

## 6. 可以复用的模块

- 阶段九提取与归一化：`js/zhihu-content.js`（只扩展上限与段落偏移，不重写适配器）。
- 统一卡片与错误分类：`js/content.js` 的 `renderPageCard()`、`finishPageReadError()`、`providerLabel()`。
- 请求桥：`js/agent-api.js`、`background.js` 的超时/取消/错误归一化结构。
- 模型路由：`fallback.js` 的三级顺序、`quotaMonitor`、`p-queue`。
- 安全提示词：`prompts.js` 的不可信内容边界、禁止执行页面指令。
- 统计：`stats.js` 的持久化、token 真实性规则。
- 本地摘要：`js/summary.js` 作为模型完全不可用时的兜底（必须标注本地规则）。

## 7. 需要新增的模块

- `agent-core/summary/segmenter.js`：文本统计、策略选择、章节/段落/句子分段。
- `agent-core/summary/pipeline.js`：分块总结、汇总、最终结构、失败块处理、本地兜底。
- `agent-core/summary/parser.js`：从模型文本中安全解析 JSON 摘要。
- `/summary` 接口（名字可调整）：接收全文与元数据，返回结构化总结。
- Provider 原始文本能力：在 `providers/glm.js` / `zhihu.js` 增加 `complete()`，不经过 `{reply}` 协议。
- 前端长文本分支：提取上限提升、`/summary` 调用、进度状态、结构化卡片、取消。
- 统计扩展：`summary` 维度（短/中/长、分块、调用、失败、耗时）。
- 测试：`agent-core/test/test-summary.js`、`tests/browser/stage10.js`、Mock 长文夹具。

## 8. 需要修改的文件

| 文件 | 修改 |
| --- | --- |
| `agent-core/config.js` | 新增 `SUMMARY` 预算与分段配置 |
| `agent-core/server.js` | 新增 `/summary` 路由；大请求体仅对该路由放宽；错误映射 |
| `agent-core/providers/glm.js` | `complete()` 原始文本能力 |
| `agent-core/providers/zhihu.js` | `complete()` 原始文本能力 |
| `agent-core/stats.js` | 长文本统计字段与 `recordSummary()` |
| `agent-core/fallback.js` | 可选导出/复用降级调用（不改变 /chat 行为） |
| `js/zhihu-content.js` | 可配置提取上限；段落偏移用于分段 |
| `js/content.js` | 长文本分支、进度、取消、结构化卡片 |
| `js/agent-api.js` | `summary()` 请求与取消 |
| `background.js` | `/summary` 转发、超时、校验 |
| `tests/browser/mock-agent-core.js` | `/summary` mock 与分块响应 |
| `tests/browser/mock-pages.js` | 多章节长文、代码/公式/引用夹具 |
| `tests/browser/functional.js` | 长文旧断言更新为阶段十行为 |

## 9. 潜在兼容性风险

1. 提升提取上限会改变阶段九「长文截断」测试的预期；需同步更新测试，但保留截断字段与提示能力（超过新上限时仍截断）。
2. `/summary` 响应体积可能较大，需限制总输出并做字段校验。
3. GLM 默认 `glm-4-flash` 是阶段八既有配置；本阶段不改变主模型定位，但真实模型测试仍需在可用 Key 下另行执行。
4. 分块串行调用会增加耗时；必须设置总时限、最大块数、最大调用数，并在超时后返回 partial。
5. 旧前端若只认识 `reply`，不能直接消费 `/summary`；阶段十前端会显式分支，`/chat` 保持原样。
6. 取消需要贯穿 background → server → provider；若上游不支持硬取消，至少停止发起新分块并标记 cancelled。

## 10. 审计结论

阶段九的提取、适配器、统一结构与安全边界可以复用；真正的缺口在「提取上限、分段、结构化分块总结、汇总校验、预算/统计、前端长文体验」。阶段十应新增独立 Summary Pipeline 与 `/summary` 接口，不能把长文硬塞进 `/chat`，也不能重写阶段九适配器。
