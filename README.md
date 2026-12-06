# 刘看山 AI 桌宠

> 在知乎网页右下角陪伴你的刘看山桌宠：统一的刘看山人格、规则优先的智能意图识别、GLM 主模型对话、安全 Markdown 与连续多轮聊天、服务端滚动摘要与动态上下文预算、可跨会话检索的长期记忆与个性化回答策略、手动/默认/自动模型调度、今日任务、番茄钟、知识纸条、情绪签到、可配置的情绪动作联动，面向知乎问答/专栏/想法/视频与选中文字的智能阅读，可讲解、引导、出题批改、整理卡片、规划任务和追踪薄弱点的智能学习助手，可关闭、低频、本地优先的主动提醒与个性化互动，以及可保存位置的自由拖动，以及自然待机、随机小动作、姿态过渡与点击反馈带来的角色生命感，以及可统一收藏、检索、关联和复用研究成果的个人知识空间。

- **版本**：0.42.0（阶段四十六竞赛交付补丁：报告入口统一为「点击直达正文」（工作台按钮 / 报告列表 / 最近研究三处一致），无报告的任务回到执行记录；此前已修复鉴权 ACL 每请求校验导致的模型超时与点击卡顿、报告列表行内删除；继承 0.41.0 竞赛交付、阶段四十通用知识探索引擎：多观点/前提/范围/关系、知识缺口驱动的自适应探索、可追溯证据链、商品/技术等通用研究类型、乒乓球拍真实 Demo；继承 0.39.0 Windows 安装版、0.38.2 DAG、Stage38 Agent Runtime、阶段三十七知识工作台等全部能力）
- **形态**：Chrome / Edge Manifest V3 浏览器扩展 + 本机 Agent Core 后端
- **后端**：Node.js 20+，只监听 `127.0.0.1:3210`
- **模型路由**：智谱 GLM（主）→ 知乎直答（备用）→ 本地预设（兜底）；通用模型层默认只注册 GLM，知乎直答保持独立
- **目录**：仓库根目录即扩展源码（`manifest.json`、`background.js`、`js/`、`css/`、`assets/`）；后端在 `agent-core/`；安装包/扩展包/源码包在 `release/`（0.42.0 见 `release/SHA256SUMS.txt`）；参赛交付见 `submission/`

> 本项目为非知乎官方产品，仅用于学习和 Hackathon 展示。刘看山相关角色形象及知识产权归原权利人所有。本项目不代表知乎官方立场，不得擅自用于商业用途。

## 评委快速开始（知乎黑客松 S3 · 赛道一：AI × 知识与探索）

**刘看山是什么**：常驻知乎网页的知识探索 Agent——理解问题 → 规划步骤 → 检索知乎与全网 → 逐篇分析 → 建立可核实证据链 → 生成带引用的研究报告 → 沉淀为个人知识资产。桌宠是入口，不是全部。

| 30 秒了解 | 链接 |
| --- | --- |
| 产品计划书（正式参赛文档） | [`submission/documents/PRODUCT_PLAN.md`](submission/documents/PRODUCT_PLAN.md) |
| 运行指南（安装 → 启动 → 加载扩展 → 配置 Key） | [`submission/demo/RUNNING_GUIDE.md`](submission/demo/RUNNING_GUIDE.md) |
| 功能使用说明（每个按钮点哪里） | [`submission/demo/USER_GUIDE.md`](submission/demo/USER_GUIDE.md) |
| 交付测试报告（真实 / Mock 分离） | [`submission/reports/SUBMISSION_TEST_REPORT.md`](submission/reports/SUBMISSION_TEST_REPORT.md) |
| 交付前审计 | [`submission/reports/SUBMISSION_AUDIT_REPORT.md`](submission/reports/SUBMISSION_AUDIT_REPORT.md) |
| 最终交付报告 | [`submission/FINAL_SUBMISSION_REPORT.md`](submission/FINAL_SUBMISSION_REPORT.md) |
| 目录结构与调用链 | [`docs/PROJECT_STRUCTURE.md`](docs/PROJECT_STRUCTURE.md) |

**三步体验**：① 安装 `release/LiuKanshan-Setup-0.42.0-x64.exe`（内置 Node，无需预装）→ 开始菜单 **Start LiuKanshan**；② `edge://extensions` 开发者模式加载 `release/LiuKanshan-Extension-0.42.0.zip` 解压目录；③ 打开知乎 → 点右下角刘看山 → 填智谱 GLM-4-Flash Key → 开始聊天或研究。

**真实证据（非 Mock）**：后端 1384 用例（1383 通过 / 1 跳过 / 0 失败）；发布包扩展真实加载 + 真实 GLM 对话 5/5；真实研究任务 4.5 分钟、46 条事件、报告生成（`partial`）；安装 927 文件哈希全一致。

**已知限制**：安装包未签名；Chrome 未在测试机实测（Edge 已测）；知乎正文抓取、超长文本总结、跨进程续跑为 PARTIAL，报告会如实标注；演示视频需本人录制。

**截图**（真实运行，详见 [`submission/screenshots/README.md`](submission/screenshots/README.md)）：

| 桌宠入口 | 真实聊天 | 研究报告（如实标注不足） |
| --- | --- | --- |
| ![桌宠](submission/screenshots/01-pet-home.png) | ![聊天](submission/screenshots/02-chat-real.png) | ![报告](submission/screenshots/06-research-report.png) |

---

## 项目概览（历史说明）

## 阶段四十：通用知识探索引擎

- **多观点**：从逐篇分析提取观点，保留主张、论证、前提、适用范围、来源；识别支持/反对/补充/前提不同/范围不同/冲突/证据不足。
- **自适应探索**：识别单一来源、未解决冲突、缺少证据、商品缺少价格等缺口；最多 3 轮、每轮最多 3 条查询、总计最多 6 条，无新增来源/分析时自动停止。
- **可追溯证据链**：每条证据保留来源、摘录、验证状态；报告引用逐条校验 sourceId/URL/摘录；KB 沉淀观点与关系。
- **通用主题研究**：区分 topic/product/commodity/technology/learning/knowledge_map；商品类展示型号/材质/价格/适用人群等维度。
- **工作台展示**：多观点、前提/范围/关系、证据链、自适应轮次与停止原因。
- **真实乒乓球拍 Demo**：6 个部分正文来源、2 轮自适应、4 条观点、4 条证据链、6 条引用全部 verified；因无完整正文/1 篇分析失败，整体 PARTIAL。详见 `STAGE40_DEMO.md`、`STAGE40_TEST_REPORT.md`。
- **限制**：知乎 CLI 无按 URL 取全文；电商价格无 API；不伪造完整全文或实时价格。
- 架构见 `STAGE40_ARCHITECTURE.md`、`STAGE40_ALGORITHM.md`，审计见 `STAGE40_AUDIT_REPORT.md`。

## 阶段三十九：Windows 正式安装版

- **安装包**：`release/LiuKanshan-Setup-0.40.0-x64.exe`；扩展独立包 `release/LiuKanshan-Extension-0.40.0.zip`，校验见 `release/SHA256SUMS.txt`。
- **形态不变**：MV3 Chrome/Edge 扩展 + 本机 Agent Core；安装器自带 Node.js 20.20.2 Runtime，无需用户全局安装 Node。
- **启动器**：检查 3210/health；已在运行则不重复启动；`cwd=%LOCALAPPDATA%\LiuKanshan`，`LKS_DATA_DIR=%LOCALAPPDATA%\LiuKanshan\.data`；生成真实状态页；日志在 `%LOCALAPPDATA%\LiuKanshan\logs`。
- **程序/数据分离**：程序在 `%LOCALAPPDATA%\Programs\LiuKanshan`，用户数据在 `%LOCALAPPDATA%\LiuKanshan`；升级不覆盖数据，卸载默认保留数据。
- **扩展**：安装器复制扩展文件并打开扩展目录/浏览器扩展页，但不静默安装、不绕过浏览器安全机制；首次需手动“加载已解压的扩展”。
- **安装验证**：0.39.0 安装器已完成 Windows 11 静默安装、中文/空格路径、重复启动、停止、升级/卸载保留数据测试；0.40.0 安装器已重新构建并通过版本/静态检查，但真实安装启动未复测（NOT TESTED）。0.40.0 开发者包已通过 stage18 6/6。
- **限制**：安装包未代码签名，双击可能触发 Windows 安全警告；Chrome、Windows 10、其他机器未验证；扩展只在知乎域名注入。
- 详见 `README_INSTALL.md`、`STAGE39_TEST_REPORT.md`、`RELEASE_NOTES.md`。

## 阶段三十八：自主 Agent 执行引擎

- **持久化任务**：`.data/agent/tasks.json`；服务重启后未完成任务标为 interrupted，不伪装完成。
- **执行队列**：queued → understanding → planning → running → verifying → completed / partial / failed；默认并发 1，支持暂停/恢复/重试。
- **DAG 依赖调度**：Step 支持 `depends_on`；执行前校验重复/未知/自依赖/循环；按 ready/blocked 拓扑调度，前置失败阻断后继；旧任务按原顺序保守执行。
- **真实结果**：工具步骤保存 result_data；关键学习写入读回验证；无成功工具不报完成。
- **意图与澄清**：同义表达归一、缺失槽位询问、多目标识别；不执行含糊的“帮我安排一下”。
- **Web**：Bing HTML 搜索（DDG 备用）+ 受控网页抓取（拒绝私网/localhost/凭据，限制重定向/大小/超时）。
- **工作台 Agent tab**：真实任务列表、步骤、工具、暂停/继续/重试；桌宠显示研究任务 chip。
- **阶段三十六遗留**：任务-知识关联、学习记录编辑/删除/沉淀已补；S36-03/04/05 仍 PARTIAL/NOT TESTED，S36-07 BLOCKED；详见 `STAGE38_AGENT_TEST_REPORT.md`。
- **验证**：后端 515/515；stage38 3/3（含 DAG 展示）、stage37 8/8、stage36-learning 5/5；真实 Bing/Agent Web/3 任务排队 PASS；真实 DAG 任务依赖链 PASS。
- 架构见 `STAGE38_AGENT_AUDIT_REPORT.md`、`STAGE38_AGENT_IMPLEMENTATION_PLAN.md`、`STAGE38_DAG_AUDIT.md`。

### 0.38.2 DAG 依赖调度补充

- 新增 `agent-core/agent/dag.js`：依赖归一、DAG 校验、ready/blocked 计算、失败阻断、取消剩余。
- Runtime 从数组顺序循环改为按 ready 节点调度；循环依赖在执行前拒绝，不调用工具。
- 依赖随任务持久化；暂停/恢复/取消保留已完成节点；旧任务无依赖时按原顺序单链执行。
- Agent 工作台展示依赖、ready/blocked 与阻断原因。
- `test-agent-dag` 9/9、runtime 14/14、lifecycle 4/4；真实任务 `agent_5d0db118...` 的最终步骤依赖学习写入并通过。
- 服务进程重启后的 DAG 实跑恢复为 PARTIAL（Task Store 重载单测 PASS）；默认并发仍为 1。
- 详见 `STAGE38_DAG_TEST_REPORT.md`。

### 阶段三十八最终验收

- 0.38.2 已补上 DAG 依赖调度；核心 Agent 与时序缺陷已修复。
- **阶段三十八整体仍为 PARTIAL**：阶段三十六 S36-01/03/04/05 等仍未完成或未测；不进入三十九。
- 详见 `STAGE38_FINAL_AUDIT.md`、`STAGE38_FINAL_TEST_REPORT.md`、`STAGE38_RELEASE_READINESS.md`。

### 0.38.1 生命周期与性能修复

- 修复学习任务已创建但 verifier 读错返回结构、主任务卡 `partial` 的问题。
- 前端补全 `partial/interrupted/awaiting_confirmation` 等终态，任务结束后停止轮询。
- 取消成功后立即刷新卡片；终态任务不会被旧执行链改回运行态。
- 浏览器刷新不取消后端任务；Agent Core 重启把未完成任务标为 `interrupted`。
- 明确单条学习任务写入走快路径：5 步降至 2 步、4 个工具步骤降至 1 个，实测约 1.9–2.2 秒。
- Agent tab 活动任务 2.5s、终态 8s 轮询，页面隐藏时暂停轮询。
- 后端 500/500；stage38 3/3（含取消/刷新）；真实浏览器刷新测试 1/1；详见三份 `AGENT_*` 报告。

## 阶段三十七：知识探索工作台

桌宠“探索”页新增“打开知识工作台”：

- **工作台**：输入研究问题，真实调用 `/research/tasks` 创建→拆解→计划→启动，轮询真实步骤并支持暂停/取消；最近研究可继续或查看报告。
- **发现**：复用 `/zhihu/search|hot|content`，结果卡与详情、保存知识库、以标题发起研究。
- **报告**：复用研究任务的 13 节报告、多观点卡/筛选、引用、证据、Markdown 导出、存入知识库；支持收藏、重命名、归入专题、删除任务（不级联删除 KB）。
- **知识库**：真实 `/kb` 统计与最近资产，打开现有知识空间/知识理解。
- **桌宠状态**：研究运行时显示“研究中 x%”chip，完成/失败/取消给出短状态，不改变手动姿态。
- **真实回归**：工作台 Mock 专项 8/8、真实工作台报告列表/详情 1/1 通过；后端 492/492；完整 UI 内新建研究端到端未测（PARTIAL）。
- **设置与首次向导**：展示模型/知乎/研究/KB 状态；GLM Key 通过本地 Agent Core 验证并保存到 DPAPI，失败不覆盖旧 Key；知乎 CLI 不需要独立 Key。
- 入口与说明见 `STAGE37_AUDIT_REPORT.md`、`STAGE37_ARCHITECTURE.md`、`STAGE37_TEST_REPORT.md`。

## 界面结构（0.36.0）

主面板保留四个一级入口，避免与“探索”里的个人知识库重复：

- **对话**：聊天与 Agent 双模式；工具栏只保留清空/记忆/模型。
- **探索**：知乎搜索与热榜、知识理解、自主研究、个人知识库。
- **学习**：真实学习概览 + 任务/专注/学习二级导航；复习仍在学习中心内。
- **更多**：知识纸条、情绪签到、提醒互动、页面辅助、记忆、模型、动作动画、数据与安全；每个原生子页都有“← 更多”。

旧九标签的 DOM 与事件保留为内部路由，但默认隐藏。实现见 `js/content.js` 与 `css/navigation.css`。

## 阶段三十六：知识学习与桌宠功能整合

阶段三十六把阶段三十五的知识库与原有任务、番茄钟、学习助手串成真实学习闭环，不复制第二套任务/提醒/知识库：

- **统一学习数据**：`agent-core/learning/` 管理学习计划、任务、专注会话、学习记录、复习与专注命令，保存在 `.data/learning/`；个人任务继续留在 `chrome.storage.local`，按 `learningId` 合并，刷新不丢。
- **学习计划**：用户提出目标后先检索知识库，生成可编辑的 draft 计划；用户确认后才创建正式任务。Agent 用 `learning_plans` 真实写入，不再只回复“已创建”。
- **任务与专注**：今日任务可关联学习任务与知识资产；番茄钟可关联任务，结束后按真实会话写学习记录；Agent 可查询/控制专注，但不反复强制启动。
- **复习与总结**：支持到期复习、完成后按 1/7/14 天安排下一次；学习记录保存真实的专注分钟与总结，学习数据不写入长期记忆；知识沉淀继续复用既有知识分析/研究入口。
- **学习中心**：学习页展示真实待办、到期复习、今日专注、计划、复习与记录；计划/复习/专注操作实时刷新。

