# Stage 41 · 来源分类与来源发现（第三阶段）

本文件记录 Stage 41 第三阶段的实现与证据：来源类型识别 v2、按研究类型生成的一手优先检索词、
执行器中的有界候选回退，以及真实数据复盘。目标不是“多搜几次”，而是**让一手来源更可能被发现、被正确分类**。

- 分类版本：`source-classification-2.0`（`agent-core/exploration/sources.js`）
- 查询模板版本：`web-query-templates-1.0`（`agent-core/exploration/query-templates.js`）
- 接入点：`agent-core/research/executor.js`（`shapeInitialWebQuery`、`runWeb`、`addSources`）
- 复核脚本：`agent-core/scripts/stage41-replay-classification.mjs`（只读）

## 1. 审计发现（阶段一，HEAD `71adba0`）

| # | 现象 | 根因 |
| --- | --- | --- |
| 1 | 新任务一手来源仅 6/78 | `reserveWebSlots()` 在 `maxSources=6` 时只给 Web 留 2 槽，其余被知乎占满 |
| 2 | 15 条 `contentKind=official_doc` 只判出 6 条文档/官方 | `DOMAIN_RULES` 只覆盖约 37 个域名，镜像站（node.org.cn、nodejs.cn）全落 `unknown` |
| 3 | 首页占槽且只能是摘要 | 官网首页被采纳后 `SUMMARY_ONLY`，无法提供可引用正文 |
| 4 | 检索词只有“官方 文档”后缀 | 没有 `site:` 限定、没有按研究类型切换官方/仓库/论文/规范 |
| 5 | 相关性 verdict 直接决定 `evidenceEligible` | 权威性与相关性耦合，降级来源仍进入模型上下文并产生 `unsupported_content_type` 引用 |

## 2. 来源分类 v2

### 2.1 域名规则扩展

新增 documentation 域名：`docs.rs`、`pkg.go.dev`、`docs.npmjs.com`、`helm.sh`、`pytorch.org`、
`tensorflow.org`、`docs.kernel.org`、`kernel.org`、`php.net`、`docs.oracle.com`、`docs.aws.amazon.com`、
`docs.gitlab.com`、`docs.anthropic.com`、`man7.org`。

判定口径保持与既有 taxonomy 一致：官方品牌子站（`developer.mozilla.org`、`learn.microsoft.com`、
`platform.openai.com/docs`、`api-docs.deepseek.com`）仍是 **official**；`documentation` 是纯文档站。

### 2.2 `contentKind` 兜底（新增）

```js
const CONTENT_KIND_FALLBACKS = { official_doc: "documentation", forum_answer: "community" };
export function classifySource({ url, provider, contentType, contentKind }) // -> { sourceType, sourceTypeEvidence, version }
```

- 只有在**域名规则未命中**时才使用 `contentKind`，因此不会把首页/商业页“升级”成一手来源。
- 返回 `sourceTypeEvidence`：`domain` / `content_kind` / `provider` / `none`，并随来源持久化到
  `task.sources[].sourceTypeEvidence`（`research/schema.js`），供审计回溯“为什么这样判”。
- 明确不做的事：不靠标题关键词猜类型、不把 unknown 强行改写成 documentation、不改变 `classifySourceType()` 的既有行为
  （旧调用点与历史报告不受影响）。

### 2.3 真实数据复盘（P1.7-B 78 条来源，只读）

`node scripts/stage41-replay-classification.mjs`：

- 78 条来源中 **9 条由 unknown 变为 documentation**（`content_kind` 证据），全部是 `node.org.cn/docs/...`、
  `nodejs.cn/api/...` 这类官方文档镜像；
- 类型分布：community 40、user_experience 18、documentation **15**（原 6）、unknown **5**（原 14）；
- 判定依据分布：domain 64、content_kind 9、none 5。

即：**漏判的一手文档被找回，而不是把社区内容改判成一手**。历史任务文件未写入（只读脚本）。

## 3. 一手优先的检索词

`buildWebQueries({ topic, query, researchType, limit })`：

| 研究类型 | 查询顺序（有界） |
| --- | --- |
| technology | `<主题> 官方文档` → `<主题> site:github.com` → `<主题> 规范 RFC` |
| academic | `<主题> 论文` → `<主题> site:arxiv.org` → `<主题> review 综述` |
| product | `<主题> 官方 参数` → `<主题> 实测 评测` → `<主题> 价格 配置` |
| topic | `<主题> 官方 说明` → `<主题> 数据 报告` → `<主题> 不同观点` |
| 默认 | `<主题> 官方 文档` → `<主题> 不同观点` → `<主题> 数据 报告` |

