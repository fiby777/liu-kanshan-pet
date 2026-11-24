# 阶段二十九：安全测试报告

日期：2026-11-18  
版本：0.29.0

## 1. 自动化

| 测试 | 结果 | 说明 |
| --- | --- | --- |
| `agent-core npm test` | PASS 413/413 | 31 个测试文件；含安全、备份、认证 |
| `test/test-security.js` | PASS 4/4 | pair/401、加密备份、错误密码、短密码/非法 id、HTTP 认证 |
| `tests/browser/stage29.js` | PASS 3/3 | 安全状态、加密备份创建、密码不入 storage、恢复/删除入口 |
| `stage9` / `zhihu-fallback` | PASS 16/16、2/2 | 知乎提取未受安全改造影响 |
| `tests/browser/functional.js` | PASS 28/28 | 桌宠、任务、番茄钟、纸条、签到、摘要等核心回归 |
| `tests/browser/stage28.js` | PASS 7/7 | 通用网页阅读回归 |
| `tests/browser/stage18.js` | PASS 6/6 | 0.29.0 发布包静态/加载/聊天/任务/页面/拖动 |

后端全量在添加安全认证后仍为 413/413；说明未破坏 `/chat`、`/summary`、`/reading`、`/models` 等路径。

## 2. 真实本地联调

- `GET /health`：200。
- `POST /security/pair`（`Origin: chrome-extension://...`）：200，返回 `lks_` Token。
- 带 `X-LKS-Token` 访问 `/security/status`：200。
- 无 Token 访问 `/security/status`：401。
- 真实备份：201，62,378 B，7 个服务端文件 + browserData；`GET /security/backups` 1 条。
- 真实扩展（Edge + 真实 Agent Core）：打开安全中心后显示“安全存储：可用 · 模型 1 个 · 已配置密钥 1 个”，说明 Background 配对与 `X-LKS-Token` 链路实际可用。
- 错误密码恢复：400 `BACKUP_DECRYPT_FAILED`；删除备份：200。
- 备份和状态响应中未出现完整 Key；浏览器测试断言密码不进入页面文本/storage。

## 3. 安全边界验证

| 项目 | 状态 |
| --- | --- |
| Key 只由后端读取 | PASS（代码/响应检查） |
| API Key 不进入备份 | PASS（凭证/Token 排除） |
| 备份加密 | PASS（scrypt + AES-256-GCM；错误密码失败） |
| 非法备份 id / 路径 | PASS（单元测试） |
| 未认证接口 | PASS（401） |
| CORS Origin 白名单 | 沿用阶段九回归 |
| 日志无 Token/Key | 代码检查 PASS；未做日志全文自动扫描 |

## 4. 发布验收

- 0.29.0 release：ZIP 大小与 SHA-256 以 `release/SHA256.txt` 为准（避免文档自引用循环）；stage18 6/6、package-smoke PASS。
- `functional` 28/28、`stage28` 7/7、`stage29` 3/3。

## 5. 未测试 / 限制

- **NOT TESTED**：真实 Edge 扩展与真实本地服务之间的自动配对全链路（浏览器测试使用 Mock；真实 pair 用 Node fetch）。
- **NOT TESTED**：真实恢复流程（单元测试覆盖恢复；真实服务只测错误密码与删除，未覆盖真实数据回滚）。
- **NOT TESTED**：跨 Windows 用户、跨电脑 DPAPI 迁移。
- **NOT TESTED**：备份大文件/磁盘满/程序中断/权限拒绝。
- **PARTIAL**：日志全量敏感扫描；只检查了编码路径与测试输出。
- **PARTIAL**：浏览器 `chrome.storage.local` 静态数据未整体加密；只加密备份。
- **NOT IMPLEMENTED**：`.env` 自动迁移 UI；GLM 主 Key 仍来自 `.env`。
- 恢复失败回滚为代码实现，真实验证不足。

## 6. 结论

阶段二十九核心安全能力（DPAPI 凭证、配对 Token、认证中间件、加密备份、错误密码拒绝、路径校验、数据安全管理 UI）已通过 Mock + 真实本地服务验证；全量后端 413/413。  
不能宣称“绝对安全”；同机恶意软件、管理员权限、内存抓取、浏览器存储静态明文仍不在防护范围内。