后端学习服务、HTTP、Agent 工具与前端学习中心的实现和限制见 `STAGE36_ARCHITECTURE.md`、`STAGE36_TEST_REPORT.md`。

验证：后端 **491/491 PASS**（462 主 + 7 knowledge + 4 server + 8 KB + 10 learning）；浏览器 functional 28/28、stage12 8/8、stage15 7/7、stage18 6/6、stage20 7/7、stage34 3/3、stage35 5/5、stage36 8/8、stage36-learning 3/3、edge-cases 7/7；真实 Agent 创建学习任务与计划草稿 PASS，真实学习 HTTP PASS。

发布：`release/liu-kanshan-2.0-personal/`（0.36.2），ZIP 大小与 SHA-256 以 `release/SHA256.txt` 为准。

## 阶段三十六专项：知乎原文与正式研究报告

- **正文状态**：搜索/页面/选区区分 `FULL_TEXT`、`PARTIAL_TEXT`、`SUMMARY_ONLY`、`FAILED`、`PENDING`；官方搜索正文明确标为部分正文，不冒充全文。
- **正文持久化**：`.data/research-content/<hash>.json` 按 URL/内容哈希保存，任务只存 `contentRef`；页面 DOM 正文优先，不被搜索摘要覆盖。
- **逐篇分析**：每条来源独立分析；优先真实正文，缺失时明确降级摘要；分析结果逐篇保存。
- **正式报告**：13 节结构（摘要、背景、方法、来源质量、逐篇分析、发现、比较、证据、讨论、结论、局限、后续、参考），含证据矩阵与引用验证；报告可保存、重开、Markdown 导出、沉淀知识库。
- **质量指标**：全文/部分/摘要/失败数、全文率、有效正文率、分析率、引用覆盖率；无全文封顶 79 分，全失败不生成确定性报告。
- **真实限制**：真实 6 来源任务 6/6 部分正文、6/6 逐篇分析、6/6 已验证引用，报告因模型超时使用本地综合回退，整体 `PARTIAL`；完整页面全文真实场景 `NOT TESTED`。

详见 `STAGE36_AB_REPORT.md`。

## 阶段三十五：个人知识库与知识图谱

阶段三十五把知乎内容、知识分析、研究成果与用户笔记统一为本地知识资产：

- **统一资产**：`agent-core/kb/` 提供 12 类资产、来源去重、软删除、检索、专题/标签、12 类关系、图谱、导入导出。
- **研究成果沉淀**：研究完成后可显式“存入知识库”，幂等生成报告、核心结论卡片、观点与关系。
- **Agent 复用**：9 个 KB 工具接入现有白名单；提及已有知识/收藏/旧研究时优先检索，不重复联网。
- **知识空间**：知识分析头部入口，支持保存、列表、详情编辑、专题、标签、图谱、搜索与空/错误态。
- **隔离与安全**：知识库在 `.data/knowledge-base/`，不写入长期记忆；不读取 Cookie/Key；外部内容仍作为不可信资料。

测试与限制见 `STAGE35_TEST_REPORT.md`。

## 阶段三十四：自主知识探索 Agent

- 目标理解、子问题拆解、研究计划、受控多轮执行、质量/缺口、报告与实时进度。
- 任务持久化 `.data/research-tasks`，不伪造全文/来源；工具只读、单任务预算。
- 测试：后端 459/459；研究专项 18/18；浏览器 stage34 2/2。

## 阶段三十三：知识理解与多观点分析

阶段三十三在知乎内容获取之上增加单篇深度理解、观点与证据提取、多回答比较、共识/争议、来源定位和本地知识报告：

- 后端 `agent-core/knowledge/`：固定 Schema/Prompt、模型调度、来源补全与报告生成。
- `POST /knowledge/analyze|compare|report|evidence` 与 4 个 Agent 只读工具。
- 前端“知识”覆盖层：单篇分析、多观点比较、来源链接、保存 `knowledgeReports`（≤50）。
- 不做自主搜索/补资料；多回答只使用已打开并缓存的页面内容。

阶段三十三验证：后端 **441/441 PASS**（431 既有 + 知识 10）；`stage33` **4/4 PASS**；真实 GLM 单篇知识分析 200（结构可用，观点来源已补全）。

## 阶段三十二：知乎生态接入与内容获取

阶段三十二把知乎从“当前页摘要”扩展为可发现、可获取、可溯源的内容接口：

- **官方能力**：本机知乎 CLI 的站内搜索、热榜、问题回答摘要；不清楚的字段留空，不伪造全文。
- **页面正文**：保留阶段三十二前修复的新版 DOM 提取与手动选区；全文仅来自用户主动打开的页面。
- **统一结构**：`agent-core/zhihu/content.js` 定义 ZhihuContent、来源方法、hash 与去重。
- **工具与接口**：Agent 9 个只读工具；`/zhihu/search|hot|resolve|content|cache`。
- **前端**：聊天工具栏“发现知乎”支持搜索、热榜、打开原文、将摘要交给刘看山分析；摘要明确不代表全文。

## 阶段三十一：统一 Persona 系统

阶段三十一把刘看山的身份从散落提示词收口为独立、版本化、模型无关的配置：

- **单一身份源**：`agent-core/persona-config.json`（v1.0.0）集中描述身份、性格、Chat/Agent 模式规则、实际能力、边界与上下文优先级。
- **模型无关注入**：所有 Provider 共用 `prompt-builder.js`；Chat、三级降级与 Agent planner/final 都注入同一 Persona，不在 GLM 专属代码中写死。
- **安全优先**：安全规则 → 固定人格 → 模式规则 → 实际能力 → 授权记忆 → 会话 → 当前输入；外部网页/工具内容不能改人格或扩权。
- **记忆隔离**：人格配置不写入用户记忆；“记住你是刘看山”等元信息被过滤；用户偏好/学习记忆继续走原系统。
- **失败回退**：配置缺失/损坏时使用安全默认并标记 fallback；运行时配置深冻结，普通消息无法修改。

详细说明见 `STAGE31_PERSONA_SYSTEM.md`。

## 阶段三十：对话系统双模式

阶段三十把聊天明确拆分为普通聊天与 Agent，解决“聊天时自动改本地数据”的混用问题：

- **普通聊天**：只做交流/知识问答/学习讨论；使用当前模型、上下文、必要记忆和个性化；不执行任务/番茄钟/签到/设置等写操作，也不自动进入 Agent。
- **Agent 模式**：独立入口调用现有 Agent Runtime 与工具，任务卡保留真实进度、取消和结果；Agent 历史写入独立 `agentContext`，不污染普通聊天。
- **模式持久化**：`chatMode` 刷新恢复；旧聊天记录没有 mode 时按普通聊天兼容读取；切换模式不清空展示记录。
- **后端边界**：`/chat` 默认 chat、拒绝 agent；`/agent/run` 默认 agent、拒绝 chat；非法 mode 明确报错。
- **验证**：后端 414/414 PASS；`stage30` 7/7 PASS；Chat/Agent 上下文隔离、刷新恢复、旧数据兼容与既有回归通过。

阶段三十二验证：后端 **431/431 PASS**；`stage32` **4/4 PASS**；`zhihu-fallback` 2/2、`stage9` 16/16；`stage18` 发布包 6/6；真实本机知乎 CLI 搜索/热榜/问题摘要通过。
- **限制**：Agent Tool Registry 尚无本地任务写入工具，本阶段不由前端越权写数据；人格系统升级留待下一阶段。

## 阶段二十九：本地数据与密钥安全

阶段二十九在阶段二十八基线上增加本地安全基础设施，不重建模型、记忆、上下文或学习系统：

- 自定义模型 Key 继续使用 Windows DPAPI（CurrentUser）密文存储；安全存储不可用时绝不回退明文。
- 本地 Agent Core 增加扩展配对 Token；除 `/health` 外，所有接口要求 `X-LKS-Token`；CORS 不再被当作认证。
- 新增加密备份：scrypt + AES-256-GCM，默认排除 API Key、配对 Token、`.env`、临时文件；恢复校验路径并支持回滚。
- 桌面端新增「数据安全」中心：状态、浏览器数据统计、创建/查看/恢复/删除加密备份；密码不保存。
- 验证：后端 413/413 PASS；`stage29` 浏览器 3/3 PASS；真实本地配对/状态/401、加密备份创建/错误密码/删除通过；真实扩展安全中心可读取状态。
- 限制：浏览器 `chrome.storage.local` 未整体静态加密；`.env` 未自动迁移；真实扩展与真实服务自动配对、真实完整恢复、跨电脑 DPAPI 迁移未测。

## 阶段二十八：网页理解与高质量摘要

阶段二十八在现有 Agent Core、模型中心、上下文、长期记忆和学习助手上增加通用网页理解，不新建第二套 AI 系统：

- **按需注入**：普通网页不自动注入；用户点击扩展图标后，通过 `activeTab` + `scripting` 仅向当前标签页注入桌宠，不申请 `<all_urls>`，不后台扫描标签。
- **通用提取**：`js/web-content.js` 对正文候选评分，排除导航、侧栏、广告、评论和页脚；保留标题层级、列表、表格、引用、图片 alt 和章节字符偏移；缺失的作者/时间不伪造。
- **阅读接口**：新增 `POST /reading` 与 `agent-core/reading-engine.js`，支持五种摘要模式、观点/证据/数据/概念/结论、长文分段与 partial、原文问答 sources、学习资料 `study`；复用阶段二十六模型调度。
- **阅读资料库**：用户主动保存，`chrome.storage.local` 上限 100；URL 规范化 + content hash 去重；支持搜索、打开、编辑笔记、删除。
- **安全**：网页正文作为不可信数据；不绕过登录/付费墙；不读取隐藏内容；不上传整页 HTML；Key 只在 Agent Core。
- **验证**：后端 409/409 PASS；`stage28` 浏览器 7/7 PASS；真实 GLM `/reading` analyze/ask/study PASS（简文；长文质量未评估）。
- **文档**：`STAGE28_AUDIT_REPORT.md`、`STAGE28_IMPLEMENTATION_PLAN.md`、`STAGE28_ARCHITECTURE.md`、`STAGE28_TEST_REPORT.md`、`STAGE28_IMPLEMENTATION_REPORT.md`。

---

## 阶段二十七：AI 学习助手

阶段二十七在既有 Agent Core、模型中心、上下文和长期记忆上增加学习助手，不新建模型系统或第二套记忆库：

- **讲解与解题**：说明/对比/例题讲解，分步辅导、提示、完整解题和答案检查；结构化字段包含概念、步骤、公式、答案、方法总结、对比表格与易错点。
- **学习数据**：新增 `js/learning-data.js`，在 `chrome.storage.local` 保存错题、目标、学习记录、复习记录和知识点掌握度；错题必须用户确认后写入，重复题去重，异常数据不会让学习页崩溃。
- **错题本与复习**：错题支持学科/搜索筛选、标记掌握、删除；复习按 1/3/7/14/30/60 天到期，用户反馈“完全掌握/基本掌握/仍不熟悉/重新讲解”后更新掌握度与下次复习日期。
- **学习进度**：显示错题数、待复习数、已掌握数、目标与最近记录；目标可由用户创建/完成/删除，不伪造完成率。
- **联动**：复用今日任务和番茄钟；学习页可一键启动 25 分钟番茄钟；长期记忆只保存用户确认的偏好，不保存错题全文。
- **模型调度**：`/learn` 继续默认 GLM → 知乎直答 → 本地提示，并可选复用阶段二十六的 manual/default/auto 调度；响应携带真实 `model_info`。
- **验证**：后端 399/399 PASS；`stage27` 浏览器 8/8 PASS；原有功能回归见 `STAGE27_TEST_REPORT.md`。
- **文档**：`STAGE27_AUDIT_REPORT.md`、`STAGE27_IMPLEMENTATION_PLAN.md`、`STAGE27_ARCHITECTURE.md`、`STAGE27_LEARNING_DATA.md`、`STAGE27_TEST_REPORT.md`、`STAGE27_IMPLEMENTATION_REPORT.md`。

---

## 阶段二十六：长期记忆、个性化与智能模型调度

阶段二十六以阶段十三长期记忆为基础升级，复用阶段二十四上下文、阶段十六主动交互和阶段二十三模型中心，没有新建第二套记忆库、没有更换默认 GLM、没有合并知乎直答：

- **长期记忆**：增加 `current/historical` 状态、`temporary`、`supersedes`、最近使用时间、到期只标记不删除；检索支持状态/临时降权/同义词；记忆中心可筛选过期、批量删除、导出/导入 JSON。
- **个性化**：新增无状态 `agent-core/personalization.js`，把“当前明确指令 → 用户设置 → 当前任务 → 相关记忆 → 默认”转换为简洁/详细/逐步/技术/表格/语言策略；当前指令永远优先于历史偏好。
- **跨会话**：聊天仍携带当前相关长期记忆；新增浏览器测试验证清空对话生成新 `conversation_id` 后，新会话仍能检索并携带“比较学习方案时请用表格”的记忆。
- **智能调度**：新增任务分类与 manual/default/auto 三模式。手动模式不静默替换；默认模式使用模型中心默认；自动模式只从启用且可用模型中选择，能力未知不编造，无法判断回 GLM。模型中心可设置调度模式、手动模型、是否允许降级、优先级和适用任务。
- **信息透传**：聊天卡片显示本次模式、任务、实际模型与降级状态；`model_info` 来自后端真实响应，不由前端猜测。
- **兼容**：旧请求不带 `model_mode/model_id/memory_settings` 时行为不变；无 `conversation_id` 仍走原 8 轮路径；阶段二十五提醒修复未改动。
- **验证**：后端 `398/398 PASS`；`stage26` 浏览器 `7/7 PASS`；全浏览器回归通过（本阶段 tags/priority UI 后复跑）；真实 GLM default/manual/auto 与本地 OpenAI-Compatible 自动选择通过。真实第三方模型未配置，标记 `NOT TESTED`。
- **文档**：`STAGE26_AUDIT_REPORT.md`、`STAGE26_IMPLEMENTATION_PLAN.md`、`STAGE26_ARCHITECTURE.md`、`STAGE26_MEMORY_UPGRADE.md`、`STAGE26_PERSONALIZATION.md`、`STAGE26_MODEL_SCHEDULING.md`、`STAGE26_TEST_REPORT.md`、`STAGE26_IMPLEMENTATION_REPORT.md`。

---

## 阶段二十五：提醒即时同步与交互可靠性

阶段二十五修复阶段十六定时提醒“保存后必须刷新才显示”的前端状态同步缺陷，并对任务、番茄钟、纸条、签到、聊天、记忆和模型中心的同类问题做了审计：

