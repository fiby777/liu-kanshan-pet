# 阶段四十审计报告：通用知识探索引擎

> 审计对象：当前工作区 `C:\Users\郑铄林\Desktop\liu-kanshan-pet`
> 项目版本：0.40.0
> 审计时间：2026-11-22
> 本报告只记录实际代码、接口、运行结果；未实际执行的项目标为 NOT TESTED。

## 1. 结论摘要

当前项目已经具备**可用的研究任务执行底座**：

- Agent Runtime + 持久化 Task Store + DAG + 暂停/恢复/取消/重试；
- Research 执行器：搜索 → 逐篇分析 → 13 节正式报告；
- 多观点/证据/引用字段与 KB 图关系基础；
- 知识探索工作台、研究报告 UI、Windows 安装包。

但它还不是阶段四十要求的“通用知识探索引擎”，关键缺口是：

1. 观点缺少前提、适用范围、来源/证据绑定和观点关系；
2. Research 执行器没有“知识缺口 → 补充查询 → 再评估”的自适应循环；
3. 报告级引用校验未转化为可浏览的 claim → evidence → viewpoint → source 证据链；
4. 没有通用研究类型（话题/产品/商品/技术/学习资料/知识整理）与维度选择；
5. 没有乒乓球拍商品研究的真实闭环；
6. 价格/电商数据、官方赛事规则均没有可靠来源，必须标 BLOCKED/NOT TESTED。

## 2. 当前真实架构

```
MV3 扩展（原生 JS）
  js/content.js                 桌宠、聊天、四入口、研究/知识/学习/设置入口
  js/knowledge-workspace.js     知识探索工作台（工作台/发现/报告/Agent/知识库/设置）
  js/knowledge.js               知识分析
  js/research.js                研究任务与报告
  js/knowledge-space.js         个人知识库/图谱
        │ chrome.runtime / Agent Core HTTP
        ▼
Agent Core（Node 20 + Express + ESM）
  server.js
  agent/runtime.js              Task Store、DAG、工具执行、验证
  agent/dag.js                  依赖校验/ready/blocked
  agent/tools.js                31 个白名单工具
  research/*                    研究解析/计划/执行/报告
  knowledge/*                   分析、比较、正式报告
  kb/*                          资产/专题/标签/关系/图谱/沉淀
  zhihu/*                       CLI 搜索/热榜/问答/文章（缓存）
  web/*                         Bing/DDG 搜索、受限网页抓取
  migrations/*                  0.39.0 数据迁移
        ▼
.data + %LOCALAPPDATA%\LiuKanshan（用户数据）
```

## 3. Agent Runtime 能力

| 能力 | 状态 | 证据/限制 |
|---|---|---|
| 任务持久化 | PASS | `.data/agent/tasks.json`，重启非终态标记 `interrupted` |
| 队列/并发 | PASS | `maxConcurrent=1`，queued→running 实测 |
| 暂停/恢复/取消/重试 | PASS | Agent API + 生命周期测试 |
| DAG 依赖 | PASS | `dag.js` 校验/ready/blocked；stage38 3/3 |
| 工具白名单/参数/超时 | PASS | 31 工具；集中配置 |
| 写入后验证 | PASS | verifier 读回 learning_tasks/plans/focus |
| 动态重规划 | PARTIAL | 计划可生成，但工具结果驱动的二次规划未形成完整闭环 |
| 复杂意图理解 | PARTIAL | 关键词分类 + 有限同义归一；无槽位/置信度 |

限制：`maxSteps=12`、`maxToolCalls=10`、任务 180s，超过即部分完成；简单写任务仍调用一次 final 模型。

## 4. 工具注册与执行

31 个工具覆盖：

- 知乎：search/global_search/hot/get_question/get_answer/get_article
- 知识分析：analyze_content/compare_answers/generate_report/analyze_evidence/research_generate_report
- KB：search/get_asset/list_topics/list_tags/get_relations/get_reports/get_cards/suggest_relations/save_asset
- 学习：tasks/plans/focus/records/reviews/note
- 通用：tasks_list/memory_search/page_context/web_search/web_fetch

状态：**PASS**（工具定义/参数/白名单/超时/写权限测试通过）。
限制：只有知乎与 Bing 搜索；无商品/电商/价格专用工具；`web_fetch` 仅公开页面。

## 5. DAG 调度

- `validateDag` 检测空计划、重复/缺失 ID、自依赖、未知依赖、DFS 循环。
- Runtime while 循环计算 ready/blocked；失败后继 blocked；取消保留 completed。
- 无显式依赖的旧计划按原数组形成单链，保持旧顺序语义。
- 状态：**PASS**（DAG 9/9、runtime/lifecycle 合计 27/27）。

## 6. 知乎搜索能力

- CLI：`zhihu-cli 0.6.3`，已认证；路径 `C:\Users\郑铄林\AppData\Local\ZhihuCLI\current\zhihu-cli.exe`。
- 实际命令：search/hot/question/answer/knowledge/me/quota；**无按 URL 获取全文命令**。
- 配额：搜索/全网 5000、热榜 100、问题发现 100、直答 100、知识库 500。
- `zhihu_search` 返回官方 `ContentText`（PARTIAL_TEXT，约 1k 字），不是完整正文；`zhihu_global_search` 结果仍多为知乎内容。
- 页面 DOM 正文依赖用户主动在浏览器打开并缓存；不能自动读取 Cookie。
- 状态：**PARTIAL**。真实来源 URL 可用，全文获取受限。

