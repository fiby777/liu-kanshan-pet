# Stage 42 测试报告

> 运行时间：2026-11-30
> 环境：Windows 10.0.26200、Node v24.22.1
> 状态标记：PASS / MOCK PASS / LOCAL ISOLATED PASS / REAL API PASS / PARTIAL / NOT TESTED / BLOCKED

## 1. 总览

| # | 测试项 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | 配置保存 | PASS | `test-stage42-config-source.js` T2；隔离脚本无效 Key 400 不保存 |
| 2 | 配置读取 | PASS | T1/T5、`/health` `modelConfig`、隔离脚本 |
| 3 | 配置重启恢复 | LOCAL ISOLATED PASS | 隔离脚本：写 DPAPI → 重启子进程 → `configured=true` |
| 4 | 普通聊天真实模型 | REAL API PASS（开发机 `.env`）/ UI-only 真实调用 NOT TESTED | `POST /chat` → `reply="测试通过"`、`provider=glm`、`fallback_level=1` |
| 5 | 研究报告真实模型 | NOT TESTED（本阶段未新建真实研究任务） | 研究走同一 `ModelCenter`，由 Stage 40 真实任务间接覆盖 |
| 6 | Provider 连接测试 | REAL API PASS | `POST /models/glm/test` → CONNECTED 634ms |
| 7 | 无 `.env` 环境 | LOCAL ISOLATED PASS | `tests/stage42-isolated.json` |
| 8 | 不同 Windows 用户目录 | NOT TESTED | 需第二账户/第二台机器 |
| 9 | 中文路径 | LOCAL ISOLATED PASS | 隔离目录含“隔离 目录” |
| 10 | 空格路径 | LOCAL ISOLATED PASS | 同上（目录名含空格） |
| 11 | Service Worker 通信 | PASS | `stage37` 8/8、`stage35` 8/8、`stage38` 3/3（Mock 经真实 SW/background 转发） |
| 12 | 模型冷却 | MOCK PASS（HTTP 故障注入）+ 真实 429 NOT TESTED | Stage 40 `test-fault-injection-e2e.js` 6/6；`/health` 冷却字段 H2 |
| 13 | 模型降级 | PASS | 隔离脚本未配置 → `provider=preset`、`fallback_level=3`；Stage 40 降级回归 |
| 14 | API Key 安全 | PASS | `test-stage42-health.js` H3（`/diagnostics` 不含 Key/Bearer/GLM_API_KEY）；`test-server.js` 健康检查不含密钥；`modelFailure` 只遮蔽不回显 |
| 15 | 原有全量后端回归 | PASS | **1346/1346**（`tests/backend-stage42c.log`） |
| 16 | Stage 35/37/38 回归 | PASS | `stage35` 8/8、`stage37` 8/8、`stage38` 3/3、`stage38-lifecycle` PASS |
| 17 | Stage 40 冷却/许可/取消回归 | PASS | P1.9–P1.12 套件全部在内（含 `test-half-open-*`、`test-cooldown-*`、`test-chat-cancel-semantics`） |

## 2. 新增测试明细

### 2.1 `agent-core/test/test-stage42-config-source.js`（5/5 PASS）

- T1：无显式 Key、无 env 时 `glmProvider.isConfigured()===false`。
- T2：`ModelCenter.setGlmKey()`（Mock fetch 成功）后，**默认 Provider** 立即可用，无需重启。
- T3：捕获请求头断言 `Authorization: Bearer <UI Key>`（不读 env）。
- T4：`clearGlmKey()` 后回落到 `GLM_API_KEY`（若存在）。
- T5：新进程用同一凭证目录调用 `init()` 后恢复可用（重启路径）。

### 2.2 `agent-core/test/test-stage42-health.js`（4/4 PASS）

- H1：`/health` 保留 `ok:true`，同时返回 `core/modelConfig/provider/connectionTest`；未配置时 `configured=false`。
- H2：冷却注册表写入后 `provider.cooling=true`、`allowed=false`、`remainingMs>0`。
- H3：`/diagnostics` 含 `dataDir`、`cooldown` 快照，且不含 `Authorization/Bearer/sk-/GLM_API_KEY`。
- H4：配置缺失时 `/chat` 仍 200，`provider=preset`。

### 2.3 旧测试契约更新（保留原证据）

- `test/test-server.js`：“GET /health 返回 {ok:true}，不暴露其它信息” → 改为“分层状态 + 不暴露密钥”（原意保留，注释说明 Stage 42 契约变更）；“Host 头为 localhost 时正常放行” 的 `deepEqual({ok:true})` 改为 `body.ok === true`。更新后该文件 **56/56 PASS**。

### 2.4 浏览器

| 脚本 | 结果 | 日志 |
| --- | --- | --- |
| `stage37.js` | 8/8 | `tests/browser/result-stage37-s42.log` |
| `stage35.js` | 8/8 | `tests/browser/result-stage35-s42.log` |
| `stage38.js` | 3/3 | `tests/browser/result-stage38-s42.log` |
| `stage38-lifecycle.js`（真实服务） | PASS | `tests/browser/result-stage38-lifecycle-s42.log` |

`stage37` 新增断言：标题包含“已连接”与“模型就绪”（Mock `/health` 返回分层结构）。首次运行失败是时序问题（`loadHealth` 异步），改为 `waitFor` 后通过。

## 3. 隔离环境（LOCAL ISOLATED）

- 脚本：`agent-core/scripts/stage42-isolated-check.mjs`
- 输出：`tests/stage42-isolated.json`
- 覆盖：无 `.env`、中文+空格工作目录、`LKS_DATA_DIR` 生效、`/chat` 降级、无效 Key 文案、DPAPI 写入与重启恢复、敏感信息不泄露。
- 明确未覆盖：真实模型调用（占位 Key）、第二台电脑、第二 Windows 账户。

## 4. 真实 API

| 项目 | 结果 |
| --- | --- |
| `POST /models/glm/test` | CONNECTED，634ms |
| `POST /chat` | `reply="测试通过"`，`provider=glm`，`fallback_level=1` |

真实研究报告、真实限流/欠费：NOT TESTED（本阶段未制造，避免耗额度）。

## 5. 结论

- 单元/集成：1346/1346 PASS。
- 浏览器：22/22 PASS（8+8+3+3）。
- 隔离环境：LOCAL ISOLATED PASS。
- 真实 API：连接测试与聊天 REAL API PASS。
- 未覆盖：真实第二台电脑、第二账户、真实研究报告、真实 429、发布包。

测试层面整体：**PARTIAL**（核心链路已通过，跨机验证待补）。