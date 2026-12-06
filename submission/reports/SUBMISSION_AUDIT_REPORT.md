# 参赛作品交付前审计报告

- 作品：刘看山 AI 桌宠
- 赛事：知乎黑客松 S3 · 湾区共创季（赛道一：AI × 知识与探索）
- 审计时间：2026-12-06
- 审计对象：工作区 `C:\Users\郑铄林\Desktop\liu-kanshan-pet`（提交前实际状态）
- 原则：以当前代码、构建产物、测试日志为唯一事实依据；未验证的能力一律标注 NOT TESTED。

## 一、项目架构（实际）

- 形态：Chrome / Edge **Manifest V3 浏览器扩展**（仓库根目录即扩展源码）+ **本机 Agent Core**（`agent-core/`，Node.js 20+ / Express / ESM），只监听 `127.0.0.1:3210`。
- 模型链：GLM-4-Flash（主）→ 知乎直答（独立辅助）→ 本地预设（兜底）；多模型中心可增删改查与测试，Key 走 DPAPI 凭证库，绝不下发前端。
- 主要子系统（均对应真实目录）：
  - 扩展端：`js/`（聊天、工作台、阅读、学习、记忆、主动交互、桌宠动画）、`css/`、`assets/`、`background.js`、`manifest.json`
  - 后端：`agent-core/research/`（DAG、执行器、事件流、报告）、`agent-core/exploration/`（观点/证据/质量）、`agent-core/kb/`、`agent-core/knowledge/`、`agent-core/agent/`（意图、工具、Runtime）、`agent-core/model-center.js`、`agent-core/context/`、`agent-core/zhihu/`
  - 交付：`packaging/`（Inno Setup 构建）、`scripts/`（构建与打包）、`release/`（产物）、`tests/`（后端 1384 用例 + 浏览器套件）、`docs/`（373 份阶段文档）

## 二、版本与仓库

| 项 | 实际值 | 结论 |
| --- | --- | --- |
| 当前版本 | 0.42.0（`version.json` 四字段、`manifest.json`、`agent-core/package.json` 一致） | PASS |
| 分支 | `main`，HEAD `4fcee7e`（阶段四十七） | PASS |
| 工作区 | `git status` 干净（0 项未提交，提交前状态） | PASS |
| 远端 | `https://github.com/fiby777/liu-kanshan-pet.git`（origin，fetch/push） | PASS |
| 敏感文件 | 已跟踪文件中 `.data/`、`credentials.json`、`api-token`、`.env`、日志数量均为 **0**；`git log --all` 中未出现这些路径 | PASS（见第六节风险） |
| 提交历史 | 阶段 39–47 均有独立提交，未被改写 | PASS |

> 注：任务书写的“正式基线 0.40.0”是阶段四十六之前的基线；阶段四十六产出 0.41.x、阶段四十七产出 **0.42.0** 并已提交（`4fcee7e`）。本交付以实际版本 0.42.0 为准。

## 三、可运行产物

| 产物 | 实际路径 | 大小 | SHA-256 | 结论 |
| --- | --- | --- | --- | --- |
| Windows 安装包 | `release/LiuKanshan-Setup-0.42.0-x64.exe` | 23,198,213 B | `5520b16d…5467cdd` | PASS |
| 扩展包（Chrome/Edge 通用 MV3） | `release/LiuKanshan-Extension-0.42.0.zip` | 2,353,022 B | `634caf67…e222443` | PASS |
| 源码包 | `release/LiuKanshan-Source-0.42.0.zip` | 24,998,458 B | `7b6d9b12…ce7c895` | PASS |
| 校验清单 | `release/SHA256SUMS.txt`（3 行） | — | — | PASS |

- 安装包内含 Node.js 20.20.2 Runtime，评委无需预装 Node。
- 包内无 `.env`、`.data`、`credentials.json`、`api-token`、用户数据（构建时扫描 + 安装后核对）。
- 包内代码与当前仓库一致：扩展包 `js/knowledge-workspace.js` 含阶段四十七的 `syncResearchEvents`，`app/agent-core/research/events.js` 存在。

