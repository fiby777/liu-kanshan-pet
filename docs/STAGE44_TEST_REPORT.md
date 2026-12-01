# 阶段四十四 · 测试报告

测试日期：2026-12-01。所有命令均在本机真实执行，日志保留在 `tests/`。

## 1. 汇总

| 套件 | 结果 | 类型 | 日志/证据 |
| --- | --- | --- | --- |
| 后端全量 `npm test`（agent-core） | **1346/1346 PASS** | 单元 + 集成（Mock Provider） | `tests/backend-stage44.log` |
| 首次启动浏览器专项 `stage44.js` | **11/11 PASS** | 浏览器 + Mock Agent Core | `tests/browser/result-stage44.log` |
| 工作台 `stage37.js` | **8/8 PASS** | 浏览器 + Mock | `tests/browser/result-stage37-p44.log` |
| 知识库 `stage35.js` | **8/8 PASS** | 浏览器 + Mock | `tests/browser/result-stage35-p44.log` |
| Agent 工作台 `stage38.js` | **3/3 PASS** | 浏览器 + Mock | `tests/browser/result-stage38-p44.log` |
| Agent 生命周期 `stage38-lifecycle.js` | **1/1 PASS** | 浏览器 + 真实 Agent Core | 终端输出 |
| 首次配置真实链路 | **PASS** | LOCAL ISOLATED + REAL API | `tests/stage44-first-run-real.json` |

后端分项：774（主）+ 5 + 5 + 326（知识库/学习/Agent 相关）+ 7（knowledge）+ 4（knowledge-server）+ 182（KB）+ 43（learning/agent）= 1346，全部 `fail 0`。

## 2. 首次启动专项（11 项）

| # | 场景 | 结果 |
| --- | --- | --- |
| 1 | 全新用户未配置：首次点击桌宠直接进入配置引导 | PASS |
| 2 | 短 Key 被拦下并给出可操作提示 | PASS |
| 3 | 保存并测试成功后关闭引导并记住完成状态 | PASS |
| 4 | 完成后刷新页面不重复弹出 | PASS |
| 5 | 稍后配置：关闭并保留可再次进入的入口 | PASS |
| 6 | 跳过后再点桌宠不自动弹窗，提示条可手动打开 | PASS |
| 7 | 老用户已连接：直接进入桌面，不打扰 | PASS |
| 8 | 已配置但未测试：提示条提供测试入口 | PASS |
| 9 | 上次测试失败：自动进入引导并允许重新测试 | PASS |
| 10 | 对话内「深度研究」打开工作台 Agent | PASS |
| 11 | Agent Core 未连接：提示服务未连接，不误报模型错误 | PASS |

## 3. 真实链路（隔离环境 + 真实 GLM）

脚本 `agent-core/scripts/stage44-first-run-check.mjs`：

| 检查 | 结果 |
| --- | --- |
| 隔离数据目录、无 `GLM_API_KEY` | `beforeConfigured=false`（符合预期） |
| `/security/pair` 配对 | PASS |
| 保存真实 Key | HTTP 200 |
| 保存后配置状态 | `apiKeyConfigured=true` |
| 保存后连接状态 | `CONNECTED` |
| `/health.modelConfig.configured` | true |
| `/health` 泄露 Key 片段 | false |
| `/chat` 真实请求 | HTTP 200，`provider=glm`，`replyLength=2` |

## 4. 回归

- `stage37` 覆盖工作台六标签、报告定位、多观点折叠、来源身份与引用策略；
- `stage35` 覆盖知识库资产、专题、标签、图谱；
- `stage38` 覆盖 Agent 多任务、暂停/继续/重试、取消后刷新；
- `stage38-lifecycle` 验证真实服务下“刷新页面不取消后端任务”。

## 5. 未测试（NOT TESTED）

| 项 | 原因 |
| --- | --- |
| 真实第二台电脑（无开发环境、非中文用户名） | 无第二台设备 |
| 真实 429 / 欠费后的首次引导行为 | 不制造真实限流 |
| 隐私模式 / `chrome.storage` 写入失败 | 未构造该环境 |
| Service Worker 断连 | 无稳定复现环境 |
| 触摸设备拖拽与点击区分 | 无触摸设备 |
| 深色模式 | 项目未实现 |

## 6. Mock 与真实的区分

- 浏览器专项（1–11）全部基于 Mock Agent Core，标记 **MOCK PASS**；
- 生命周期为 **REAL PASS**（真实服务、真实任务）；
- 首次配置链路为 **LOCAL ISOLATED + REAL API PASS**（隔离数据目录 + 真实 GLM）；
- 研究质量与引用真实性沿用阶段四十/四十一的真实样本，本轮未改评分规则。

## 7. 结论

测试 **PASS（本阶段范围）**：P0 路径在 Mock 与真实环境均验证；无回归失败；
未测试项已如实列出，未以 Mock 结果替代真实结论。