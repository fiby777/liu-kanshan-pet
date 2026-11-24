# 阶段四十实施计划：通用知识探索引擎

> 前置：`STAGE40_AUDIT_REPORT.md`
> 原则：复用阶段三十四/三十五/三十七/三十八的 Research、Agent Runtime、DAG、KB、工作台；不重写 Agent Runtime，不新建数据库。
> 第一轮只完成审计和本计划；用户确认后再编码。

## 1. 目标拆分

| 交付 | 实现方式 | 验收 |
|---|---|---|
| 多观点认知引擎 | 扩展 knowledge viewpoint schema + 新 exploration 关系分类 | 前提/范围/来源/证据/关系可结构化输出 |
| 自适应探索 Agent | 扩展 research executor，增加 gap → 补充查询 → 再评估循环 | 预算内补充、可停止、可追溯每轮 |
| 可追溯证据链 | 报告 evidence → KB evidence/viewpoint/source 关系 → 工作台交互 | 报告结论可追到来源/摘录 |
| 通用主题研究 Agent | 研究类型/维度选择 + 现有 Research/Agent 工具 | 话题/产品/商品/技术/学习资料/知识整理 |
| 乒乓球拍 Demo | 商品研究模板 + 真实知乎/公开网页；缺价格标 BLOCKED | 真实来源/配置/价格状态/局限 |
| 工作台升级 | 复用知识工作台，新增缺口/轮次/证据链视图 | 不重做整体 UI |
| 比赛材料 | 产品说明、Demo 脚本、路演大纲 | 基于真实测试，不含虚构 |

## 2. 复用边界

**直接复用**

- `agent-core/agent/runtime.js`、`task-store.js`、`dag.js`、`tools.js`、`verifier.js`。
- `agent-core/research/{schema,service,executor,planner,decomposer,task-store,content-store}.js`。
- `agent-core/knowledge/{schema,engine,research-report}.js`。
- `agent-core/kb/{schema,service,store}.js`。
- `agent-core/zhihu/*`、`agent-core/web/*`。
- `js/knowledge-workspace.js`、`js/research.js`、`js/knowledge.js`、`js/knowledge-space.js`。
- 阶段39安装/迁移/版本框架。

**不新增**

- 新 Agent Runtime、新 DAG、新图数据库、新模型路由、新供应商、Electron。
- 独立价格抓取服务或电商私有接口。

## 3. 新增模块

### 3.1 `agent-core/exploration/schema.js`

- `VIEWPOINT_RELATIONS = supports|opposes|supplements|conflicts|different_premises|different_scope|different_definitions|insufficient_evidence|unknown`
- `EVIDENCE_STATUSES = multiple_sources|single_source|contested|insufficient|unverified|source_unavailable`
- `normalizeViewpoint`：
  - `id/claim/subject/premises[]/arguments[]/examples[]/scope[]/sourceIds[]/evidenceIds[]/confidence/limitations`
- `normalizeEvidence`：
  - `id/sourceId/sourceTitle/sourceUrl/sourceType/author/publishedAt/retrievedAt/excerpt/supportsViewpoints[]/opposesViewpoints[]/limitations[]/status`
- `normalizeViewpointRelation`：
  - `from/to/type/rationale/confidence`
- `normalizeResearchType`：
  - `topic|product|commodity|technology|learning_material|knowledge_map`
- 只新增纯函数/结构，不建存储。

### 3.2 `agent-core/exploration/viewpoints.js`

- `extractViewpoints(analyses, sourceMap)`：**只从逐篇分析的结构化结果提取**，不直接臆造原文。
- 去重（claim 归一化/相似度），sourceIds/evidenceIds 回填。
- 观点无法绑定来源时 `verificationStatus=unverified`。
- 与 `knowledge/viewpoint` 兼容，不替换现有字段。

### 3.3 `agent-core/exploration/relations.js`

- `classifyRelations(viewpoints)`：规则优先（共享来源/相反关键词/前提/范围），模型仅辅助不确定对。
- 明确区分：
  - 真冲突（同前提同范围相反主张）
  - 前提不同
  - 范围不同
  - 互补
  - 证据不足
- 输出关系边与理由；不把“不同意见”自动判为冲突。
- 关系同时用于报告和 KB。

### 3.4 `agent-core/exploration/gaps.js`

识别：