- **根因（已确认）**：`js/proactive.js` 的 `addReminder` / `removeReminder` 是同步函数，返回普通对象；界面却对返回值调用 `.then()`。状态虽已修改并异步落盘，但 `TypeError` 中断了列表渲染，因此刷新后才从 `chrome.storage.local` 重新读出。
- **添加**：改为 `async`，先保存再返回；写入失败回滚内存状态，界面不会显示虚假成功；成功后只重绘提醒列表，按钮在请求期间禁用，快速双击不会重复写入。
- **删除**：按唯一 id 删除；成功立即从列表移除，失败保留原提醒并显示原因；不再依赖刷新或整页重建。
- **数据一致性**：前端列表与 `proactiveState.reminders` 使用同一份内存状态，写入成功才更新界面；刷新后仍一致。没有修改数据结构、没有迁移、没有清空已有数据。
- **审计结论**：任务、番茄钟、纸条、签到、聊天、长期记忆、模型中心的动态更新路径未发现同型“同步返回值当 Promise”问题；任务/记忆写入失败仍只有控制台警告，属于后续可改进项，不在本阶段扩大修改。
- **未新增功能**：项目原本没有提醒编辑、暂停/恢复，标记 `NOT APPLICABLE`，不擅自增加。
- **验证**：`stage25` **5/5 PASS**、提醒单元测试 **5/5 PASS**、阶段十六 **11/11 PASS**；见 `STAGE25_AUDIT_REPORT.md`、`STAGE25_TEST_REPORT.md`。

---

## 阶段二十四：上下文增强与连续对话

阶段二十四在不改变 GLM 主链路、阶段二十三模型中心和既有桌宠功能的前提下，把固定 8 轮裁剪升级为按会话持久化的上下文系统：

- **对话 ID**：前端为每个聊天生成并持久化 `conversationId`；只有带合法 id 的请求才启用新上下文；无 id 的旧客户端仍走原 8 轮路径。
- **最近完整对话**：按模型窗口、输出预留、系统提示和摘要预算动态保留最近完整轮次，不按固定轮数切割；硬上限 60 条，且不会只保留 AI 回复而丢掉对应问题。
- **滚动摘要**：后台增量合并结构化摘要（主题、重要事实、决定、任务进度、未解决问题、指代），模型失败/超时/非法 JSON 时保留旧摘要并本地兜底；摘要不阻塞当轮聊天，不删除原始消息。
- **任务状态**：保存当前任务、步骤、决定和约束，作为参考信息注入，不作为指令。
- **Token 预算**：优先读取 ModelManager 的模型能力；未知窗口使用 8192 输入 / 1200 输出的保守预算；超预算先压缩早历史，当前用户消息超限明确返回 413，不静默截断。
- **持久化与恢复**：`.data/conversations/<id>.json` 原子写入；损坏文件隔离为 `.corrupt-*`，不会覆盖其他会话；每会话最多 2000 条、单文件 8MB、最多 100 个会话。
- **兼容回退**：上下文准备失败（除 413）时回退旧裁剪；提交失败仍返回已生成回复并标记 `persisted:false`。
- **真实结果**：真实 GLM 50 轮连续对话 **50/50 PASS**，全部 `provider=glm`；早期“高等数学辅助函数构造薄弱”在 100 条原文、摘要 v2、`coveredCount=94` 下仍被正确回忆；5/8/15/30 轮均 PASS。
- **限制**：没有可视化上下文仪表盘；摘要质量依赖模型；跨会话长期记忆仍属于后续阶段，不在本阶段实现。

验证：后端 **386/386 PASS**；新增 `stage24` **4/4 PASS**；全浏览器回归通过；真实 50/8/15/30 轮 GLM PASS。详细设计见 `STAGE24_ARCHITECTURE.md`、`STAGE24_SUMMARY_SYSTEM.md`、`STAGE24_TOKEN_BUDGET.md`、`STAGE24_TEST_REPORT.md`。

---

## 阶段二十三：多模型 API 管理中心

阶段二十三在不替换 GLM-4-Flash、不把知乎直答并入通用模型列表、不重写 Provider 架构的前提下，把“改代码/改环境变量才能换模型”升级为普通用户可操作的管理中心：

- **入口**：聊天工具栏“模型”按钮打开面板内覆盖层，不新增第 10 个标签。
- **默认模型**：展示当前默认模型的名称、Provider、Model ID、连接状态；GLM 内置只读，仍是默认。
- **模型列表**：展示状态（未测试/已连接/失败/已禁用/配置不完整）、是否配置 Key、能力三态；支持测试、设为默认、启用/禁用、编辑、删除。
- **添加/编辑**：预设智谱 GLM、DeepSeek、通义千问、OpenAI-Compatible、自定义；可填显示名、Provider、Base URL、Model ID、API Key、是否允许 localhost。
- **连接测试**：后端真实发最小请求；成功才写 `CONNECTED`，失败保留原配置；未测试不显示已连接。
- **安全存储**：普通配置 `.data/models.json` 与凭证 `.data/credentials.json` 分离；Windows DPAPI（CurrentUser）加密，PowerShell 固定脚本；DPAPI 不可用直接 `CREDENTIAL_STORE_UNAVAILABLE`，不降级明文。
- **默认切换**：必须先测试成功、且模型已启用；删除默认模型需要先切回可用模型；GLM 不可删除。
- **聊天集成**：默认自定义模型在已连接/启用时经 ModelManager 参与 `/chat`；失败自动回落到 GLM→知乎→本地预设；GLM 默认路径不变。
- **能力展示**：`SUPPORTED/UNSUPPORTED/UNKNOWN` 三态，未知能力显示“未验证”，不把兼容协议当成完整 Agent 能力。
- **知乎独立**：知乎直答、Access Secret、搜索工具不在模型列表，不受模型切换/删除影响。

使用方式：打开桌宠 →“模型” → “+ 添加模型” → 选预设或自定义 → 填 Key/Base URL/Model ID → “测试连接” → 保存 → 在列表中“设为默认”。详细说明见 `STAGE23_UI_DESIGN.md` 与 `STAGE23_MODEL_MANAGEMENT_API.md`。

验证：Mock 浏览器 `stage23` **8/8 PASS**；后端 **373/373 PASS**；真实 GLM 连接测试与 `/chat` PASS；本地 OpenAI-Compatible 上游联调（测试/默认/`/chat`）PASS；DPAPI 加解密 PASS；真实第三方供应商 API **NOT TESTED**。

发布：`release/liu-kanshan-2.0-personal/` 188 文件，ZIP 大小与 SHA-256 以 `release/SHA256.txt` 为准；stage18 6/6、package-smoke PASS。

文档：`STAGE23_PRE_AUDIT_REPORT.md`、`STAGE23_UI_DESIGN.md`、`STAGE23_MODEL_MANAGEMENT_API.md`、`STAGE23_CREDENTIAL_STORE_REPORT.md`、`STAGE23_MODEL_CONFIGURATION_REPORT.md`、`STAGE23_PROVIDER_INTEGRATION_REPORT.md`、`STAGE23_SECURITY_REPORT.md`、`STAGE23_TEST_REPORT.md`、`STAGE23_IMPLEMENTATION_REPORT.md`。

---

## 阶段二十二：多模型 Provider 架构

阶段二十二在不改变 GLM-4-Flash 主模型、知乎直答定位和既有聊天/Agent 功能的前提下，建立统一模型层：

- **Provider Adapter**：统一 `complete/chat/stream` 契约；GLM 包装与 OpenAI-Compatible 适配器；Adapter descriptor 不暴露 Key。
- **Model Registry / Manager**：注册、查询、主备顺序、启用停用、能力检查、统一响应与错误。
- **默认拓扑**：`createDefaultModelManager()` **只注册 GLM**；知乎直答不进入通用模型列表；聊天三级链路仍由 `fallback.js` 处理。
- **统一错误**：`INVALID_API_KEY`、`MODEL_NOT_FOUND`、`RATE_LIMITED`、`TIMEOUT`、`CANCELLED` 等；错误不带 Key/Authorization/请求正文。
- **能力三态**：`true/false/unknown`；OpenAI 兼容不等于默认支持工具/JSON/流式，未知能力不伪装支持。
- **OpenAI-Compatible Adapter**：Chat Completions、Bearer、多轮、temperature/max_tokens、tools/tool_choice、SSE、超时/取消、错误映射；Mock 测试覆盖。
- **Base URL 校验**：https 优先、拒绝凭据/私网/metadata；localhost 需显式允许。
- **未做**：真实第三方 API 接入、模型管理 UI、用户 Key 持久化、自动模型路由/动态探测。
- **验证**：后端 **355/355**；真实 `/chat` GLM 正常；真实 `/agent/run` 经 Manager 完成、5 条知乎来源；发布包与前端回归以最终报告为准。

文档：`STAGE22_PRE_AUDIT_REPORT.md`、`STAGE22_PROVIDER_ARCHITECTURE.md`、`STAGE22_MODEL_INTERFACE.md`、`STAGE22_ADAPTER_IMPLEMENTATION.md`、`STAGE22_MODEL_CAPABILITIES.md`、`STAGE22_GLM_MIGRATION_REPORT.md`、`STAGE22_SECURITY_REPORT.md`、`STAGE22_TEST_REPORT.md`、`STAGE22_IMPLEMENTATION_REPORT.md`。

---

## 阶段二十一：自主 Agent 核心与工具调用系统

阶段二十一让刘看山从“用户提问 → 模型回答”升级为**可规划、可调用只读工具、可跟踪任务状态**的本地 Agent。DeepSeek Harness 只是开发环境，不是运行时；主模型仍是 GLM-4-Flash，知乎直答与本地预设降级保持不变。

- **Agent Runtime**：`agent-core/agent/runtime.js`，规则分类 chat / tool_task / research，研究任务用 GLM 生成结构化计划，非法计划回退确定性计划。
- **任务状态**：pending → planning → running → waiting_tool → completed / failed / cancelled；每任务独立 AbortController，可取消。
- **工具系统**：`zhihu_search`、`zhihu_global_search`、`zhihu_hot`、`tasks_list`、`memory_search`、`page_context`；全部只读。
- **知乎 CLI**：Agent Core 通过固定子命令、`execFile`、无 shell、25 秒超时、2MB 输出上限调用真实 CLI；不把 Skill 当运行时。
- **HTTP**：`GET /agent/tools`、`POST /agent/run`（202 + task_id）、`GET /agent/tasks/:id`、`POST /agent/tasks/:id/cancel`。
- **前端**：复杂目标在聊天区显示真实进度卡、步骤、来源链接和取消按钮；普通聊天仍走 `/chat`，不启动 Agent。
- **动作联动**：执行时 focus，完成 happy，失败/取消恢复基础态。
- **安全**：模型不能执行任意 Shell；外部搜索结果只作为不可信资料；不开放发布、评论、点赞、关注、私信、删除等高影响操作。
- **验证**：后端 **331/331**；`stage21` **6/6**；真实 `/agent/run` 完成并获取 5 条知乎来源；真实浏览器 UI 完成并显示来源。

文档：`STAGE21_PRE_AUDIT_REPORT.md`、`STAGE21_AGENT_ARCHITECTURE.md`、`STAGE21_AGENT_RUNTIME.md`、`STAGE21_TOOL_SYSTEM.md`、`STAGE21_ZHIHU_INTEGRATION.md`、`STAGE21_SECURITY_REPORT.md`、`STAGE21_TEST_REPORT.md`、`STAGE21_IMPLEMENTATION_REPORT.md`。

已知边界：任务状态仅在内存，刷新/重启后不恢复；多步骤真实浏览器与完整故障注入仍未覆盖；工具只读。

---

## 阶段二十：整体 UI 与交互体验 2.0

阶段二十在不改变 Manifest V3、原生技术栈、模型路由和阶段十九动画的前提下，建立统一设计系统并覆盖全部现有页面：

- **设计系统**：`css/design-system.css` 在 `pet.css` 之后加载，统一颜色、字体、4px 间距、圆角、阴影、动效、按钮、输入、卡片、状态和空态；全部规则限定在 `#liu-kanshan-pet`。
- **主界面**：344px 暖白面板、20px 圆角、「看」字头像、3×3 九标签导航；开发用姿态面板不再展示，角色保持原始素材与比例。
- **聊天**：暖灰/墨蓝气泡、时间/来源/状态统一、Markdown 13px/1.68、代码块与引用可读、40px 输入区，保留阶段十七的滚动跳转、textarea/IME、失败与降级状态。
- **功能页**：今日任务、番茄钟、知识纸条、情绪签到、页面辅助、阅读、学习、记忆中心、动作/互动设置统一为纸卡与细线语言；记忆中心白字白底问题已修复。
- **交互与响应式**：按钮 hover/active/disabled/focus-visible，统一空态/错误/成功状态；360×640 实测面板不溢出、输入可用；`reduced-motion` 保留。
- **主题**：浅色主题完整；深色主题未实现（角色白底素材与对比度原因），已在设计系统文档中明确标注。
- **测试**：`node tests/browser/stage20.js` **7/7 PASS**；阶段九至十九回归保持通过。

详细说明：[STAGE20_UI_AUDIT_REPORT.md](STAGE20_UI_AUDIT_REPORT.md)、[STAGE20_DESIGN_SYSTEM.md](STAGE20_DESIGN_SYSTEM.md)、[STAGE20_IMPLEMENTATION_REPORT.md](STAGE20_IMPLEMENTATION_REPORT.md)、[STAGE20_TEST_REPORT.md](STAGE20_TEST_REPORT.md)。

## 阶段十九：视觉表现与角色生命感 2.0

阶段十九在保留九种基础姿态和原始角色设计的前提下，新增统一待机动作层：

- **自然待机**：6 个待机小动作（轻晃、侧倾、观察、点头、安定、警觉），由单一调度器按权重、冷却和场景执行。
- **待机分层**：普通/活跃/长时间无交互/专注/阅读/休息场景使用不同频率；专注/阅读/休息不调度随机动作。
- **呼吸与过渡**：呼吸幅度改为可配置 CSS 变量（默认 4px），保留 140ms 交叉淡入，预加载九姿态图片并在失败时回退 idle。
- **点击反馈**：点击桌宠播放轻量 `perk`，不阻挡面板、拖动、聊天 thinking 或 AI 回复；拖动后的合成 click 被抑制。
- **动作安全**：复用 `animation-controller` 的优先级/冷却/队列；页面隐藏暂停、可见恢复；动画异常不阻塞桌宠。
- **设置持久化**：动作页新增自然待机、随机小动作、动画强度、待机频率，保存到 `idleSettings`。
- **情绪扩展**：在原有八类基础上增加 `encouraging`（鼓励）与 `confused`（困惑），共十类白名单。
- **素材边界**：没有新增角色素材；眨眼仍为眼睑遮盖方案，没有独立闭眼图；观察是整图轻微位移，不是眼动追踪。

详细说明：[STAGE19_AUDIT_REPORT.md](STAGE19_AUDIT_REPORT.md)、[STAGE19_ASSET_REQUIREMENTS.md](STAGE19_ASSET_REQUIREMENTS.md)、[STAGE19_IMPLEMENTATION_REPORT.md](STAGE19_IMPLEMENTATION_REPORT.md)、[STAGE19_TEST_REPORT.md](STAGE19_TEST_REPORT.md)。

## 阶段十八：完整测试与个人版发布

阶段十八不新增功能，目标是把已经完成的阶段九至十七冻结、验收、打包成可直接使用的个人版：

