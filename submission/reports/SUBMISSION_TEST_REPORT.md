# 参赛作品测试报告（交付版）

- 测试对象：刘看山 AI 桌宠 0.42.0
- 测试时间：2026-12-01 至 2026-12-06
- 测试环境：Windows 10.0.26200.9974（x64）；Edge 158.0.4370.45；Node v24.22.1（开发）/ v20.20.2（安装包内置）；Chrome 未安装
- 标记约定：**REAL PASS** = 真实模型/真实网络/真实安装；**MOCK PASS** = 仅前端流程用 Mock 服务；**PARTIAL**；**NOT TESTED**；**BLOCKED**；**FAIL**

## 1. 环境与产物

| 项 | 值 |
| --- | --- |
| 安装包 | `LiuKanshan-Setup-0.42.0-x64.exe` 23,198,213 B，SHA-256 `5520b16d…5467cdd` |
| 扩展包 | `LiuKanshan-Extension-0.42.0.zip` 2,353,022 B，SHA-256 `634caf67…e222443` |
| 源码包 | `LiuKanshan-Source-0.42.0.zip` 24,998,458 B，SHA-256 `7b6d9b12…` |
| 安装校验 | staging 925 文件 → 安装后 927（多 `unins000.exe/.dat`），逐文件 SHA-256 `mismatch=0`、`missing=0` |

## 2. 安装 / 启动 / 卸载

| 编号 | 用例 | 结果 | 证据 |
| --- | --- | --- | --- |
| I-01 | 静默安装到独立目录 | REAL PASS | 退出码 0；`version.json` 四字段 0.42.0 |
| I-02 | 安装后完整性 | REAL PASS | 927 文件、逐文件哈希一致；无 `.env`/`.data`/`credentials.json`/`api-token` |
| I-03 | 内置 Node 启动核心 | REAL PASS | `app\runtime\node.exe` v20.20.2 → `/health` ok、`/version` 0.42.0、`pendingMigrations=[]` |
| I-04 | 升级 0.41.4 → 0.42.0 | REAL PASS | 同目录覆盖安装退出码 0，版本更新，预置数据文件内容未变 |
| I-05 | 卸载 | REAL PASS | 退出码 0，程序目录清除，数据目录保留（设计如此） |
| I-06 | 全新安装 + 干净数据目录 | REAL PASS | `/workspace/status` `configured:false`；`/models/test` 返回 `FAILED`（`CONFIG_INCOMPLETE`），不伪造成功 |
| I-07 | 安装包签名 | NOT TESTED | 未签名，SmartScreen 会提示 |

> 安装环境说明：Windows 安装器检测会把文件名含 `Setup` 的 exe 视为需要提权，在非交互会话中会被自动取消（`ERROR_CANCELLED`）。这是 Windows 行为，不是产品缺陷；正常双击安装不受影响。

## 3. 后端自动化（REAL，真实进程）

命令：`cd agent-core && npm test`

| 套件组 | 结果 |
| --- | --- |
| 主服务 / 研究 / KB / Agent / 学习 | 全绿 |
| 知识、KB 服务、HTTP、Agent、学习 | 全绿 |
| **合计** | **1384 用例：1383 PASS / 1 SKIP / 0 FAIL** |

跳过项为 `test-token-acl.js` 的“非 Windows 分支”，属预期跳过。覆盖重点：

- 研究执行器、DAG 依赖、终态守卫、暂停/恢复/取消幂等、事件流
- 证据校验（`test-evidence-verify`）、引用校验（`test-citation-verification`）、报告完整性（`test-report-integrity`）
- 模型中心、凭证 DPAPI、调度、降级
- 上下文与长期记忆、知识库、学习助手
- 安全：本地 Token、CORS 扩展信任（TOFU）、ACL 收口（`test-token-acl` 2 PASS + 1 SKIP）、提示注入防护（5/5）

## 4. 浏览器端（MOCK PASS + REAL PASS）