- 观点无证据/单一来源；
- 冲突未解决；
- 概念未解释；
- 关键数据缺失（价格/参数）；
- 来源重复；
- 时间过旧；
- 研究范围未覆盖。

输出 `{id,type,description,relatedViewpointIds,queryCandidates[],priority,blockedReason}`。

### 3.5 `agent-core/exploration/adaptive.js`

- 控制 loop：
  1. 初始搜索/分析；
  2. 提取观点/证据；
  3. `detectGaps`；
  4. 生成 0–3 个补充查询，去重；
  5. 搜/抓/分析；
  6. 重算观点/关系/质量；
  7. 判断停止。
- 停止条件：目标覆盖、主要冲突已识别、补充收益低、预算耗尽、超时、用户取消。
- 预算集中在 `agent-core/exploration/config.js`：
  - `maxRounds=3`
  - `maxSearchesPerRound=3`
  - `maxTotalSearches=6`
  - `maxToolCalls=10`（复用 Agent 预算）
  - `maxDurationMs=180000`
  - `maxResultsPerSearch=6`
  - `maxModelCalls` 与现有模型调度协调
- 每轮持久化 `round/gaps/queries/results/stopReason` 到 research task；前端可看到。
- 禁止相同 query 重复、禁止超过 3 轮。

### 3.6 `agent-core/exploration/research-types.js`

- `detectResearchType(goal)`：规则 + 有限模型；输出 type、confidence、missingSlots。
- 维度模板：
  - topic：观点/论据/前提/范围/争议/证据
  - product/commodity：价格/配置/性能/适用人群/优缺点/性价比
  - technology：架构/能力/成本/复杂度/适用场景/局限
  - learning_material：难度/覆盖/练习/评价/适合阶段
  - knowledge_map：概念/前置/关系/学习顺序
- 用户未给预算/打法/水平时询问或声明默认假设，不擅自推断。
- 商品研究强制区分成品拍/底板/胶皮/配置。

### 3.7 `agent-core/exploration/evidence.js`

- `buildEvidenceChain({sources,analyses,viewpoints,relations})`：
  - 生成 evidence；绑定 sourceId/URL/摘录/支持/反对观点；
  - 重复转载/相互引用识别为同一来源组；
  - 状态：multiple/single/contested/insufficient/unverified/unavailable；
  - 无来源结论保留但标 unverified/推断，不冒充事实。
- 输出 `evidence[]`、`viewpointRelations[]`、`quality`。

## 4. Research/Agent 集成

- `research/schema.js`：新增 `explorationPlan`（rounds）、`viewpointRelations`、`evidenceChain`、`researchType`、`adaptiveStopReason`。
- `research/executor.js`：
  - 初始计划 → 自适应 loop；
  - 每轮补充查询作为动态步骤/子任务；
  - 复用 `submitTask`/`knowledge_analyze_content`；
  - 报告生成输入 viewpoints/evidence/relations；
  - 保留全失败 no-report 和 summaryOnly 规则。
- 不直接把自适应研究塞进 Agent Runtime 通用 DAG；Agent 仍是任务入口，研究内部轮次是 research pipeline（避免双层 DAG 重复）。若需要跨工具任务，调用现有 `/agent/run`。
- `research-report.js`：新增证据链/观点关系/来源组字段；13 节兼容。
- `kb/service.js` `depositResearch`：
  - 报告/卡片/观点；
  - 新增/关联 source（映射到 zhihu_* / web_article asset）和 evidence asset；
  - relations：report derived_from viewpoint；viewpoint supported_by evidence；evidence cites source；viewpoint relation edges；
  - 按 taskId 幂等，避免重复节点。

## 5. API 设计

复用 `/research/tasks*`，新增可选 body/response 字段，不破坏旧调用：

- POST `/research/tasks`：`researchType?`、`maxRounds?`、`maxSearches?`、`assumptions?`
- GET task：`researchType`、`explorationPlan.rounds`、`viewpoints`、`viewpointRelations`、`evidenceChain`、`adaptiveStopReason`
- 报告元数据沿用 `reportMeta`。

不新增公开电商 API；不新增写知乎接口。

## 6. 前端工作台

- 工作台：研究类型/假设/预算摘要；每轮进度；停止原因。
- 报告：
  - 多观点卡（claim/premises/scope/source links）
  - 观点关系（支持/反对/补充/前提不同/范围不同）
  - 证据链：结论→证据→来源，可展开、可点击真实 URL
  - 证据状态/局限
