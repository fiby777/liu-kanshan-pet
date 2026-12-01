# 阶段四十五 P1：正式打包准备复验

- 日期：2026-12-01
- 范围：只复核打包配置与命令是否具备“正式构建”条件；**未构建、未覆盖**任何 0.40.0 交付物。
- 结论：**READY WITH ONE NOTE**（版本号可由命令行显式传入；直接调用 ISCC 不传参会回落到 0.39.0 默认值）。

## 1. 版本来源链

| 位置 | 当前值 | 说明 |
| --- | --- | --- |
| `manifest.json` | 0.40.0 | 扩展版本，构建脚本的第一版本源 |
| `agent-core/package.json` | 0.40.0 | 后端版本，构建时校验必须与 manifest 一致 |
| `version.json` | 0.40.0（4 个字段） | `softwareVersion/agentCoreVersion/extensionVersion/installerVersion`，构建时逐项校验 |
| `packaging/installer.iss` | `#define AppVersion "0.39.0"` | **只是 `#ifndef` 默认值**；`build-windows.ps1` 会传 `/DAppVersion=<manifest.version>` |
| `packaging/build-windows.ps1` | `$version = manifest.version` | `& $Iscc "/DAppVersion=$version" ...`（第 159 行） |

结论：正式构建走 `build-windows.ps1` 时版本正确；只有“手工直接调用 ISCC 且不传 `/DAppVersion`”才会得到 0.39.0。建议阶段四十六把默认值同步为当前版本，避免误导。

## 2. 构建命令（阶段四十六可直接使用，本次未执行）

```powershell
cd C:\\Users\\郑铄林\\Desktop\\liu-kanshan-pet
powershell -NoProfile -ExecutionPolicy Bypass -File .\packaging\build-windows.ps1 -Version 0.41.0
```

- `-Version` 可选；不传时脚本读 `manifest.json`。
- 产物：`release/LiuKanshan-Setup-<version>-x64.exe`、`release/LiuKanshan-Extension-<version>.zip`、`release/liu-kanshan-2.0-personal-release.zip`。
- 脚本内置校验（第 55–70 行）：manifest / backend / version.json 四处版本不一致直接失败；staging 不允许出现 `.env`、`.data`、`credentials.json`、`api-token`、`node_modules`。
- 安装器参数：`DefaultDirName={localappdata}\Programs\LiuKanshan`、`PrivilegesRequired=lowest`（按用户安装，无需管理员）。

## 3. 0.40.0 交付物（未改动，仅记录）

| 文件 | 大小 | SHA-256 |
| --- | --- | --- |
| `release/LiuKanshan-Setup-0.40.0-x64.exe` | 23,024,875 | `e8e3469d…`（完整值见 `release/SHA256.txt`） |
| `release/LiuKanshan-Extension-0.40.0.zip` | 2,322,644 | `c5935183…` |
| `release/liu-kanshan-2.0-personal-release.zip` | 3,474,011 | `d7ca26d3a524db095f1eee2b1d4f175eb74d5e599924c47736c52970bd615442` |

本轮未运行 `build-windows.ps1`，未覆盖上述文件。

## 4. 安装 / 升级 / 卸载测试方案（未执行）

1. 在独立 Windows 用户或虚拟机安装 0.40.0，确认数据目录 `%LOCALAPPDATA%\LiuKanshan` 创建、服务可启动、扩展可加载；
2. 用新版本覆盖安装，确认用户数据（记忆、任务、知识库、聊天记录）保留、版本号更新；
3. 卸载，确认程序移除、用户数据按安装器策略保留或提示；
4. 每次安装后检查 `api-token` 的 ACL（当前用户 + SYSTEM + Administrators，无继承）；
5. 记录安装目录 ACL 与卸载残留。

限制：本轮按用户要求**不生成新安装包**，上述 1–5 均为 NOT TESTED。

## 5. 结论
- 打包配置：**READY**（版本可显式传入、校验完整、禁止文件清单存在）。
- 唯一注意项：`installer.iss` 默认值仍为 0.39.0，正式构建必须走脚本传参，或阶段四十六同步默认值。
- 真实安装/升级/卸载：**NOT TESTED**（按要求不构建）。
