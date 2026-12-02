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

## 6. 0.41.1 复验（2026-12-02，含性能修复与报告行内删除）

| 步骤 | 结果 |
| --- | --- |
| 干净安装 0.41.1（改名规避安装器检测） | `Installation process succeeded.`，exit=0 |
| 安装目录内容比对 | staging 919 文件 vs 安装 921 文件，`mismatch=0 / missing=0` |
| `version.json` | 四字段均 0.41.1，`dataSchemaVersion=1` |
| 内置 Node 20.20.2 启动 | `/health` ok（`dataDir.writable=true`）；`/version` 0.41.1、`pendingMigrations=[]` |
| 0.41.0 → 0.41.1 升级（同一目录） | exit=0；`version.json=0.41.1`；6 个隔离数据标记文件内容全部完好 |
| 升级后程序文件 | 与 0.41.1 staging 逐文件 SHA-256 比对 `mismatch=0` |
| 卸载 0.41.1 | 程序文件全部移除（剩余 0 个文件）；真实数据目录 7 个文件未变化 |
| 卸载残留 | 留下 1 个空目录 `app\`，属 Inno Setup 对运行时创建目录的清理边界（不残留文件） |
| 0.41.1 扩展（发布 ZIP） | 60 文件、manifest 0.41.1、MV3、33 content script；Edge 加载 PASS；真实核心聊天 PASS（5/5） |

补充说明：解压目录的扩展 ID 由路径决定（本次 `opgdblnejonmkkghgpcdfjiebpnjgphh`），
正式分发路径固定后 ID 稳定；更换解压目录会被本机服务视为新的扩展来源，需要重新配对一次。

### 0.41.1 最终重建（README 同步后）

第一轮 0.41.1 构建早于 README 的 0.41.1 段落更新，扩展包内 README 仍写着 0.41.0。为保证产物自洽，
删除 staging 后重新构建并重跑验证：

| 检查 | 结果 |
| --- | --- |
| 安装包 | 23,194,807 B，SHA-256 `317b0d63…` |
| 扩展包 | 2,350,356 B，SHA-256 `832b323f…`（解包后 60 文件，README 含 6 处 0.41.1） |
| 源码包 | 23,247,865 B，SHA-256 `862e7f28…`（1256 条目） |
| 干净安装 | `Installation process succeeded.`，921 文件，`version.json` 四字段 0.41.1 |
| 发布扩展 + 真实核心聊天 | PASS（`stage46-installed-extension` 5/5） |

> 注意：每次更换扩展解压目录都会得到新的扩展 ID（本次 `lmojcbmonhnfpbmpkmikmbnhakahkija`），
> 本机服务会把它当成新的扩展来源，需要重新配对一次。正式分发时路径固定，ID 稳定。

---

## 0.41.2 安装复验（2026-12-02）

| 项 | 结果 |
| --- | --- |
| 干净安装（隔离目录 `C:\Windows\Temp\lks-install-0412\app`） | exit=0，`version.json` 四字段 0.41.2 |
| 文件一致性 | staging 919 文件 vs 安装 921（多 `unins000.exe/.dat`），逐文件 SHA-256 `mismatch=0` |
| 内置运行时 | `runtime\node.exe` v20.20.2 启动 `agent-core/server.js`，`/health` ok，`dataDir.writable=true` |
| `/version` | 四字段 0.41.2，`dataSchemaVersion=1`，`pendingMigrations=[]` |
| 升级 0.41.1 → 0.41.2（同一目录） | exit=0，`Installation process succeeded.`，数据 6/6 标记文件完好 |
| 卸载 | exit=0，程序目录被删除，数据目录保留 |
| 扩展包 | 解压 60 文件，真实 Edge 加载，`stage46-installed-extension.js` **5/5 PASS**（含真实 GLM 对话、无控制台错误） |

安装包与 0.41.1 行为一致：静默安装前需把 exe 改名复制（Windows 安装器检测会拦 Setup 名称），
本次同样用 `C:\Windows\Temp\lkstest0412.exe` 完成安装。

---

## 0.41.3 安装复验（2026-12-02）

| 项 | 结果 |
| --- | --- |
| 干净安装（隔离目录） | exit=0，`Installation process succeeded.`，`version.json` 四字段 0.41.3 |
| 文件一致性 | staging 919 vs 安装 921（多 `unins000.exe/.dat`），逐文件 SHA-256 **mismatch=0** |
| 内置运行时 | `runtime\node.exe` v20.20.2，`/version` 0.41.3，`pendingMigrations=[]`，`/health` ok |
| 升级 0.41.2 → 0.41.3（同目录） | exit=0，6 个数据标记文件 **6/6 完好** |
| 卸载 | exit=0，程序目录删除、数据保留 |
| 扩展包 | 60 文件，真实 Edge 加载，`stage46-installed-extension.js` **5/5 PASS**（真实 GLM 对话、无控制台错误） |

---

## 0.41.4 安装复验（2026-12-02）

| 项 | 结果 |
| --- | --- |
| 干净安装（`C:\Windows\Temp\lks-install-0414`） | exit=0，`version.json` 四字段 0.41.4 |
| 文件一致性 | staging 919 / 安装 921（多 `unins000.exe/.dat`），逐文件 SHA-256 **mismatch=0、missing=0** |
| 内置运行时 | `app/runtime/node.exe` v20.20.2，`/version` 0.41.4、`pendingMigrations=[]`、`currentDataSchemaVersion=1` |
| 升级 0.41.3 → 0.41.4（同目录） | exit=0，`version.json` 变 0.41.4，7 个数据标记文件 **7/7 完好** |
| 卸载 | exit=0，程序目录清空，隔离数据保留 |
| 扩展包 | 60 文件，真实 Edge 加载，`stage46-installed-extension.js` **5/5 PASS**、`stage46p2-report-jump.js` **11/11 PASS** |
