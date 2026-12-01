# 阶段四十五：打包与发布体系准备度报告（STAGE45_PACKAGING_READINESS_REPORT）

> 本报告只做只读审计，不重新生成、不覆盖任何正式安装包或扩展包。阶段四十五禁止重建 0.40 发布物。

## 1. 当前正式产物（0.40）

| 产物 | 路径 | 大小 | SHA-256 |
| --- | --- | --- | --- |
| Windows 安装程序 | `release/LiuKanshan-Setup-0.40.0-x64.exe` | 23,024,875 B | `e8e3469d7e1d075eae11a148c4a8379a5637b10f73c6fabbb33187d2aa8313f5` |
| Chrome 扩展 ZIP | `release/LiuKanshan-Extension-0.40.0.zip` | 2,322,644 B | `c5935183245b1319dc5d086e925a4a78ddb6257f3886b5e547b9ca1cbec0f9fc` |
| 个人版开发包 | `release/liu-kanshan-2.0-personal-release.zip` | 3,474,011 B | `d7ca26d3a524db095f1eee2b1d4f175eb74d5e599924c47736c52970bd615442` |

旧版本（0.39.0 安装包 / 扩展）保留在 `release/`，未删除、未修改。

## 2. 构建链路

| 环节 | 实现 | 复用性 |
| --- | --- | --- |
| 扩展构建 | `scripts/build-release.js`（打包 MV3 源文件、生成 ZIP、计算哈希） | 可直接复用；需更新版本号与文档清单 |
| Windows 安装程序 | `packaging/installer.iss`（Inno Setup）+ `packaging/build-windows.ps1` | 复用；`AppVersion` 默认仍为 0.39.0，需在阶段四十六显式传参或升级默认值 |
| 便携运行目录 | `release/liu-kanshan-2.0-personal/`（含内置 Node） | 复用 |
| 校验清单 | `release/SHA256SUMS.txt`、`release/SHA256.txt` | 复用；重建后必须重新生成 |
| 安装/卸载测试 | `packaging/run-installer-test.ps1`、`run-uninstall-test.ps1`、`final-install-smoke.ps1` | 复用；阶段四十五未执行真实安装/卸载（避免改动本机正式安装） |

## 3. 安装器关键配置（实测读取）

- `DefaultDirName={localappdata}\Programs\LiuKanshan`：按用户安装，无需管理员（`PrivilegesRequired=lowest`）。
- `UninstallDisplayIcon={app}\app\runtime\node.exe`：内置 Node 运行时。
- `OutputBaseFilename=LiuKanshan-Setup-{AppVersion}-x64`。
- `AppVersion` 默认值 `0.39.0`（阶段四十六必须显式覆盖为 0.41.x/正式版本号）。

## 4. 用户数据位置

- 安装版通过 `%LOCALAPPDATA%\LiuKanshan` 与安装目录下的数据目录保存；Agent Core 统一使用 `resolveDataDir()`（默认 `agent-core/.data`，可用 `LKS_DATA_DIR` 覆盖）。
- 阶段四十五修复了 KB / 研究 / 学习 / Agent 任务仍写 `process.cwd()` 的缺陷，安装版或隔离实例设置 `LKS_DATA_DIR` 后所有业务数据统一落到该目录（见 `test-data-dir.js`）。
- 升级保留：版本迁移器 + `.bak` 备份；真实升级测试在阶段三十九完成。阶段四十五未重复执行真实升级（避免覆盖本机安装）。

## 5. 阶段四十六需要完成

1. 显式指定新版本号（manifest、`agent-core/package.json`、`version.json`、`installer.iss`）。
2. 重新生成扩展 ZIP、安装包与校验清单；构建后跑 `stage18`。
3. 在独立目录做“旧版→新版”升级与卸载测试，确认数据保留、回滚可用。
4. 确认安装包不包含 `.env`、`.data`、`node_modules`、`tests`。
5. 更新 `README_INSTALL.md` 与安装截图。

## 6. 结论

**PARTIAL**：构建体系可复用、0.40 正式产物完整且未被改动；但版本号默认值仍是 0.39.0，且本阶段未做真实安装/卸载与升级复测。阶段四十六可直接增量构建，无需重写打包脚本。