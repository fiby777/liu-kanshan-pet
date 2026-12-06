# 刘看山 AI 桌宠 · 运行指南（评委版）

> 本指南按 **0.42.0 安装包**的实际行为编写。所有命令与路径都来自真实安装目录与脚本。

## 0. 一分钟了解要做什么

1. 安装 `LiuKanshan-Setup-0.42.0-x64.exe`（自带 Node.js 运行时，不需要你预装 Node）。
2. 从开始菜单运行 **Start LiuKanshan**，它会启动本机后端（`http://127.0.0.1:3210`）。
3. 在 Chrome 或 Edge 中加载扩展包（`LiuKanshan-Extension-0.42.0.zip` 解压后的目录）。
4. 打开知乎任意页面，右下角出现刘看山，点击它，第一次会让你填 **GLM-4-Flash 的 API Key**。
5. 填完即可聊天；想做研究与检索，就点面板里的“知识探索/研究”。

## 1. 环境要求

| 项 | 要求 | 说明 |
| --- | --- | --- |
| 操作系统 | Windows 10 / 11 x64 | 安装包为 x64；本项目只在 Windows 10.0.26200 上实测 |
| 浏览器 | Edge 或 Chrome（Chromium 内核，支持 MV3） | **Edge 已实测**；测试机未安装 Chrome，Chrome 未实测 |
| Node.js | **不需要** | 安装包内置 Node.js 20.20.2；仅源码方式运行才需要 Node 20+ |
| 网络 | 需要 | 模型调用与搜索都走公网 |
| 模型 Key | **需要**：智谱 GLM-4-Flash | 首次启动引导里填写；不填无法聊天 |
| 知乎账号 | 不需要 | 知乎直答是**可选**辅助能力；知乎 CLI 搜索能力需认证，未认证时相关工具会明确失败 |
| 端口 | 本机 `3210` 必须空闲 | 被占用时启动器会提示端口冲突 |

> 需要准备：一个智谱开放平台 API Key（`https://open.bigmodel.cn`）。刘看山不会替你创建账号，也不会内置任何 Key。

## 2. 安装（二选一）

### 方式 A：安装包（推荐给评委）

1. 双击 `LiuKanshan-Setup-0.42.0-x64.exe`。
2. 若 SmartScreen 提示“未知发布者”，选择“更多信息 → 仍要运行”（**安装包未做代码签名**，这是已知限制）。
3. 按向导完成安装（默认当前用户安装，无需管理员权限）。
4. 开始菜单会出现程序组：`Start LiuKanshan`、`Stop LiuKanshan`、`Browser Extension and Install Notes`、`Diagnostics`、`Read Me`、`Uninstall LiuKanshan`。

安装位置（默认）：

- 程序：`%LOCALAPPDATA%\Programs\LiuKanshan`
- 扩展文件：`%LOCALAPPDATA%\Programs\LiuKanshan\app\extension`
- 用户数据：`%LOCALAPPDATA%\LiuKanshan\.data`
- 日志：`%LOCALAPPDATA%\LiuKanshan\logs`

> 安装、升级、卸载都不会删除 `%LOCALAPPDATA%\LiuKanshan\.data`，这是有意的数据保护。

### 方式 B：源码运行（开发者）

```bash
cd agent-core
npm ci
npm start          # 监听 127.0.0.1:3210
```

扩展直接加载仓库根目录（`manifest.json` 在根目录）。

## 3. 启动后端

- 开始菜单 → **Start LiuKanshan**（后台启动，不弹黑框）。
- 等待 3–5 秒，访问 `http://127.0.0.1:3210/health`，应返回 `{"ok":true}`。
- 停止：开始菜单 → **Stop LiuKanshan**。
- 排查：开始菜单 → **Diagnostics**，会在 `%LOCALAPPDATA%\LiuKanshan\logs` 生成诊断报告。

## 4. 加载浏览器扩展

1. 开始菜单 → **Browser Extension and Install Notes**（会打开扩展文件夹和浏览器扩展页）。
2. 或用安装包内的 zip：解压 `LiuKanshan-Extension-0.42.0.zip` 到任意固定目录。
3. 打开 `edge://extensions` 或 `chrome://extensions`。
4. 打开右上角“开发人员模式”。
5. 点“加载解压缩的扩展”，选择第 1/2 步的扩展目录（含 `manifest.json` 的那一层）。
6. 打开任意知乎页面（如 `https://www.zhihu.com/`），右下角出现刘看山；点击它打开面板。

> 如果页面右下角没有出现：确认扩展已启用、页面是 `zhihu.com` 域、后端 `/health` 正常，然后刷新页面。

## 5. 首次配置（重要）

点击刘看山后，第一次会弹出配置引导（工作台设置里也能再次进入模型中心）：