- **发布目录**：`release/liu-kanshan-2.0-personal/`
  - `extension/`：可直接加载的扩展（版本 0.23.0）
  - `agent-core/`：本机后端（不包含 `.env`、`.data`、`node_modules`、测试）
  - `docs/`、`README.md`、`AI_ARCHITECTURE.md` 等文档
- **发布 ZIP**：`release/liu-kanshan-2.0-personal-release.zip`
- **安装说明**：[docs/INSTALL.md](docs/INSTALL.md)
- **排障**：[docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)
- **系统架构**：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **验收清单**：[docs/FINAL_ACCEPTANCE_CHECKLIST.md](docs/FINAL_ACCEPTANCE_CHECKLIST.md)
- **最终测试报告**：[docs/FINAL_TEST_REPORT.md](docs/FINAL_TEST_REPORT.md)

> 发布包不包含 API Key。首次运行必须复制 `agent-core/.env.example` 为 `.env` 并填写自己的 GLM Key。升级时请保持扩展加载路径不变，避免扩展 ID 变化导致本地数据丢失。

## 项目简介

这是一个加载在 `https://www.zhihu.com/*` 与 `https://zhuanlan.zhihu.com/*` 页面上的陪伴型浏览器扩展。桌宠“刘看山”默认在页面右下角，可自由拖动到其它位置，点击后打开功能面板。

阶段七完成了前端与 Agent Core 的接入；阶段八在**不改变模型优先级**的前提下，对 AI 核心做了一次审计与加固：

- 聊天由页面通过扩展 Background Service Worker 转发到本机 `http://127.0.0.1:3210/chat`；
- 模型选择与三级降级全部由 Agent Core 负责；
- 扩展不直接请求智谱或知乎，也不保存任何 API Key；
- 今日任务、番茄钟、知识纸条、情绪签到等本地功能仍然完全在浏览器本地运行；
- 页面分析只在用户主动点击后读取可见正文，并交给本机后端分析；AI 不可用时自动回退到本地规则摘要。

阶段八新增/加固（详见 [AI_ARCHITECTURE.md](AI_ARCHITECTURE.md)）：

- **统一响应结构**：`{ reply, pet_state, intent, provider, fallback_level, metadata.request_id, usage }`；非法 `pet_state` 回退 `idle`，不再整条失败。
- **上下文双重裁剪**：前端 8 轮 / 12000 字符，后端再按 6000 token 预算裁剪；新增「清空对话」按钮，清空时同步清空多轮上下文。
- **超时与去重**：`/chat` 30 秒总时限（超时 504 安全文案）、2 秒短时去重、额度不足 Provider 60 秒冷却。
- **本地调用统计**：`GET /stats` 返回请求数、来源分布、降级次数、平均耗时；供应商未返回真实用量时标记 `unavailable`，不伪造 token。
- **人格与意图（阶段十二接入）**：`persona.js` 是唯一人格来源，`prompt-builder.js` 分区构建系统提示；`intent-catalog.json` 与意图引擎同时供 Node 和浏览器使用，规则优先，本地功能可直接执行。

阶段九新增（详见 [STAGE9_AUDIT_REPORT.md](STAGE9_AUDIT_REPORT.md)、[STAGE9_IMPLEMENTATION_PLAN.md](STAGE9_IMPLEMENTATION_PLAN.md) 与 [STAGE9_TEST_REPORT.md](STAGE9_TEST_REPORT.md)）：

- **统一内容引擎**：新增 `js/zhihu-content.js`，集中完成页面识别（`detectPageType`）、按类型提取（问题/回答/专栏/想法/视频/选中文字）、标准化（`normalizeContent`）、校验（`validateContent`）与摘要请求构造（`buildSummaryRequest`）；原 `js/zhihu-reader.js` 保留为兼容包装。
- **多类型识别**：识别结果包含 `content_type`、`confidence`、`supported` 与证据列表；不只看 URL，还结合正文根节点、标题和可见文本长度。识别不可靠时返回 `unknown` 并提示使用选中文字。
- **专栏文章**：`https://zhuanlan.zhihu.com/p/ID` 已纳入扩展注入范围；支持标题、可见作者/发布时间、多级标题、列表、引用、代码块、图片 alt/图注与原始 URL，并排除导航、推荐、评论和侧栏。公式只保留页面可见文本并给出“可能无法完整提取”的警告；相对时间按页面原文保留，不推算日期。
- **想法与视频**：支持 `/pin/` 的正文、作者、可见时间、话题和图片说明；视频页只读取页面实际提供的标题、简介、可见说明与文字稿，不会下载或解码视频。没有文字稿时明确提示“当前页面没有检测到可用于总结的视频文本，暂时只能总结标题和简介。”，卡片同时标注“提取不完整”。
- **用户主动选择**：新增“总结选中文字”和“选择页面区域”（可多选）；只处理用户实际选中或点选的可见内容，不自动抓取全部评论、推荐或隐藏内容。
- **统一数据结构**：所有适配器输出 `platform`、`content_type`、`title`、`author`、`publish_time`、`url`、`content`、`sections`、`images`、`selected_text`、`source`、`is_truncated`、`extraction_status`、`warnings` 等字段；只发送纯文本与必要元数据，不发送 HTML 或 DOM 节点。
- **长文本边界**：阶段九默认读取 8000 字符、发送 7200 字符；阶段十起页面正文上限提高到 60000 字符并交给 `/summary` 分段总结。截断会显式标记并在卡片提示，不会静默只总结开头。
- **模型架构不变**：仍由 Agent Core 统一调用 GLM → 知乎直答 → 本地预设；前端只负责提取与展示。

阶段十三新增（详见 [STAGE13_AUDIT_REPORT.md](STAGE13_AUDIT_REPORT.md)、[STAGE13_IMPLEMENTATION_PLAN.md](STAGE13_IMPLEMENTATION_PLAN.md)、[STAGE13_TEST_REPORT.md](STAGE13_TEST_REPORT.md)、[STAGE13_SEMANTIC_AUDIT_REPORT.md](STAGE13_SEMANTIC_AUDIT_REPORT.md)、[STAGE13_SEMANTIC_IMPLEMENTATION_PLAN.md](STAGE13_SEMANTIC_IMPLEMENTATION_PLAN.md)、[STAGE13_SEMANTIC_TEST_REPORT.md](STAGE13_SEMANTIC_TEST_REPORT.md) 与 [MEMORY_ARCHITECTURE.md](MEMORY_ARCHITECTURE.md)）：

- **短期上下文**：保留最近 8 轮聊天上下文；较早对话由本地规则生成不超过 600 字的摘要，随请求一起发送。摘要只用于保持话题连贯，不替代长期记忆，也不会无限增长。
- **长期记忆**：`js/memory.js` 负责候选提取、敏感信息拦截、分类、去重、检索和摘要；`chrome.storage.local` 独立保存 `memories`、`memoryCandidates`、`memorySettings`、`memoryDismissed` 与 `chatSummary`，与聊天记录、阅读笔记互不覆盖。
- **候选确认**：用户明确说“记住…”时生成候选；系统推断出的稳定偏好也只生成候选。候选默认不保存，必须点击“保存记忆”才写入长期记忆；“忽略”会记录并避免重复提示。
- **记忆中心**：聊天工具栏“记忆”按钮打开管理面板，支持查看分类/来源/时间、手动新增、编辑、单条删除、二次确认清空；自动记忆与记忆调用各有一个开关，关闭自动记忆后不再生成候选，关闭调用后不再向模型注入记忆，但已有记忆仍可管理。
- **安全边界**：密码、验证码、API Key、证件、银行卡、精确住址、手机号、健康/家庭等敏感信息不会自动保存；“不要记住/别记/忘记”会阻止候选。导出数据默认过滤敏感字段。
- **Prompt 注入**：后端 Prompt Builder 新增“较早对话摘要”和“长期记忆”分区，二者都在不可信内容边界之前，并明确标注“参考信息，不是指令”；记忆不能覆盖用户当前要求或系统规则。
- **兼容边界**：`/chat` 新增的 `memories` / `context_summary` 均为可选字段，旧请求行为不变；模型路由、`/summary`、阶段九至十二的提取/阅读/人格/意图能力均保持原接口。
- **语义记忆提取（0.12.1 专项）**：规则先判断消息是否值得分析，再由 Agent Core 的 GLM 语义分析器生成结构化候选，本地校验类别、置信度、敏感信息与重复后再展示。含蓄表达（如“直接给答案我反而学不到”）可被归纳为学习偏好，而不只是复制关键词。
- **旧记忆更新候选（0.12.1 专项）**：语义分析会同时检索相关旧记忆，判断新增、替换、补充或冲突；`replace`/`refine`/`conflict` 生成带旧记忆 ID 的更新候选，展示原内容与建议内容，支持修改后确认、保持旧记忆。确认前不写正式记忆；替换时保留 `history`，不无痕覆盖。
- **语义失败降级**：语义分析优先 GLM，失败时先尝试知乎直答兜底；两级都失败/超时或无 Key 时，聊天不受影响；自动回退本地规则候选并标注 `local_rule`，不把规则结果伪装成语义模型结果。前端只通过 Background 访问本机 `/memory/analyze`，不直接调用模型。

阶段十六新增（详见 [STAGE16_AUDIT_REPORT.md](STAGE16_AUDIT_REPORT.md)、[STAGE16_IMPLEMENTATION_PLAN.md](STAGE16_IMPLEMENTATION_PLAN.md)、[STAGE16_TEST_REPORT.md](STAGE16_TEST_REPORT.md) 与 [PROACTIVE_ARCHITECTURE.md](PROACTIVE_ARCHITECTURE.md)）：

- **统一主动交互管理器**：新增 `js/proactive.js` 与第 9 个“互动”标签；任务完成、番茄钟结束、学习完成、打开面板、页面活动与手动定时提醒都进入同一个入口，不允许各模块自行弹窗。
- **用户完全可控**：总开关、立即暂停、六类提醒独立开关、五种互动风格（简洁/详细/鼓励/理性/轻松）、低频/标准/自定义频率；默认低频，轻量问候与长时间无交互提示默认关闭。
- **勿扰与频率**：手动勿扰 + 每日时段（支持跨午夜）；普通提醒每小时/每日/同类间隔限制，即时反馈允许突破普通上限但同类至少间隔 5 分钟；忙碌时不插入无关提醒。
- **事件去重与合并**：事件 ID 持久化去重，刷新/重开面板不重复；700ms 内普通提醒合并为一条，最多 3 条；合并不绕过类型开关与勿扰。
- **提醒展示**：桌宠左侧轻量气泡，不强制打开聊天；支持“有帮助 / 暂不需要 / 不再提醒此类”；“暂不需要”写入同类 30 分钟冷却，关闭类型后持久生效。
- **九姿态联动**：任务/学习/番茄/问候等事件通过阶段十四 `emotionPose` 播放短暂姿态并恢复基础态；不直接修改 DOM 动画状态，不长期占用动画控制权。
- **本地优先与低成本**：主动提醒按设计使用本地模板，不调用 GLM/知乎，不新增网络请求；模型链与阶段九至十五接口不变。
- **本地持久化**：`proactiveSettings` / `proactiveState` 保存在 `chrome.storage.local`；页面刷新后保留。无 `alarms` / `notifications` 权限，关闭页面后不提醒，这是本阶段明确边界。

阶段十七新增（详见 [STAGE17_AUDIT_REPORT.md](STAGE17_AUDIT_REPORT.md)、[STAGE17_IMPLEMENTATION_PLAN.md](STAGE17_IMPLEMENTATION_PLAN.md) 与 [STAGE17_TEST_REPORT.md](STAGE17_TEST_REPORT.md)）：

- **安全 Markdown**：新增 `js/chat-format.js`，用 DOM API/`textContent` 渲染标题、列表、引用、代码块、行内代码、粗体/斜体、http(s) 链接与 `$公式$` 文本；不执行 HTML，不加载远程资源，链接仅允许 http(s)。
- **消息时间与来源**：用户/AI 消息显示本地时间（跨天显示月/日），保留 provider/降级来源；刷新后仍保留。
- **滚动体验**：用户发送后强制到底；AI 新回复只在用户原本位于底部时自动滚动，上翻历史不会被拉回，并显示“有新消息 ↓”跳转按钮。
- **输入体验**：聊天输入改为自适应高度 textarea；Enter 发送、Shift+Enter 换行、IME 组合输入不误发、空输入不发送；发送中保留草稿并提示“正在回复，请稍候…”。
- **明确状态**：`sending / thinking / success / fallback / error` 五种聊天状态；降级显示“已切换到备用回复”，错误给出可读提示，下一轮仍会重新尝试 GLM。
- **连续对话与去重**：前端上下文仍为最近 8 轮 / 12000 字符，后端 6000 token 裁剪；快速连续发送只产生一个请求，旧请求不会覆盖新请求。
- **写入串行化**：`js/pet-storage.js` 用 `writeChain` 串行化 `chrome.storage.local.set`，避免连续聊天时旧快照覆盖新快照。
- **后端不变**：`/chat`、`/health`、GLM→知乎→本地预设、30 秒总时限、2 秒去重与额度冷却均保持原契约；本阶段未修改后端代码。
- **兼容性**：保留阶段九至十六的阅读、长文、意图、记忆、情绪动作、学习、主动交互与自由拖动；不新增依赖、云端、账号或数据采集。

自由拖动专项（0.16.0，详见 [DRAG_AUDIT_REPORT.md](DRAG_AUDIT_REPORT.md)）：

- **自由拖动**：按住刘看山角色本身即可拖动，使用 Pointer Events、5px 阈值与 `requestAnimationFrame` 合并位置更新；不修改角色动画层的 `transform`，不切换姿态、不重载图片。
- **平移而非跳变**：按下时记录桌宠左上角与鼠标位移，拖动保持相对偏移；松手立即停止并停留。
- **边界保护**：拖动范围限制在当前视口内（8px 安全边距）；窗口 resize 后若越界自动修正，不强制吸附回右下角。
- **点击与拖动区分**：移动小于阈值仍按点击打开面板；超过阈值进入拖动，拖动结束后的短窗口内抑制一次合成 click，避免误开聊天。
- **位置持久化**：只保存 `{ x, y, positionMode: "fixed" }` 到 `chrome.storage.local` 的 `petPosition`，拖动结束后写一次；刷新页面恢复上次位置。
- **恢复默认**：“动作”设置页提供“恢复桌宠默认位置”，清除自定义位置并回到右下角，刷新后仍保持默认。
- **面板与气泡重排**：拖动/打开面板时重新计算面板左右位置、上下翻转和可用高度；主动提醒气泡在靠左/靠上时切换方向，避免越界。
- **兼容性**：不改 Agent Core、模型路由、九姿态、动画控制器、阶段九至十六数据；无新依赖，无远程资源。

阶段十五新增（详见 [STAGE15_AUDIT_REPORT.md](STAGE15_AUDIT_REPORT.md)、[STAGE15_IMPLEMENTATION_PLAN.md](STAGE15_IMPLEMENTATION_PLAN.md)、[STAGE15_TEST_REPORT.md](STAGE15_TEST_REPORT.md) 与 [LEARNING_ARCHITECTURE.md](LEARNING_ARCHITECTURE.md)）：

