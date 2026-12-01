# 阶段四十四 · 审计报告（首次启动模型配置与产品入口）

- 基线：`main` / HEAD `0e8f8db`；工作区改动由前序阶段（Stage 42/43）留下，本阶段不清理。
- 审计范围：桌宠点击入口、面板结构、模型中心、知识工作台引导、模型 API 与后端路由、配置存储、老用户兼容。
- 本报告只记录事实（FACT）与推断（INFERENCE），未验证项标 NOT TESTED。

## 1. 七个必答问题

### 1.1 第一次点击桌宠时，是否会检查模型配置？

**不会（FACT）。**

- `js/content.js:8304` 的桌宠点击处理器只做两件事：已打开则关闭；否则 `openPanel()`（`js/content.js:7492`）。
- `openPanel()` 只处理定位、姿态、欢迎语与焦点，**没有任何模型配置检查**，也不读取模型状态。

### 1.2 没有配置时，是否直接进入 GLM 配置引导？

**不会（FACT）。** 点击后直接展示聊天面板；未配置模型时，只有用户发消息、请求失败后才可能看到错误提示（`js/content.js:454` 处可打开模型中心）。

### 1.3 是否必须进入知识工作台才能找到模型配置？

**部分必须（FACT）。** 当前存在两处配置入口：

1. 面板“更多 → 模型中心”（`js/content.js:1755`，`#lks-more-model`）→ `window.LiuKanshanModelCenter.open()`。
2. 知识工作台“设置”页的“打开模型中心”（`js/knowledge-workspace.js:487`），以及工作台首次启动引导（`ONBOARD_KEY = "lks_workspace_onboarded_v1"`，`js/knowledge-workspace.js:6`）。

问题在于：**首次使用引导只存在于知识工作台**，且面板“更多”里的模型中心是第二层入口，新用户不会自然找到。这正是本阶段 P0 要修的产品缺陷。

### 1.4 当前模型配置页面实际从哪里进入？

- 覆盖层组件：`js/model-center.js`（`#lks-model-center`，导出 `mount/open/close`，`:759`），在 `js/content.js:2023` 挂载到面板内。
- 打开路径：`js/content.js:1755`（更多 → 模型中心）、`js/content.js:454`（聊天错误处）、`js/knowledge-workspace.js:487`（工作台设置）。
- 关闭路径：`js/model-center.js` 的 `close()`；`js/content.js:7540` 在关闭面板时一并关闭。

### 1.5 是否存在老用户配置兼容问题？

**存在风险（INFERENCE，需实现时验证）：**

- 模型凭证保存在 Agent Core（DPAPI），前端没有任何“已配置”标记。
- 若新增“首次启动”标记而只按前端 storage 判断，老用户可能被要求重新配置。
- 因此判断必须以**后端真实模型列表**为准（`listModels()` 的 `apiKeyConfigured/enabled/isDefault/status`），前端标记只作为“是否已展示过引导”的记忆。

### 1.6 是否存在重复的配置入口？

**存在三处入口（FACT）**：更多菜单、聊天错误提示、工作台设置。它们都调用同一个 `LiuKanshanModelCenter`，属于同一配置系统的多个入口，不是“第二套系统”。本阶段只新增“首次引导”这一个更合理的入口，不新建模型管理逻辑。

### 1.7 最小修改方案是什么？

1. 新增 `js/first-run.js`（`window.LiuKanshanFirstRun`）：
   - 状态：`lks_model_setup_v1 = { completed, skippedAt, lastCheckedAt, lastResult, lastError }`（写 `chrome.storage.local`，失败降级内存）。
   - `checkModelReady()`：调用 `agentApi.listModels()`，取默认模型（`isDefault`，否则 `glm`，否则第一个 enabled）。判定：
     - Core 不可达 → `offline`；
     - 默认模型缺失 / 未启用 / `apiKeyConfigured === false` → `unconfigured`；
     - 已配置但 `status !== "CONNECTED"` → `untested`（提供“测试连接”）；
     - `CONNECTED` 或已知可用 → `ready`。
   - 老用户：`ready` 时静默写入 `completed=true`，不弹引导。
