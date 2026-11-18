# 阶段二十九：本地数据与密钥安全架构

版本：0.29.0

## 1. 边界

本阶段只保护本机个人数据，不提供云端账号、远程同步或多用户隔离。

- 前端：Manifest V3 扩展，只通过 Background 访问 `127.0.0.1:3210`。
- 后端：Node.js Agent Core，统一调用模型。
- API Key：仅后端可读；前端只能读取“是否已配置”和测试状态。
- 普通聊天、任务、番茄钟、学习、记忆、阅读功能保持不变。

## 2. 数据分类

| 类别 | 数据 | 位置 | 保护 |
| --- | --- | --- | --- |
| A 认证凭证 | 自定义模型 API Key | `.data/credentials.json`（DPAPI 密文） | DPAPI CurrentUser |
| A 认证凭证 | 本地接口配对 Token | `.data/api-token`、扩展 `chrome.storage.local` | 仅本机、随机 Token |
| B 个人学习/记忆 | 长期记忆、错题、学习记录、目标、阅读资料、聊天记录 | 浏览器 `chrome.storage.local` | 仍在浏览器存储中；加密备份时保护 |
| C 普通配置 | 模型非敏感配置、调度、界面设置 | `.data/models.json`、`.data/model-routing.json`、扩展 storage | 完整性校验/备份 |
| D 临时数据 | 上下文会话、缓存、统计 | `.data/conversations`、`.data/stats.json` | 可清理；不进普通日志 |

**限制**：浏览器 `chrome.storage.local` 不是应用层加密存储；本阶段没有把全部 B 类数据改造成密文，以免破坏原有功能。B 类数据的保护重点是“加密备份”和“受控导出”，不是声称已实现静态全盘加密。

## 3. 密钥存储

- `agent-core/credential-store.js`：Windows DPAPI（CurrentUser）加密；密文保存在 `.data/credentials.json`。
- DPAPI 不可用时返回 `CREDENTIAL_STORE_UNAVAILABLE`，**不会退回明文**。
- 新增/替换/删除密钥都经 `model-center` 管理；删除模型时删除对应凭证。
- 主模型 GLM 仍读取 `.env`（开发期兼容）；没有自动把 `.env` 删除或迁移，避免假迁移。
- 跨电脑迁移时，DPAPI 密文不可直接沿用，必须重新配置 Key。

## 4. 本地服务认证

- 仅监听 `127.0.0.1:3210`。
- CORS/Host 白名单继续生效；CORS 不被当作认证。
- `/security/pair` 只接受 `chrome-extension://<32位ID>` 来源（可选 allowlist）。
- 配对返回随机 `lks_<64hex>`，保存到 `.data/api-token`；扩展保存到 `chrome.storage.local`。
- 除 `/health` 和 `/security/pair` 外，所有接口要求 `X-LKS-Token`。
- 401 时 Background 自动重新配对并重试一次；失败不记录 Token。
- Token 不写入普通日志、不进入普通备份。

## 5. 备份格式

`.lksbak` v1：

```
magic LKSBAK1\n
base64(header JSON)\n
base64(salt/nonce/ciphertext/tag)
```

- scrypt：N=16384、r=8、p=1、32 字节密钥。
- AES-256-GCM，随机 salt/nonce，认证标签校验。
- header 仅含格式版本、应用版本、KDF 参数、创建时间、文件清单摘要等非秘密元数据。
- 默认不备份：`credentials.json`、`api-token`、`.env`、备份目录、临时文件。
- 密码不保存；忘记密码只能重新创建备份。

## 6. 恢复

1. 检查 magic/格式/版本。
2. 使用密码派生密钥并认证解密。
3. 校验清单与文件路径（拒绝绝对路径、`..`、符号链接逃逸）。
4. 恢复前把当前文件写入回滚区。
5. 逐文件原子替换；失败按已替换清单回滚。
6. 浏览器数据只恢复白名单键，不恢复 `agentCorePairToken`。
7. 恢复后刷新页面，避免内存中的旧状态覆盖新数据。

## 7. 安全边界

已实现：DPAPI、随机 Token、认证中间件、加密备份、路径校验、日志脱敏、请求体限制。

未实现/不能保证：
- 不防御已控制当前 Windows 用户账户的恶意软件/管理员。
- 不防御内存抓取、调试器、键盘记录。
- 浏览器存储本身未全量应用层加密。
- 无云端同步、无多设备自动迁移。
- `.env` 仍是开发期明文配置，未自动迁移。