- 每条查询带 `kind` 与 `siteLimited` 标记，报告里可以区分“站点限定”与“普通检索”。
- 尾条保留通用兜底（原始查询），避免模板全部落空时“一条都不搜”。
- `shapeInitialWebQuery()` 的整形门槛由 24 字降到 **12 字**：短问句同样会被搜索引擎匹配到门户，
  但极短查询（≤12 字）保持原样，避免把“AI 对齐”这类短词扩成噪声。

## 4. 执行器接入（有界、可解释）

`runWeb()` 的新行为：

1. 队列 = 模板首条 + 模板前 3 条去重，**最多 2 条**；
2. 每条查询**失败时允许原地重试一次**（网络抖动），仍失败才换下一优先候选；
3. 首条查询**有新增来源即停止**，不额外消耗检索；两条都空则停止，不进入第三条；
4. 每个查询的 `searchAttempts` 逐条留痕（`returned / added / failed / relevanceRejected / quotaRejected`）；
5. 全部失败时补一条明确 warning（“工具或网络错误（已按候选顺序重试）”），不把失败吞成“没搜到”；
6. 预算仍由 `maxSearchCount` 与工具预算约束，不引入无限重试。

### 4.1 与 P0-1 查询去重的联动（真实缺陷修复）

阶段三实测发现：模板把“官方 文档”作为初始查询后，自适应轮次的“官方文档：<主题>”会被 P0-1 判为近重复 →
**当初始 Web 因网络失败时，自适应永远无法重试同一意图的查询**（`no_new_queries`）。

修复：只有**成功过**的查询进入自适应去重集合（`searchAttempts.filter(a => !a.failed)`）。全失败的查询允许
在自适应轮次再试一次，仍受每查询重试上限与总预算约束；成功过的查询依旧严格去重。

## 5. 测试

| 套件 | 结果 | 覆盖 |
| --- | --- | --- |
| `test/test-source-classification-v2.js` | 10/10 | 域名命中、docs.rs、官方子站不变、`contentKind` 兜底、首页不升级、provider 证据、unknown 不臆测、与 v1 一致、版本号 |
| `test/test-query-templates.js` | 10/10 | 各类型顺序、`siteLimited`、去重、空主题、上限、`firstWebQuery/nextWebQuery`、版本号 |
| `test/test-stage41-web-discovery.js` | 5/5 | 首条空→第二候选、首条命中不额外检索、两条空即停、逐条留痕、`content_kind` 证据 |
| `test/test-stage41-benchmark.js` | 5/5 | 基准集完整性与枚举合法性 |
| `test/test-source-acquisition.js` | 21/21 | 既有获取策略无回退；失败后自适应仍能重试 Web |
| 全量后端 | **1319/1319 PASS** | 见 `tests/backend-stage41-s2s3b.log` |
| 浏览器 | `stage35` 8/8、`stage37` 8/8、`stage38` 3/3 | 工作台/知识库/Agent 卡片未受影响 |

## 6. 效果与限制

**已证实的改进（可复核）**

- 分类：标注集 15/20 → **20/20**；真实复盘 9 条漏判文档被找回，unknown 14 → 5。
- 查询：类型化一手优先 + 站点限定；首条命中不额外消耗检索（D2 断言 1 次调用）。
- 失败可恢复：初始 Web 失败会原地重试一次，且不会让自适应通道被误判“已检索”。

**未解决/未验证（必须如实标注）**

- **Web 槽位仍只有 2/6**：`reserveWebSlots()` 未改，知乎仍可能占满其余槽位。这是下一阶段（自适应/配额）的内容，
  本阶段没有擅自调整，避免影响既有获取策略与 21 条回归。
- **首页仍会以 `SUMMARY_ONLY` 占槽**：深链替换只覆盖“可发现且合格”的深链（P1.6-C），首页本身无法免费变全文。
- **无新的真实研究任务**：本阶段只做标注集与对历史数据的只读复盘；真实抓取的一手比例变化 **NOT TESTED**
  （需要真实 Bing/知乎/GLM 调用，留到验收阶段一次性跑）。
- **权威性与相关性仍耦合**：`evidenceEligible` 仍取决于相关性 verdict，降级来源会继续产生
  `unsupported_content_type` 引用（第四阶段处理）。
- 关系基准 6 条失败未在本阶段修复（第五阶段）。

## 7. 下一阶段接口

- 第四阶段（引用与证据）：按“来源存在/可访问/有正文/摘录逐字/摘录支持观点”五层拆分统计，并把
  `evidenceEligible` 与相关性 verdict 解耦；引用 stats 直接复用 `report.references[]` + `citationChecks`。
- 第五阶段（自适应）：`reserveWebSlots()` 与配额替换策略一起改，验收指标使用本轮基准的 `sources/relations`
  两组，禁止在无新证据时把 `PARTIAL` 写成 `PASS`。