## 四、功能真实状态

标记：PASS（有真实运行证据）/ PARTIAL（可用但有条件）/ NOT TESTED / BLOCKED。

| 能力 | 状态 | 依据 |
| --- | --- | --- |
| GLM-4-Flash 普通聊天 | PASS | 发布包扩展 + 真实核心真实对话 5/5（`stage46-installed-extension.js`）；本机 `/chat` 真实调用 |
| 多轮上下文 / 人格 / Prompt Builder | PASS | 后端 1384 用例，含上下文与人格用例 |
| 长期记忆与检索 | PASS | `test-memory*`、`test-context*` 全绿；真实记忆场景在阶段 13–26 验证 |
| 模型管理中心（多模型、DPAPI、测试连接） | PASS | `/models`、`/models/test` 实测；中心密钥不回显 |
| 模型失败降级（GLM→知乎→本地） | PASS | 真实日志出现 `provider:"zhihu"`、`fallback_level:2` |
| 知乎直答（辅助、可独立停用） | PASS | 阶段四十六真实 `remaining:96`、停用后聊天仍走 GLM |
| Agent 意图识别 / 工具规划 / Tool Registry | PASS | `test-agent-*`、阶段 38/47 回归 |
| 知乎搜索（经知乎 CLI Skill） | PASS（需认证） | 阶段 45/46 真实搜索成功；CLI 未认证时返回明确错误，不伪造 |
| 研究任务：DAG 多步骤 | PASS | `test-agent-dag` 9/9、`test-research-executor` 等 |
| 研究实时进度（事件流） | PASS | 阶段四十七真实任务 46 条事件、前端 843ms 同步 |
| 研究报告生成 | PASS | `research_bfe72e7dcb8348978b1684fe` completed/partial，报告落盘 |
| 报告自动展示 | PASS | `stage47-realtime` 用例 + 真实报告列表跳转 10/10 |
| 暂停 / 继续 / 取消（幂等） | PASS | 真实核心 pause 6ms + 检查点；重复暂停只 1 条事件；取消后恢复 409 |
| 长文本分段总结 | PASS | `/summary` 真实 GLM 短样本；长文分块真实任务曾超时并降级为 partial（如实） |
| 知乎页面内容提取（问答/专栏/想法/视频） | PARTIAL | 代码与专项测试完整；真实正文抓取受知乎反爬限制（40362 曾出现） |
| 知识库 / 知识空间 | PASS | 4 活跃资产 + 7 条历史软删除；`/kb/*` 真实读写 |
| 桌宠九姿态 / 动画 / 待机动作 | PASS | `stage14`、`stage19` 用例；截图与动画状态机 |
| 今日任务 / 番茄钟 / 知识纸条 / 情绪签到 | PASS | `functional` 28/28 |
| 首次启动模型配置引导 | PASS（有条件） | `stage44` 11/11、真实首启 5/5；**升级用户若已有配置会被判定为已完成并跳过**（已知行为） |
| Chrome 实机 | BLOCKED | 机器未安装 Chrome |
| Service Worker 系统回收 | NOT TESTED | 只验证了扩展重载 |
| 代码签名 | NOT TESTED | 安装包未签名，会提示“未知发布者” |

## 五、安装包与扩展包状态（实测）