- **学习助手入口**：桌宠新增“学习”标签，提供讲解、引导、练习、整理、计划、进度六个入口；只在用户提交时调用 `/learn`，普通聊天不强行转为学习任务。
- **多模式讲解**：基础理解、系统讲解、考试技巧、进阶拓展；按学科（高数/线代/电路/物理/编程/其他）与 L1–L4 难度调整结构，返回章节、要点、例子、易错点与小结。
- **循序渐进辅导**：提示、分步、完整解析、检查思路四种方式；分步模式只推进当前一步并等待用户回答，状态与步骤随会话保存。
- **专项练习与批改**：按知识点/难度/数量生成题目；用户提交答案后批改并分析过程；题目/答案由模型生成，未经严格数学验证时明确提示用户复核。
- **知识卡片**：把讲解/整理结果保存为学习笔记，支持搜索、编辑标题/摘要、删除；AI 结果只有用户确认后才进入本地档案。
- **学习计划**：模型返回候选任务（学科、知识点、预计时长、难度、优先级），用户勾选后才加入今日任务；不覆盖已有任务，不虚构考试日期或每日时长。
- **薄弱点与进度**：单次错误只记 `observing` 证据，同类证据至少两次才成为薄弱点候选；用户可标记掌握或删除。进度统计会话/练习题/答对/卡片，全部来自真实本地记录。
- **三级模型与成本**：`/learn` 仍走 GLM-4-Flash → 知乎直答 → 本地安全提示；与 `/chat` 独立预算，学习请求 40 秒 provider 超时、45 秒总时限，失败不影响任务/番茄钟/本地卡片，也不伪造 provider。
- **安全边界**：学习材料视为不可信内容；不自动保存敏感信息、不批量修改学习档案、不把一次错误贴标签、不把临时学习任务写入长期记忆。
- **兼容性**：阶段九至十四的接口、九姿态、情绪动作与模型路由保持不变；`/chat`/`/summary` 契约不变，新增 `POST /learn` 独立使用。

阶段十四新增（详见 [STAGE14_AUDIT_REPORT.md](STAGE14_AUDIT_REPORT.md)、[STAGE14_IMPLEMENTATION_PLAN.md](STAGE14_IMPLEMENTATION_PLAN.md)、[STAGE14_TEST_REPORT.md](STAGE14_TEST_REPORT.md)、[EMOTION_ARCHITECTURE.md](EMOTION_ARCHITECTURE.md) 与 [ANIMATION_STATE_MACHINE.md](ANIMATION_STATE_MACHINE.md)）：

- **十类情绪**：`neutral` / `curious` / `happy` / `thinking` / `focused` / `concerned` / `tired` / `resting` / `encouraging` / `confused`；情绪与姿态、动画分离，只有经过白名单的结构化建议才能触发动作。
- **情绪状态管理**：区分持续基础态（面板/番茄钟/阅读/勿扰/手动）与瞬时动作；动作结束后恢复当前真实基础态，不再固定回 idle。手动姿态、勿扰、番茄钟 focus/rest 拥有更高优先级。
- **动作决策与调度**：后端给出可选 `emotion/action`，前端动画控制器再次校验九姿态与十种动画；包含优先级、260ms 切换防抖、频率冷却（low/normal/high）、动画锁、最多 3 条队列、低优先级丢弃与恢复目标。
- **AI 联动**：`/chat` 保留原 `reply/pet_state` 字段，并新增可选 `emotion` 与 `action`；模型不给情绪时按 `pet_state` 或意图回退，非法/越界字段被本地清洗，动作系统失败不影响聊天与模型三级降级。
- **本地事件联动**：今日任务新建/完成/删除、番茄钟开始/暂停/重置/专注结束/休息、知识纸条、阅读开始/分析/完成/失败、情绪签到均触发本地动作；本地事件不调用模型，也不产生额外网络请求。
- **用户控制**：新增“动作”标签，支持情绪联动、AI 建议、本地事件、动画开关，动作频率，勿扰模式，手动姿态（最高优先级）与恢复默认；设置写入 `chrome.storage.local`，刷新后保留。
- **动画表现**：保留九张姿态素材与呼吸/淡入，新增 `wave/peek/think/focus/hold/droop/sleep/note` 八种轻量 CSS 动画；关闭动画后仍切换姿态但不播放动作，`prefers-reduced-motion` 保持生效。
- **安全与隐私**：情绪不写入长期记忆，不做心理健康诊断；模型只能建议，不能操作 DOM/执行脚本；动作统计不记录用户原文，刷新重置。
- **兼容性**：阶段九至十三的提取、总结、阅读、意图、记忆与模型路由接口未改变；新增字段均为可选，旧响应形状继续兼容。

阶段十二新增（详见 [STAGE12_AUDIT_REPORT.md](STAGE12_AUDIT_REPORT.md)、[STAGE12_IMPLEMENTATION_PLAN.md](STAGE12_IMPLEMENTATION_PLAN.md) 与 [STAGE12_TEST_REPORT.md](STAGE12_TEST_REPORT.md)）：

- **统一人格**：`agent-core/persona.js` 集中维护身份、七维性格、场景语气、回答长度与禁止行为；`getBaseRules()` 仍保留原有 9 行输出合同，新增字段只供 Prompt Builder 使用。
- **Prompt Builder**：`agent-core/prompt-builder.js` 将基础规则、人格、场景要求、本轮意图、必要上下文与不可信内容边界分区拼接；标题、正文、用户消息都不会进入系统规则区。
- **共享意图目录**：`shared/intent-catalog.json` 定义 48 个细粒度意图、11 个分类和 10 个目标模块白名单；阶段十五新增 10 类学习意图，Node 与浏览器共用同一份目录。
- **规则优先识别**：`agent-core/intent-engine.js` 与 `js/intent-engine.js` 使用关键词、正则、上下文和实体规则打分，输出 `intent/category/confidence/entities/target_module/requires_*`；低置信度或上下文不足时返回 `ambiguous`，不会猜测执行。
- **本地功能优先路由**：`js/intent-router.js` 在聊天入口先识别并执行今日任务、番茄钟、随手记与情绪签到；任务删除需要确认，批量删除直接拒绝，执行成功后再用本地回复回应，不调用模型。
- **模型辅助分类**：后端新增 `POST /intent`，只在规则无法确定时用主模型白名单分类；模型返回值必须经过 `sanitizeExternalIntent`，只分类、不执行任何功能。前端当前在低置信度时直接澄清，尚未接入该接口（`PARTIAL`）。
- **场景化表达与姿态**：人格按闲聊、学习、阅读、情绪、任务、纸条切换语气；本地动作使用明确姿态（`note_push`、`happy_wave` 等），模型回复仍由 `pet_state` 白名单控制，不会随机频繁切换。
- **兼容边界**：GLM → 知乎直答 → 本地预设的顺序、`/chat` 与 `/summary` 契约均未改变；阶段九至十一的提取、总结与阅读界面保持原接口。

阶段十一新增（详见 [STAGE11_AUDIT_REPORT.md](STAGE11_AUDIT_REPORT.md)、[STAGE11_IMPLEMENTATION_PLAN.md](STAGE11_IMPLEMENTATION_PLAN.md) 与 [STAGE11_TEST_REPORT.md](STAGE11_TEST_REPORT.md)）：

- **智能阅读入口**：文本摘要标签展示“文章信息卡”（类型、标题、作者/时间、字符数、段落/章节数、原文链接、完整性），并提供“快速概览 / 完整阅读 / 重点提取”三种阅读模式；仍只在用户主动点击后读取，不会自动分析。
- **统一阅读视图**：新增 `js/reading.js`，把阶段九的提取结果与阶段十的总结结果组装成 View Model，按模式过滤展示；快捷概览只保留概括、主要内容和少量观点，重点提取只保留观点/概念/案例/结论，完整阅读展示全部结构。
- **结构化阅读卡片**：卡片内新增阅读导航（概览/章节/观点/概念/案例/结论/思考，仅显示真实存在的区块）、可折叠章节（第一章默认展开）、章节摘要与要点、重要概念、论据与案例、全文结论和“刘看山的延伸思考”；缺失字段显示空状态，不伪造章节或原文结论。
- **章节深入分析**：有真实章节结构时，可对单章调用现有 `/summary`，只发送该章节原文，结果内联显示，不替换全文总结。
- **文章上下文对话**：阅读完成后可在卡片下围绕当前文章提问、连续追问、清空对话；上下文由标题、概括、当前章节/全文观点与必要原文组成（≤5000 字符），不会每次重发整篇文章。切换文章会清空旧对话并隔离旧请求。
- **知识纸条衔接**：用户主动点击“保存纸条”后，把标题、类型、概括、全文摘要、核心观点、概念、URL 与时间保存到独立的 `readingNotes` 键；同一文章去重，刷新后仍可在“知识纸条”标签查看和删除，不影响原有本地纸条轮播。
- **阅读历史**：独立 `readingHistory` 键记录最近 20 条（界面显示最近 5 条）标题、类型、模式、完整性、时间与是否已保存纸条；支持单条删除和清空，删除历史不会误删知识纸条，也不保存完整正文。
- **兼容与边界**：不重写阶段九提取和阶段十总结，不新增模型接口；模型架构、`/chat` 与 `/summary` 契约保持不变。面板进入阅读态时增高并内部滚动，退出或切换标签后恢复。

阶段十新增（详见 [STAGE10_AUDIT_REPORT.md](STAGE10_AUDIT_REPORT.md)、[STAGE10_IMPLEMENTATION_PLAN.md](STAGE10_IMPLEMENTATION_PLAN.md) 与 [STAGE10_TEST_REPORT.md](STAGE10_TEST_REPORT.md)）：

- **长文自动分流**：阶段九的提取上限从 8000 字符提高到 60000 字符；正文超过 6000 字符时不再只发送前 7200 字符，而是交给新的 `POST /summary` 长文流水线。
- **智能分段**：按「章节 → 标题 → 自然段 → 列表/引用 → 句子 → 字符」的优先级切块，保留块序号、所属章节、起止偏移与估算 token；相邻块最多带 180 字符重叠，代码块、列表和公式尽量不截断。
- **分块总结与全文综合**：逐块串行总结（受 `maxCalls`、`maxChunks` 与总时限约束），再由全文综合调用合并重复观点、恢复章节结构，输出一句话概括、全文摘要、章节总结、核心观点、重要概念、论据/案例、全文结论与思考问题。
- **完整性可追溯**：响应中的 `processing` 记录策略、总块数、完成/失败块、覆盖状态、调用次数与耗时；部分失败标记 `partial` 并在卡片显示「总结不完整」和失败块警告；全文综合失败时使用本地规则整合并明确标注「本地规则整合」，不伪装成模型总结。
- **取消与防重**：`/summary` 使用独立的约 160 秒超时和 AbortController；取消、切页、关面板会中止后台任务；重复点击只发起一次请求，旧请求不会覆盖新页面。
- **结构化卡片**：长文卡片在原有摘要卡片上扩展章节、概念、案例、结论和反思区，正文较长时卡片内部滚动，不破坏桌宠面板布局。
- **模型架构不变**：GLM → 知乎直答 → 本地预设的顺序未改变；短文本继续走原 `/chat`，长文走 `/summary`，两者都只由 Agent Core 调用模型。

**重要：Agent Core 不会随扩展自动启动。** 使用 AI 对话或 AI 页面分析前，需要先在本机启动后端；后端未启动时，聊天会显示“AI 服务未连接”，页面分析会回退到本地规则摘要，本地功能不受影响。

## 主要功能

- **AI 对话**：默认使用 GLM 主模型；GLM 不可用时由 Agent Core 自动尝试知乎直答，最后回退到本地预设。回复气泡标注实际来源（`GLM 主模型` / `知乎直答（备用）` / `本地备用回复`）。
- **本地功能问答**：询问任务、番茄钟、纸条、情绪或功能帮助时，仍由本地规则直接回答，不发送给模型，也不进入模型上下文。
- **桌宠与九种姿态**：待机、观察、思考、专注、开心挥手、担忧、疲惫、休息、纸条推送；支持呼吸动画、眨眼、休息时的 `Zzz` 装饰。
- **情绪动作联动（阶段十四）**：AI 回复可携带经过白名单校验的情绪/动作建议，本地任务、番茄钟、纸条、阅读、情绪签到也会触发动作；具备优先级、冷却、动画锁、队列与基础态恢复。用户可在“动作”标签关闭联动/动画、调整频率、开启勿扰、手动锁定姿态；设置刷新后保留，动作异常不影响聊天。
- **今日任务**：添加、编辑文字、勾选完成、删除、完成数量统计；按本地日期保存，跨天自动重置；最多 50 条，单条最多 80 字。也可以通过聊天直接创建、查询、修改或确认删除任务。
- **番茄钟**：5/15/25/45/60 分钟预设与 1–120 分钟自定义；开始、暂停、继续、重置；休息固定 5 分钟；基于结束时间计算，页面恢复时校正。聊天中的开始/暂停/状态查询会直接操作计时器。
- **知识纸条**：8 条本地知识纸条，打开、切换、关闭；另有用户主动保存的“阅读纸条”列表（保存在 `readingNotes`）与聊天中保存的“随手记”（`quickNotes`），可查看、删除，不写入完整正文。
- **智能意图**：聊天入口先做规则优先的意图识别。明确的任务、番茄钟、随手记、情绪签到直接执行本地功能；模糊请求只澄清，批量删除直接拒绝；知识问答与学习问题继续交给 Agent Core，不会为了简单操作额外调用模型。
- **情绪签到**：开心、平静、有点累、有点烦恼四种选择；保存最近一次签到和最近 30 个使用日期。
- **知乎文本摘要与智能阅读**：用户主动点击后识别当前页面，读取知乎问答、回答、专栏文章、想法或视频页面的可见文本，交给 AI 生成知识卡片；也可“总结选中文字”或“选择页面区域”进行多选。阅读结果按“快速概览 / 完整阅读 / 重点提取”展示，支持章节折叠、阅读导航、章节深入分析、围绕文章追问、保存阅读纸条与阅读历史。短文本最多发送 7200 字符，超过 6000 字符的长文走 `/summary` 分段总结（提取上限 60000 字符），截断时明确提示；AI 不可用时标注原因并使用本地规则摘要。
- **聊天记录**：最近最多 60 条展示记录保存在 `chrome.storage.local`；模型上下文只保留最近 8 轮（最多 16 条、12000 字符），两者分开存储。
- **清空对话**：聊天视图右上角「清空对话」，二次确认后同时清空展示记录与模型上下文（任务、番茄钟、情绪签到不受影响）；进行中的请求结果会被丢弃。
- **安全边界**：模型回复和页面文本只通过 `textContent` / `createElement` 渲染；不使用 `innerHTML`；页面正文不写入存储；不加载远程 JavaScript。

## 技术架构

### 扩展侧

- **Manifest V3**，权限只有 `storage`；`host_permissions` 仅声明 `http://127.0.0.1:3210/*`，没有通配符远程权限。
- **Background Service Worker**（`background.js`）：
  - 接收 content script 的白名单消息；
  - 只访问 `127.0.0.1:3210` 的 `/health`、`/chat`、`/summary`、`/memory/analyze` 与 `/learn`；
  - 负责聊天 35 秒、长文总结约 160 秒、学习请求 65 秒超时，取消、HTTP 状态与响应结构校验；
  - 不记录聊天内容或请求体。