2. 在 `petButton` 点击路径上先 `await firstRun.ensureBeforeOpen()`：
   - `ready` → 正常 `openPanel()`；
   - 否则 `openPanel()` 后立即展示首次配置覆盖层（不要求进工作台）；
   - 引导覆盖层提供：说明、API Key 输入、保存并测试、稍后配置、打开完整模型中心。
3. 保存逻辑复用现有 API：`saveGlmKey(key)`（后端真实校验）→ 成功后 `setDefaultModel("glm")` → 再次 `testModel("glm")` 确认 `CONNECTED` → 标记 `completed` → 关闭覆盖层、聚焦输入框、提示“连接成功”。
4. “稍后配置”写 `skippedAt`，本次会话不再自动弹出；聊天区保留“配置模型”按钮；`completed` 后不再弹出。
5. 样式：新增 `css/first-run.css`（覆盖层卡片、输入、状态、按钮，沿用暖白 token）。
6. 测试：浏览器 Mock/真实隔离两套；覆盖 13 个首次场景（见测试报告）。

**不改动**：Model Manager、GLM Provider、模型中心组件、Agent DAG、知识探索引擎、知识库、长期记忆。

## 2. 产品入口现状盘点

| 入口 | 位置 | 现状 | 本阶段处理 |
| --- | --- | --- | --- |
| 桌宠点击 | `js/content.js:8304` | 直接开面板 | P0：先检查模型，未配置即引导 |
| 普通聊天 | 面板 `chat` tab | 可用；模型未配置时失败提示较晚 | 增加“配置模型”快捷入口 |
| Agent 研究 | 面板 `research`/工作台 | 已有任务卡与工作台 | 保持，补充状态一致性 |
| 知识工作台 | `js/knowledge-workspace.js` | 六 tab，含引导与模型入口 | 引导保留，不再作为唯一入口 |
| 知识空间 | `js/knowledge-space.js` | 独立覆盖层 | 保持，补“报告→保存”衔接 |
| 设置 | 面板 `more` | 二级列表 | 保持 |
| 模型中心 | `js/model-center.js` | 覆盖层，三处入口 | 保持，被首次引导复用 |

## 3. 数据与安全现状

- API Key：只经 `background.js` → Agent Core `/models/*`；前端只发一次，不落 storage、不写日志（现状 FACT，本阶段不改变）。
- 模型列表接口不返回密钥（`model-center` 只返回 `apiKeyConfigured` 布尔）。
- 历史数据：68 个研究任务、KB v1（11 资产 / 2 关系）——本阶段不写入任何历史任务或 KB。

## 4. 逐项结论

| 项目 | 状态 | 依据 |
| --- | --- | --- |
| 首次点击检查模型 | FAIL | `js/content.js:8304` 无检查 |
| 未配置直入引导 | FAIL | 无引导组件 |
| 引导不依赖工作台 | FAIL | 引导仅在 `js/knowledge-workspace.js` |
| 复用 Model Manager | PASS | `js/model-center.js` + `/models/*` |
| 复用 GLM Provider | PASS | `agent-core/providers/glm.js` |
| 连接测试真实调用 | PASS | `/models/glm-key` 与 `/models/:id/test` |
| 老用户兼容方案 | PARTIAL | 以 `listModels()` 为准的实现待落地 |
| 密钥安全 | PASS | 后端 DPAPI，前端不存 |
| 重复入口 | PASS（可接受） | 三处入口共用同一组件 |
| 首次测试矩阵 | NOT TESTED | 本阶段实现后补 |

## 5. 风险

1. 桌宠点击若加入异步检查，可能造成 100–300ms 打开延迟 → 先打开面板骨架再展示检查状态，避免“点了没反应”。
2. `listModels()` 在 Core 未启动时会超时（15s）→ 首次检查需 3–4s 短超时，并降级为“本地服务未连接”提示。
3. 老用户被误判 → 只用后端真实状态判定，前端 `completed` 仅防重复弹出。
4. 用户跳过后反复弹窗 → `skippedAt` 记录 + 仅聊天区保留入口。