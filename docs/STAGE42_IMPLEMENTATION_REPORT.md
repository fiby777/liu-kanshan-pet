# Stage 42 实施报告：多用户环境兼容性与模型调用可靠性

> 基线：`main` / HEAD `0e8f8db`（用户已提交 Stage 41 收尾），本阶段工作区改动 56 项未提交
> 环境：Windows 10.0.26200、Node v24.22.1、Chrome/Edge MV3
> 结论：**PARTIAL** —— 根因已修复且核心链路通过真实/隔离测试；真实第二台电脑、第二 Windows 账户、真实研究报告与真实 429 未验证

## 1. 根本原因

**配置来源分裂**（不是 Key 无效、不是网络、不是模型路由）：

1. 普通聊天走 `fallback.js` 的模块级 `glmProvider`，其 Key 在构造时固化为 `process.env.GLM_API_KEY` —— 只有开发者 `.env` 才可用。
2. 研究报告/知识分析走 `ModelCenter` 的 GLM adapter，使用 UI 保存的 DPAPI 凭证 —— 正常。
3. 长文总结 `summary/complete.js` 直连 Provider，同样依赖 `process.env`。
4. `/health` 只返回 `{ok:true}`，前端据此显示“Agent Core 已连接”，掩盖了“模型不可用”。

因此其他用户看到“已连接 + 配置已保存”，但聊天与长文实际拿不到 Key，全部失败。

## 2. 修改文件

| 文件 | 改动 |
| --- | --- |
| `agent-core/providers/glm.js` | 运行时 Key：`setRuntimeGlmApiKey`/`clearRuntimeGlmApiKey`/`hasRuntimeGlmApiKey`/`currentApiKey()`；`assertConfigured`、`Authorization`、`isConfigured` 统一走解析器 |
| `agent-core/model-center.js` | 加载/保存/清除 Key 时同步运行时 Key；新增 `glmStatus()`；错误文案按 401/403、429、5xx 给出可操作提示 |
| `agent-core/server.js` | 分层 `/health`；新增 `GET /diagnostics`；`resolveDataDir()` 统一数据目录（6 处）；`modelFailure` 只遮蔽 `sk-…`/`Bearer …` 而不再吞掉提示 |
| `background.js` | `handleHealth` 透传分层健康（原仅回 `{ok:true}`） |
| `js/agent-api.js` | `checkHealth()` 保留 `ok` 兼容并透传完整 `data` |
| `js/knowledge-workspace.js` | 标题按分层状态显示：冷却中 / 模型未配置 / 模型未测试 / 模型就绪；新增 `loadHealth()` |
| `tests/browser/mock-agent-core.js` | `/health` 返回分层 Mock |
| `tests/browser/stage37.js` | 断言“已连接 + 模型就绪”，改用 `waitFor` |
| `agent-core/test/test-server.js` | 两条健康断言按新契约更新（注释说明契约变更） |
| 新增 `agent-core/test/test-stage42-config-source.js` | 5 条：Default Provider、UI Key、请求头、清除回落、重启恢复 |
| 新增 `agent-core/test/test-stage42-health.js` | 4 条：分层字段、冷却、诊断脱敏、缺配置降级 |
| 新增 `agent-core/scripts/stage42-isolated-check.mjs` | 无 `.env` + 中文/空格路径 + 重启恢复的隔离验证 |

未改动：Model Manager/Registry 结构、冷却与半开算法、Context Manager、Token Budget、Agent DAG、研究评分/证据规则、KB Schema、主模型与降级顺序、知乎直答定位。

## 3. 配置存储与生效

- Key：DPAPI 密文（`.data/credentials.json`，`LKS_DATA_DIR || cwd/.data`），前端不可见。
- 模型配置：`.data/models.json`；路由：`.data/model-routing.json`。
- 生效：保存时校验成功后立即写运行时 Key（聊天/长文即时生效），ModelCenter adapter 同步更新；重启时 `init()` 从凭证恢复。
- `.env` 仅作开发回退，不再是运行必要条件。

## 4. 模型调用链变化

```
修复前：/chat → fallback.glmProvider(env)        ← 与 UI 配置无关
修复后：/chat → fallback.glmProvider → currentApiKey() → 运行时 Key(UI) → env 回退

修复前：summary/complete → provider.complete(env 单例)，无共享冷却
修复后：同上但共享冷却 + 运行时 Key（Stage 40 P1.11 已接共享注册表）
```

研究/知识分析/Agent 链路保持不变（一直走 `ModelCenter`），只是现在与聊天同源。

## 5. 测试结果

| 项目 | 结果 |
| --- | --- |
| 新增单元测试 | 9/9 PASS（5 + 4） |
| 全量后端 | **1346/1346 PASS**（`tests/backend-stage42c.log`） |
| `stage37` / `stage35` / `stage38` | 8/8 · 8/8 · 3/3 |
| `stage38-lifecycle`（真实服务） | PASS |
| 隔离环境（无 `.env`、中文/空格、重启恢复） | LOCAL ISOLATED PASS（`tests/stage42-isolated.json`） |
| 真实连接测试 | REAL API PASS：`CONNECTED` 634ms |
| 真实聊天 | REAL API PASS：`reply="测试通过"`、`provider=glm`、`fallback_level=1` |
| 真实研究报告 / 真实 429 / 第二台电脑 / 第二账户 | NOT TESTED |