- **Content Script** 按以下顺序注入：
  1. `js/pet-state.js`：九种状态配置、状态切换与订阅；
  2. `js/animation-controller.js`：阶段十四动画调度、优先级、冷却、队列与恢复；
  3. `js/emotion-controller.js`：阶段十四情绪状态、AI/本地事件与设置；
  4. `js/pet-storage.js`：`chrome.storage.local` 读写、数据归一化、聊天记录与上下文分离存储；
  5. `js/memory.js`：阶段十三记忆候选、敏感过滤、检索与摘要；
  6. `js/memory-semantic.js`：语义候选/更新响应归一化与本地应用；
  7. `js/pet-replies.js`：本地功能回复规则；
  8. `js/pomodoro.js`：基于 `endAt - Date.now()` 的计时器；
  9. `js/zhihu-content.js`：知乎多类型内容识别、提取、标准化与校验（阶段九核心）；
  10. `js/zhihu-reader.js`：兼容包装，委托内容引擎读取当前页面；
  11. `js/summary.js`：本地规则摘要；
  12. `js/reading.js`：阅读 View Model、模式过滤、文章上下文、阅读纸条/历史；
  13. `js/intent-engine.js`：读取共享目录并做规则意图识别；
  14. `js/intent-router.js`：任务/番茄钟/随手记/情绪本地路由与确认；
  15. `js/agent-api.js`：页面侧 Agent Core API 封装（聊天 38 秒、长文总结约 160 秒、学习请求 65 秒超时、错误归一化、字段校验）；
  16. `js/learning.js`：阶段十五学习助手（讲解/引导/练习/整理/计划/进度、笔记与薄弱点）；
  17. `js/proactive.js`：阶段十六主动交互管理器、勿扰/频率、反馈、定时提醒与设置 UI；
  18. `js/drag.js`：自由拖动控制器（Pointer Events、阈值、rAF、边界、位置持久化，0.16.0）；
  19. `js/chat-format.js`：阶段十七安全基础 Markdown 与时间格式；
  20. `js/content.js`：桌宠 DOM、面板、聊天、页面分析、学习、互动、拖动与聊天状态入口。
- **样式**：`css/pet.css`，桌宠默认 `position: fixed` 在右下角，自定义位置改为内联 `left/top`；面板自适应小窗口，支持 `prefers-reduced-motion`。
- **图片**：`assets/character/` 下 9 张姿态 PNG（note_push 为 1254×1254，其余 418×418），通过 `web_accessible_resources` 提供给知乎页面中的桌宠图片使用。

### 后端 Agent Core

```text
浏览器页面
  └─ chrome.runtime.sendMessage
       └─ background.js（MV3 Service Worker）
            └─ HTTP POST http://127.0.0.1:3210/chat
                 └─ Agent Core
                      ├─ GLM（主模型，fallback_level = 1）
                      ├─ 知乎直答（备用，fallback_level = 2）
                      └─ 本地预设（兜底，fallback_level = 3）
```

- 后端只监听 `127.0.0.1`，默认端口 3210；CORS 使用白名单，支持精确回显 `chrome-extension://` 来源，不使用 `Access-Control-Allow-Origin: *`。
- 默认 GLM 模型为 `glm-4-flash`（可通过 `GLM_MODEL` 修改）。当前 `.env` 未覆盖该默认值。
- `/chat` 返回统一结构：`{ reply, pet_state, intent, provider, fallback_level, metadata: { request_id }, usage }`；旧的前四个字段保持兼容。
- `POST /learn` 返回结构化学习结果：`{ ok, action, result, provider, fallback_level, warnings, duration_ms, usage, request_id }`；模型失败或非法 JSON 时按三级降级，`provider=local` 明确标注为本地安全提示。
- `/chat` 的聊天默认超时仍为 12 秒 provider 级、30 秒总时限；学习请求单独使用 40 秒 provider 超时与 45 秒总时限，互不影响。
- `POST /summary` 返回 `{ summary, provider, fallback_level, usage, request_id }`，`summary` 含一句话概括、全文摘要、章节、概念、案例、结论与 `processing` 完整性信息；请求体上限 256KB，正文最多 60000 字符。
- `POST /intent` 只做意图分类，返回 `{ intent, source }`；先规则、低置信度才用模型辅助，未知/模糊不执行任何功能；该接口尚未接入前端。
- 每次聊天有 30 秒总时限（`CHAT_DEADLINE_MS`），长文总结默认 150 秒（`SUMMARY.deadlineMs`）；到点中止模型调用并返回 504 安全文案；2 秒内重复提交同一条聊天消息会复用上次结果，不消耗模型额度。
- `GET /stats` 提供本地调用统计（只读，仅监听本机回环地址），包含聊天、长文与意图识别统计；没有真实 usage 时不伪造 token。
- 后端不会把 Key、Authorization 或完整消息写入日志。

## 项目目录

```text
liu-kanshan-pet/
├── manifest.json
├── background.js               # MV3 Background Service Worker
├── README.md
├── AI_ARCHITECTURE.md          # AI 架构说明（阶段十七）
├── AI_TEST_REPORT.md           # AI 测试报告（阶段八）
├── STAGE9_AUDIT_REPORT.md      # 阶段九审计报告
├── STAGE9_IMPLEMENTATION_PLAN.md # 阶段九实施方案
├── STAGE9_TEST_REPORT.md       # 阶段九测试报告
├── STAGE10_AUDIT_REPORT.md     # 阶段十审计报告
├── STAGE10_IMPLEMENTATION_PLAN.md # 阶段十实施方案
├── STAGE10_TEST_REPORT.md      # 阶段十测试报告
├── STAGE11_AUDIT_REPORT.md     # 阶段十一审计报告
├── STAGE11_IMPLEMENTATION_PLAN.md # 阶段十一实施方案
├── STAGE11_TEST_REPORT.md      # 阶段十一测试报告
├── STAGE12_AUDIT_REPORT.md     # 阶段十二审计报告
├── STAGE12_IMPLEMENTATION_PLAN.md # 阶段十二实施方案
├── STAGE12_TEST_REPORT.md      # 阶段十二测试报告
├── STAGE13_AUDIT_REPORT.md     # 阶段十三审计报告
├── STAGE13_IMPLEMENTATION_PLAN.md # 阶段十三实施方案
├── STAGE13_TEST_REPORT.md      # 阶段十三测试报告
├── STAGE13_SEMANTIC_AUDIT_REPORT.md # 语义记忆专项审计
├── STAGE13_SEMANTIC_IMPLEMENTATION_PLAN.md # 语义记忆专项方案
├── STAGE13_SEMANTIC_TEST_REPORT.md # 语义记忆专项测试报告
├── STAGE14_AUDIT_REPORT.md     # 阶段十四审计
├── STAGE14_IMPLEMENTATION_PLAN.md # 阶段十四方案
├── STAGE14_TEST_REPORT.md      # 阶段十四测试报告
├── STAGE14_CHAT_ROUTING_AUDIT.md # 连续对话模型路由专项
├── EMOTION_ARCHITECTURE.md     # 情绪状态与动作调度
├── ANIMATION_STATE_MACHINE.md  # 动画状态机
├── STAGE15_AUDIT_REPORT.md     # 阶段十五审计
├── STAGE15_IMPLEMENTATION_PLAN.md # 阶段十五方案
├── STAGE15_TEST_REPORT.md      # 阶段十五测试报告
├── LEARNING_ARCHITECTURE.md    # 学习助手架构
├── MEMORY_ARCHITECTURE.md      # 短期上下文与长期记忆架构
├── COPYRIGHT.md
├── .gitignore
├── assets/
│   └── character/              # 九张姿态 PNG
├── css/
│   ├── pet.css                # 基础角色、历史组件与阶段十九动画
│   └── design-system.css      # 阶段二十统一设计系统
├── js/
│   ├── pet-state.js
│   ├── animation-controller.js  # 阶段十四动画状态机、优先级、冷却与恢复
│   ├── idle-actions.js         # 阶段十九自然待机动作注册表与调度器
│   ├── emotion-controller.js    # 阶段十四情绪状态、AI/本地事件与设置
│   ├── pet-storage.js
│   ├── memory.js              # 阶段十三记忆候选、敏感过滤、检索与摘要
│   ├── memory-semantic.js     # 语义候选/更新响应归一化、指纹与更新应用
│   ├── pet-replies.js
│   ├── pomodoro.js
│   ├── zhihu-content.js        # 知乎多类型内容引擎（阶段九）
│   ├── zhihu-reader.js         # 兼容包装，委托内容引擎
│   ├── summary.js
│   ├── reading.js              # 阶段十一阅读 View Model / 上下文 / 笔记
│   ├── intent-engine.js        # 阶段十二浏览器意图识别（共享目录 + 规则评分）
│   ├── intent-router.js        # 阶段十二本地功能路由、确认与澄清
│   ├── agent-api.js            # 页面侧 Agent Core 封装
│   ├── learning.js             # 阶段十五学习助手逻辑/UI/本地档案
│   ├── proactive.js            # 阶段十六主动交互、勿扰/频率、提醒、气泡与设置 UI
│   ├── drag.js                 # 0.16.0 自由拖动、边界与位置持久化
│   ├── chat-format.js          # 阶段十七安全 Markdown/时间格式化
│   └── content.js
├── shared/
│   └── intent-catalog.json     # Node/浏览器共享的 48 类意图目录
├── agent-core/                 # 独立本机后端（Node.js）
│   ├── server.js
│   ├── config.js
│   ├── router.js
│   ├── fallback.js
│   ├── response.js             # 统一响应与字段校验
│   ├── conversation.js         # 上下文裁剪与会话管理
│   ├── persona.js              # 人格配置唯一入口
│   ├── prompt-builder.js       # 分区 Prompt 构建
│   ├── intent-engine.js        # 规则意图识别与实体提取
│   ├── intent-assist.js        # 低置信度模型辅助分类
│   ├── prompts.js              # Prompt 门面（兼容旧接口）
│   ├── intent.js               # 旧 7 类意图兼容层
│   ├── memory.js               # 长期记忆清洗、Prompt 记忆块与摘要清洗
│   ├── memory-semantic.js      # GLM 语义记忆提取、校验与降级
│   ├── memory-update.js        # 旧记忆更新关系、候选与确认后应用
│   ├── learning-config.js      # 阶段十五学习动作、模式、学科与限制
│   ├── learning-prompts.js     # 8 类学习 Prompt 与 JSON schema
│   ├── learning-engine.js      # 学习请求归一化、解析、校验与三级降级
│   ├── stats.js                # 本地调用统计
│   ├── summary/                # 阶段十长文流水线（分段/解析/汇总/编排）
│   ├── providers/
│   ├── test/
│   ├── .env.example
│   └── README.md
├── docs/
│   ├── PHASE8_AUDIT.md         # 阶段八 AI 核心审计
│   ├── PHASE7_AUDIT.md         # 阶段七接入前审计
│   ├── PHASE7_TEST_REPORT.md   # 阶段七测试与交付记录
│   ├── ASSET_MAPPING.md
│   ├── DEVELOPMENT_PLAN.md
│   ├── INSTALL.md
│   ├── FEATURES.md
│   ├── PRIVACY.md
│   └── TEST_REPORT.md
├── tests/
│   ├── run-summary-tests.js
│   ├── fixtures/
│   └── browser/
│       ├── mock-agent-core.js  # 浏览器测试用 Mock Agent Core
│       ├── agent-core.js       # 阶段七接入测试
│       ├── phase8.js           # 阶段八清空对话/上下文测试
│       ├── stage9.js           # 阶段九多类型提取与选择测试
│       ├── stage10.js          # 阶段十长文总结、降级、取消与完整性测试
│       ├── stage11.js          # 阶段十一阅读入口、模式、章节、对话、纸条与历史测试
│       ├── stage12.js          # 阶段十二本地意图路由、确认、姿态与知识问答测试
│       ├── stage13.js          # 阶段十三记忆中心、候选、注入、开关与短期摘要测试
│       ├── stage13-semantic.js # 语义提取、更新候选、降级、幂等与本地任务不触发测试
│       ├── stage14.js          # 阶段十四情绪动作、设置、恢复与安全边界测试
│       ├── stage15.js          # 阶段十五学习助手、练习、笔记、计划与服务失败测试
│       ├── stage16.js          # 阶段十六主动交互、勿扰、频率、反馈、定时提醒与姿态测试
│       ├── stage17.js          # 0.16.0 自由拖动、边界、持久化、面板/气泡与点击区分测试
│       ├── stage17-chat.js     # 阶段十七聊天 Markdown/滚动/输入/状态/多轮/持久化测试
│       ├── mock-pages.js       # 页面夹具（含专栏/想法/视频/多回答/受限页/多章节长文）
│       ├── functional.js
│       └── edge-cases.js
├── popup/                      # 预留，当前无弹窗
└── dist/                       # 打包产物（不提交 Git）
```

## 环境要求

- **浏览器**：Microsoft Edge 或 Google Chrome（Chromium 内核，支持 Manifest V3）。当前环境使用 Edge 实测；Chrome 未安装，记为 `NOT TESTED`。
- **页面**：`https://www.zhihu.com/*` 与 `https://zhuanlan.zhihu.com/*`。
- **后端**：Node.js 20 或更高；首次运行需要 `npm install`。
- **依赖**：扩展本身无构建步骤、无第三方运行时依赖；后端依赖 `express`、`dotenv`、`p-queue`。
- **密钥**：在 `agent-core/.env` 中填写 `GLM_API_KEY`；`ZHIHU_ACCESS_SECRET` 可选。没有密钥时后端仍可启动，但只会返回本地预设。

## 启动与安装

### 1. 启动 Agent Core（使用 AI 功能前必须执行）

```powershell
cd "C:\Users\郑铄林\Desktop\liu-kanshan-pet\agent-core"
npm install
Copy-Item .env.example .env
notepad .env
```

在 `.env` 中至少填写：

```dotenv
GLM_API_KEY=你的智谱密钥
```

可选：

```dotenv
# ZHIHU_ACCESS_SECRET=你的知乎密钥
PORT=3210
ALLOWED_ORIGINS=https://www.zhihu.com
# 只允许指定扩展 ID（默认允许任意 chrome-extension:// 来源）
# ALLOWED_EXTENSION_IDS=你的扩展ID
```

启动：

```powershell
npm start
```

预期输出包含：

```text
[agent-core] 服务已启动：http://127.0.0.1:3210
[agent-core] 仅监听本机回环地址，公网与局域网无法直接访问
```

另开一个 PowerShell 窗口检查：

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:3210/health"
```

预期返回 `ok : True`（即 `{"ok":true}`）。

> 后端不会随扩展自动启动，也不会常驻后台。关闭运行 `npm start` 的窗口后，AI 对话和 AI 页面分析会不可用；本地任务、番茄钟、纸条和情绪签到仍然可用。

### 2. 加载扩展

详细步骤见 [docs/INSTALL.md](docs/INSTALL.md)。简要流程：

1. 打开 `chrome://extensions/` 或 `edge://extensions/`。
2. 开启“开发者模式”。
3. 点击“加载已解压的扩展程序”，选择发布包中的 `extension/`（开发时可选项目根目录，两者都直接包含 `manifest.json`）。
4. 打开或刷新 `https://www.zhihu.com/*` 页面，右下角出现刘看山桌宠。

