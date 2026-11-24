# 刘看山 AI 桌宠 0.39.0 发布说明

发布日期：2026-11-22

## 交付物

| 文件 | 说明 |
| --- | --- |
| `release/LiuKanshan-Setup-0.39.0-x64.exe` | Windows x64 安装器（Inno Setup 6，按用户安装） |
| `release/LiuKanshan-Extension-0.39.0.zip` | Chrome / Edge Manifest V3 扩展 |
| `release/liu-kanshan-2.0-personal-release.zip` | 开发者解压版（扩展 + Agent Core 源码依赖，不含 Node Runtime） |
| `release/SHA256SUMS.txt` | 三个交付文件的 SHA-256 |
| `README_INSTALL.md` | 安装、扩展加载、升级、卸载、诊断说明 |
| `STAGE39_TEST_REPORT.md` | 阶段三十九测试结果与限制 |

## 0.39.0 内容

- Windows 正式安装器：按用户安装，无需管理员权限；自带 Node.js 20.20.2 Runtime。
- 启动器：检查 3210/health，已在运行则不重复启动；程序与用户数据分离。
- 停止：按 PID 和命令行校验，仅停止本应用 Agent Core，不按进程名杀死其他 Node。
- 诊断：系统、Node、端口、health、扩展、数据可写、模型配置和日志；不输出 Key/聊天/KB 正文。
- 扩展入口：安装器复制扩展并打开目录/浏览器扩展页，不静默安装、不绕过浏览器安全机制。
- 升级：替换程序目录，保留 `%LOCALAPPDATA%\LiuKanshan` 用户数据。
- 卸载：删除程序与快捷方式，默认保留用户数据。

## 安装

1. 校验 `release/SHA256SUMS.txt`。
2. 双击 `LiuKanshan-Setup-0.39.0-x64.exe`。
3. 未签名版本可能触发 Windows 安全警告；确认来源后选择运行。
4. 从开始菜单启动“刘看山 AI 桌宠”。
5. 在 Chrome/Edge 扩展页手动加载 `%LOCALAPPDATA%\Programs\LiuKanshan\app\extension`。

## 已知限制

- 无代码签名，SmartScreen/安全警告可能提示未知发布者。
- 浏览器扩展必须手动加载；无商店发布。
- 桌宠只在知乎域名注入。
- 当前实测为 Windows 11；Windows 10、Chrome 未验证。
- 无自动更新服务，升级需运行新安装包。
- 无内置模型 Key；需在应用/模型中心配置。
