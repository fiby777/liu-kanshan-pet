# 阶段四十五：首次启动与模型配置验收报告

测试日期：2026-12-01（Asia/Shanghai）
版本：扩展 0.40.0 / Agent Core 0.40.0
结论：**PARTIAL**（Mock 全链路 PASS；真实浏览器 + 真实 Key 的完整首启未在本阶段执行）

## 1. 验收目标

验证全新用户第一次点击桌宠时：
1. 触发真实状态检查，而不是只渲染一个配置按钮；
2. 未配置时直接进入 GLM-4-Flash 配置引导，不需要先进知识工作台；
3. 保存后执行真实连接测试，成功进入主界面并可立即聊天；
4. 老用户不重复弹窗；跳过配置后不反复打扰；
5. 异常可区分（Core 未连接 / Provider 未配置 / Key 错误 / 连接测试失败 / 保存失败）。

## 2. 调用链核对（代码级）

| 环节 | 位置 | 结论 |
| --- | --- | --- |
| 桌宠点击 → 首启检查 | `js/content.js` 点击处理调用 `window.LiuKanshanFirstRun.ensureBeforeOpen()` | PASS |
| 首启模块 | `js/first-run.js`（`window.LiuKanshanFirstRun`） | PASS |
| 状态分类 | `js/first-run.js` `classifyModels()`：`CONFIG_INCOMPLETE` / `CONNECTION_FAILED` / `CONNECTED` | PASS |
| 老用户/跳过状态 | `chrome.storage.local` 键 `lks_model_setup_v1`（`completed` / `skippedAt`） | PASS |
| 保存 Key | `js/agent-api.js` `saveGlmKey` → `background.js` `models-glm-key` → `POST /models/glm-key` | PASS |
| 真实连接测试 | `POST /models/test`（走 ModelManager → GLM Provider 真实请求） | PASS |
| Key 脱敏 | `js/first-run.js` 错误信息 `sk-***` | PASS |

阶段二十三 Model Manager 与 GLM Provider 被直接复用，没有新增第二个 Provider 体系。

## 3. 浏览器（Mock Agent Core）结果

`tests/browser/stage44.js`：**11/11 PASS**。

覆盖：
- 首次点击桌宠即进入引导（无需打开工作台）；
- 无 Key 保存被拒、无效 Key 不落库；
- 有效 Key（Mock 测试端点）保存成功并显示已连接；
- 跳过配置后关闭引导、不阻塞桌宠；
- 已配置用户不弹引导；
- 引导文案与错误分类（Core 未连接 / Provider 未配置）；
- 重新点击桌宠可继续配置；
- 360 宽不溢出。

## 4. 真实后端结果

`agent-core/scripts/stage44-first-run-check.mjs`（隔离 `LKS_DATA_DIR`，真实 Agent Core、真实 GLM）：

- 保存前：`beforeConfigured=false`，`beforeStatus=CONFIG_INCOMPLETE`；
- `POST /models/glm-key` → 200，`afterStatus=CONNECTED`；
- `/health` 的 `modelConfigured` 由 false → true，`modelConnectionStatus=CONNECTED`，`healthLeaksKey=false`；
- 保存后 `POST /chat` → 200，`provider=glm`，真实回复（长度 2 字符的短回答也计通过）；
- 配对 Token 需 `POST /security/pair` + `Origin: chrome-extension://<32 位 a–p>`；`/health` 免认证。

证据：`tests/stage44-first-run-real.json`。

## 5. 异常场景状态

| 场景 | 状态 | 证据 |
| --- | --- | --- |
| Agent Core 未启动 | PASS | 前端 `first-run` 显示“Agent Core 未连接”，Mock 测试覆盖 |
| Provider 未配置 | PASS | `CONFIG_INCOMPLETE` 分类 + Mock 测试 |
| API Key 无效 | PASS | 真实后端 `sk-invalid-*` 返回 400 且不落库（阶段三十七实测）；Mock 覆盖 |
| 模型接口超时 | PARTIAL | 真实聊天中出现 GLM 超时并降级知乎直答，但首启保存路径未单独注入超时 |
| 模型被禁用 / 默认模型不存在 | NOT TESTED | 未在本阶段构造 |
| 配置保存失败 | PASS | 前端显示保存失败（Mock 覆盖），真实磁盘只读未构造 |
| 扩展刷新 / Service Worker 重启 | PARTIAL | 状态存 `chrome.storage.local`，`edge-cases` 扩展重载 PASS；SW 主动终止后首启不弹的专项未做 |
| 真实浏览器 + 真实 Key 首启全链路 | NOT TESTED | 本阶段仅 Mock 浏览器 + 真实后端脚本 |

## 6. 结论

- 阶段四十四的核心 P0（未配置用户无需进入工作台即可完成配置）在 Mock 与真实后端两侧成立。
- 真实浏览器输入真实 Key 的首启一次成片尚未录制，列为阶段四十六演示前必须补测项（P1，不阻断开发）。
