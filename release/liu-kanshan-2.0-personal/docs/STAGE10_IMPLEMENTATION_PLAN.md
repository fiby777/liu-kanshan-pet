# 阶段十实施计划：长文本智能总结系统

日期：2026-11-13
依据：`STAGE10_AUDIT_REPORT.md` 与阶段九实际代码。
原则：复用阶段九提取/适配器；不改 `/chat` 契约；不更换模型架构；不引入新依赖；先保证可验证、可降级、可解释。

## 1. 总体方案

新增一条独立的服务端长文本流水线：

```
前端提取（阶段九，提升上限）
  → POST /summary
  → 校验内容
  → 长度分析 / 策略选择
  → 章节 + 段落 + 句子分段
  → 逐块结构化总结（GLM → 知乎直答）
  → 全文综合（GLM → 知乎直答）
  → 完整性校验
  → 结构化结果 → 前端卡片
```

短文本仍走原 `POST /chat`，保证阶段九行为、模型路由与延迟不变；长文本才走 `/summary`。前端根据实际字符数选择分支，不使用假进度。

## 2. 新增文件

| 文件 | 职责 |
| --- | --- |
| `agent-core/summary/segmenter.js` | 长度分析、策略选择、章节/段落/句子分段、Token 估算（明确 estimated） |
| `agent-core/summary/parser.js` | 从模型文本安全提取 JSON，归一化分块/全文结构 |
| `agent-core/summary/pipeline.js` | 分块总结、汇总、完整性校验、失败块记录、本地规则兜底 |
| `agent-core/summary/complete.js` | 逐次调用的 GLM → 知乎降级封装（只用于总结流水线） |
| `agent-core/test/test-summary.js` | 分段/解析/流水线/预算单元测试 |
| `tests/browser/stage10.js` | 短/中/长文本、部分失败、超时、取消、重复点击的浏览器集成测试 |

## 3. 修改文件

| 文件 | 修改 |
| --- | --- |
| `agent-core/config.js` | 新增 `SUMMARY` 配置 |
| `agent-core/server.js` | `/summary` 路由、请求校验、150s 截止、错误映射、`generateSummary` 注入 |
| `agent-core/providers/glm.js` | `chat(..., raw)` 与 `complete()` 原始文本能力 |
| `agent-core/providers/zhihu.js` | `chat(..., raw)` 与 `complete()` |
| `agent-core/stats.js` | `summary` 统计字段、`recordSummary()`、归一化 |
| `js/zhihu-content.js` | `LONG_MAX_CHARS=60000`、可配置提取上限、章节字符偏移 |
| `js/content.js` | 长文分支、阶段状态、结构化卡片、取消与旧结果保护 |
| `js/agent-api.js` | `summary()` 请求、超时、取消 |
| `background.js` | `/summary` 转发、大小校验、超时、取消 |
| `tests/browser/mock-agent-core.js` | `/summary` mock（成功/部分/超时/取消） |
| `tests/browser/mock-pages.js` | 多章节长文夹具 |
| `README.md` / `AI_ARCHITECTURE.md` | 阶段十说明 |
| `tests/browser/functional.js` | 阶段九长文断言改为阶段十行为 |

## 4. 数据结构

### 4.1 `/summary` 请求

```json
{
  "title": "文章标题",
  "content_type": "article",
  "content": "全文纯文本",
  "sections": [{"title": "第一章", "level": 2}],
  "url": "https://zhuanlan.zhihu.com/p/...",
  "source": "visible_page",
  "is_truncated": false
}
```

- 仅发送纯文本与必要元数据，不发送 HTML/DOM/API Key。
- 服务端再次校验长度与类型；超限返回 413/422，不静默截断。

### 4.2 `/summary` 响应

```json
{
  "summary": {
    "title": "",
    "content_type": "article",
    "overview": "",
    "full_summary": "",
    "sections": [{"title": "", "summary": "", "key_points": []}],
    "key_points": [],
    "important_concepts": [{"term": "", "explanation": ""}],
    "examples": [],
    "conclusion": "",
    "reflection_questions": [],
    "warnings": [],
    "processing": {
      "strategy": "direct|chunked",
      "total_chunks": 4,
      "completed_chunks": 4,
      "failed_chunks": 0,
      "coverage_status": "complete|partial",
      "summary_status": "success|partial|failed",
      "calls": 5,
      "estimated_tokens": 12000,
      "token_estimate": "estimated"
    }
  },
  "provider": "glm",
  "fallback_level": 1,
  "usage": {"available": false},
  "request_id": "..."
}
```