- 干净安装（`/VERYSILENT` 到独立目录）：退出码 0；staging 925 文件、安装后 927（多 `unins000.exe/.dat`），逐文件 SHA-256 `mismatch=0`、`missing=0`。
- 安装后 `version.json` 四字段 0.42.0；内置运行时 `/health` ok、`/version` 0.42.0、`pendingMigrations=[]`。
- 升级 0.41.4 → 0.42.0 同目录：退出码 0，版本更新，预置数据文件内容未变。
- 卸载：退出码 0，程序文件清除，数据目录 `%LOCALAPPDATA%\LiuKanshan\.data` 保留（设计如此）。
- 扩展：解压 `LiuKanshan-Extension-0.42.0.zip` 加载到真实 Edge，`stage46-installed-extension.js` **5/5 PASS**，真实 GLM 对话成功。
- **重要环境行为**：用户数据长期保存在 `%LOCALAPPDATA%\LiuKanshan\.data`，跨版本保留。换机/演示前如需干净体验，请使用 `LKS_HOME` 指向独立目录（见 RUNNING_GUIDE）。

## 六、GitHub 仓库状态

- 远端：`https://github.com/fiby777/liu-kanshan-pet.git`，分支 `main`，仓库为**私有**（按用户要求保持）。
- README 现状：信息量大但偏“版本流水账”，缺少评委 30 秒可读的快速开始与截图段落。
- 文档：`docs/` 373 份，阶段报告齐全；**缺少 `docs/README.md` 索引与 `docs/PROJECT_STRUCTURE.md`**（本次补齐）。
- 仓库卫生：`node_modules/`、`.data/`、`.env*`、`*.log` 已在 `.gitignore`；`release/` 中的二进制产物在仓库中（体积较大，但属于交付需要，本次不动）。
- 敏感历史：未发现 `.data`、凭据、Token 曾被提交的记录（`git log --all` 为空）。

## 七、已知风险

1. **数据持久化导致“看起来像带了别人的数据/Key”**：升级或复装不会清理 `%LOCALAPPDATA%\LiuKanshan\.data`，历史研究、配置与凭证会保留。演示前应使用独立数据目录。
2. 安装包未签名，Windows SmartScreen 可能提示。
3. 知乎侧能力依赖 CLI 认证与页面可访问性，正文抓取受限时会只拿到摘要，报告会标 `PARTIAL`。
4. 真实长文总结、长时间研究存在模型超时后的降级路径，结果可能为 `partial`。
5. Chrome 未安装，评委若用 Chrome 需自行验证（代码同 MV3，Edge 已实测）。

## 八、需要补充的提交材料

- `submission/` 目录（本次新建）：Demo 产物、运行指南、产品计划书、截图、视频脚本、测试报告、提交清单。
- `docs/README.md`（文档索引）、`docs/PROJECT_STRUCTURE.md`（目录与调用关系）。
- README 顶部“评委快速开始”段落。
- 赛事表单信息（队伍、成员、贡献、视频链接）：**需用户本人确认后填写**，本次不编造。

## 九、推荐最终交付方案

1. Demo 采用 **0.42.0 安装包**（内置 Node，一键启动 Agent Core）+ **同一扩展包**（Chrome/Edge 通用）。
2. 评委使用 `submission/demo/RUNNING_GUIDE.md` 的三步流程：安装 → 加载扩展 → 首次配置 GLM Key（知乎直答可选）。
3. 产品说明使用 `submission/documents/PRODUCT_PLAN.md`（赛道一表述，功能与实现对齐）。
4. 截图全部取自真实运行（`submission/screenshots/` 已在文件内标注来源），视频由用户按 `submission/video/DEMO_VIDEO_GUIDE.md` 自行录制。
5. 提交前由用户本人执行 `git add/commit/push`（本次不执行任何 Git 写操作）。

## 十、审计结论

- **PASS**：版本一致、产物齐全、安装/升级/卸载可用、核心知识探索链路（聊天→Agent→研究→证据→报告→知识库）真实可运行。
- **PARTIAL**：知乎正文抓取、长文总结的极端长文本、首次配置引导在“已有配置”场景下的表现。
- **BLOCKED**：Chrome 实机（环境缺失）。
- **风险**：本地数据持久化、未签名、私有仓库需邀请评委。

结论：**具备参赛提交条件（READY WITH CONDITIONS）**，条件见第九节与 `SUBMISSION_CHECKLIST.md`。