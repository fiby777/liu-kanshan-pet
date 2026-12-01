# 阶段四十五 P1 审计报告（研究来源 / 全文获取 / 真实环境 / 安全 / 演示）

- 生成时间：2026-12-01
- 审计对象：阶段四十五最终验收报告中的 PARTIAL 项与当前工作区真实代码
- 审计方式：只读阅读代码 + 真实网络探测 + 真实任务快照（`agent-core/.data/research-tasks/*.json`）
- 原则：只处理已确认的 P1；未重写已通过模块；未删除/覆盖用户数据；未执行 Git 写操作

## 1. 研究来源不足：根因（已确认，非推测）

### 1.1 配额切分把知乎卡在 2 条

`agent-core/research/executor.js`：

- `:309-311` `sourceLimitOf(task)` = `Math.min(maxSources, Math.max(3, Number(task.sourceLimit) || 40))`
- `:290-296` `reserveWebSlots(limit)`：`limit >= 4` 时返回 `Math.min(4, Math.max(1, Math.ceil(limit / 2)))`
- `:320-321` 知乎 `providerLimit = Math.max(1, sourceLimit - reserved)`

真实任务 `sourceLimit = 4` → Web 预留 2 → 知乎最多 2 条，其余全部计入 `metrics.rejectedByQuota`。

三个真实任务的 `sourceStats` 证据：

| 任务 | 搜索次数（知乎/Web） | 原始结果 | 采纳来源 | rejectedByQuota |
| --- | --- | --- | --- | --- |
| `research_81b154c73dbe4964962c9210`（基础） | 13（9/4） | 27 | **2** | 25 |
| `research_2405f742e1664d6c8d16346d`（多观点） | 18（14/4） | 42 | **2** | 31 |
| `research_0a25924a385447f589336e57`（深度） | 7（3/4） | 9 | **2** | 6 |

结论：搜索并没有“只返回两条”，而是**大量结果被配额拒收**。

### 1.2 Web 检索在本网络真实不可用

任务 `searchAttempts` 中 4 条 Web 记录全部 `error="fetch failed"`。实测：

| 端点 | 结果 |
| --- | --- |
| `https://www.bing.com/search?q=test` | 302（重定向） |
| `https://cn.bing.com/search?q=test` | 200 / 0.44s |
| `https://html.duckduckgo.com/html/?q=test` | 000 / 超时 12s（不可达） |
| `https://lite.duckduckgo.com/lite/?q=test` | 超时 |
| `https://www.so.com/s?q=...` | 200，但 href 全部为 `so.com/link?m=...` 包装跳转 |
| `https://www.sogou.com/web?query=...` | 首次 200 / 再次 459B（反爬） |
| `https://search.marginalia.nu/...` | 302 |

结论：Bing 是唯一稳定可用的免费搜索；DuckDuckGo 在本网络不可达；不引入新搜索引擎、不引入付费服务。

### 1.3 Bing HTML 结果退化（决定性）

`agent-core/web/search.js` 的 `bingResults()` 只解析 `<li class="b_algo">` 的 `<h2><a>`。实测该端点在以下查询下返回**首字词典页**：

- `大模型 工具调用 架构` → `大（汉语文字）_百度百科`、`汉典`、`汉语国学`
- `大模型 智能体 架构`、`大模型 Agent 架构 实现`、`人工智能 Agent 核心概念` 同类退化
- 可用形态：`大模型`、`大模型 Agent`、`大模型 架构`、`大模型 工具调用`、`人工智能 大模型 应用`、`ai agent architecture`

即：**3 个以上中文分词（或中英混排 3 词以上）时退化为首词词典结果**；相关性过滤正确地拒绝了这些页面（`reject / no_layer_match`），于是整次 Web 搜索失败。

### 1.4 全文获取缺失

- 三个真实任务每来源正文仅 **500 字**（摘要级），`linkDiscoveryAttemptCount = 0`；
- 来源 `provider` 字段未持久化（`undefined`），`sourceType` 统一为 `community`；
- warnings 明确记录：`报告基于部分正文，未获取完整全文`、`Web 初始检索失败：工具或网络错误（已按候选顺序重试）`；
- 结论：**没有全文，就不可能有逐字引用**；引用 0/2 是全文缺失的必然结果，不是校验器错误。

## 2. 其它待办 P1（审计结论）

| 项 | 现状 | 结论 |
| --- | --- | --- |
| 真实浏览器首启（真实 Key） | 阶段四十四有真实后端链路与 Mock UI | 需补真实浏览器全链 |
| Service Worker 真实重启 | 仅存储层设计论证 | 需真实重启验证 |
| Chrome | 未安装（`Program Files`/用户目录均无） | 环境受限则 BLOCKED |
| CORS 扩展 ID 限制 | `ALLOWED_EXTENSION_IDS` 未设置，启动有警告 | 必须收口 |
| Token 文件 ACL | 创建时未显式设 ACL | 必须收口 |
| 真实 12 步演示 | 仅 Mock 6/6 三次 | 需真实单镜 |
| 打包 | `packaging/installer.iss` 的 `AppVersion` 默认 `0.39.0` | 需确认可显式传版本 |
| 数据保护 | 68 任务 / KB 11 条（4 活跃 + 7 软删） | 测试前后哈希对比 |

## 3. 已确认的修复方向（最小改动）

1. `web/search.js`：直连 `cn.bing.com`；请求侧查询整形（去引号/中文标点、最多 3 词、保持词序）；命中字典页特征时用更短查询重试一次，仍失败则如实失败。
2. `research/executor.js`：Web 已真实尝试且无 Web 来源时取消“为 Web 预留”，允许知乎用满 `sourceLimit`（不为数量制造无关来源）。
3. 质量与报告：来源状态分档（full/partial/summary/failed）进入 warnings；独立来源 < 4 时记录 `source_insufficient`。
4. 真实复验：三类主题各 1 个真实任务，记录真实来源数/正文状态/引用匹配/耗时。
5. 安全：CORS 白名单 + Token ACL 创建即收紧。
6. 演示与打包：真实 12 步单镜；仅复验打包参数，不构建新包。

## 4. 未做（明确声明）

- 未引入新搜索引擎/付费服务；未改模型链（GLM-4-Flash → 知乎直答 → 本地预设）；
- 未修改历史研究任务与知识库数据；
- 未重建 0.40 安装包；未执行任何 Git 写操作。