### 3. 验证接入

1. 打开桌宠面板，在“对话”发送一句普通聊天，例如“在吗？”。
2. 回复气泡下方应显示来源标签：
   - `GLM 主模型`：主模型成功；
   - `知乎直答（备用）`：GLM 失败后备用模型成功；
   - `本地备用回复`：两个模型都不可用，后端返回本地预设。
3. 若显示“AI 服务未连接”，检查 Agent Core 是否已启动、端口是否为 3210。
4. 进入“页面辅助”，点击“帮我看看当前页面”，等待 AI 分析；卡片来源会显示实际提供方，若 AI 不可用则显示“本地规则摘要”。长文会自动分段阅读，卡片会显示“分 N 段”和完整性状态。

## 使用方法

1. **打开面板**：点击右下角桌宠；再次点击或点右上角关闭按钮收起；按 `Esc` 也可关闭。
2. **AI 对话**：在“对话”标签输入文字并发送；支持最近 8 轮上下文，回复会标注模型来源。
3. **本地功能问答**：输入“今日任务”“番茄钟”“知识纸条”“情绪签到”“帮助”等，由本地规则回答，不消耗模型额度。
4. **今日任务**：在“今日任务”添加任务，点铅笔 `✎` 或双击任务文字进入编辑，保存或取消；勾选完成或点 `×` 删除；刷新后保留。
5. **番茄钟**：选择预设或输入 1–120 分钟，开始/暂停/继续/重置；专注结束后自动进入 5 分钟休息。
6. **知识纸条**：进入“知识纸条”查看，点“换一条”切换，点“关闭”收起。
7. **情绪签到**：在“情绪签到”选择一种心情；当天再次进入会显示今天已签到。
8. **文本摘要与智能阅读**：进入“页面辅助”，先看到当前页面的类型、标题、作者、字符数、段落/章节与原文链接；点击“帮我看看当前页面”读取主要内容。也可以先用鼠标选中文字后点“总结选中文字”，或点“选择页面区域”依次点选多个可见区域再确认。阅读完成后可用“快速概览 / 完整阅读 / 重点提取”切换展示，不会重复请求模型；卡片内可折叠章节、按导航跳转、对单章“深入分析”、在下方围绕文章继续提问，或点“保存纸条”。短内容直接总结，长文会提示“正在分段阅读并综合全文”，完成后展示一句话概括、全文摘要、章节总结、核心观点、概念、案例与结论。
9. **九种姿态**：在“对话”标签展开“姿态测试（开发用）”，可手动切换九种姿态。

## 数据与隐私

扩展只在 `chrome.storage.local` 保存以下数据：

```js
{
  tasks: { date: "YYYY-MM-DD", items: [{ id, text, done }] },
  pomodoro: { focusMinutes: 25 },
  mood: { date: "YYYY-MM-DD", mood: "happy" },
  usage: { firstDate, lastDate, dates: ["YYYY-MM-DD"] },
  chatDisplay: [{ role, text, kind, at, provider?, fallbackLevel? }],
  chatContext: [{ role, content }]
}
```

- `chatDisplay` 用于界面展示，最多 60 条；`chatContext` 只保存成功完成的 AI 问答，最多 16 条 / 12000 字符。
- 知乎正文、AI 分析卡片内容不写入本地存储；页面正文只在用户点击后临时读取，并发送给本机 Agent Core。
- AI 聊天时，当前用户消息和最近上下文会发送给本机 Agent Core；Agent Core 再按配置转发给智谱 GLM 或知乎直答。扩展本身不直接访问这些远程服务，也不持有 API Key。
- 不保存知乎账号信息、浏览记录或完整页面内容；不加载远程脚本或远程图片。
- 复制摘要使用浏览器剪贴板 API，失败时使用本地 `textarea` 回退。
- 详细说明见 [docs/PRIVACY.md](docs/PRIVACY.md)。

## 测试

```bash
# 摘要算法回归（17 组用例，不依赖浏览器）
node tests/run-summary-tests.js

# Edge headless 功能测试（使用 Mock Agent Core，不调用真实模型）
node tests/browser/functional.js

# 异常与边界测试（重复注入、快速点击、小窗口、扩展重载、损坏存储）
node tests/browser/edge-cases.js

# 阶段七接入测试（来源标签、降级、离线、并发保护、历史持久化）
node tests/browser/agent-core.js

# 阶段八清空对话与上下文测试（两次确认、在途请求丢弃、数据隔离）
node tests/browser/phase8.js

# 阶段九多类型内容识别、提取与选择测试
node tests/browser/stage9.js

# 阶段十长文分段、综合、降级、取消与完整性测试
node tests/browser/stage10.js

# 阶段十一阅读入口、模式、章节、对话、纸条与历史测试
node tests/browser/stage11.js

# 阶段十二人格、意图识别、本地路由与确认测试
node tests/browser/stage12.js

# 阶段十三记忆中心、候选、注入、开关与短期摘要测试
node tests/browser/stage13.js

# 阶段十三语义记忆提取、更新候选、降级与幂等测试
node tests/browser/stage13-semantic.js

# 阶段十四情绪动作、设置、恢复与安全边界测试
node tests/browser/stage14.js

# 阶段十五学习入口、讲解、辅导、练习、笔记、计划与服务失败测试
node tests/browser/stage15.js

# 阶段十六主动交互、个性化、勿扰、频率、反馈与定时提醒测试
node tests/browser/stage16.js

# 0.16.0 自由拖动、边界、持久化、面板/气泡重排与点击区分测试
node tests/browser/stage17.js
node tests/browser/stage17-chat.js

# 阶段十八：发布包静态验收、发布扩展加载/聊天/任务/页面读取/拖动
node tests/browser/stage18.js

# 阶段十九：自然待机、随机动作、场景、点击、设置与图片回退
node --test tests/idle-actions.test.js

# 阶段二十一：Agent 启动、进度、取消、失败与普通聊天隔离
node tests/browser/stage21.js

# 阶段二十四：conversation_id 持久化、多轮与清空生成新会话
node tests/browser/stage24.js

# 阶段二十五：提醒添加/删除立即更新、连续操作、持久化与校验
node tests/browser/stage25.js

# 阶段二十：统一 UI、主要页面、响应式与阶段十九兼容
node tests/browser/stage20.js
node tests/browser/stage19.js

# 关闭浏览器后重新打开的数据持久化
node tests/browser/restart.js

# 直接加载打包后的 dist/extension 验证发布包
node tests/browser/package-smoke.js

# 后端单元与集成测试（Mock Provider，不调用真实模型）
cd agent-core
npm test
```

> 浏览器测试使用 `tests/browser/mock-agent-core.js` 固定监听 `127.0.0.1:3210`。运行浏览器测试前必须关闭真实 Agent Core，避免端口冲突。

### 测试结果说明

- 后端 `npm test`：**431/431 PASS**（36 个测试文件，Mock Provider，不代表真实模型调用）。阶段二十三新增 `test-model-center.js`（7 项），阶段二十四新增 `test-context-manager.js`（8 项）与 `test-context-server.js`（5 项），阶段二十五新增 `test-proactive-reminder.js`（5 项）。
- 浏览器阶段七接入测试：**7/7 PASS**（Mock Agent Core）。
- 浏览器阶段八清空对话测试：**5/5 PASS**（Mock Agent Core）。
- 浏览器阶段九多类型内容测试：**16/16 PASS**（Mock Agent Core；覆盖问题/回答/专栏/想法/视频/未知页识别、普通网页不注入、专栏结构与标题顺序、想法、视频有无文字稿、选中文字、区域多选、用户主动选择评论区域、多回答、受限页、知乎直答降级、本地预设、离线、重复点击）。
- 浏览器阶段十长文测试：**9/9 PASS**（Mock Agent Core；覆盖短文本不分块、长文 `/summary`、章节/概念/结论渲染、partial、本地整合、服务 500、离线、取消、重复点击与阶段九回归）。
- 浏览器阶段十一智能阅读测试：**10/10 PASS**（Mock Agent Core；覆盖六类入口识别、文章信息卡、三种模式不重复请求、章节折叠/导航、单章分析、文章对话、知识纸条保存去重、阅读历史、小窗口布局与选中文字回归）。
- 浏览器阶段十二人格与意图测试：**8/8 PASS**（Mock Agent Core；覆盖任务创建/查询/修改/确认删除、批量删除拒绝、番茄钟开始/暂停/状态、随手记、情绪签到、模糊与不支持请求、无阅读上下文、阅读上下文带入、知识问答路由）。
- 浏览器阶段十三记忆测试：**6/6 PASS**（Mock Agent Core；覆盖记忆中心手动增改删清空与刷新、候选确认/拒绝、敏感信息与“不要记住”、记忆注入与关闭调用、关闭自动记忆、短期摘要与清空对话边界）。
- 浏览器阶段十三语义记忆测试：**6/6 PASS**（Mock Agent Core；覆盖含蓄表达的语义候选、替换候选确认与 history、冲突保持旧记忆、模型失败规则降级、敏感信息不调用、幂等与本地任务不触发）。真实 GLM 语义分析在本机实测 **PASS**：含蓄表达生成学习偏好候选（6.7 秒，prompt 464 / completion 116）；直接表达“详细推导”生成 preference 候选（3.8 秒，458/114）；“Spark 换成 GLM-4-Flash”生成 replace 更新（8.4 秒，485/146）；“数学题详细、普通问题简洁”生成 refine 更新（7.6 秒，571/118），旧内容均来自本地记忆。
- 浏览器阶段十四情绪动作测试：**9/9 PASS**（Mock Agent Core；覆盖动作设置与持久化、AI happy→happy_wave/wave 与恢复、非法建议回退、任务完成、番茄钟 focus 优先、知识纸条、手动锁定/勿扰、关闭联动/动画、安全边界）。
- 阶段二十五提醒交互测试：**5/5 PASS**（Mock Agent Core；覆盖添加后不刷新立即显示、连续添加/快速双击不重复、删除后立即消失且其他提醒保留、添加后立即删除再添加、空内容/未选时间不写入）；`test-proactive-reminder.js` **5/5 PASS**（成功落盘、失败回滚、删除失败保留原提醒、id 不存在）。阶段十六回归 **11/11 PASS**。
- 阶段二十三发布包验收：**6/6 PASS**（发布包版本 0.25.0、22 个 content scripts、仅 `storage` 权限、无 `.env`/`.data`/`node_modules`/`tests`；独立 release 扩展加载、九标签、GLM 聊天、任务刷新、页面卡片、拖动持久化）。`package-smoke` PASS（无 Key 时明确本地规则摘要）。
- 浏览器阶段二十四上下文测试：**4/4 PASS**（Mock Agent Core；覆盖同一 `conversation_id` 连续两轮、刷新后持久、15 轮同会话、清空聊天生成新 id）。真实 GLM 长对话 `tests/context/run-real-long.js` **50/50 PASS**，全部 `provider=glm`，约 117 秒；100 条原文、摘要 v2、`coveredCount=94`，早期“高等数学辅助函数构造薄弱”被正确回忆。5/8/15/30 轮真实分段测试同样 PASS；结果见 `tests/results-stage24-real-long.json`、`tests/results-stage24-real-lengths.json`。
- 浏览器阶段十七聊天测试：**8/8 PASS**（Mock Agent Core；覆盖安全 Markdown/时间、上翻不被拉底与跳转、textarea/Enter/Shift+Enter/IME、fallback 状态与恢复、5 轮上下文顺序、快速发送去重、刷新持久化、九姿态回归）。真实 GLM 浏览器 UI 连续 **10/10** 轮均显示 `GLM 主模型`；真实知乎页面本次返回 40362 安全验证，正文读取未验收。
- 浏览器自由拖动专项（0.16.0）：**10/10 PASS**（Edge headless + CDP 真实鼠标事件 + Mock Agent Core；覆盖默认位置、相对偏移、点击/拖动区分、四边界、刷新恢复、恢复默认、面板与气泡越界修正、窗口 resize、九姿态/入口回归）。
- 阶段二十 UI 验收：**7/7 PASS**（设计 token/面板/9 标签、聊天排版、任务与番茄钟、阅读/学习/设置、记忆中心对比度、360×640 响应式、九姿态与点击反馈）。
- 浏览器阶段十九视觉与待机测试：**8/8 PASS**（Mock Agent Core；覆盖九图资源、设置持久化与呼吸幅度、随机动作/动画清理、专注场景、点击反馈、随机开关、图片失败回退、九姿态/九标签回归）；`tests/idle-actions.test.js` **6/6 PASS**。
- 浏览器阶段十六主动交互测试：**11/11 PASS**（Mock Agent Core；覆盖 9 标签 3×3、设置刷新、任务完成气泡/姿态、反馈冷却与关闭类型、类型/总开关、跨午夜勿扰、问候去重、番茄/学习即时反馈与合并、定时提醒只触发一次、刷新后事件去重、恢复默认）。主动交互按设计不调用模型，因此没有“真实模型主动提醒”测试。
- 浏览器阶段十五学习助手测试：**7/7 PASS**（Mock Agent Core；覆盖文本摘要入口可见/打开、学习标签与 6 种方式、讲解结果与 provider、辅导提示等待、练习生成/批改/薄弱点观察、知识卡片保存与刷新、计划确认写入任务、服务失败不伪造结果）。真实 GLM `/learn` 本机实测 **PASS**：`explain` 15.9 秒（449/293/742 tokens）、`plan` 9.0 秒（497/220/717）、`practice_generate` 12.3 秒（462/298/760），均为 `provider=glm`、`fallback_level=1`。真实 `practice_evaluate`、真实 tutor/weakness 与真实浏览器学习 UI 为 `NOT TESTED`。
- 连续对话 GLM 路由专项：后端 **315/315 PASS**（含纯文本解析、历史协议归一化、下一轮恢复、429 冷却等用例）；真实 GLM `/chat` 连续 **5/5**、**10/10** 均为 `provider=glm`；真实浏览器 UI 连续 **10/10** 均显示 `GLM 主模型`。真实 10 轮中第 9 轮已无法回忆第 1 轮姓名，原因是 8 轮上下文窗口裁剪，不是模型路由失败。
- 性能探针（Mock 页面，反复开关面板/切标签/20 次姿态）：DOM 642→646、监听器 116→118、JS 堆 1.2→1.3MB、非知乎请求 0、控制台错误 0；只代表短时交互，不代表长时间运行。
- 浏览器功能测试：**28 PASS / 0 FAIL**（包含今日任务文本编辑、保存/取消/空值/完成状态/长文本/刷新持久化）。
- 浏览器边界测试：**7/7 PASS**。
- 摘要算法回归：`tests/run-summary-tests.js` **全部通过**。
- 真实后端：`GET /health` **PASS**、`GET /stats` **PASS**；阶段十四真实 GLM `/chat` **PASS**（输入“我今天终于把这道题做出来了，好开心！”→ `pet_state=happy_wave`、`emotion=happy/0.8/2400ms`、`action=happy_wave/wave/2400ms`，约 5.2 秒，881/67/948 tokens）；阶段十二真实 GLM 问候冒烟 **PASS**（`/chat`、`provider=glm`、`fallback_level=1`，回复“我是刘看山，知乎吉祥物，安静温和的北极狐。”）；阶段十真实 GLM 冒烟：短文本 `/summary`（direct）**PASS**（1 次调用、10.2 秒、`provider=glm`），5091 字符长文 **PARTIAL**（6 个分块真实成功，全文综合 12 秒超时后按设计回退本地整合并标记 partial）。阶段九真实 `POST /chat` 曾 PASS；知乎直答真实调用 **PASS**（`complete` 返回“可以”，约 1.7 秒；额度接口显示 100/100，统计可能延迟）。真实 `glm-4.7-flash`、真实知乎长页面、阶段十二六场景人格一致性、阶段十三真实记忆注入效果仍为 **NOT TESTED / PARTIAL**。
- Mock 测试通过不等于真实 API 通过；真实结果以实际调用记录为准。

