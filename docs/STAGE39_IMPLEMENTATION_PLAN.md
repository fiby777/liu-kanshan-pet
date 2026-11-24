# 阶段三十九实施计划：Windows 安装、打包与正式发布

- 目标版本：0.39.0
- 方案：Inno Setup 6 + 随包 Node.js 20 + 现有 MV3 扩展 + PowerShell 启动器
- 原则：不引入 Electron，不重写 Runtime/DAG，不修改业务逻辑，不把 Key/用户数据打进安装包

## 1. 打包工具选型

| 方案 | 结论 | 原因 |
| --- | --- | --- |
| Inno Setup 6.7.3 | **采用** | 已安装；支持 per-user 无管理员安装、中文/空格路径、快捷方式、升级覆盖程序目录、卸载保留用户数据 |
| NSIS | 不采用 | 本机未安装；现有发布流程无需脚本编译；Inno 已满足 |
| electron-builder | 不采用 | 项目不是 Electron；引入会重写/包裹现有 MV3 架构，体积与维护成本不合理 |
| IExpress | 备选 | 系统自带但 UI/升级/卸载能力弱；仅在 Inno 不可用时使用 |

## 2. 生产目录

```text
%LOCALAPPDATA%\Programs\LiuKanshan\     ← 程序文件
├── app\
│   ├── agent-core\                      ← 后端（含生产 node_modules）
│   ├── extension\                       ← 可直接“加载已解压扩展”
│   ├── runtime\node.exe                 ← Node 20 Runtime
│   └── welcome.html                     ← 首次启动/状态页模板
├── scripts\
│   ├── launcher.ps1
│   ├── stop.ps1
│   ├── diagnostics.ps1
│   └── open-extension.ps1
├── LICENSES\
├── README_INSTALL.md
└── unins000.exe

%LOCALAPPDATA%\LiuKanshan\              ← 用户数据（安装器/升级不覆盖）
├── .data\                              ← 聊天、KB、学习、研究、Agent、Token、凭据
├── logs\                               ← launcher/agent-core 日志
├── welcome-status.html                 ← 每次启动生成的本地状态页
└── README_DATA.txt
```

## 3. 安装器行为

- `PrivilegesRequired=lowest`，安装到 `{localappdata}\Programs\LiuKanshan`，不需要管理员。
- `AppId` 固定，升级时覆盖程序目录，不触碰 `%LOCALAPPDATA%\LiuKanshan`。
- 创建开始菜单/桌面快捷方式：
  - 刘看山 AI 桌宠（启动后端 + 打开状态页）
  - 停止刘看山
  - 浏览器扩展与安装说明
  - 诊断刘看山
- 安装结束可勾选“启动刘看山”；静默安装不自动启动。
- 卸载仅删除程序目录；用户数据默认保留；说明文档告知手动删除路径。
- 不包含 `.env`、`.data`、`node_modules` 开发目录、测试、日志、备份、API Key。

## 4. Node Runtime

- 随包携带 Node v20.20.2 `node.exe` 与 LICENSE。
- 启动器优先 `app\runtime\node.exe`；缺失时检测系统 `node`，要求 >=20。
- 不依赖用户已安装 Node/npm；不要求安装 VS Code/Git。
- 生产依赖通过 `npm ci --omit=dev` 安装到 `app/agent-core/node_modules`，随安装包分发。
- 安装包预计 35–50 MB（LZMA2 压缩后）；实测记录。

## 5. 启动器

`launcher.ps1`：

1. 解析 `AppRoot`（脚本上一级），设置 `DataRoot`：
   - 默认 `%LOCALAPPDATA%\LiuKanshan`
   - 测试可用 `LKS_HOME` 覆盖
2. 创建 `.data`、`logs`。
3. 若 `/health` 已正常：不重复启动，直接打开状态页。
4. 检测 3210 被其他进程占用：报错并打开诊断说明，不杀进程。
5. 解析 Node：随包 `node.exe` → 系统 node；校验版本。
6. 启动：
   - `WorkingDirectory = DataRoot`
   - `LKS_DATA_DIR = DataRoot\.data`
   - `PORT=3210`
   - 隐藏窗口，stdout/stderr 写日志，PID 写 `DataRoot\agent-core.pid`。
7. 等待 `/health` 最多 30s；成功生成 `welcome-status.html` 并打开；失败显示日志尾部。
8. 状态页展示真实检测结果、数据目录、扩展目录、浏览器安装步骤、知乎入口、诊断按钮。

