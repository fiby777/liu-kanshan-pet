# Stage 42 预审计报告：多用户环境兼容性与模型调用可靠性

> 审计日期：2026-11-30
> 基线：`main` / HEAD `71adba0` + 工作区未提交改动（Stage 41 收尾）
> 环境：Windows 10.0.26200、Node v24.22.1、`agent-core/.env` 存在且包含 `GLM_API_KEY`
> 状态标记：PASS / FAIL / PARTIAL / NOT TESTED / BLOCKED

## 1. 结论摘要

其他用户“显示 Agent Core 已连接、GLM 配置已保存，但聊天/研究报告全部失败”的根因**不是** Key 本身、网络或模型路由，而是**配置来源分裂**：

| 调用路径 | 修复前读取的 Key 来源 | 结果 |
| --- | --- | --- |
| 普通聊天（默认 GLM） | `fallback.js` 模块级 `glmProvider` → `process.env.GLM_API_KEY` | 无开发者 `.env` 的用户必然失败 |
| 知识分析 / 研究报告 | `ModelCenter.modelManager` → DPAPI 凭证（UI 保存） | 正常 |
| Agent 任务 | `ModelManager`（GLM 注册项） | 正常 |
| 长文总结 | `summary/complete.js` 直连 Provider（`process.env`） | 无 `.env` 时失败 |

同时 `/health` 只返回 `{ok:true}`，前端据此显示“Agent Core 已连接”，无法区分“服务在、模型不可用”。

## 2. 审计问题逐项回答

### Q1 用户在 UI 保存的 GLM 配置实际写入哪里？

- 入口：工作台/设置页 → `js/knowledge-workspace.js` → `POST /models/glm-key`（`server.js:2454`）。
- 处理：`modelCenter.setGlmKey()`（`agent-core/model-center.js`）先做一次真实低成本请求校验，成功后：
  - API Key 写入 DPAPI 凭证：`credential-store.js` → `%LKS_DATA_DIR%/.data/credentials.json`（加密形态，不含明文）；
  - 模型项写入 `model-config-store.js` → `.data/models.json`（不含 Key）。
- 状态标记 PASS（写入位置明确）。

### Q2 普通聊天实际从哪里读取 GLM 配置？

- `POST /chat`（`server.js:470` 附近）对默认 GLM 返回 `null`，交给 `fallback.js` 的 `generateReply()`。
- `fallback.js:149` 的 `createDefaultGenerateReply()` 使用**模块级** `providers = { zhihu: zhihuProvider, glm: glmProvider }`；
- `glmProvider` 在 `providers/glm.js` 中默认 `apiKey = process.env.GLM_API_KEY`。
- 状态 FAIL（修复前）：聊天与 UI 配置完全无关。

### Q3 研究报告实际从哪里读取 GLM 配置？

- `knowledge/engine.js` → `modelManager.complete()` → `ModelCenter` 注册的 GLM adapter（构造时注入 UI Key）。
- 状态 PASS：研究报告走 UI 配置。

### Q4 两者是否使用同一个配置来源？

- 修复前 **否**：聊天用 `process.env`，研究用 DPAPI/ModelCenter。
- 这是“配置显示已保存、聊天仍失败”的直接原因。

### Q5 是否仍然依赖开发者电脑的 `.env`？

- 修复前：**是**（聊天与长文总结路径）。
- 修复后：否。`providers/glm.js` 的 Key 解析顺序为：显式参数 → 运行时 Key（UI 保存/启动加载）→ `process.env.GLM_API_KEY`；`.env` 只作为开发回退。

### Q6 配置保存后是否需要重启服务？

- 修复前：即使重启也无效（聊天根本不读凭证）。
- 修复后：不需要重启。`setGlmKey()` 成功后立即 `setRuntimeGlmApiKey()`，聊天下一次请求即生效。

### Q7 如果需要重启，前端是否正确处理？

- 修复后不需要重启；前端在保存失败时显示 `modelFailure` 文案（含 401/429/5xx 可操作提示）。
- 状态 PASS。

### Q8 配置缺失时是否存在清晰错误？

- 修复前：`/chat` 仍返回 200，`provider=preset`、`fallback_level=3`，但前端只显示“已连接”，用户无从判断。
- 修复后：
  - `/health` 返回 `modelConfig.configured=false`、`connectionTest.status`；
  - 工作台标题显示“已连接 · 模型未配置 / 模型未测试 / 模型冷却中”；
  - `/models/glm-key` 失败返回可操作文案（如“GLM Key 校验失败（HTTP 401），请检查 Key 是否正确、是否已过期”）。
- 状态 PASS。

## 3. 其他审计发现

1. `/health` 只有 `{ok:true}`，不反映模型配置/Provider/连接测试 → FAIL，已在实施阶段修复。
2. 数据目录双轨：凭证/模型配置/路由用 `LKS_DATA_DIR || <安装目录>/.data`，研究任务/KB/学习/备份用 `process.cwd()/.data` → 不同工作目录会分裂 → PARTIAL，已统一为 `resolveDataDir()`（优先 `LKS_DATA_DIR`，回退 cwd）。
3. 长文总结 `summary/complete.js` 直连 Provider（`process.env`）→ 无 `.env` 时失败 → FAIL，已改为共享冷却 + 运行时 Key。
4. `ERROR_CODES` 与 `modelFailure` 曾把任何含 “Key” 的错误消息替换成“模型操作失败”，吞掉可操作提示 → FAIL，已改为只遮蔽 `sk-…`/`Bearer …` 形态。
5. `checkHealth()` 客户端只保留 `{ok:true}`，丢弃分层信息 → FAIL，已透传完整 `data`。
6. CORS/Host 校验（Stage 40 已实现）：仍只允许本机来源与 `127.0.0.1`，未开放 `0.0.0.0` → PASS。
7. 本地认证：`/models/*`、`/kb/*` 等需配对 Token（`modelGate`/`kbGate`），测试环境可由 `createApp` 注入关闭 → PASS。
8. 模型优先链：GLM-4-Flash 主、知乎直答独立辅助、本地预设兜底均保留 → PASS。
9. 冷却注册表/半开探测（Stage 40 P1.11/P1.12）：未改动算法，本阶段仅确认调用链未绕过 → PASS。

## 4. 修复范围（最小化）

- `agent-core/providers/glm.js`：运行时 Key 解析器。
- `agent-core/model-center.js`：加载/保存/清除 Key 时同步运行时 Key；`glmStatus()`；错误文案可操作化。
- `agent-core/server.js`：分层 `/health`、`/diagnostics`、统一 `resolveDataDir()`、错误消息脱敏。
- `js/agent-api.js`、`js/knowledge-workspace.js`、`tests/browser/mock-agent-core.js`：分层状态展示与 Mock。

未改动：Model Manager/Registry 结构、冷却与重试算法、Context Manager、Token Budget、Agent DAG、研究引擎评分与证据规则、KB Schema、主模型与降级顺序。

## 5. 结论

- 根因定位：**PASS**
- 是否可复现：**PASS**（隔离环境无 `.env` 复现“已连接但模型未配置”，修复后配置生效）
- 修复前整体状态：**FAIL**（其他用户聊天不可用）