| 配置项 | 是否必须 | 说明 |
| --- | --- | --- |
| **GLM-4-Flash** | **必须** | 主模型。粘贴智谱 API Key → 保存 → 会自动做一次真实连接测试，成功显示“已连接” |
| 知乎直答 | 可选 | 独立辅助服务，模型中心里单独配置/测试/停用；不配置不影响普通聊天 |
| 其它模型（DeepSeek / 通义 / OpenAI 兼容） | 可选 | 模型中心里自行添加，Key 保存在本机 DPAPI 凭证库 |

- Key 只保存在本机（`%LOCALAPPDATA%\LiuKanshan\.data`），不会上传，也不会回显到前端。
- 知乎 CLI 能力（知乎搜索）需要单独认证；未认证时搜索工具会返回明确错误，不会伪造结果。

### 想用“干净状态”演示

安装版的数据目录固定为 `%LOCALAPPDATA%\LiuKanshan`。如果这台机器之前用过刘看山（旧研究报告、旧 Key 会保留），可以：

```powershell
$env:LKS_HOME = "C:\LiuKanshan-Demo"
# 再用开始菜单 Start LiuKanshan 启动
```

启动器会把程序数据写到 `C:\LiuKanshan-Demo\.data`，实现演示隔离（不删除原数据）。

## 6. 四个可以直接试的输入

在面板聊天框输入（真实可用）：

1. 普通聊天：`请介绍一下你自己。`
2. 知乎检索 + 整理：`帮我搜索知乎上关于 AI Agent 的相关讨论，并整理核心观点。`
3. 长文理解：打开一篇知乎专栏/回答 → 点探索 → 点知识理解 或 点更多 → “页面辅助 / 阅读” → `请分析这篇文章的核心观点、重要概念和结论。`
4. 多来源研究：点击探索 → 打开工作台 → 工作台输入 `围绕 AI Agent 的发展现状进行一次多来源研究，列出主要观点和来源` → 点“开始研究”。

研究任务会在工作台显示实时进度（阶段、步骤、百分比）；完成后报告会自动展开；可随时“暂停/继续/取消”。

## 7. 常见问题

**Q1：Agent Core 起不来 / 面板一直“未连接”**
- 查端口：`Get-NetTCPConnection -LocalPort 3210`；被别的程序占用就先关掉它。
- 运行开始菜单的 **Diagnostics**，把生成的报告发给我们。
- 手动验证：`curl http://127.0.0.1:3210/health`。

**Q2：提示 API Key 未配置**
- 打开面板 → 设置/模型中心 → 智谱 GLM → 填入 Key → 保存（会自动测试）。

**Q3：模型连接失败**
- 检查 Key 是否有效、账户是否有额度、网络是否能访问 `open.bigmodel.cn`。
- 模型中心里点“测试连接”会显示真实错误码与原因。

**Q4：知乎 CLI 未认证**
- 知乎搜索类工具会失败并给出提示；不影响聊天、研究中的其它来源（Web 检索仍可用）。
- 需要真实知乎结果时，请在知乎 CLI 侧完成登录授权。

**Q5：浏览器扩展加载失败**
- 确认选择的是**含 `manifest.json` 的目录**，不是它的上一级。
- 确认浏览器已开启“开发人员模式”。
- 重新加载扩展后刷新知乎页面。

**Q6：研究任务失败 / 没有生成报告**
- 工作台会显示失败原因与 `partial` 标记；常见原因是模型超时或来源不足。
- 失败任务不会伪造“已完成”，可以重试或缩小问题范围。

**Q7：数据存在哪里？会传到哪里？**
- 全部在本机：`%LOCALAPPDATA%\LiuKanshan\.data`（或 `LKS_HOME` 指定目录）。
- 只有模型请求与搜索请求会发往对应服务商；没有自建云端账号体系。

**Q8：安装包提示未知发布者**
- 未做代码签名，属于已知限制；可校验 `release/SHA256SUMS.txt` 中的 SHA-256。

## 8. 卸载

开始菜单 → **Uninstall LiuKanshan**。默认只删程序，保留 `%LOCALAPPDATA%\LiuKanshan\.data`；如需彻底清除，手动删除该目录。

## 9. 校验产物

```powershell
Get-FileHash .\LiuKanshan-Setup-0.42.0-x64.exe -Algorithm SHA256
Get-FileHash .\LiuKanshan-Extension-0.42.0.zip -Algorithm SHA256
```

期望值与 `release/SHA256SUMS.txt` 一致：

- Setup：`5520b16d9a9b34ea82870da9ed8761ae9177089022e8752b30b8510625467cdd`
- Extension：`634caf679ae7641978f4a1f59c99cf32db58a9ddddb62ea4310d95048e222443`