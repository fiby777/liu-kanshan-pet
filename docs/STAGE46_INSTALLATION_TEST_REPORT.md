# 阶段四十六：安装 / 升级 / 卸载测试报告

环境：Windows 10.0.26200.9974（`EnableLUA=1`，UAC 开启）；测试时间 2026-12-02 00:05–00:45。

## 0. 关键环境发现（影响所有自动化安装测试）

在非交互会话（本工具链）里直接用 `release\LiuKanshan-Setup-0.41.0-x64.exe` 静默安装，**稳定失败**：

- `Start-Process ... /VERYSILENT` → `exit=1`，无日志、目标目录不创建；
- PowerShell 报 `This command cannot be run due to the error: The operation was canceled by the user.`
- 0.40.0 安装包同样复现 → 与版本无关。

原因：Windows **安装器检测（installer detection）** 识别文件名含 `Setup`/`Install` 的可执行文件并尝试提权，非交互会话无法弹 UAC，被系统取消（`ERROR_CANCELLED`）。

处理：把安装包复制并**改名为不含敏感词的路径**（`C:\Windows\Temp\lkstest.exe`）后，静默安装 100% 成功。这是测试方法修正，不是产品缺陷；真实用户双击安装不受影响。

## 1. 干净安装

| 检查 | 结果 |
| --- | --- |
| 退出码 | 0 |
| 安装目录 | `%LOCALAPPDATA%\Programs\LiuKanshan`（中文用户名，正常） |
| 安装文件数 | 919 |
| 与构建 staging 逐文件 SHA-256 比对 | mismatch 0 / missing 0 |
| `version.json` | `softwareVersion/agentCoreVersion/extensionVersion/installerVersion = 0.41.0`，`dataSchemaVersion=1` |
| `app/agent-core/package.json` | 4173 B，`JSON.parse` 通过（首次脏构建曾损坏为 4099 B 乱码，已修复并复验） |
| 内置 Node | `app/runtime/node.exe` = v20.20.2 |
| 敏感文件 | 无 `.env`、`credentials.json`、`api-token`、`.data` |
| 后端可启动 | `LKS_DATA_DIR=<临时> PORT=3212` → `/health` ok；`/version` 四字段 0.41.0 |
| 卸载信息 | 注册表 `HKCU\...\Uninstall\{GUID}_is1`，显示 0.41.0 |

## 2. 升级（0.40.0 → 0.41.0）

| 步骤 | 结果 |
| --- | --- |
| 先安装 0.40.0 到 `C:\Windows\Temp\lks-upgrade\app` | exit=0 |
| 写入 6 个隔离数据标记文件（模型配置、知识库状态、研究任务、Agent 任务、会话、知乎配置） | 6 个 |
| 再用 0.41.0 安装到同一目录 | exit=0 |
| `version.json` | 0.41.0 |
| 数据标记文件 | 6/6 内容完好（逐文件比对） |
| 安装日志 | `Deleting uninstall key left over from previous non administrative install.` → `Installation process succeeded.` → `Need to restart Windows? No` |

## 3. 卸载

| 检查 | 结果 |
| --- | --- |
| `unins000.exe /VERYSILENT` | exit=0 |
| 程序目录 | 已删除（`appRemoved=True`） |
| 隔离数据目录 | 文件保留 6 个 |
| 真实数据目录 `%LOCALAPPDATA%\LiuKanshan` | 7 个文件未变化（基线 `tests/stage46-data-baseline.json`） |
| 注册表卸载项 | 已移除 |

## 4. 扩展（发布包形态）

- 解压 `release/LiuKanshan-Extension-0.41.0.zip` → 60 文件、manifest 0.41.0、MV3、33 个 content script。
- Edge `--load-extension=<解压目录>`：桌宠注入 PASS、面板 9 个 tab PASS、真实 Agent Core 真实聊天 PASS、无控制台错误（`stage46-installed-extension` 5/5）。
- Chrome：本机未安装 → **BLOCKED**，复测步骤见 `STAGE45_P1_BROWSER_ACCEPTANCE_REPORT.md`。

## 5. 未测项

| 项 | 状态 | 原因 |
| --- | --- | --- |
| 评委/他人机器安装 | NOT TESTED | 只有本机 |
| 从 0.39 直接升到 0.41 | NOT TESTED | 0.39 安装包存在但未逐版本验证 |
| 静默安装到含空格的英文路径 | NOT TESTED | 默认路径已含中文（更难），未单独构造 |
| 代码签名与 SmartScreen | NOT TESTED | 未签名 |
| 多用户共享机器 | NOT TESTED | 单用户安装设计 |