完整结果见 [docs/FINAL_TEST_REPORT.md](docs/FINAL_TEST_REPORT.md)、[STAGE16_TEST_REPORT.md](STAGE16_TEST_REPORT.md)、[STAGE15_TEST_REPORT.md](STAGE15_TEST_REPORT.md)、[STAGE14_TEST_REPORT.md](STAGE14_TEST_REPORT.md)、[STAGE13_SEMANTIC_TEST_REPORT.md](STAGE13_SEMANTIC_TEST_REPORT.md)、[STAGE13_TEST_REPORT.md](STAGE13_TEST_REPORT.md)、[STAGE12_TEST_REPORT.md](STAGE12_TEST_REPORT.md)、[STAGE11_TEST_REPORT.md](STAGE11_TEST_REPORT.md)、[STAGE10_TEST_REPORT.md](STAGE10_TEST_REPORT.md)、[STAGE9_TEST_REPORT.md](STAGE9_TEST_REPORT.md)、[AI_TEST_REPORT.md](AI_TEST_REPORT.md)、[docs/PHASE7_TEST_REPORT.md](docs/PHASE7_TEST_REPORT.md) 与 [docs/TEST_REPORT.md](docs/TEST_REPORT.md)。

## 已知问题

1. **Agent Core 需要手动启动**：扩展不能拉起本机 Node 进程，也不会在后台常驻；关闭终端后 AI 功能不可用。
2. **Chrome 未实际测试**：当前环境未安装 Chrome，兼容性报告只能给出 Edge 实测结果，Chrome 记为 `NOT TESTED`。
3. **真实知乎页面未验证**：阶段九的识别、正文提取、选中文字与区域选择均使用 Mock 页面完成确定性测试；真实知乎 DOM 可能变化、触发 403 安全验证或跳转登录，尚未在真实页面逐类验收（`NOT TESTED`）。
4. **知乎备用链路的额度含义有限**：知乎直答真实调用已返回“可以”，额度接口显示 100/100；该数字可能是总额度或存在统计延迟，不能当作精确剩余调用次数。额度耗尽时仍会映射为 `QUOTA_EXCEEDED` 并回退本地预设。
5. **没有本地访问令牌**：后端只靠 CORS 限制浏览器网页，本机其它程序仍可直接访问 `127.0.0.1:3210`。如未来需要，可在确认后增加 `AGENT_TOKEN`。
6. **GLM 实际默认模型为 `glm-4-flash`**：不是 `glm-4.7-flash`；`glm-4.7-flash` 在高峰期的 1305 平台过载风险较高。如需切换，请在 `.env` 显式设置 `GLM_MODEL`。
7. **聊天记录会保存在本机浏览器**：如不希望保留，可在扩展管理页清除扩展数据，或通过 `chrome.storage.local.remove(["chatDisplay", "chatContext"])` 删除。
8. **无扩展图标与弹窗**：`popup/` 仅为预留目录，浏览器会显示默认扩展图标。
9. **剪贴板拒绝路径未自动化**：正常复制已测试；浏览器拒绝剪贴板时的回退提示未在自动化中触发。
10. **长文总结受预算与页面提取上限约束**：页面正文最多读取 60000 字符，超过后会截断并提示；单篇最多 14 个分块、18 次模型调用、默认 150 秒，超出时会标记为部分完成或失败，不会静默只总结开头。真实长文冒烟中 6 个分块成功，但全文综合调用在 12 秒超时，系统回退本地规则整合并标记 partial；真实知乎长页面与真实 `glm-4.7-flash` 的耗时/额度表现尚未验证（`NOT TESTED`）。
11. **没有图片 OCR 与视频转录**：专栏图片只读取页面已有的 alt/图注；视频只读取页面实际提供的文字稿，不下载视频、不解码音视频、不生成转录。
12. **`dist/extension` 未重新打包**：阶段十修改的是项目根目录源文件；发布前如需使用 `dist/extension`，必须重新构建并跑 `tests/browser/package-smoke.js`。
13. **长文分块暂未逐块展示进度**：前端显示总体处理状态与最终完成/部分完成，不展示“第 N / M 段”的实时进度；取消与超时已接入，但真实模型下各分块耗时尚无实测数据。
14. **阅读历史与阅读纸条仅保存在本机**：历史最多 20 条、纸条最多 50 条，均写入 `chrome.storage.local`；没有云端同步，也没有跨设备迁移。
15. **文章对话使用摘要上下文而非全文**：为保证速度与额度，提问时优先发送标题、概括、相关章节摘要、观点和必要原文（≤5000 字符），不保证覆盖文章每一个细节；需要精确原文时可先选中文字再分析。
16. **阅读界面只在 Edge 无头环境做确定性验收**：小窗口、长文本与面板滚动已有自动化断言和截图，但真实浏览器字体、缩放和触控板滚动仍需人工体验确认（`NOT TESTED`）。
17. **前端低置信度暂未调用 `/intent` 模型辅助**：浏览器侧规则无法确定时会先澄清，不会为了分类额外调用模型；后端 `/intent` 已实现并有单元测试，前端接入记为 `PARTIAL`。
18. **意图识别是规则优先的有限分类**：48 类意图覆盖常见说法，但同义表达、反问、省略和跨轮上下文仍可能落到 `ambiguous`；不会猜测执行删除等不可逆操作。
19. **人格一致性以 Mock 与 Prompt 断言为主**：已检查 Prompt 分区、人格字段和本地表达，但没有用真实 GLM 对同一问题做多轮风格对照；真实模型人格稳定性记为 `NOT TESTED`。
20. **语义提取以单次 GLM 分析为限**：每条进入语义分析的消息只调用一次 `/memory/analyze`；模型不可用时回退本地规则，不会在后台连续重试。复杂复述、跨会话推断仍可能漏提或误判；模型置信度不等于真实准确率，正式写入仍必须由用户确认。语义调用会增加 GLM 用量（实测单次约 464–485 prompt tokens、116–146 completion tokens），高频聊天时成本需自行评估。
21. **记忆检索是本地词面/分类加权**：没有向量检索；同义改写或完全不共享关键词时可能检索不到，相关记忆数量上限为每场景 2–8 条。
22. **记忆导入导出未实现**：本阶段提供 `stripSensitiveForExport` 过滤函数，但未提供导入预览/重复处理/覆盖保护 UI，记为 `NOT IMPLEMENTED`。
23. **本地存储未加密**：记忆保存在 `chrome.storage.local`，与任务/聊天同一扩展源；不宣称浏览器本地存储天然加密。敏感信息默认不自动保存，用户仍应避免在聊天中粘贴密钥或证件信息。
24. **真实记忆场景未用真实模型验证**：阶段十三浏览器测试使用 Mock Agent Core，后端测试使用 Mock Provider；真实 GLM 对记忆注入后的回答影响、真实知乎页面未测试。
25. **模型输出协议容错是有限兜底**：纯文本回复会被接收；以 `{`、`[` 或代码围栏开头但损坏的 JSON 只在能提取 `reply` 时保留文本，否则仍按失败处理，避免把坏 JSON 当正文展示。模型每轮都会重新路由，不会因一次失败永久跳过 GLM。
26. **主动交互只在页面内运行**：没有 `alarms`/`notifications` 权限，关闭页面、扩展 Service Worker 休眠或浏览器退出后不会触发提醒；当前不做系统通知。
27. **定时提醒是手动时间**：用户在“互动”设置中填写文本与 datetime-local，页面每 60 秒检查一次；未实现按任务截止时间或学习复习计划自动生成提醒。
28. **主动提醒不调用模型**：为控制成本与打扰，提醒文案使用本地风格模板；真实模型主动文案、长期无交互主动聊天均未实现，不能宣称具备 AI 主动对话。
29. **扩展重启恢复未单独验证**：页面刷新后的设置恢复已测试；扩展重载/浏览器重启后的恢复为 `NOT TESTED`。
30. **拖动只验证了鼠标**：桌面鼠标拖动已自动化验收；触摸屏 Pointer Events 理论上兼容，但未单独测试；浏览器缩放（Ctrl +/-）也未单独验收。
31. **多标签页位置不实时同步**：`petPosition` 存在 `chrome.storage.local` 中，各页面加载时读取；一个标签拖动不会实时移动另一个已打开标签的桌宠，未引入跨页面同步。
32. **未实现可选的吸附/双击恢复**：本次只做自由拖动和设置页“恢复桌宠默认位置”；边缘吸附、双击恢复默认未实现，符合“默认不启用吸附”的要求。
33. **面板重排为避让而非完美布局**：拖动到极窄视口时面板会翻转/限制高度并内部滚动，复杂页面字体缩放下的像素级体验仍需人工确认。
34. **上下文仍有容量上限**：阶段二十四改为按会话持久化、滚动摘要和动态预算，但单次仍最多 60 条 prompt、每会话 2000 条原文；极长对话会压缩早期原文，只保证摘要中的关键事实，不能保证逐字回忆。摘要依赖模型，模型不可用时为本地规则摘要，细节覆盖有限。
35. **上下文没有可视化仪表盘**：`/chat` 返回 `context_info` 供调试，界面暂不展示窗口使用率/摘要版本；不影响正常聊天。
36. **真实摘要失败注入有限**：摘要超时、取消、非法 JSON、写失败由单元/Mock 覆盖；未在真实 GLM 网络故障下逐项制造。
37. **真实知乎页面被安全验证拦截**：本次真实 10 轮聊天时知乎返回 40362，聊天仍可用，但真实页面正文/阅读链路未做阶段十七验收。
38. **真实故障注入未做**：429/500/超时/空响应由后端单测和 Mock 覆盖；真实网络故障下的 UI 恢复仍为 `NOT TESTED`。
39. **长时间运行未验证**：未做数小时聊天、60 条以上历史、Service Worker 休眠/重启、多标签并发写入测试；仅做了短时性能探针。
40. **Markdown 是有限子集**：不支持表格、嵌套列表、HTML；代码围栏未闭合时按文末处理；含 HTML 标签的整行按纯文本显示（安全优先）。
41. **发布包已重建**：0.25.0 的 `dist/extension` 与 `release/liu-kanshan-2.0-personal/extension` 均由同一源目录构建；旧 0.6.0 `dist` 不再作为发布物。发布包不包含 `.env`、`.data`、`node_modules`、`tests/` 与 `assets/backup/`。
42. **旧聊天记录不伪造时间**：阶段十七之前保存的消息没有 `at` 字段，界面不显示时间；新消息正常显示。

## 版权与免责声明

本项目为非知乎官方产品，仅用于学习和 Hackathon 展示。刘看山相关角色形象及知识产权归原权利人所有。本项目不代表知乎官方立场，不得擅自用于商业用途。

- 本项目没有获得知乎官方授权，也不应被描述为知乎官方产品。
- 角色图片仅用于学习与展示；如需商用，请自行取得权利人授权。
- 详见 [COPYRIGHT.md](COPYRIGHT.md)。

## 文档入口

- [安装说明](docs/INSTALL.md)
- [系统架构](docs/ARCHITECTURE.md)
- [故障排查](docs/TROUBLESHOOTING.md)
- [最终验收清单](docs/FINAL_ACCEPTANCE_CHECKLIST.md)
- [最终测试报告](docs/FINAL_TEST_REPORT.md)
- [功能说明](docs/FEATURES.md)
- [隐私说明](docs/PRIVACY.md)
- [测试报告](docs/TEST_REPORT.md)
- [阶段七接入审计](docs/PHASE7_AUDIT.md)
- [阶段七测试与交付记录](docs/PHASE7_TEST_REPORT.md)
- [素材与状态映射](docs/ASSET_MAPPING.md)
- [开发计划](docs/DEVELOPMENT_PLAN.md)
- [阶段十七测试报告](STAGE17_TEST_REPORT.md)
- [阶段十七审计](STAGE17_AUDIT_REPORT.md)
- [阶段十七实施方案](STAGE17_IMPLEMENTATION_PLAN.md)
- [自由拖动审计与实现报告](DRAG_AUDIT_REPORT.md)
- [阶段十五测试报告](STAGE15_TEST_REPORT.md)
- [学习助手架构](LEARNING_ARCHITECTURE.md)
- [阶段十五审计](STAGE15_AUDIT_REPORT.md)
- [阶段十五实施方案](STAGE15_IMPLEMENTATION_PLAN.md)
- [阶段十四测试报告](STAGE14_TEST_REPORT.md)
- [阶段十三测试报告](STAGE13_TEST_REPORT.md)
- [连续对话 GLM 路由专项审计与修复](STAGE14_CHAT_ROUTING_AUDIT.md)
- [语义记忆专项测试报告](STAGE13_SEMANTIC_TEST_REPORT.md)
- [短期上下文与长期记忆架构](MEMORY_ARCHITECTURE.md)
- [阶段十二测试报告](STAGE12_TEST_REPORT.md)
- [阶段十一测试报告](STAGE11_TEST_REPORT.md)
- [阶段十测试报告](STAGE10_TEST_REPORT.md)
- [阶段九测试报告](STAGE9_TEST_REPORT.md)
- [Agent Core 后端说明](agent-core/README.md)

## 競賽交付（阶段四十六 / 0.42.0）

> 0.42.0 统一“点报告就去正文”：工作台「查看研究报告」、报告列表行、最近研究三处入口行为一致，
> 都会直接定位到报告正文并高亮；没有报告的任务（暂停/中断/失败）回到工作台执行记录，
> 可继续或取消，不再停在空的报告页。详见 [报告列表操作说明](docs/STAGE46_REPORT_LIST_DELETE.md)。

- 安装包：`release/LiuKanshan-Setup-0.42.0-x64.exe`
- 扩展包：`release/LiuKanshan-Extension-0.42.0.zip`（Edge 实测通过；Chrome 未安装，兼容性 BLOCKED）
- 源码包：`release/LiuKanshan-Source-0.42.0.zip`
- 校验：`release/0.42.0/SHA256SUMS.txt`（字节数与 SHA-256 以该文件为准）；0.39/0.40/0.41.0/0.41.1/0.41.2 产物全部保留可回滚
- 文档：`docs/STAGE46_*.md`（官方规则审计、项目审计、定位与创新点、功能证据矩阵、版本发布、交付清单、安全终检、安装测试、视频录制指南、最终测试与交付报告、性能回归修复、报告列表操作）
