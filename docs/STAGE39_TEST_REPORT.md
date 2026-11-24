# 阶段三十九测试报告：Windows 安装版

日期：2026-11-22
版本：0.39.0
测试环境：Windows 11，PowerShell 5.1，Inno Setup 6.7.3

## 结论

**PARTIAL PASS。** 安装、启动、重复启动、停止、升级保留数据、卸载保留数据、中文路径、含空格路径、扩展文件一致性和扩展手动加载说明均已实际验证。未签名安装器会触发 Windows 安全警告；Chrome、Windows 10 和代码签名未测试。

## 构建与测试

| 项目 | 结果 | 说明 |
| --- | --- | --- |
| 生产依赖 | PASS | `npm ci --omit=dev` 成功，express 4.22.3、send 0.19.2；72 packages |
| 安装器构建 | PASS | Inno Setup 编译成功；产物 `release/LiuKanshan-Setup-0.39.0-x64.exe` |
| 扩展 ZIP | PASS | 与安装器中的扩展树一致，59 文件 |
| 静默安装 | PASS | `C:\LKSTest\App`，退出码 0；程序/扩展/Node/脚本齐全 |
| fresh install 隔离 | PASS | 程序目录无 `.data`、`.env`、日志 |
| 启动器 | PASS | `/health` ok；重复启动 PID 不变；`stop.ps1` 按 PID 停止 |
| 数据目录 | PASS | 写入 `%LOCALAPPDATA%\LiuKanshan`，未写入程序目录 |
| 扩展入口 | PASS | 安装后 `open-extension.ps1` 找到 `app\extension`，打开扩展页 |
| 中文路径 | PASS | `C:\测试` 最终 ec055 安装、启动、停止、卸载 |
| 含空格路径 | PASS | `C:\LKS Test\App` 安装、启动、停止、卸载（最终 ec055 复测） |
| 升级 | PASS | 最终构建 67d（旧）→ ec055（最终）覆盖安装；数据探针、模型配置、KB、迁移全部保留 |
| 数据迁移 CLI | PASS | schema 0→1、二次零改动、backupId 回滚、再 apply |
| 启动器自动迁移 | PASS | 最终安装包无手工复制 version.json；launcher 自动迁移并启动 /version |
| 迁移失败保护 | PASS（单测） | `test-migrations` 6/6；真实安装器 UI 注入未测 |
| 升级中断 | NOT TESTED | 未模拟断电/杀死安装器 |
| 卸载 | PASS | 程序目录与快捷方式删除，用户数据保留 |
| stage18 | PASS | 6/6，发布扩展加载、聊天、任务、页面读取、拖动 |
| 恶意/异常输入 | NOT TESTED | 端口被占、程序目录不可写、系统 Node 缺失未逐一实机注入 |
| 代码签名 | BLOCKED | 无证书，未签名；安全警告未绕过 |
| Windows 10 | NOT TESTED | 仅 Windows 11 |
| Chrome | NOT TESTED | 扩展按 Edge/Chromium MV3 设计，仅 Edge 实测 |

## 发布校验

最终交付文件（`release/SHA256SUMS.txt`）：

| 文件 | 大小 | SHA-256 |
| --- | ---: | --- |
| `LiuKanshan-Setup-0.39.0-x64.exe` | 23,014,546 B | `ec055a862bd9ff4612e728122e893aeed283d901f62c6a43dea6c39fcf7f2faf` |
| `LiuKanshan-Extension-0.39.0.zip` | 2,320,972 B | `525163c63766575c93eedbdc928fdca4cbaa7f806c98feffb21f769469dc4cb3` |
| `liu-kanshan-2.0-personal-release.zip` | 3,435,176 B | `c040d80d6bc14178afb74b49cd0d879baa5010f0ff8e72b680e39b1b6c6ec7a6` |

- 安装器最终版重新安装/停止/卸载复验 PASS。
- `stage18` 最终开发者发布包 **6/6 PASS**。

## 已知限制

1. 无代码签名；从资源管理器双击可能显示安全警告。校验 SHA256 后再运行。
2. 扩展必须手动加载，安装器不能静默安装。
3. 桌宠只在知乎域名注入。
4. 无自动更新；升级需运行新安装包。
5. 未验证 Windows 10、Chrome、其他盘符组合。
6. 安装器自带 Node 20.20.2；系统 Node 仅作为备用/开发用途。
