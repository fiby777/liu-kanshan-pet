# Stage 42 跨环境兼容性报告

> 环境：Windows 10.0.26200、Node v24.22.1、Chrome/Edge MV3
> 验证方式：代码审计 + LOCAL ISOLATED（隔离目录、无 `.env`、中文/空格路径）+ 真实 API（开发机）
> 明确区分：**本地隔离环境测试** 不等于 **真实第二台电脑测试**

## 1. 17 项排查结果

| # | 检查项 | 结论 | 证据 / 说明 |
| --- | --- | --- | --- |
| 1 | `.env` 是否被当作必要条件 | 修复前 **FAIL**，修复后 **PASS** | 聊天/长文总结曾直接读 `process.env.GLM_API_KEY`；现在运行时 Key 优先 |
| 2 | 是否依赖开发者独有环境变量 | 修复后 **PASS** | 隔离环境删除 `GLM_API_KEY` 等变量后仍可完成保存→重启恢复流程 |
| 3 | 用户配置是否保存在错误目录 | **PARTIAL** | 统一为 `LKS_DATA_DIR || cwd/.data`；安装目录权限问题留给安装器 |
| 4 | 配置文件是否依赖当前工作目录 | **PARTIAL** | 已统一 `resolveDataDir()`；若用户从不同目录启动仍会生成不同 `.data`（预期但需文档说明） |
| 5 | Windows 用户目录含中文/空格 | **PASS**（本地隔离） | 隔离目录 `…\.tmp-stage42\隔离 目录 with spaces\data` 全流程通过 |
| 6 | 本地服务是否使用相对路径 | **PASS** | `dataDir` 走 `path.resolve`；隔离验证 `/diagnostics` 返回绝对路径 |
| 7 | 不同 Windows 账户文件权限差异 | **NOT TESTED** | 需要第二账户/第二台机器 |
| 8 | 扩展与 Agent Core 通信 | **PASS** | stage37/35/38 浏览器回归（Mock）+ lifecycle（真实服务） |
| 9 | MV3 Service Worker 转发 | **PASS** | `background.js` 的 chat/health/model 转发回归；`checkHealth` 分层透传 |
| 10 | CORS / Host / Origin | **PASS** | 仅本机来源 + `127.0.0.1`/`localhost`；回归 56/56（含非法 Host 403） |
| 11 | 是否正确监听 `127.0.0.1` | **PASS** | `startServer` 仅绑定回环；未开放 `0.0.0.0` |
| 12 | Provider 是否支持用户 Base URL | **PARTIAL** | GLM/OpenAI-Compatible 均接受自定义 Base URL；真实第三方 Base URL 未测 |
| 13 | 重启后 Key 是否可读 | **PASS**（本地隔离） | 写入 DPAPI 凭证 → 重启子进程 → `/health` `configured=true` |
| 14 | 模型配置是否与研究引擎共用 | **PASS** | 研究报告/知识分析走 `ModelCenter`；聊天与长文总结共享运行时 Key |
| 15 | 发布包是否包含运行文件 | **NOT TESTED** | 本阶段未重建 0.40 包；发布包含 `agent-core/**`、`shared/**`、扩展文件 |
| 16 | 是否存在开发环境专用路径 | **PASS**（审计） | `grep` 未发现硬编码开发者盘符/用户名；仅 `.env` 回退 |
| 17 | 是否存在硬编码开发者配置 | **PASS** | 无硬编码 Key；默认模型 `glm` / `glm-4-flash` 为产品默认值 |

## 2. 本地隔离环境验证（LOCAL ISOLATED PASS）

脚本：`agent-core/scripts/stage42-isolated-check.mjs` → `tests/stage42-isolated.json`

设置：

- 工作目录：`<项目>\.tmp-stage42\隔离 目录 with spaces`（含中文与空格）
- 环境变量：删除 `GLM_API_KEY`、`GLM_BASE_URL`、`GLM_MODEL`、`ZHIPU_API_KEY`、`DEEPSEEK_API_KEY`、`OPENAI_API_KEY`
- 数据目录：`LKS_DATA_DIR=<上述目录>/data`
- 该目录下不存在 `.env`

结果：

| 步骤 | 结果 |
| --- | --- |
| `/health` | `ok=true`、`core.ok=true`、`modelConfig.configured=false`、`provider.initialized=true`、`connectionTest=NOT_TESTED` |
| `/chat`（未配置） | 200，`provider=preset`、`fallback_level=3`（本地预设兜底，不伪造成功） |
| 无效 Key 保存 | 400，`GLM Key 校验失败（HTTP 401），请检查 Key 是否正确、是否已过期` |
| `/diagnostics` | `dataDir` 指向隔离目录，含 `cooldown` 快照，无密钥 |
| 写入占位凭证并重启子进程 | `/health` `configured=true`，`/chat` 仍 200（无网络时降级 preset） |

结论：**“无 `.env` + 中文/空格路径 + 配置保存 → 重启恢复”链路成立**；真实模型调用在本环境标记 REAL API NOT TESTED（占位 Key 不发真实请求）。

## 3. 真实 API 验证（开发机，REAL API PASS）

| 项目 | 结果 |
| --- | --- |
| `POST /models/glm/test` | `CONNECTED`，`latencyMs=634`，provider `glm`，model `glm-4-flash` |
| `POST /chat`（`只回复：测试通过`） | `reply="测试通过"`，`provider="glm"`，`fallback_level=1`（主模型成功，非预设） |

说明：开发机存在 `.env`，因此该结果证明“主模型链路可用”，**不单独证明**“仅 UI Key”场景；后者由隔离测试的请求头断言（`Authorization: Bearer <UI Key>`）覆盖。

## 4. 未验证 / 风险

- **真实第二台电脑**：NOT TESTED（无第二台设备）。
- **第二 Windows 账户权限**：NOT TESTED。
- **安装目录只读/受限**（Program Files）：可能无法写 `.data` → 建议安装器使用 `%LOCALAPPDATA%` 或提示用户。
- **扩展 ID 白名单**：生产需要固定扩展 ID；不同用户加载解包扩展时 ID 可能不同，需在文档说明。
- **代理/企业网络**：NOT TESTED；GLM 请求失败会按类别提示并降级本地预设。
- **跨进程冷却**：仍为进程内（Stage 40 遗留），本阶段未改。

## 5. 结论

- 跨环境根因（配置来源分裂）已修复：**PASS**
- 本地隔离环境（无 `.env`、中文/空格路径、重启恢复）：**LOCAL ISOLATED PASS**
- 真实第二台电脑 / 第二账户 / 受限安装目录：**NOT TESTED**
- 总体：**PARTIAL**（可在更多机器上验证后升级为 PASS）