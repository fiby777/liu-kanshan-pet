# 阶段四十四 · 首次启动模型配置报告

## 1. 背景

阶段四十三结束时，新用户第一次点击桌宠只会打开对话面板；模型配置入口藏在「更多 → 模型中心」，
配置引导只存在于知识工作台。用户不知道“为什么聊天没有回复”，也不知道要去哪里配置。

本阶段 P0 目标：**第一次点击桌宠时，如果没有可用主模型，直接从桌宠入口进入 GLM-4-Flash 配置引导。**

## 2. 修复前行为（审计结论）

| 问题 | 事实 |
| --- | --- |
| 点击桌宠是否检查模型 | 否。`js/content.js` 的桌宠点击直接 `openPanel()` |
| 未配置是否直接引导 | 否。面板正常打开，聊天必然失败 |
| 是否必须先进工作台 | 是。引导 UI 在 `#lks-ws-onboarding`，只在打开知识工作台时出现 |
| 配置页实际入口 | 「更多 → 模型中心」、「模型中心」覆盖层、知识工作台设置页 |
| 老用户是否会被打扰 | 原实现无任何首次判断，因此不会打扰，但也没有引导 |

## 3. 实现

新增模块 `js/first-run.js`（`window.LiuKanshanFirstRun`）、样式 `css/first-run.css`，
并在 `manifest.json` 中先于 `js/content.js` 加载。

### 3.1 状态机

```
未配置(unconfigured) ──点击桌宠──> 引导层
已配置未测试(untested) ──点击桌宠──> 提示条（一键测试）
测试失败(failed) ──点击桌宠──> 引导层（重新测试）
连接正常(ready) ──点击桌宠──> 正常桌面，静默记录 completed
Core 未连接(offline) ──点击桌宠──> 引导层（提示先启动本地服务）
```

判定来源是 Agent Core 的 `GET /models`，不使用本地猜测：

- `apiKeyConfigured !== true`、`enabled === false`、`status === "DISABLED"` → 未配置；
- `status === "CONNECTED"` → 就绪；
- `status === "FAILED"` → 失败；
- 有 Key 但状态为 `NOT_TESTED` / `CONFIG_INCOMPLETE` → 未测试。

### 3.2 保存流程

1. 用户输入 GLM API Key（前端不落库、不写 `chrome.storage`）；
2. `saveGlmKey()` → Agent Core `/models/glm-key`，后端真实调用 GLM 校验；
3. `setDefaultModel("glm")`；
4. `testModel("glm")` 记录一次真实连接结果；
5. 成功后写 `lks_model_setup_v1 = { completed: true, lastResult: "ready" }`，700ms 后关闭引导。

失败时按类别给可操作文案：Key 无效、限流、额度不足、Core 未连接、其他。
Key 的存储位置只有 Agent Core 的 DPAPI 凭证库，浏览器存储与日志都不含明文。

### 3.3 不打扰策略

- 已连接老用户：静默标记 completed，不弹窗；
- 已配置未测试：只显示顶部提示条，不阻塞；
- 用户点「稍后配置」：记录 `skippedAt`，不再自动弹窗，提示条保留手动入口；
- 清除浏览器数据后重新检测，而不是永久记住。

## 4. 文件清单

| 文件 | 变更 |
| --- | --- |
| `js/first-run.js` | 新增：状态判定、引导层、保存/测试、提示条、存储 |
| `css/first-run.css` | 新增：引导层与提示条样式（复用设计 token） |
| `js/content.js` | `mount(panel)` + 桌宠点击后 `ensureBeforeOpen()`；对话工具栏新增「深度研究」入口 |
| `manifest.json` | 注册 `js/first-run.js` 与 `css/first-run.css` |
| `tests/browser/mock-agent-core.js` | 新增 `setModelConfigured()` / `setModelStatus()` |
| `tests/browser/stage44.js` | 新增：11 个首次启动场景 |
| `agent-core/scripts/stage44-first-run-check.mjs` | 新增：隔离环境 + 真实 GLM 的端到端检查 |

## 5. 验证

### 5.1 浏览器（Mock Agent Core）

`node tests/browser/stage44.js` → **11/11 PASS**：

1. 全新用户首次点击桌宠直接进入引导（不需要打开工作台）；
2. 短 Key 被拦截并提示；
3. 保存并测试成功后关闭引导、写入 completed；
4. 完成后刷新不重复弹出；
5. 稍后配置 → 关闭并保留提示条入口；
6. 跳过后再点桌宠不自动弹窗，提示条可手动打开；
7. 已连接老用户直接进入桌面，不打扰；
8. 已配置未测试 → 提示条提供测试，测试后关闭；
9. 上次失败 → 自动进入引导并允许重新测试；
10. 对话内「深度研究」入口打开工作台 Agent；
11. Agent Core 未连接 → 提示“未连接”，不误报模型错误。

截图：`tests/browser/shots/44-first-run-unconfigured.png`、`44-first-run-completed.png`、
`44-first-run-skipped.png`、`44-first-run-offline.png`。

### 5.2 真实链路（LOCAL ISOLATED + REAL API）

`node agent-core/scripts/stage44-first-run-check.mjs`，隔离数据目录、不继承 `GLM_API_KEY`：

| 检查 | 结果 |
| --- | --- |
| 隔离环境未配置（`beforeConfigured`） | false（符合预期，应进入引导） |
| `/security/pair` 本地配对 | PASS |
| 保存真实 Key（`/models/glm-key`） | HTTP 200 |
| 保存后 `apiKeyConfigured` | true |
| 保存后连接状态 | `CONNECTED` |
| `/health.modelConfig.configured` | true |
| `/health` 是否泄露 Key 片段 | false |
| `/chat` 一次真实请求 | HTTP 200，`provider = glm`，非 preset |

输出：`tests/stage44-first-run-real.json`。

## 6. 遗留与风险

- 真实第二台电脑（无开发环境、非中文用户名）未实测，属 NOT TESTED；
- 首次引导只覆盖 GLM 主模型；用户若要用第三方兼容模型，仍走「更多 → 模型中心」；
- Agent Core 未启动时用户会先看到“未连接”引导，需手动启动服务（安装包场景由启动器负责）；
- 引导层与提示条依赖 `chrome.storage.local`，隐私模式下写入失败会降级为内存状态（本次未测）。

## 7. 结论

P0 目标 **PASS**：全新用户无需进入工作台，第一次点击桌宠即可完成 GLM-4-Flash 的配置、
真实连接测试，并在成功后直接进入桌面使用；老用户与已配置用户不会被重复打扰。