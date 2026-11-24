# 版本管理

刘看山使用单一版本源 `version.json`，并由构建脚本校验扩展、Agent Core、安装包和数据结构版本。

```json
{
  "softwareVersion": "0.39.0",
  "agentCoreVersion": "0.39.0",
  "extensionVersion": "0.39.0",
  "installerVersion": "0.39.0",
  "dataSchemaVersion": 1
}
```

## 版本含义

| 字段 | 含义 | 来源 |
| --- | --- | --- |
| softwareVersion | 对外软件版本 | `version.json` |
| agentCoreVersion | 本地 Agent Core 版本 | `agent-core/package.json`，需与 version.json 一致 |
| extensionVersion | 浏览器扩展版本 | `manifest.json`，需与 version.json 一致 |
| installerVersion | Windows 安装器版本 | Inno Setup，构建时读取 version.json |
| dataSchemaVersion | 用户数据结构版本 | `agent-core/migrations/registry.js` |

- 软件版本变化不等于数据结构变化；只有 `dataSchemaVersion` 提升才执行数据迁移。
- 构建时任何一处版本不一致都会失败，避免出现安装包 0.39.0、扩展 0.38.2 之类的不一致产物。
- 扩展运行时也可以通过 `chrome.runtime.getManifest().version` 识别自身版本。

## 校验

```powershell
node agent-core/scripts/check-version.js
node scripts/build-release.js
powershell -ExecutionPolicy Bypass -File packaging/build-windows.ps1
```

构建脚本会校验：

1. `version.json` 五个字段完整且合法。
2. `agent-core/package.json`、`package-lock.json` 的版本与 `agentCoreVersion` 一致。
3. `manifest.json` 的版本与 `extensionVersion` 一致。
4. 安装器版本与 `installerVersion` 一致。
5. `dataSchemaVersion` 与迁移注册表一致。

## 运行时接口

Agent Core 提供只读接口：

```text
GET http://127.0.0.1:3210/version
```

返回软件/后端/扩展/安装器版本，以及当前数据结构版本和待迁移列表。该接口不返回密钥、路径细节或用户数据。

## 当前限制

- 未实现云端版本服务、自动下载、后台静默安装、强制更新和账号授权。
- 无代码签名证书；Windows 可能显示未知发布者/安全警告。
- 浏览器扩展需在扩展管理页手动加载/重新加载，浏览器不允许安装器静默安装扩展。
