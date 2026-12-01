# 阶段四十四 · 实施计划

## 0. 原则

- 先审计（已完成，见 `STAGE44_PRE_AUDIT_REPORT.md`）再实施；P0 未通过测试前不调整其他 UI。
- 只新增“首次配置引导”这一入口，复用 `js/model-center.js` + Agent Core `/models/*`，不新写模型管理层。
- 不改 GLM-4-Flash 主模型、知乎直答独立辅助、本地预设兜底；不改 Agent DAG、探索引擎、知识库、长期记忆。
- 禁一切 Git 写操作；不覆盖未提交修改；不重建 0.40 安装包。

## 1. 页面与模块边界

| 模块 | 职责 | 是否新增 |
| --- | --- | --- |
| `js/first-run.js` | 首次模型状态判定、引导覆盖层、保存/测试/跳过、引导记忆 | 新增 |
| `css/first-run.css` | 引导样式 | 新增 |
| `js/content.js` | 桌宠点击前调用检查；面板内挂载；聊天区“配置模型”按钮 | 修改 |
| `js/agent-api.js` | 复用 `listModels/saveGlmKey/testModel/setDefaultModel` | 不修改 |
| `js/model-center.js` | 被引导调用 `open()` 作为高级入口 | 不修改 |
| `manifest.json` | 注册新 js/css | 修改 |
| `js/knowledge-workspace.js` | 工作台引导保留，避免重复弹出（读取同一 `lks_model_setup_v1`） | 轻改 |

## 2. 状态数据结构

```js
// chrome.storage.local: lks_model_setup_v1
{
  completed: false,        // 是否已完成首次配置（本地记忆，防重复弹窗）
  skippedAt: 0,            // 用户“稍后配置”时间戳
  lastCheckedAt: 0,        // 最近一次状态检查
  lastResult: "unknown",   // ready | unconfigured | untested | offline | error
  lastError: ""            // 面向用户的原因（不含密钥）
}
```

判定以**后端真实状态**为准：

```text
listModels() → models[]
默认模型 = models.find(isDefault) ?? models.find(id === "glm") ?? models.find(enabled)
ready       : 默认模型存在 && enabled && apiKeyConfigured && status === "CONNECTED"
untested    : 默认模型存在 && enabled && apiKeyConfigured && status !== "CONNECTED"
unconfigured: 默认模型缺失 || !enabled || !apiKeyConfigured
offline     : 请求失败（Core 未启动/超时）
```

## 3. 首次配置流程

```text
点击桌宠
  ├─ 已打开 → 关闭（保持现状）
  └─ 未打开
       ├─ openPanel()（立即，避免延迟感）
       └─ firstRun.ensureBeforeOpen()
             ├─ ready      → 静默标记 completed，正常聊天
             ├─ untested   → 引导卡片：可“测试连接”/“修改配置”/“稍后”
             ├─ unconfigured → 引导卡片：输入 GLM API Key
             └─ offline    → 提示“本地 Agent Core 未连接”，提供重试
```

保存流程：

```text
输入 Key → 保存并测试
  → saveGlmKey(key)            // 后端 DPAPI 保存 + 真实校验
  → setDefaultModel("glm")     // 失败不阻塞（glm 通常已是默认）
  → testModel("glm")           // 二次确认 CONNECTED
  → 成功：completed=true，关闭引导，提示“连接成功”，聚焦输入框
  → 失败：保留引导，显示后端错误（401/429/网络…），允许修改后重试
```

跳过：写 `skippedAt`，关闭引导，聊天区显示“AI 功能暂不可用 · 配置模型”按钮；后续点击桌宠不再自动弹出，直到用户主动点击该按钮或模型状态变为 ready。

老用户：`ready` → `completed=true`，不弹；`untested`（有配置未测试）→ 只给一次性测试提示，不要求重填 Key。

## 4. 安全

- Key 只经 `agentApi.saveGlmKey()` → 后台 `models-glm-key` → Agent Core；不写 `chrome.storage`、不进 URL、不进日志。
- 错误文案经 `sanitizeErrorMessage` 处理，不回显 Key。
- 引导卡片只显示 `apiKeyConfigured` 布尔与 `status`，不显示任何密钥片段。

## 5. 测试矩阵

A. 首次启动（P0）：未配置直入引导 / 不需进工作台 / Key 输入 / 保存 / 真实测试 / 成功返回 / 失败可改 / 老用户不打扰 / 跳过可稍后 / 刷新恢复 / Core 未启动提示。
B. 面板入口：普通聊天、Agent 研究、工作台、知识空间、设置、模型中心。
C. 聊天：正常 GLM、多轮、错误处理、不误触发 Agent。
D. 研究：创建/计划/进度/来源/证据/报告/取消/部分完成（复用既有回归）。
E. 知识空间：保存报告、重复检测、来源关联。
F. 桌宠联动：研究中/完成/失败状态、点击进入报告、九姿态。
G. 安全：密钥不出前端、不出 URL、错误不泄露。
H. 回归：全量后端 + stage35/37/38/43/lifecycle。

## 6. 文档计划

13 份：PRE_AUDIT、IMPLEMENTATION_PLAN、FIRST_RUN_MODEL_SETUP、PRODUCT_ARCHITECTURE、NAVIGATION_AND_WORKFLOW、RESEARCH_WORKFLOW、KNOWLEDGE_INTEGRATION、PET_INTERACTION、UI_CONSISTENCY、DEMO_FLOW、SECURITY、TEST、IMPLEMENTATION。

## 7. 回滚

- 删除 `js/first-run.js` 与 `css/first-run.css`，还原 `js/content.js` 的两处调用与 `manifest.json` 两条注册即可恢复到阶段四十三行为。
- 不改动任何后端文件，因此无需数据回滚。