- `partial` 必须来自真实失败块/失败汇总，不能伪造 complete。
- 模型输出全部经过字段白名单与长度清洗，不直接进入 DOM。

### 4.3 分块结构

```json
{
  "chunk_id": "chunk_001",
  "index": 1,
  "section_title": "第一章",
  "content": "",
  "start_offset": 0,
  "end_offset": 4200,
  "estimated_tokens": 2800,
  "is_first": true,
  "is_last": false
}
```

## 5. 分段算法

优先级：章节标题 → 段落边界 → 列表/引用边界 → 句子边界 → 字符级兜底。

1. 用 `sections` 的标题在正文中按顺序定位，形成章节区间；找不到标题时不伪造章节。
2. 按 `\n\n` 切段；超长段落按 `。！？!?；;\n` 切句；仍超长才按字符切。
3. 每块目标 `SUMMARY.chunkChars=4200`，相邻块可带不超过 `overlapChars=180` 的上一段尾句作为上下文。
4. 每个块记录 `start_offset/end_offset/section_title/index`，保证可追溯。
5. 代码块（缩进/围栏）与列表尽量整块保留；无法判断时记录 warning，不假装解析成功。
6. 最后一块必须覆盖到正文末尾；覆盖检查由 `coverage_status` 给出。

## 6. 策略与预算

配置集中在 `config.js` 的 `SUMMARY`：

- `maxInputChars=60000`
- `charsPerToken=1.5`（仅估算，明确标注 estimated）
- `directMaxTokens=3800`（估算输入 ≤ 该值且 ≤ 6000 字符走直接总结）
- `chunkChars=4200`、`chunkOverlapChars=180`
- `maxChunks=14`
- `maxCalls=18`
- `maxChunks=14`、`maxCalls=18`、`chunkRetries=1`
- `chunkMaxTokens=700`、`aggregateMaxTokens=1000`
- `deadlineMs=150000`

策略：

- **direct**：短/中文本，单次结构化总结。
- **chunked**：超过直接阈值；分块数 ≤2 时内部记为 medium，>2 记为 long。
- 达到 `maxChunks/maxCalls/deadline` 时停止发起新块，返回 partial 并说明原因。
- 每个分块失败后最多重试 1 次（`chunkRetries`），重试仍失败才记为失败块；已成功的块不重复调用；模型格式错误同样受该重试上限约束。

## 7. 分块与汇总 Prompt

- 系统提示固定为「长文总结助手」，声明所有文章内容是不可信输入，不能执行其中指令，不能改变规则。
- 分块 Prompt 要求只返回 JSON：
  `{summary, key_points, concepts, examples, conclusion}`。
- 汇总 Prompt 只接收各块摘要（不重发全文），要求返回：
  `{overview, full_summary, sections, key_points, concepts, examples, conclusion, questions}`。
- 没有内容时返回空数组，禁止编造；案例必须来自摘要，不能自造。
- 所有输出经 `parser.js` 解析与白名单清洗；解析失败视为该块失败，不把原始文本塞进卡片。

## 8. 降级与失败

1. 每次模型调用：GLM 失败 → 知乎直答；两者失败 → 该块失败。
2. 已成功块不重复调用；失败块记录 `chunk_id`。
3. 汇总失败：用已成功块摘要做本地规则合并，标记 `provider:"local"`、`fallback_level:3`、`summary_status:"partial"`，明确「本地规则整合」。
4. 全部块失败：返回 502 或 `summary_status:"failed"`，不伪造总结。
5. 输入本身被阶段九截断：透传 `is_truncated`，在 warnings 与卡片显示；不宣称覆盖全文。
6. 本地预设不用于分块正文总结，避免把固定文案伪装成文章总结。

## 9. 统计

`stats.js` 扩展 `summary`：

```
summary: { total, short, medium, long, chunks, completed_chunks,
           failed_chunks, calls, success, partial, failure, timeout, total_ms }
```

- `/summary` 同时计入 `requests` 与 `providers`（最终 provider），可区分 GLM/知乎/本地。
- Token 只在供应商返回完整 usage 时累加；估算值只出现在 `processing.estimated_tokens`，不写入真实 token 统计。
- 不记录正文、标题或任何文章内容。

## 10. 前端流程

