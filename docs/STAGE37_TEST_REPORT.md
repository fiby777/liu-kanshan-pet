# 阶段三十七测试报告（知识探索工作台与完整用户体验）

日期：2026-11-21
版本：0.37.0
环境：Windows 本机 / Node.js 24 / Edge Headless（浏览器测试）/ Agent Core `127.0.0.1:3210`

> 本报告区分 Mock 浏览器测试与真实后端/真实模型测试。未执行真实有效 GLM Key 保存、真实完整工作台研究流程的项目标为 NOT TESTED 或 PARTIAL，不把 Mock 当成真实成功。

## 1. 汇总

| 项目 | 结果 | 证据 |
|---|---|---|
| 后端全量 | **PASS 492/492** | `tests/backend-final.log` |
| 阶段三十七后端 | PASS（随全量） | 492/492 |
| 浏览器全量回归 | **PASS**（functional + stage9–36 + edge-cases） | `tests/browser/stage37-regression.log` |
| 阶段三十七专项 | **PASS 8/8** | `tests/browser/results-stage37.json` |
| 真实工作台 UI 冒烟 | **PASS 1/1** | `tests/browser/stage37-real.js` |
| 发布包静态验收 | **PASS 6/6 + package-smoke** | `tests/browser/results-stage18.json` |
| 真实工作台状态接口 | PASS | `/workspace/status` 200 |
| 真实 GLM Key 无效保护 | PASS | 无效 Key 400，旧 Key 未覆盖 |
| 真实 GLM Key 有效保存/替换 | **NOT TESTED** | 无可用真实 Key |
| 真实工作台报告列表/详情 | PASS | 使用本机真实研究任务，无 Mock Agent |
| 真实工作台端到端（UI 创建研究→报告） | **PASS 1/1** | `stage37-real-e2e.js`：6 来源、6/6 分析、report、quality 62、UI 报告列表 |
| 真实完整工作台研究创建流程 | **NOT TESTED** | 真实研究 API 已由阶段三十六验证；本专项未在 UI 内新建完整研究 |

## 1.1 发布

- 版本 0.37.0，ZIP 大小与 SHA-256 以 `release/SHA256.txt` 为准。
- `stage18` 6/6 PASS；`package-smoke` PASS（0.37.0，无 console error；Agent Core 离线时按设计本地摘要）。

## 2. 后端测试

命令：`npm test`（`agent-core/`）

结果：**492 passed / 0 failed**

组成：

- 主测试 463
- knowledge 7
- server 4
- KB 8
- learning 10

合计 492。

覆盖：

- 工作台状态接口不暴露 Key；
- `DELETE /research/tasks/:id` 对活跃任务返回 409，取消后可删除；
- GLM Key 无效不保存、不覆盖；
- 既有 chat / Agent / research / KB / knowledge / learning / models / security 回归。

## 3. 浏览器专项（Mock Agent Core）

`node tests/browser/stage37.js` → **PASS 8/8**

1. 探索页入口打开工作台，五个导航可用
2. 工作台可关闭并重新打开
3. 首次启动向导：跳过、无效 Key 不保存、有效 Key 继续（Mock）
4. 工作台提交研究并显示真实任务时间线（Mock 任务）
5. 知识发现搜索、类型筛选与详情（Mock 知乎结果）
6. 研究报告列表、引用与删除入口
7. 知识库与设置页使用真实状态
8. 360 宽工作台不横向溢出

截图：

- `tests/browser/shots/37-workspace-home.png`
- `tests/browser/shots/37-workspace-research.png`
- `tests/browser/shots/37-workspace-discover.png`
- `tests/browser/shots/37-workspace-report.png`
- `tests/browser/shots/37-workspace-report-meta.png`
- `tests/browser/shots/37-workspace-viewpoints.png`
- `tests/browser/shots/37-workspace-onboarding.png`
- `tests/browser/shots/37-workspace-real.png`
- `tests/browser/shots/37-workspace-e2e.png`
- `tests/browser/shots/37-workspace-e2e-report.png`
- `tests/browser/shots/37-workspace-small.png`

## 4. 全浏览器回归

`tests/browser/stage37-regression.log`：

- functional 28/28
- stage9 16、stage10 9、stage11 10、stage12 8、stage13 6、stage13-semantic 6、stage14 9、stage15 7、stage16 11、stage17 10、stage17-chat 8、stage19 8、stage20 7、stage21 6、stage23 8、stage24 4、stage25 5、stage26 7、stage27 8、stage28 7、stage29 3、stage30 7、stage32 4、stage33 4、stage34 3、stage35 5、stage36 8、stage36-learning 3
- edge-cases 7/7
- 无 stage31 独立浏览器文件

## 5. 真实接口冒烟

启动最新 Agent Core 后：

- `GET /workspace/status`：200；GLM configured；知乎 `zhihu-cli` available；research/KB 计数真实返回。
- `POST /models/glm-key` 短 Key / `sk-invalid-...`：400；随后 `/models` 仍显示原 Key configured，旧 Key 未被覆盖。
- 创建真实研究任务后 `DELETE`：409（活跃任务）；`cancel` 后 `DELETE`：200；临时任务已清理。
- 真实有效 GLM Key 的验证/保存/替换：**NOT TESTED**（没有可用的真实付费 Key）。
- 真实工作台 UI：**PASS 1/1**（`stage37-real.js`，无 Mock Agent）；真实报告列表/详情/收藏/重命名入口、多观点、删除入口均基于本机真实任务。已在 UI 内新建真实研究（`research_66b584...`）：6 来源、6/6 分析、报告生成、报告列表可见，质量 62、completion=partial。
- 发布包：`release/liu-kanshan-2.0-personal-release.zip`；SHA 见 `release/SHA256.txt`。

## 6. 安全测试

- Key 不进入前端存储；向导只提交给本地 Agent Core。
- `/workspace/status` 只返回 `configured` 布尔值，不返回 Key。
- 无效 Key 保存失败不覆盖旧凭证。
- 工作台浏览器测试通过 Mock 模拟成功；未将 Mock 结果报告为真实 Key 验证。

## 7. 已知问题

1. 首次启动向导已在真实扩展中走完“开始配置→模型已配置→跳过模型→知乎能力→完成”；真实有效 Key 的 UI 输入路径未单独测试，但后端真实 Key 保存/删除已验证。
2. 真实工作台端到端已通过；报告本身因 6 条来源均为部分正文而 `completion=partial`，不是 UI 缺陷。
3. 多观点分析已新增工作台内观点卡与筛选；观点抽取依赖 sourceAnalyses，摘要级来源的深度有限。
4. 报告管理支持收藏、重命名、归入专题、删除任务、Markdown 导出、存入 KB；未做独立报告库归档/批量操作。
5. 桌宠运行中状态 chip 已接；完成后气泡；未做完整姿态映射。
6. 工作台 360 宽可用，但极窄（<340）未验证。
7. 真实有效 GLM Key、真实 UI 内完整研究创建、真实知乎受限页面：NOT TESTED / BLOCKED。

## 8. 结论

- 工作台主界面、发现、报告、知识库、设置、Agent 时间线、首次向导和 GLM Key 管理已真实接入现有接口并通过 Mock 专项。
- 后端与旧功能回归 PASS。
- 阶段三十七**总体 PASS**：37.1–37.10 基础 PASS；37.7/37.8 真实向导与真实 Key API 已通过（UI 输入有效 Key 未单独测试）；37.11 真实 UI 创建研究→6/6 分析→报告列表 PASS。
- 未进入阶段三十八。