## 7. 全网搜索

- `web/search.js`：Bing HTML 主、DDG 备；实测 Bing 返回 3 条真实结果。
- `web/fetch.js`：仅 http/https、拒绝私网/凭证、DNS 复核、手动重定向、2MB/15s。
- 状态：**PARTIAL**（搜索可用；网页抓取依赖站点可公开访问，无反爬/登录绕过）。
- 无电商 API；价格只能来自公开网页或知乎讨论，必须标注来源/时间/配置。

## 8. 多观点分析

- `knowledge/schema.js` 有 viewpoint/evidence/classifications/consensus/disagreements。
- 现有 viewpoint 字段：content、explanation、type、arguments、limitations、confidence、source。
- `compareContents` 能返回共识/争议/证据。
- 缺口：
  - 无 premises/scope/sourceIds/evidenceIds；
  - 无 supports/opposes/supplements/conflicts/different_premises/different_scope 关系边；
  - 无法结构化区分“真冲突”和“前提/范围不同”；
  - 观点与 KB 资产不绑定。
- 状态：**PARTIAL**。

## 9. 证据链

- 报告有 references、evidence、citationChecks、quality；`validateReportCitations` 校验 sourceId/URL/摘录。
- 摘要来源的摘录无法验证时标 unverified；全摘要报告不会冒充全文。
- 缺口：证据只在报告数组；KB 图谱未建立 claim→evidence→viewpoint→source；UI 不能沿结论逐层追溯；unverified/insufficient 展示较弱。
- 状态：**PARTIAL**。

## 10. 知识库与图谱

- `kb/schema.js`：12 类资产、12 类关系、软删除、来源去重、专题/标签、图谱、检索。
- `depositResearch`：报告 + 卡片 + 观点 + derived_from；主题归入会同步资产 topicIds。
- 缺口：不生成 source/evidence 节点及完整关系；观点关系未沉淀；图谱 UI 只显示有限图。
- 状态：**PARTIAL**。

## 11. 前端工作台

- `js/knowledge-workspace.js`：六 tab，研究创建/轮询/时间线、发现、报告、Agent、KB、设置。
- 支持报告 13 节、来源质量、多观点、证据、引用、收藏/重命名/专题/删除/导出。
- 缺口：无知识缺口列表、探索轮次、为什么补充搜索、claim-evidence 交互；研究计划只有步骤，不显示自适应原因。
- 状态：**PARTIAL**。

## 12. 可直接复用

- Agent Runtime、持久化 Task Store、DAG、工具白名单/预算/验证。
- Research task schema/service/executor/report 基础。
- Knowledge schema/engine。
- KB assets/relations/graph/deposit。
- 知识工作台、报告/多观点/证据组件。
- Windows 安装/迁移框架（不改）。

## 13. 需要修复/新增

**修复**

- Research executor 没有使用 planner 的依赖与 gap 结果；
- `supplement` 仅失败重试，不是知识缺口驱动；
- 观点 schema 缺 premises/scope/source/evidence 绑定；
- KB deposit 未落来源/证据/观点关系；
- 报告证据链在 UI 中不可交互追溯。

**新增**

- `agent-core/exploration/`：viewpoint、relation、gap、adaptive、research-type。
- 通用研究类型与维度选择（话题/产品/商品/技术/学习资料/知识整理）。
- 自适应探索轮次与停止条件、预算。
- 证据链数据结构与 KB 映射。
- 工作台研究缺口/轮次/证据链展示。
- 乒乓球拍 Demo 与真实/受限测试。

## 14. 风险

| 风险 | 状态 |
|---|---|
| 知乎官方搜索只有部分正文 | BLOCKED（全文需用户页面缓存） |
| 无价格/电商 API | BLOCKED（只能公开网页/讨论） |
| 官方黑客松 S3 资格/规则未核查 | NOT TESTED（需官方确认，不得自行认定） |
| 真实模型新能力测试 | NOT TESTED |
| 浏览器全回归本阶段未重跑 | NOT TESTED |
| 无代码签名 | 已知限制（阶段39） |

## 15. 测试基线

- 后端：`npm test` **516/516 PASS**（471 主 + 7 knowledge + 4 HTTP + 9 KB + 25 learning/agent）。
- `stage38` 3/3；阶段39安装器/迁移有独立报告。
- 本阶段**尚未新增真实模型/真实知乎/真实价格测试**。

## 16. 比赛开发优先级

1. 多观点数据模型 + 关系判定 + 证据绑定（P0）。
2. Research 自适应 gap → 补充搜索 → 再评估（P0）。
3. 证据链在报告/KB/工作台贯通（P0）。
4. 通用研究类型 + 乒乓球拍 Demo（P1）。
5. 工作台缺口/轮次/证据链展示（P1）。
6. 比赛材料、规则核查（P1，需官方信息）。

## 17. 审计结论

**阶段四十当前基线：PARTIAL。**

可复用的底座足够，不能重写 Runtime/DAG/KB。下一步应优先把“多观点关系、自适应探索、证据链”做成真实数据结构与流程，再以乒乓球拍 Demo 验证通用研究能力。真实全文/价格/赛事资格必须如实标记 BLOCKED 或 NOT TESTED。
