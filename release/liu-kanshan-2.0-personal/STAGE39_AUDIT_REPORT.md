# 阶段三十九审计报告：Windows 安装、打包与正式发布

- 审计日期：2026-11-22
- 项目版本：0.38.2（阶段三十八补充开发完成）
- 审计范围：现有 MV3 扩展、Agent Core、用户数据、发布脚本与本机 Windows 打包环境
- 审计原则：先审计、后制定方案；不修改业务功能，不重写 Agent Runtime/DAG，不伪造安装测试

## 1. 当前项目结构

| 目录/文件 | 作用 | 发布相关结论 |
| --- | --- | --- |
| `manifest.json` | MV3 扩展清单 | 版本 0.38.2；权限为 storage/activeTab/scripting，host 仅 127.0.0.1:3210；content_scripts 只匹配知乎两域 |
| `background.js` | Service Worker、Agent Core 请求转发、配对 Token | 必须随扩展打包，不得含 Key |
| `js/`、`css/`、`assets/character/`、`shared/` | 桌宠前端、覆盖层、九姿态、意图目录 | 全部为程序资源，需完整复制 |
| `popup/` | 现有 popup 资源 | 需检查引用完整性后随扩展复制 |
| `agent-core/` | Node.js/Express/ESM 后端 | 需以生产依赖 + 独立 Node Runtime 安装 |
| `agent-core/node_modules/` | 当前开发依赖 | 不进源码包；构建时用 `npm ci --omit=dev` 重新生成 |
| `agent-core/.env` | 本机 GLM/知乎密钥 | **禁止进入安装包** |
| `agent-core/.data/` | 开发机用户数据（聊天、KB、学习、任务、凭据、Token） | **禁止进入安装包**；正式版放用户数据目录 |
| `release/liu-kanshan-2.0-personal/` | 现有 ZIP 发布目录 | 不含 node_modules/Node Runtime/安装器，不是 Windows 安装包 |
| `scripts/build-release.js` | 现发布构建 | 只生成扩展 + 后端源码 ZIP；需新增 Windows 安装构建 |
| `tests/` | 测试 | 不进入正式安装包 |

## 2. 当前运行方式

### 2.1 前端

- Chrome/Edge Manifest V3 扩展，content script 注入 `https://www.zhihu.com/*` 与 `https://zhuanlan.zhihu.com/*`，`run_at=document_idle`。
- 扩展不是独立桌面应用；浏览器未加载扩展时，桌宠不会出现。
- 当前没有商店发布配置，也没有扩展签名/企业策略；只能通过“开发者模式 → 加载已解压扩展”安装。
- `background.js` 通过 `http://127.0.0.1:3210` 访问 Agent Core；本地认证使用 `/security/pair` 配对 Token（`X-LKS-Token`）。
- 扩展的 `host_permissions` 只包含本地 Agent Core，未声明任意网页注入；本阶段不应扩大权限。

### 2.2 Agent Core

- Node.js >= 20，ES Module，Express 4，`server.js` 默认监听 `127.0.0.1:3210`。
- 当前启动方式：在 `agent-core/` 下执行 `npm start`，即 `node server.js`。
- 依赖只有 `dotenv`、`express`、`p-queue`；`package-lock.json` 可复现安装。
- `.env` 由 `agent-core/env.js` 使用 dotenv 从**当前工作目录**读取。
- 日志输出到 stdout/stderr；目前无内置文件日志、无服务/托盘进程。
- 端口 3210 固定；没有端口冲突自动切换。
- `/health` 用于健康检查；`/security/pair` 用于扩展首次配对。

### 2.3 数据路径

| 数据 | 默认位置 | 说明 |
| --- | --- | --- |
| 聊天上下文 | `.data/conversations/` | `CONTEXT_STORE_DIR`，相对 CWD |
| 统计 | `.data/stats.json` | `STATS_FILE`，相对 CWD |
| Agent 任务 | `.data/agent/tasks.json` | `process.cwd()` 下 |
| 知识库 | `.data/knowledge-base/` | `process.cwd()` 下 |
| 学习数据 | `.data/learning/` | `process.cwd()` 下 |
| 研究任务/正文 | `.data/research-tasks/`、`.data/research-content/` | `process.cwd()` 下 |
| 本地 Token/备份 | `.data/api-token`、`.data/backups/` | `process.cwd()` 下 |
| 模型普通配置 | `LKS_DATA_DIR/models.json`；未设时 `agent-core/.data/` | **注意：默认基于模块目录，不是 CWD** |
| 模型路由 | `LKS_DATA_DIR/model-routing.json` | 同上 |
| DPAPI 凭据 | `LKS_DATA_DIR/credentials.json` | 同上 |
| 兼容 `.env` | `<CWD>/.env` | 可选；正式版优先界面配置 |

结论：正式启动器必须同时：

1. 将 Agent Core 的工作目录设为用户数据目录，使 `.data/*` 落在用户目录；
2. 设置 `LKS_DATA_DIR=<用户数据目录>/.data`，使凭据/模型配置与业务数据同源。

否则会出现“程序目录不可写”或“凭据写到安装目录、升级丢失”的问题。

## 3. 现有发布包和构建

- `scripts/build-release.js` 生成：
  - `dist/extension/`
  - `release/liu-kanshan-2.0-personal/`
  - `release/liu-kanshan-2.0-personal-release.zip`
