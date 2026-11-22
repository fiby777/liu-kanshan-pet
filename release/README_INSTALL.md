# 刘看山 AI 桌宠 - Windows 安装与使用

版本：0.39.0

本项目由三部分组成：

1. **桌面浏览器扩展（MV3）**：桌宠界面与页面阅读能力。
2. **Agent Core**：本机 `http://127.0.0.1:3210` AI 服务，负责模型调用、知乎/知识库/学习/研究等。
3. **Windows 启动器**：启动/停止 Agent Core，检查环境，生成真实状态页。

安装包不会自动改写浏览器设置，也不会静默安装扩展。

## 1. 安装

1. 双击 `LiuKanshan-Setup-0.39.0-x64.exe`。
2. 按向导完成安装。默认安装到：
   `%LOCALAPPDATA%\Programs\LiuKanshan`
3. 安装完成后可勾选“立即启动刘看山”。也可以从开始菜单打开“刘看山 AI 桌宠”。

安装不需要管理员权限。支持包含中文、空格的安装路径。

## 2. 第一次启动

启动器会：

- 检查随包 Node.js Runtime；
- 检查 3210 端口；
- 启动 Agent Core；
- 生成并打开本地状态页；
- 显示真实健康检查结果。

Agent Core 数据保存在：

`%LOCALAPPDATA%\LiuKanshan`

其中 `.data` 包含模型配置、凭据、聊天、知识库、学习与研究数据。程序升级不会覆盖这个目录。

## 3. 加载浏览器扩展（必须手动一次）

Chrome：

1. 地址栏打开 `chrome://extensions`
2. 打开右上角“开发者模式”
3. 点击“加载已解压的扩展”
4. 选择：
   `%LOCALAPPDATA%\Programs\LiuKanshan\app\extension`

Edge：

1. 地址栏打开 `edge://extensions`
2. 打开“开发人员模式”
3. 点击“加载解压缩的扩展”
4. 选择同一目录。

安装器也提供开始菜单“浏览器扩展与安装说明”，会打开扩展目录和浏览器扩展页。

加载后打开知乎（`https://www.zhihu.com`）验证桌宠。当前扩展只在知乎域名注入，不会出现在任意网页。

## 4. 连接与模型配置

- 首次打开知乎时，桌宠会尝试连接 `http://127.0.0.1:3210`。
- 若需要配对，按扩展提示完成本地配对。
- 打开知识工作台，在“设置”中配置 GLM Key 或其他模型；Key 只发送到本机 Agent Core，使用 Windows DPAPI 保存。
- 安装包不包含 `.env`、模型 Key、聊天或知识库数据。
- 未配置模型时，Agent Core 会使用本地降级回复；不会伪造模型调用成功。

## 5. 启动、停止、诊断

开始菜单：

- **刘看山 AI 桌宠**：启动（若已运行则不重复启动）并打开状态页。
- **停止刘看山**：停止本应用 Agent Core；不会杀其他 Node 进程。
- **诊断刘看山**：生成 `%LOCALAPPDATA%\LiuKanshan\diagnostics.txt`，不含 Key、聊天或知识库正文。
- **浏览器扩展与安装说明**：打开扩展目录和浏览器扩展页。

日志目录：

`%LOCALAPPDATA%\LiuKanshan\logs`

## 6. 升级与数据迁移

直接运行新版本安装包，安装到同一目录即可。安装器只替换程序目录，保留：

`%LOCALAPPDATA%\LiuKanshan\.data`

升级时启动器会先执行数据迁移脚本：

1. 读取 `.data\data-schema.json`；
2. 只有数据结构版本变化时才迁移；
3. 迁移前自动备份到 `.data\migration-backups\<id>\`；
4. 迁移失败则不启动，原数据保留，错误写入 `logs\migration.log`；
5. 迁移成功后再启动 Agent Core。

可手动查看版本和迁移状态：

```powershell
Invoke-RestMethod http://127.0.0.1:3210/version
node "%LOCALAPPDATA%\Programs\LiuKanshanppgent-core\scripts\migrate-data.js" --status
```

数据回滚、程序回滚的区别和命令见项目文档 `ROLLBACK_GUIDE.md`、`UPGRADE_GUIDE.md`。迁移备份不包含 `credentials.json` 与 `api-token`，API Key 不会被备份覆盖。

升级后请在浏览器扩展页点击“重新加载”，让新版前端生效。

升级前请先停止 Agent Core。启动器会在启动时检查数据版本；如需要，会在 `.data\migration-backups` 自动备份后迁移，迁移失败会恢复备份并拒绝启动。升级后仍应重新加载浏览器扩展。

可用命令行查看或回滚迁移（路径以实际安装目录为准）：

```powershell
& "$env:LOCALAPPDATA\Programs\LiuKanshanppuntime
ode.exe" `
  "$env:LOCALAPPDATA\Programs\LiuKanshanppgent-core\scripts\migrate-data.js" --status
& "...\migrate-data.js" --rollback <backupId>
```

详细说明见安装目录下的 `VERSIONING.md`、`DATA_MIGRATION.md`、`UPGRADE_GUIDE.md`、`ROLLBACK_GUIDE.md`。

## 7. 卸载

Windows 设置 → 应用 → 刘看山 AI 桌宠 → 卸载。

默认**保留**用户数据目录 `%LOCALAPPDATA%\LiuKanshan`。如需彻底删除，请手动删除该目录。卸载会先尝试停止本应用 Agent Core，不会按进程名杀其他 Node。

## 8. 已验证与已知限制

已验证（Windows 11）：

- 静默安装、中文安装路径、含空格安装路径；
- 启动器启动 Agent Core、重复启动不产生第二个进程、停止；
- 升级安装保留 `%LOCALAPPDATA%\\LiuKanshan` 用户数据；
- 卸载删除程序、默认保留用户数据；
- 开始菜单/桌面快捷方式指向启动、停止、诊断、扩展说明和卸载；
- 发布扩展 `stage18` 6/6（加载、聊天、任务、页面读取、拖动）。

已知限制：

- 安装包未做代码签名，直接从资源管理器双击可能触发 Windows 安全警告/“未知发布者”；请先用 `release/SHA256SUMS.txt` 校验，再选择运行。
- 浏览器扩展必须手动加载；安装器不能静默安装扩展，也不能绕过浏览器安全策略。
- 桌宠只在知乎域名注入；普通网页不会出现。
- 无自动更新服务；升级需重新运行新安装包。
- 当前安装测试仅在 Windows 11 执行；Windows 10、Chrome 未验证。
- 不需要管理员权限；支持中文/空格路径；其他盘符组合未全部测试。

## 9. 文件位置

| 内容 | 路径 |
| --- | --- |
| 程序 | `%LOCALAPPDATA%\Programs\LiuKanshan` |
| Agent Core | `...\app\agent-core` |
| 浏览器扩展 | `...\app\extension` |
| Node Runtime | `...\app\runtime\node.exe` |
| 用户数据 | `%LOCALAPPDATA%\LiuKanshan\.data` |
| 日志 | `%LOCALAPPDATA%\LiuKanshan\logs` |
| 状态页 | `%LOCALAPPDATA%\LiuKanshan\welcome-status.html` |
