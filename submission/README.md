# 刘看山 AI 桌宠 · 参赛交付包

> 知乎黑客松 S3 · 湾区共创季 ｜ **赛道一：AI × 知识与探索** ｜ 版本 0.42.0

刘看山是一个常驻在知乎网页里的知识探索 Agent：理解问题 → 规划步骤 → 检索知乎与全网 → 逐篇分析 → 建立可核实证据链 → 生成带引用的研究报告 → 沉淀为个人知识资产。

## 目录

```
submission/
├── README.md                     ← 本文件（从这里开始）
├── SUBMISSION_CHECKLIST.md       ← 提交清单与用户需亲自确认项
├── FINAL_SUBMISSION_REPORT.md    ← 最终交付报告
├── demo/
│   ├── LiuKanshan-Setup-0.42.0-x64.exe    ← Windows 安装包（内置 Node 20 运行时）
│   ├── LiuKanshan-Extension-0.42.0.zip    ← Chrome / Edge 通用 MV3 扩展
│   ├── RUNNING_GUIDE.md                   ← 评委运行指南（先读这个）
│   └── USER_GUIDE.md                      ← 每个功能的点击路径与上手指引
├── documents/
│   └── PRODUCT_PLAN.md           ← 产品说明计划书（正式参赛文档）
├── screenshots/                  ← 真实运行截图 + 来源说明
├── video/
│   └── DEMO_VIDEO_GUIDE.md       ← 3–5 分钟演示脚本与镜头清单（由参赛者本人录制）
└── reports/
    ├── SUBMISSION_AUDIT_REPORT.md   ← 交付前审计
    └── SUBMISSION_TEST_REPORT.md    ← 交付测试报告（真实/Mock 分离）
```

## 三步开始体验

1. 安装 `demo/LiuKanshan-Setup-0.42.0-x64.exe`，从开始菜单运行 **Start LiuKanshan**。
2. 打开 `edge://extensions`（或 `chrome://extensions`）→ 开发人员模式 → 加载 `demo/LiuKanshan-Extension-0.42.0.zip` 解压后的目录。
3. 打开知乎 → 点右下角刘看山 → 填智谱 **GLM-4-Flash** API Key → 开始对话与研究。

详细步骤、常见问题、干净演示环境（`LKS_HOME`）见 [`demo/RUNNING_GUIDE.md`](demo/RUNNING_GUIDE.md)；
每个按钮点哪里、每个功能怎么用，见 [`demo/USER_GUIDE.md`](demo/USER_GUIDE.md)。

## 事实边界（请评委注意）

- 安装包**未做代码签名**，SmartScreen 会提示“未知发布者”；可用 `release/SHA256SUMS.txt` 校验哈希。
- **Chrome 未在测试机实测**（机器未安装 Chrome）；扩展同为 MV3，Edge 已实测通过。
- 知乎正文抓取、超长文本总结、跨进程任务续跑为 **PARTIAL**，报告中会如实标注 `partial`，不伪造完成。
- 演示视频尚未录制，脚本见 `video/DEMO_VIDEO_GUIDE.md`。
- 本产品不是知乎官方产品；刘看山形象素材版权归原权利人。

## 关键证据

| 项 | 结果 |
| --- | --- |
| 后端自动化 | 1384 用例 / 1383 PASS / 1 SKIP / 0 FAIL |
| 浏览器回归 | Mock 75/75；发布包扩展真实加载与真实 GLM 对话 5/5 |
| 真实研究 | `research_bfe72e7dcb8348978b1684fe`：4 来源、46 条事件、报告生成（partial） |
| 安装链路 | 干净安装 927 文件哈希全一致；升级/卸载实测通过，数据保留 |

详见 [`reports/SUBMISSION_TEST_REPORT.md`](reports/SUBMISSION_TEST_REPORT.md)。