| 编号 | 套件 | 结果 | 类型 |
| --- | --- | --- | --- |
| B-01 | `stage44`（首次配置引导） | 11/11 | MOCK |
| B-02 | `stage37`（知识探索工作台全流程） | 12/12 | MOCK |
| B-03 | `stage35`（知识空间） | 8/8 | MOCK |
| B-04 | `stage38`（Agent 工作台任务/暂停/继续/重试） | 3/3 | MOCK |
| B-05 | `stage45-demo`（12 步演示排练） | 6/6 | MOCK |
| B-06 | `functional`（功能总表） | 28/28 | MOCK |
| B-07 | `edge-cases`（边界/小窗口/存储损坏） | 7/7 | MOCK |
| B-08 | **发布包扩展真实加载**（解压 `LiuKanshan-Extension-0.42.0.zip`） | **5/5** | REAL |
| B-09 | 真实报告列表 → 点击直达正文 | 10/10（真实 55 份报告） | REAL |
| B-10 | 真实研究实时进度同步 | PASS（843ms 可见新步骤） | REAL |
| B-11 | 真实首启（干净配置 → Key → 聊天 → SW 重启） | 5/5 | REAL |
| B-12 | 真实截图采集（`tests/browser/submission-shots.js`，mock:false） | PASS | REAL |

B-12 细节：真实扩展 + 真实核心 + 本机 75 个研究任务，采集 9 张图，控制台错误 0（`submission/screenshots/capture-meta.json`）。

B-08 细节：真实 Edge + 真实 Agent Core；桌宠注入、扩展 ID `ehmbmdlgoalfgbpiabinjcaccnjoedne`、面板 9 个标签、真实 GLM 对话回复、无控制台异常。

## 5. 关键业务链路（REAL）

| 编号 | 用例 | 结果 | 证据 |
| --- | --- | --- | --- |
| R-01 | GLM-4-Flash 对话 | REAL PASS | `/chat` `provider:"glm"`；发布包扩展内真实对话 |
| R-02 | 模型降级 | REAL PASS | 真实日志出现 `provider:"zhihu"`、`fallback_level:2` |
| R-03 | 知乎直答独立配置/停用 | REAL PASS | 真实额度 `remaining:96`；停用后聊天仍走 GLM |
| R-04 | 知乎 CLI 搜索 | PARTIAL | 已认证时可返回真实结果；未认证时明确报错。测试期知乎偶发 40362 限流 |
| R-05 | 研究任务（真实） | REAL PASS（partial） | `research_bfe72e7dcb8348978b1684fe` 4.5 分钟、46 事件、4 来源、报告落盘 |
| R-06 | 暂停 / 继续 / 取消 | REAL PASS | 暂停 6ms + 检查点；重复暂停只 1 条事件；取消后恢复返回 409 |
| R-07 | 报告自动展开 | REAL PASS | 阶段四十七用例 + 真实报告跳转 |
| R-08 | 长文本总结 | PARTIAL | 短文本真实 GLM PASS；超长文本曾在模型超时后降级为 partial（如实标注） |
| R-09 | 页面内容提取 | PARTIAL | 知乎问答/专栏/想法/视频识别与提取有专项测试；正文受反爬限制时只拿摘要并标注 |
| R-10 | 知识库沉淀 | REAL PASS | 4 活跃资产 + 7 条历史软删除；`/kb/*` 真实读写 |

## 6. 真实与 Mock 的边界（明确声明）

- 本报告中标注 MOCK 的用例只验证前端流程与交互，不验证真实模型质量。
- 研究质量类结论来自真实任务（R-05），并如实记录 `partial`，没有把部分完成写成全部完成。
- 未把 Mock 数据当作研究成果；`submission/screenshots/` 中每张图均标注来源文件与测试脚本。

## 7. 未测与阻塞

| 项 | 状态 | 说明 |
| --- | --- | --- |
| Chrome 实机 | BLOCKED | 测试机未安装 Chrome；扩展同为 MV3，Edge 已实测 |
| 视频录制 | NOT TESTED | 由参赛者本人按脚本录制，Agent 不生成视频 |
| 评委机器安装 | NOT TESTED | 依赖评分环境 |
| 代码签名 | NOT TESTED | 未购买证书 |
| 跨进程任务自动续跑 | PARTIAL | 重启后任务标 `interrupted`，需手动“继续” |
| 数据备份回滚演练 | NOT TESTED | 不制造真实损坏 |

## 8. 结论

- 核心链路（安装 → 启动 → 配置 → 聊天 → Agent → 研究 → 证据 → 报告 → 知识库）**真实可运行**。
- 交付物齐全、可校验、无敏感数据。
- 主要限制：未签名、Chrome 未实测、知乎正文与超长文本受外部条件影响。

判定：**READY WITH CONDITIONS**（条件见 `SUBMISSION_CHECKLIST.md` 的“用户需亲自确认”部分）。