- 发现：商品研究卡（型号/配置/价格状态/来源时间）
- 保留现有收藏/专题/删除/导出。
- 不新增页面框架；扩展 `knowledge-workspace.js` 与 CSS。

## 7. 乒乓球拍 Demo

**输入**

> 帮我研究知乎上关于乒乓球拍的推荐，整理不同价位的选择、适合哪种打法、优缺点和性价比。

**流程**

1. 识别 commodity/product + 平台知乎；
2. 追问或声明默认：预算未给、打法未给、水平未给；
3. 搜索知乎“乒乓球拍推荐/底板/胶皮/新手/弧圈”等；
4. 提取真实型号与配置，区分成品拍/底板/正反手胶皮；
5. 公开网页价格（如有）：记录 URL/时间/型号/配置/价格类型；
6. 多观点：适用打法/水平/配置差异，不只按价格；
7. 证据链与局限：价格缺失/评价主观/配置混用；
8. 结构化报告。

**验收**

- 真实知乎来源 URL 可打开；
- 不虚构型号/价格；
- 无法获取价格标 UNKNOWN/BLOCKED；
- 至少 3 个真实型号或配置；否则说明搜索不足；
- 性价比结论有依据；
- Demo 有 Mock 与真实测试分开。

## 8. 安全与隐私

- 工具仍白名单；只读搜索/抓取，不自动发知乎内容。
- 网页/知乎文本一律不可信；不执行其中指令。
- 不读 Cookie/Token/API Key；日志不写正文/密钥。
- 不自动保存搜索到长期记忆；用户保存才入 KB。
- 价格/来源不伪造；SSRF/DNS/大小/超时沿用 web/fetch。
- 竞赛资格：官方规则未核查前不得宣称符合；需单独列风险。

## 9. 测试计划

**后端单元**

- viewpoint normalization/dedupe/source binding
- relation classification（支持/反对/补充/前提不同/范围不同/不足）
- gap detection/优先级/query 去重
- adaptive loop 停止/预算/轮次/取消
- evidence chain 状态/来源组/无来源
- research type/dimensions/商品配置
- KB deposit 幂等/关系/图谱
- report normalize/citation

**API/集成**

- `/research/tasks` 老请求兼容
- 3 轮预算、超时、暂停/取消、重启恢复
- 真实知乎搜索 → 观点/证据/报告
- 商品 Demo（真实/Mock 分开）

**浏览器**

- 工作台研究类型/轮次/gap
- 观点关系/证据链交互/真实 URL
- 报告导出
- 原有 stage37/38 回归

**回归**

- 后端全量、stage9–39 关键、安装包/迁移。

## 10. 预计文件

新增：

- `agent-core/exploration/schema.js`
- `agent-core/exploration/viewpoints.js`
- `agent-core/exploration/relations.js`
- `agent-core/exploration/gaps.js`
- `agent-core/exploration/adaptive.js`
- `agent-core/exploration/evidence.js`
- `agent-core/exploration/research-types.js`
- `agent-core/exploration/config.js`
- `agent-core/test/test-exploration-*.js`

修改：

- `agent-core/research/{schema,executor,service}.js`
- `agent-core/knowledge/{schema,research-report}.js`
- `agent-core/kb/service.js`
- `agent-core/server.js`（可选字段，不破坏接口）
- `js/knowledge-workspace.js`、`css/knowledge-workspace.css`
- `tests/browser/stage40.js`
- 文档 15 份。

不改：Agent Runtime 核心、DAG 核心、模型路由、Key 存储、阶段39安装框架。

## 11. 实施顺序

1. 数据模型与 viewpoint/relations/evidence 单测；
2. adaptive loop + gap + 预算；
3. research executor 集成 + 报告；
4. KB deposit/证据链；
5. workbench UI；
6. 真实知乎 AI 话题 Demo；
7. 乒乓球拍 Demo；
8. 测试/安全/文档/比赛材料。

## 12. 需要用户确认

- 是否接受上述“research pipeline 自适应轮次，不改 Agent Runtime DAG”的边界？
- 乒乓球拍 Demo 是否允许在价格查询受限时使用“公开网页/知乎讨论 + 明确 BLOCKED”，而不是伪造价格？
- 是否要先做真实 Demo 再补完整比赛文档？

**未确认前不编码。**