- 构建已排除 `.env`、`.data`、`node_modules`、`tests`、日志，并扫描禁止项。
- 现有 ZIP 需要用户自行安装 Node、运行 `npm start`、手动加载扩展，**不满足普通 Windows 用户双击使用**。
- 当前 `release/` 是 0.38.2 源码/扩展发布，不包含本阶段后续 UI/报告修复，不能作为最终安装包输入。

## 4. 本机打包环境

| 项 | 状态 |
| --- | --- |
| Windows | Windows 11（当前会话） |
| PowerShell | 5.1.26100 |
| Node | v24.22.1（开发/构建机） |
| Inno Setup | 6.7.3 已通过 winget 安装，`ISCC.exe` 位于 `C:\Program Files (x86)\Inno Setup 6\ISCC.exe` |
| NSIS / 7-Zip | 未安装 |
| Electron | 不存在，也不应引入 |
| 代码签名证书 | 未提供；不能声称已签名 |

## 5. 生产环境主要风险

1. **扩展安装无法静默完成**：Chrome/Edge 安全机制要求用户主动“加载已解压扩展”或通过商店安装；安装器只能复制文件、打开说明。不得使用企业策略/注册表绕过。
2. **Node 依赖**：普通用户未必有 Node 20；必须随包携带 Node Runtime 或明确检测/引导。采用随包 Node 是最稳方案。
3. **数据路径**：多处 `process.cwd()` 与 `LKS_DATA_DIR` 并存；启动器若不统一，会出现数据分裂/凭据写安装目录。
4. **端口冲突**：3210 可能被旧进程/其他服务占用；必须检测并给出明确错误，不能重复启动。
5. **进程误杀**：不能按镜像名杀所有 node.exe；必须按本应用路径/PID/命令行识别。
6. **升级保护**：程序目录可整体替换，用户数据目录必须独立且不被覆盖。
7. **中文/空格/非 C 盘路径**：安装器、PowerShell 脚本、Node 参数必须正确引用路径；不能依赖开发机相对路径。
8. **密钥/隐私**：`.env`、`.data/credentials.json`、`api-token`、聊天/KB/学习数据绝对不能进入安装包或日志。
9. **桌宠首屏依赖知乎页面**：扩展目前只在知乎域名注入。普通用户安装后需访问知乎才能看到桌宠；这一点必须在安装说明和首次启动页明确，不属于安装器可自动解决的范围。
10. **浏览器版本差异**：Chrome/Edge 对 MV3、`chrome://extensions` 行为不同；只能提供手动步骤，不能保证自动打开系统页面。
11. **无代码签名**：Windows SmartScreen 可能提示“未知发布者”；未签名状态必须如实说明。
12. **本地数据备份**：现有加密备份可复用，但安装器不自动迁移开发数据；首次安装默认空数据，避免把开发测试数据带给用户。

## 6. 可复用模块

- `scripts/build-release.js` 的扩展/后端过滤、禁止项扫描、ZIP/SHA 生成。
- 现有 `.data` 备份管理器（阶段二十九）。
- 现有 `/health`、`/security/pair`、`/workspace/status`。
- 现有 Node 生产依赖与 `package-lock.json`。
- 现有 Agent Core 运行参数（127.0.0.1、3210、CORS、Token）。

## 7. 需要新增/修改的文件

新增（本阶段）：

- `packaging/` 生产构建目录。
- `packaging/build-windows.ps1`：构建 staging、Node Runtime、生产依赖、安装器。
- `packaging/installer.iss`：Inno Setup 安装器脚本。
- `packaging/app/scripts/launcher.ps1`、`stop.ps1`、`diagnostics.ps1`、`open-extension.ps1`。
- `packaging/app/welcome.html`、`README_INSTALL.md`、`LICENSES/`。
- `STAGE39_AUDIT_REPORT.md`、`STAGE39_IMPLEMENTATION_PLAN.md`、`STAGE39_TEST_REPORT.md`、`RELEASE_NOTES.md`、`README_INSTALL.md`（根目录发布说明）。

修改：

- `manifest.json`、`agent-core/package.json`、`agent-core/package-lock.json`：版本升 0.39.0。
- `tests/browser/stage18.js`：版本断言。
- README/AI_ARCHITECTURE/docs：安装/升级/卸载说明。
- 构建脚本：生成扩展 ZIP、安装器、校验文件，不修改业务逻辑。

不修改：

- Agent Runtime、DAG、模型链、工具白名单、数据库结构、前端业务功能。

## 8. 审计结论

- 当前项目具备打包为 Windows 安装程序的条件，但不能直接把现有 ZIP 改名为 `.exe`。
- 最合适方案：**Inno Setup 安装器 + 随包 Node.js 20 Runtime + 现有 MV3 扩展 + PowerShell 启动/停止/诊断脚本**。
- 必须把用户数据迁移到 `%LOCALAPPDATA%\LiuKanshan`，程序安装到 `%LOCALAPPDATA%\Programs\LiuKanshan`，并在启动器中统一 `CWD` 与 `LKS_DATA_DIR`。
- 扩展首次加载仍需用户手动完成，安装器只能在说明和启动页中引导。
- 真实安装/升级/卸载测试必须在打包后执行；未执行前不得声称可发布。
