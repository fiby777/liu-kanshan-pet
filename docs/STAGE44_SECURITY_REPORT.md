# 阶段四十四 · 安全与隐私报告

## 1. 密钥与凭证

| 项 | 事实 |
| --- | --- |
| 前端是否保存 Key | 否。`js/first-run.js` 只在内存中持有输入值，提交后清空 |
| 浏览器存储 | 只保存 `lks_model_setup_v1` 状态（completed/skippedAt/时间），无 Key |
| Key 落盘位置 | Agent Core `LKS_DATA_DIR/credentials.json`，Windows DPAPI 加密 |
| 日志是否记录 Key | 否。`stage44-first-run-check.mjs` 与 `/health`、`/diagnostics` 均只记录布尔/状态 |
| 真实链路验证 | `healthLeaksKey = false`（在 `/health` JSON 中检索 Key 前 12 位） |

## 2. 本地服务边界

- Agent Core 只监听 `127.0.0.1`（README/启动日志均声明），不开放 0.0.0.0；
- 本地 Token 认证：`/security/pair` 仅接受 `chrome-extension://<id>` 来源，签发 `x-lks-token`；
- `/health`、`/version`、`/security/pair` 豁免认证，其余接口需 Token；
- 阶段四十四真实检查中，未配对请求返回 401 `AUTH_REQUIRED`，配对后正常。

## 3. 诊断信息最小化

`GET /health` 与 `GET /diagnostics` 仅返回：

- core：`ok`、`uptimeMs`、`node`；
- modelConfig：`configured`、`apiKeyConfigured`、`defaultId`、`model`、`baseUrlValid`；
- provider：`initialized`、`cooling`、`cooldownReason`、`cooldownRemainingMs`、`allowed`；
- connectionTest：`status`、`lastTestedAt`、`lastError`（已脱敏）；
- dataDir：`path`、`writable`。

不含 API Key、Authorization、Cookie、请求头、正文。`test-stage42-health.js` 断言
`/diagnostics` 不包含 `Authorization`、`Bearer`、`sk-`、`GLM_API_KEY`、`apiKey":`。

## 4. 前端权限与内容安全

- `manifest.json` 权限未新增（仍为 `storage`、`activeTab`、`scripting` 等既有集合）；
- 引导层只写入 `chrome.storage.local` 的状态字段，不注入页面 DOM 之外的脚本；
- 深度研究入口只调用内部 `open({tab:"agent"})`，不产生网络请求；
- 聊天/报告 Markdown 渲染沿用阶段十七的安全 DOM 方案，不 `innerHTML` 用户内容。

## 5. 数据与备份

- 研究报告、知识库、学习记录均在本机 `.data`；
- 加密备份使用 scrypt + AES-256-GCM（阶段二十九），本轮未改；
- 首次引导不触发备份、不上传、不写知识库。

## 6. 测试证据

| 检查 | 结果 |
| --- | --- |
| `test-stage42-health.js`（诊断脱敏） | 4/4 PASS |
| `test-stage42-config-source.js`（Key 来源与优先级） | 5/5 PASS |
| 真实链路 `healthLeaksKey` | false |
| 全量后端 | 1346/1346 PASS |
| 前端是否含 `sk-` 明文写入 | 未发现（grep 检查 `js/`） |

## 7. 残留风险

- 若用户在共享电脑上保存 Key，其他本机用户可能通过同一 DPAPI 账户使用该 Key（Windows 账户级隔离）；
- `.env` 仍可被开发者用于本地调试，安装包场景不存在 `.env`；
- 浏览器扩展 ID 白名单默认允许任意扩展来源（`ALLOWED_EXTENSION_IDS` 为空时），
  生产安装包应配置固定扩展 ID（阶段四十已记录，本轮未改）。

## 8. 结论

安全与隐私 **PASS（本轮范围）**：首次引导没有新增密钥暴露面，诊断接口保持最小化，
本地认证与 DPAPI 存储沿用既有机制；扩展 ID 白名单与共享电脑场景为已知限制。