`stop.ps1`：

- 读取 PID；校验进程可执行文件为本应用 Node 且命令行含本应用 `server.js`；
- 正常停止；不按镜像名杀其他 Node；
- 清理 PID；若未运行则提示已停止。

`diagnostics.ps1`：

- 收集 Windows/版本/Node/端口/health/扩展文件数/数据目录可写/模型配置存在性；
- 不读取 Key/聊天/KB 正文；
- 输出 `diagnostics.txt` 并打开。

`open-extension.ps1`：

- 打开 `app\extension` 文件夹；
- 尝试打开 Chrome 扩展页或 Edge 扩展页；失败则显示手动步骤。

## 6. 首次启动向导

状态页作为首次启动向导：

1. 环境检测（Windows/Node/端口/数据目录）
2. Agent Core 真实状态
3. 浏览器扩展目录与手动加载步骤（Chrome/Edge）
4. 模型配置入口（打开工作台/模型中心说明）
5. 打开知乎验证桌宠
6. 诊断/日志入口

不伪造扩展已安装、不伪造模型可用。

## 7. 扩展发布

- 安装器复制完整 `app/extension`；提供 `LiuKanshan-Extension-0.39.0.zip` 独立包。
- 首次使用步骤写入 `README_INSTALL.md` 和状态页：
  Chrome：`chrome://extensions` → 开发者模式 → 加载已解压 → 选择 `app\extension`
  Edge：`edge://extensions` → 开发人员模式 → 加载解压缩的扩展 → 选择 `app\extension`
- 不静默安装、不修改浏览器策略、不注册表注入。
- 升级后提示用户到扩展页点“重新加载”。

## 8. Key 与模型配置保护

- `.env` 不打包；安装器不写 Key。
- 首次模型配置通过现有模型中心/工作台完成；GLM Key 经本地后端 DPAPI 保存到 `%LOCALAPPDATA%\LiuKanshan\.data\credentials.json`。
- 升级只替换程序目录，保留 `.data`；卸载默认保留。
- 不复制开发机 `.env`、`.data`、日志、备份。
- 构建脚本执行禁止项扫描：`.env`、`credentials.json`、`api-token`、`*.lksbak`、`.data`、`node_modules` 开发目录。
- 代码签名：无证书，安装包未签名；文档明确 SmartScreen 可能提示未知发布者。

## 9. 版本与发布

- 0.39.0，manifest/package/lock 一致；扩展、后端、安装器同版本。
- 产物：
  - `release/LiuKanshan-Setup-0.39.0-x64.exe`
  - `release/LiuKanshan-Extension-0.39.0.zip`
  - `release/SHA256SUMS.txt`
  - `RELEASE_NOTES.md`
  - `README_INSTALL.md`
- 保留现有 ZIP 发布作为源码/便携参考，不作为正式安装包。

## 10. 测试计划

1. 构建测试：Node/生产依赖/文件完整性/禁止项/版本一致。
2. 静默安装到临时目录：文件、快捷方式、卸载器存在。
3. 启动/停止：真实 `node.exe`、`/health`、PID、重复启动、端口冲突。
4. 数据目录：`LKS_HOME` 隔离测试；cwd 与 `LKS_DATA_DIR` 一致；不写安装目录。
5. 浏览器扩展：文件完整性、manifest、content scripts；手动加载步骤人工验证；自动安装 NOT TESTED/BLOCKED。
6. 核心回归：stage18 6/6、后端全量、stage37/stage38 关键项。
7. 升级：安装 0.38.2 测试包 → 安装 0.39.0 → 数据/配置保留。
8. 卸载：静默卸载 → 程序目录删除、用户数据保留；不误删其他 Node。
9. 异常：无 Node/端口占用/数据目录不可写/Agent Core 启动失败。
10. 性能：安装包、安装后目录、启动/停止耗时、空闲内存；实测记录。

## 11. 明确限制

- 扩展不能由安装器静默安装；必须用户手动加载一次。
- 未签名安装包会触发 SmartScreen。
- 不做自动更新服务；升级通过重新运行新安装包。
- 不迁移开发机 `.data`；首次安装为空数据，避免隐私/测试数据泄露。
- 桌宠仍只在知乎域注入，安装后需打开知乎验证。
- 真实安装测试只能在当前 Windows 11 环境执行；Windows 10/其他机器标 NOT TESTED。
