# 阶段二十九：备份与恢复

## 1. 备份内容

默认备份：

- Agent Core `.data` 中除凭证、配对 Token、备份目录、临时/损坏文件外的普通数据（模型配置、调度、会话、统计）。
- 扩展 `chrome.storage.local` 白名单里的学习/记忆/阅读/任务/设置数据。

明确排除：

- `.env`
- `.data/credentials.json`
- `.data/api-token`
- `.data/backups`
- `.data/tmp`、`.data/*.corrupt-*`
- 扩展 `agentCorePairToken`

备份格式为 `.lksbak` v1，密码经 scrypt 派生，AES-256-GCM 认证加密；密码不保存。

## 2. 创建

`POST /security/backup`：

```json
{
  "password": "至少 8 位",
  "browserData": { "memories": [] },
  "categories": ["memories"]
}
```

服务端返回 `id/createdAt/sizeBytes/version/serverFileCount`；密码不进入响应。前端创建后清空密码框并刷新列表。

## 3. 查看与删除

- `GET /security/backups`
- `POST /security/backups/:id/inspect`
- `DELETE /security/backups/:id`

id 只接受 `lks-backup-<时间戳>-<hex>.lksbak` 形式；非法 id 不参与路径拼接。

## 4. 恢复

`POST /security/backups/:id/restore`：

1. 校验密码、格式、版本、GCM tag。
2. 校验每个服务端文件路径：必须是 `.data` 内相对路径，拒绝绝对路径、`..`、符号链接逃逸。
3. 将当前文件复制到回滚区。
4. 逐文件原子替换；失败时按已替换文件回滚。
5. 返回只包含白名单浏览器键的 `browserData`；前端再次按白名单写入，绝不恢复配对 Token。
6. 页面刷新，避免旧内存状态覆盖恢复结果。

密码错误返回 `BACKUP_DECRYPT_FAILED`，不会返回看似成功的恢复结果。

## 5. 真实验证

- 真实本地服务：配对 200，创建加密备份 201（62,378 B，7 个服务端文件 + browserData），列表 1 条，错误密码 400，删除 200。
- 单元测试 4/4：加密写入/列表/错误密码/恢复浏览器数据、短密码与非法 id、HTTP 认证。
- 浏览器 UI 3/3：状态、创建、列表与恢复/删除入口；密码不进入页面存储。

## 6. 迁移与限制

- DPAPI 密文与 Windows 用户绑定；换机必须重新配置模型 Key，不能直接复制 `.data/credentials.json`。
- 加密备份可跨机恢复普通数据；模型 Key 不在备份中。
- 忘记备份密码无法找回。
- 恢复不会恢复旧的服务端配对 Token，扩展会自动重新配对。
- 浏览器 `chrome.storage.local` 静态数据未整体加密；只做加密备份。