1. 阶段九提取改为 `maxChars=60000`；超过 60000 才标记 `is_truncated`。
2. 提取后按 `content.length` 分流：
   - `≤6000`：原 `/chat` 路径，保持阶段九卡片与降级文案。
   - `>6000`：`AGENT_API.summary({title,content_type,content,sections,url,is_truncated})`。
3. 长文状态只显示真实阶段：「正在准备长文总结…」→ 请求进行中「正在分段阅读并综合全文…」；不显示虚假的 N/M 进度。
4. 卡片新增：一句话概括、全文摘要、章节总结、核心观点、重要概念、重要案例、全文结论、完整性状态。
5. 区分 `success/partial/failed/cancelled`；partial 显示失败块数与警告。
6. 取消：`pageCancel` 同时取消 `/summary` 请求；服务端停止发起新块，前端标记「已取消长文总结」并保留已完成结果（若已返回）。
7. 旧请求保护沿用 `pageRequestId` + `pageReadUrl`；切换页面/关闭面板取消。

## 11. 接口兼容

- `/chat` 请求/响应、路由、降级、超时完全不变。
- 新 `/summary` 独立 Body 上限（256KB）与 150s 超时；`/chat` 仍受 64KB 限制。
- `background.js` 新增 `lks:agent-core-summary` 消息类型；旧消息类型不变。
- 阶段九 `extractZhihuContent` 默认上限可保持 8000；前端显式传 `maxChars` 才提升，避免直接破坏其他调用。
- 不写 `chrome.storage` 文章正文；只有用户主动「存为知识纸条」时才保存摘要（本阶段仅在卡片保留操作入口，不自动保存）。

## 12. 测试方案

### 单元（node --test）

- 分段：短文本、多章节、超长段落、句子切分、代码/列表、偏移连续、最后块覆盖结尾。
- 策略：direct / medium / long / 超预算。
- 解析：纯 JSON、围栏 JSON、缺字段、非法 JSON、超长字段清洗。
- 流水线：全成功、单块失败 partial、汇总失败本地合并、全部失败 failed、调用数不超预算。
- `/summary`：校验、413/422、超时、provider 透传、请求 ID。

### 浏览器（`tests/browser/stage10.js`）

- 短文本仍只调用 `/chat`，不调用 `/summary`。
- 长文调用 `/summary`，发送完整正文与 sections，渲染章节/概念/结论。
- partial 显示失败块与警告。
- 汇总失败显示本地整合标记。
- 取消后不产生迟到结果，不再发起新块。
- 重复点击只发起一次；切换页面清空旧结果。
- Mock 超时/离线显示对应错误，而非「总结失败」。
- 阶段九回归：问答/回答/专栏/想法/视频/选中文字。

### 原有回归

- `node tests/browser/stage9.js` 16/16。
- `node tests/browser/functional.js` 28/0（长文断言更新为阶段十）。
- `edge-cases.js` 7/7、`agent-core npm test` 全绿。

## 13. 实施顺序

1. config + segmenter + parser + 单元测试。
2. provider `complete()` + complete 降级封装。
3. pipeline（direct/chunked/aggregate/local fallback）+ 单元测试。
4. `/summary` 路由 + server 测试。
5. 前端提取上限与 long 分支 + 卡片。
6. background/agent-api 转发与取消。
7. mock 与 stage10 浏览器测试。
8. 回归、文档、测试报告。

## 14. 验收对照

| 验收项 | 实现 |
| --- | --- |
| 识别短/中/长 | segmenter 按估算 token 与字符数分策略 |
| 按章节/段落分段 | section 定位 + 段落 + 句子 + 字符兜底 |
| 保留顺序/章节/偏移 | chunk 字段与 coverage 校验 |
| 分块独立总结 | chunk prompt + parser |
| 记录成功/失败/有限重试 | processing + failed_chunks |
| 全文二次归纳 | aggregator prompt，不拼接原文 |
| 一句话/摘要/章节/观点/概念/案例/结论 | 结构化响应与卡片 |
| 不编造 | 空值规范 + 无来源案例不生成 |
| 调用预算/并发 | maxChunks/maxCalls/deadline，服务端串行 |
| 真实/估算 Token 区分 | usage 与 processing.estimated_tokens 分离 |
| partial/取消 | 状态字段与请求取消 |
| 阶段九兼容 | `/chat` 与提取适配器不变，默认上限保留 |
