# 阶段四十七：打包与安装验证报告

## 一、版本

| 组件 | 版本 |
| --- | --- |
| `version.json`（softwareVersion / agentCoreVersion / extensionVersion / installerVersion） | 0.42.0 / 0.42.0 / 0.42.0 / 0.42.0 |
| `manifest.json` | 0.42.0（Manifest V3） |
| `agent-core/package.json` / `package-lock.json` | 0.42.0 |
| `packaging/installer.iss` | `#define AppVersion "0.42.0"` |
| `/version`（安装后真实核心） | 四字段 0.42.0，`dataSchemaVersion 1`，`pendingMigrations []` |

旧版本全部保留：0.39.0、0.40.0、0.41.0–0.41.4 的安装包/扩展包未覆盖。

## 二、产物

| 产物 | 大小 | SHA-256 |
| --- | --- | --- |
| `release/LiuKanshan-Setup-0.42.0-x64.exe` | 23,198,213 B | `5520b16d9a9b34ea82870da9ed8761ae9177089022e8752b30b8510625467cdd` |
| `release/LiuKanshan-Extension-0.42.0.zip` | 2,353,022 B | `634caf679ae7641978f4a1f59c99cf32db58a9ddddb62ea4310d95048e222443` |
| `release/LiuKanshan-Source-0.42.0.zip` | 24,998,458 B | `7b6d9b128a387803254046b5b052c5f0c85aae07805c19cf8fb356185ce7c895` |

`release/0.42.0/` 存放三份副本，`release/SHA256SUMS.txt` 与 `release/0.42.0/SHA256SUMS.txt` 各 3 行且一致。

构建命令：
```
rm -rf packaging/build/{staging,installer,extension}
powershell.exe -NoProfile -ExecutionPolicy Bypass -File packaging/build-windows.ps1 -Version 0.42.0
node scripts/build-source-package.js --version 0.42.0
```
日志：`tests/packaging-0.42.0.log`、`tests/packaging-source-0.42.0.log`。

## 三、排除项检查

- 扩展包 60 个文件，无 `.env`、`.data`、`node_modules`、`credentials.json`、`api-token`、日志。
- 源码包 1291 个文件，forbidden 扫描 0 命中。
- 安装包只包含 `app/`（agent-core、runtime、shared、docs 摘要）与扩展构建产物，不含用户数据。

## 四、安装验证（独立目录）

| 项目 | 结果 |
| --- | --- |
| 干净安装 | exit=0，安装到 `C:\Windows\Temp\lks-install-0420` |
| 文件一致性 | staging 925 / 安装 927（多 `unins000.exe`/`.dat`），`mismatch=0`、`missing=0` |
| `version.json` | 四字段 0.42.0 |
| 内置运行时 | `app/runtime/node.exe` v20.20.2，`/health` ok、`/version` 0.42.0 |
| 数据目录 | 指向独立目录，`writable:true`，`modelConfig.configured:false`（未复用用户 Key） |

升级（0.41.4 → 0.42.0，同一目录、独立数据目录预置 2 个标记文件）：exit=0，版本变为 0.42.0，标记文件内容未变。

卸载：`unins000.exe /VERYSILENT` exit=0，程序文件被清除（残留 1 个空目录 `app\`，Inno 清理边界），**数据目录保留**。

## 五、扩展验证（发布包 + 真实 Edge）

| 测试 | 结果 |
| --- | --- |
| `stage46-installed-extension.js`（解压发布包加载） | **5/5 PASS**：注入桌宠、稳定 ID、9 个标签、真实 GLM 对话、无控制台错误 |
| `stage46p2-report-jump.js`（真实 55 份报告 + 发布包扩展） | **10/10 PASS**：报告正文贴顶、列表高亮一致、无控制台错误 |

## 六、未测 / 限制

- Chrome：未安装 → **NOT TESTED**（未用 Edge 结果替代）。
- 安装包在评委机器上的首次运行（缺少 VC 运行库等）：**NOT TESTED**。
- 代码签名：未签名，安装会提示未知发布者。
- 自动更新通道：不存在（解压扩展手动重载、安装包手动覆盖安装）。