# Stage 42 配置架构报告

本报告说明“配置保存在哪里、各业务路径读到哪里、修复后如何统一”，与 `STAGE42_PRE_AUDIT_REPORT.md` 配套。

## 1. 配置分层

| 配置 | 存储位置 | 是否含密钥 | 读取方 |
| --- | --- | --- | --- |
| 模型清单/默认/启停/优先级 | `.data/models.json`（`model-config-store.js`） | 否 | `ModelCenter`、`ModelManager`、路由 |
| GLM API Key | `.data/credentials.json`（DPAPI 密文，`credential-store.js`） | 是（密文） | `ModelCenter` → Provider adapter |
| 路由策略（manual/default/auto） | `.data/model-routing.json` | 否 | `ModelCenter` 路由 |
| 本地配对 Token | `.data/api-token` | 是 | 扩展配对的 `x-lks-token` |
| 研究任务/KB/学习/备份 | `.data/**` | 否 | 研究引擎、KB、学习服务 |

`.data` 目录解析（修复后统一）：

```
LKS_DATA_DIR（显式设置时）
  → <当前工作目录>/.data（默认）
```

凭证/模型配置/路由此前已使用 `LKS_DATA_DIR || <agent-core>/.data`，研究/KB/学习/备份使用 `process.cwd()/.data`；本阶段将 `server.js` 内的 6 处改为同一 `resolveDataDir()`，避免“配置写一处、业务读另一处”。

## 2. GLM Key 的解析顺序（修复后）

```
1. Provider 工厂显式传入的 apiKey（测试/临时 adapter）
2. 运行时 Key（ModelCenter 启动加载凭证 / 用户保存 Key 后立即写入）
3. process.env.GLM_API_KEY（开发机 .env，仅回退）
```

实现位置：`agent-core/providers/glm.js`

- `setRuntimeGlmApiKey(value)` / `clearRuntimeGlmApiKey()` / `hasRuntimeGlmApiKey()`
- `currentApiKey()`：上述顺序的唯一入口
- `assertConfigured()`、`Authorization: Bearer ${currentApiKey()}`、`isConfigured()` 全部改用 `currentApiKey()`

## 3. 两条模型调用链（修复后）

### 3.1 普通聊天（`/chat`，默认 GLM）

```
前端 → background.js（action=chat）→ POST /chat
  → completeWithRoutedModel(): 默认 GLM 返回 null（交回退链）
  → fallback.generateReply()
      → providers.glm（单例）→ currentApiKey()  ← 运行时 Key（UI 保存）
      → 失败按 Stage 40 规则进知乎直答 / 本地预设
```

关键点：单例 Provider 不再在构造时固化 `process.env`，而是每次请求解析 Key，因此 UI 保存后**无需重启**。

### 3.2 知识分析 / 研究报告 / Agent

```
knowledge/engine.js → ModelManager.complete()
  → ModelCenter 注册的 GLM adapter（构造时注入 UI Key）
  → 共享冷却注册表（beginCall/endCall）→ 失败分类/有限重试
```

研究引擎没有独立 Key 来源，始终使用 `ModelCenter`；长文总结 `summary/complete.js` 也已改为共享冷却 + 运行时 Key。

## 4. 写入与生效时序

1. 用户在设置页输入 Key → `POST /models/glm-key`。
2. `ModelCenter.setGlmKey()` 发起一次真实低成本请求（`只回复 OK`，maxTokens 12）。
3. 成功：DPAPI 保存密文 → `glmCredential` 更新 → `setRuntimeGlmApiKey(key)` → `applyGlmAdapter(key)`（ModelManager 侧生效）→ 返回脱敏模型信息。
4. 失败：按错误类别返回可操作文案（401/403、429、5xx、超时、网络），不保存、不覆盖旧 Key。
5. 服务重启：`ModelCenter.init()` → `loadGlmCredential()` → 读取 DPAPI → `setRuntimeGlmApiKey()`，聊天与研究同时恢复。

## 5. 与 `.env` 的关系

- `.env` 只作为开发回退；不设置也能完整使用 UI 配置。
- 隔离验证：在无 `.env`、含中文与空格的临时工作目录中，`/health` 初始 `configured=false`，`/chat` 降级 `preset`；写入占位凭证并重启子进程后 `configured=true`。
- 未把 `.env` 删除或改写（开发者环境保持不变）。

## 6. 安全边界

- 前端不接触 Key：`/models`、`/health`、`/diagnostics` 只返回 `apiKeyConfigured` 与脱敏信息。
- `/diagnostics` 明确剔除 `Authorization`、`Bearer`、`sk-`、`GLM_API_KEY` 等内容（测试 H3 断言）。
- DPAPI 不可用时保存失败并提示“本机安全凭证存储不可用”，不降级明文。
- 未开放 `0.0.0.0`，未放宽 CORS/Host 白名单，未新增云端服务或依赖。

## 7. 仍需注意

- 多用户 Windows 账户下，`.data` 位于安装目录时可能因权限不可写 → 安装器/文档应引导到用户目录（本阶段未改安装包）。
- 同一台机器多个用户共用同一安装目录时，凭证文件互不可读（DPAPI 绑定用户），属预期行为。
- 跨进程冷却不共享（Stage 40 遗留），本次未改动。