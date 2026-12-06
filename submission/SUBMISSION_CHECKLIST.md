# 参赛提交清单

> 勾选状态说明：`[x]` 已完成并验证；`[~]` 部分完成/有条件；`[ ]` 待参赛者本人完成（Agent 不代为执行）。
> 更新：2026-12-06，版本 0.42.0。

## 一、必交材料

### 1. 可运行 Demo

- [x] Windows 安装包：`demo/LiuKanshan-Setup-0.42.0-x64.exe`（23,198,213 B，SHA-256 `5520b16d…`，内置 Node 20.20.2）
- [x] 浏览器扩展包（Chrome/Edge 通用 MV3）：`demo/LiuKanshan-Extension-0.42.0.zip`（2,353,022 B，SHA-256 `634caf67…`）
- [x] Agent Core 启动说明：`demo/RUNNING_GUIDE.md`（开始菜单 Start/Stop/Diagnostics）
- [x] 功能使用说明：`demo/USER_GUIDE.md`（4 个一级入口、每个功能的点击路径、功能索引表）
- [x] 环境要求：Windows 10/11 x64，Edge 或 Chrome，需要网络与 GLM API Key，无需预装 Node
- [x] API Key 配置说明：首次点击桌宠即进入引导；模型中心可随时改
- [x] 浏览器安装说明：开发者模式 → 加载解压缩扩展
- [x] 完整运行流程：安装 → 启动核心 → 加载扩展 → 配置 Key → 聊天/研究
- [x] 常见问题：后端、Key、模型连接、知乎 CLI、扩展加载、研究失败、数据位置
- [x] 测试证据：`reports/SUBMISSION_TEST_REPORT.md`（真实/Mock 分离，含安装哈希核对）

### 2. 产品说明计划书

- [x] `documents/PRODUCT_PLAN.md`
  - 项目背景与问题、产品定位、核心功能、技术架构、知乎生态结合、创新点、使用场景、落地计划、现状与未来、结尾
  - 已标注赛道一，已区分「已完成 / 部分完成 / 未实现」

### 3. 选交材料

- [x] GitHub 仓库（私有）：`https://github.com/fiby777/liu-kanshan-pet`，分支 `main`
- [x] README 优化（顶部加入评委快速开始、截图、限制）
- [x] 项目目录结构说明：`docs/PROJECT_STRUCTURE.md`
- [x] 技术架构文档：`docs/AI_ARCHITECTURE.md`
- [x] 文档索引：`docs/README.md`
- [x] 项目截图：`screenshots/`（9 张，均来自真实运行，`README.md` 逐张标注来源）
- [x] 测试报告：`reports/SUBMISSION_TEST_REPORT.md`
- [ ] 演示视频：脚本与镜头清单已备（`video/DEMO_VIDEO_GUIDE.md`），**需本人录制**
- [ ] 原创开发过程记录：阶段报告 373 份在 `docs/`（如需单独提交，可打包 `docs/STAGE4*.md`）

## 二、参赛信息核对（需用户本人确认，Agent 不编造）

| 字段 | 当前状态 | 需你确认的内容 |
| --- | --- | --- |
| 作品名称 | 刘看山 AI 桌宠 | 是否使用此名称 |
| 队伍名称 | **待填写** | 官方报名时的队伍名 |
| 参赛赛道 | 赛道一：AI × 知识与探索 | 是否保持赛道一 |
| 队员信息 | **待填写** | 姓名、学校/单位、联系方式 |
| 每位成员贡献 | **待填写** | 分工描述（开发、设计、测试、文档） |
| GitHub 仓库链接 | `https://github.com/fiby777/liu-kanshan-pet` | 是否提交该链接；私有仓库需邀请评委账号 |
| Demo 下载方式 | 安装包 + 扩展包（可上传网盘或赛事附件） | 你选择的下载渠道 |
| 产品计划书文件 | `submission/documents/PRODUCT_PLAN.md` | 是否导出 PDF 后提交 |
| 演示视频 | 未录制 | 录制后填写链接 |

> 提交入口若有固定字段或格式要求，以赛事页面实际字段为准；上文不假设上传格式。

## 三、提交前最后 6 项检查（建议你亲自执行）

1. [ ] 双击安装包，完整走一遍“安装 → 启动 → 加载扩展 → 配置 Key → 聊一句 → 建一个研究”的流程。
2. [ ] 确认 `submission/demo/` 两个文件哈希与 `release/SHA256SUMS.txt` 一致。
3. [ ] 若评委会在这台机器上体验：设置 `LKS_HOME` 到独立目录，避免历史研究报告与旧配置混入（见 RUNNING_GUIDE 第 5 节）。
4. [ ] 私有仓库邀请评委账号（或按赛事要求改为公开）。
5. [ ] 录制 3–5 分钟演示视频，按 `video/DEMO_VIDEO_GUIDE.md` 的镜头顺序。
6. [ ] 由你本人执行 `git add / commit / push`（本次交付未执行任何 Git 写操作）。

## 四、当前状态

| 维度 | 状态 |
| --- | --- |
| Demo 可运行 | **READY**（安装包 + 扩展包 + 指南，真实安装与真实对话已验证） |
| 产品计划书 | **READY**（`documents/PRODUCT_PLAN.md`） |
| GitHub 仓库 | **READY WITH CONDITIONS**（需你提交/邀请；README 与结构文档已就绪） |
| 截图材料 | **READY**（10 张真实截图） |
| 演示视频 | **NOT READY**（脚本就绪，需本人录制） |
| 参赛表单信息 | **BLOCKED**（需你提供队伍与成员信息） |
| Chrome 实机 | **BLOCKED**（测试机未装 Chrome） |

结论：**可提交，但视频与表单信息需你完成**。