调试过程中出现并修复的问题（保留记录）：

1. `resolveDataDir()` 初次实现自我递归（`path.resolve(process.cwd(), ".data")` 被批量替换成函数自身）→ 全量后端 80 条 `Maximum call stack size exceeded`；修复为 `path.join`。
2. `modelFailure` 旧逻辑“消息含 Key 就改成模型操作失败”吞掉了新提示 → 改为遮蔽密钥形态。
3. `background.handleHealth` 仍只回 `{ok:true}`，导致前端分层状态不生效 → 透传。
4. `stage37` 断言过早（`loadHealth` 异步）→ 改 `waitFor`。

## 6. 数据与工作区完整性

- 历史研究任务：68 个，聚合 `ecc41916e59cddcd5def3bced89a7d02`，最新 mtime `2026-11-28T13:57:05`（本阶段未写入）。
- KB：`a62038dea2f42fb95c1d7445512e98cb`，`version 1`、11 资产、2 关系（未变）。
- Git：`main` / HEAD `0e8f8db`；未提交 56 项；未执行 add/commit/push/reset/clean/stash/restore，未删除未跟踪文件。
- 未重建 0.40 发布包，未进入 Stage 43。

## 7. 安全

- 前端无 Key；`/health`、`/diagnostics`、`/models` 仅返回布尔与脱敏信息。
- `/diagnostics` 排除 `Authorization/Bearer/sk-/GLM_API_KEY`（测试 H3）。
- 错误消息中的 `sk-…`、`Bearer …` 被替换为 `***`。
- 仍只监听 `127.0.0.1`，CORS/Host 白名单未放宽，未新增云端服务/依赖。

## 8. 其他用户如何安装与验证（交付说明）

1. 安装 Agent Core（或运行 `agent-core`），确认 `/health` 的 `core.ok=true`。
2. 在扩展设置页填写 GLM API Key → 保存时会自动做一次真实校验；失败会提示 401/429/5xx 或网络原因。
3. 打开工作台，标题应显示“Agent Core 已连接 · 模型就绪”；若显示“模型未配置/未测试/冷却中”，按提示处理。
4. 发送一条“你好”验证聊天；`回复 provider=glm` 表示主模型成功，`provider=preset` 表示已降级本地预设（检查 Key/网络）。
5. 如仍失败：`GET /diagnostics` 导出 JSON（不含密钥），检查 `modelConfig`、`provider`、`connectionTest`。

## 9. 最终验收 11 问

| # | 问题 | 回答 |
| --- | --- | --- |
| 1 | 为什么显示已连接却无法调用 GLM？ | 聊天路径读 `process.env`，不读 UI 保存的 DPAPI 凭证；`/health` 又只报进程存活 |
| 2 | UI 保存的配置是否被所有业务路径使用？ | 修复后是：聊天、长文总结、知识分析、研究、Agent 均同源（研究原本已同源） |
| 3 | 是否还依赖开发者 `.env`？ | 否，仅作回退；隔离环境已证明无 `.env` 可用 |
| 4 | 普通聊天是否真实调用成功？ | REAL API PASS（开发机）`provider=glm`；仅 UI Key 的真实调用 NOT TESTED |
| 5 | 研究报告是否真实调用成功？ | 本阶段未新建真实任务 → NOT TESTED（链路同源，Stage 40 真实任务间接覆盖） |
| 6 | 无 `.env` 环境是否可用？ | LOCAL ISOLATED PASS（配置保存→重启恢复→降级提示） |
| 7 | 重启后配置是否保留？ | 是（隔离测试：重启子进程后 `configured=true`） |
| 8 | 不同 Windows 用户目录是否正常？ | NOT TESTED（中文/空格路径已 LOCAL ISOLATED PASS） |
| 9 | API Key 是否安全？ | 是：DPAPI 密文、前端不可见、诊断/错误脱敏（PASS） |
| 10 | Stage 40 冷却与降级是否保留？ | 是：共享注册表/半开/取消语义未改，相关回归 PASS |
| 11 | 是否可以让其他用户正常安装使用？ | 有条件可以：核心链路已修，但需在第二台机器与受限安装目录复验（PARTIAL） |

## 10. 最终结论

**PARTIAL**

- 已达成：根因定位、配置同源、分层健康与诊断、可操作错误、隔离环境与真实聊天验证、全量回归 1346/1346、浏览器 22/22。
- 未达成：真实第二台电脑、第二 Windows 账户、真实研究报告、真实 429/欠费、发布包复验。
- 建议下一步（不自动执行）：用另一台干净 Windows 机器按第 8 节流程复验；若通过，可升级为 PASS。

## 11. 回滚方式

- 代码：`git checkout -- agent-core/providers/glm.js agent-core/model-center.js agent-core/server.js background.js js/agent-api.js js/knowledge-workspace.js`（仅示意；本仓库未提交改动，回滚前先留存 diff）。
- 配置：删除 `.data/credentials.json` 中 GLM 条目即可回到未配置状态（不删除历史任务/KB）。
- 诊断接口与分层健康为新增能力，回滚后 `/health` 恢复 `{ok:true}`，不影响旧客户端。