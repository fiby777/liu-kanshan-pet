# 截图来源说明

全部截图来自**真实运行**：真实 Edge + 仓库扩展源码 + 真实 Agent Core（`http://127.0.0.1:3210`）+ 本机真实数据（75 个研究任务、4 个知识库资产）。**未使用 Mock 接口、未合成 UI、未修改截图内容**。

| 文件 | 内容 | 采集方式 | 说明 |
| --- | --- | --- | --- |
| `01-pet-home.png` | 知乎页面右下角的刘看山 | `tests/browser/submission-shots.js`（mock:false） | 真实知乎问题页 |
| `02-chat-real.png` | 面板聊天 + 真实 GLM 回复 | 同上 | 回复“刘看山是知乎出品的桌面宠物AI助手。”，来源标签「GLM 主模型」 |
| `03-panel-home.png` | 面板首页（9 个标签入口） | 同上 | — |
| `04-workspace-home.png` | 知识探索工作台 | 同上 | 顶部状态「已连接」 |
| `05-agent-tasks.png` | Agent 任务列表与步骤 | 同上 | 来自本机真实任务 |
| `06-research-report.png` | 真实研究报告（质量 31/100、证据不足） | 同上 | 保留 `partial` 与不足提示，未美化 |
| `07-evidence-chain.png` | 证据链与引用校验 | 阶段四十七真实报告验证用例 | 「统一校验通过 0 · 未通过 3」，如实展示不可核实 |
| `08-settings-security.png` | 设置与安全（Key 已配置但脱敏、DPAPI 可用） | `submission-shots.js` | 不显示任何 Key 明文 |
| `10-report-direct.png` | 报告详情（质量 42/100、部分完成） | 阶段四十六真实报告跳转用例 | 展示“继续研究/存入知识库/导出”等真实操作 |

## 复核方式

```bash
cd agent-core && npm start          # 真实核心（需已配置 GLM Key）
cd .. && node tests/browser/submission-shots.js
```

脚本会把截图重新写入本目录，并在 `capture-meta.json` 记录时间、`mock:false`、控制台错误数（本次为 0）。

## 未使用的内容

- 不使用 `47-realtime-running.png` 等 Mock 数据截图（图中任务 ID 为 `research_mock…`）。
- 不使用生成式图片工具伪造界面。
- 不裁剪掉 `partial`、失败、证据不足等真实状态。