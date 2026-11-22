# 刘看山 2.0 · Windows 安装说明（0.39.0）

本文档面向第一次使用本项目的 Windows 用户。正式版优先使用安装器，不需要手动安装 Node。

> 适用版本：**0.39.0**
> 安装器：`release/LiuKanshan-Setup-0.39.0-x64.exe`
> 扩展 ZIP：`release/LiuKanshan-Extension-0.39.0.zip`
> 校验：`release/SHA256SUMS.txt`；详细说明：`README_INSTALL.md`
> 开发者发布目录：`release/liu-kanshan-2.0-personal/`
> 发布 ZIP：`release/liu-kanshan-2.0-personal-release.zip`；SHA-256 见同目录 `release/SHA256.txt`（避免把哈希写进包内造成自引用）。
> 扩展目录：发布目录下的 `extension/`，这一层必须直接包含 `manifest.json`。

---

## 一、推荐：运行正式安装器

1. 双击 `LiuKanshan-Setup-0.39.0-x64.exe`。
2. 未签名版本可能触发 Windows 安全警告；先核对 `release/SHA256SUMS.txt`，确认来源后再运行。
3. 按向导安装（默认 `%LOCALAPPDATA%\Programs\LiuKanshan`，无需管理员权限）。
4. 从开始菜单启动“刘看山 AI 桌宠”；启动器会启动 Agent Core 并打开状态页。
5. 在扩展目录手动加载 `app\extension`（Chrome/Edge 开发者模式），详见 `README_INSTALL.md`。

安装器自带 Node.js 20.20.2 Runtime，无需用户单独安装 Node。升级直接运行新版安装器；卸载默认保留 `%LOCALAPPDATA%\LiuKanshan` 用户数据。

升级时启动器会检查数据版本，必要时先把用户数据备份到 `.data\migration-backups`，迁移失败会恢复并拒绝启动。升级前请停止 Agent Core；卸载默认保留用户数据。迁移与回滚说明见 `VERSIONING.md`、`DATA_MIGRATION.md`、`UPGRADE_GUIDE.md`、`ROLLBACK_GUIDE.md`。

---

## 二、开发者方式（可选）

以下方式适合源码调试；正式用户请使用安装器。

### 1. 准备

需要：

1. Windows 10/11。
2. Node.js **20 或更高版本**（推荐 20 LTS / 22 LTS；本机验证使用 Node 24.22.1）。
3. Microsoft Edge 或 Google Chrome。
4. 智谱 GLM API Key（必需）；知乎直答 access secret（可选，用于第二级降级）。

检查 Node：

```powershell
node -v
npm -v
```

如果提示“不是内部或外部命令”，先安装 Node.js：<https://nodejs.org/>，安装后重新打开终端。

---

### 2. 解压发布包

1. 找到 `liu-kanshan-2.0-personal-release.zip`。
2. 右键 →“全部解压缩”。
3. 解压到普通目录，例如：

```text
D:\LiuKanshan\liu-kanshan-2.0-personal\
```

解压后的结构：

```text
liu-kanshan-2.0-personal/
├── extension/          # 浏览器扩展，加载这一层
│   └── manifest.json
├── agent-core/         # 本机后端
│   ├── package.json
│   ├── .env.example
│   └── ...
├── docs/
│   ├── INSTALL.md
│   ├── TROUBLESHOOTING.md
│   ├── ARCHITECTURE.md
│   └── ...
├── README.md
└── ...
```

> 不要直接选择 ZIP 文件加载扩展。
> 不要在 `extension/` 外再套一层；浏览器选择的是“包含 manifest.json 的那一层”。

---

### 3. 配置 Agent Core

打开 PowerShell，进入后端目录：

```powershell
cd "D:\LiuKanshan\liu-kanshan-2.0-personal\agent-core"
```

复制环境变量模板：

```powershell
Copy-Item .env.example .env
```

用记事本打开 `agent-core\.env`：

```powershell
notepad .env
```

至少填写：

```dotenv
GLM_API_KEY=你的智谱密钥
```

可选：

```dotenv
# 知乎直答（第二级降级；不填也能运行）
ZHIHU_ACCESS_SECRET=你的知乎密钥

# 必须保持 3210；扩展只访问本机 3210，改端口后会连不上
PORT=3210
```

保存后关闭记事本。

> `.env` 是本机私密文件，已加入 `.gitignore`。不要把它发给别人，不要放进 ZIP，不要提交到 Git。

安装依赖：

```powershell
npm install
```

启动：

```powershell
npm start
```

看到监听提示后，保持这个 PowerShell 窗口不要关闭。

---

### 4. 检查后端

另开一个 PowerShell 窗口：

```powershell
Invoke-RestMethod http://127.0.0.1:3210/health
```

预期：

```text
ok
----
True
```

或浏览器打开 <http://127.0.0.1:3210/health>，看到：

```json
{"ok":true}
```

如果失败，见 [TROUBLESHOOTING.md](TROUBLESHOOTING.md)。

---

### 5. 加载扩展

### Edge

1. 地址栏输入 `edge://extensions/`。
2. 打开左侧“开发人员模式”。
3. 点击“加载解压缩的扩展”。
4. 选择：

```text
D:\LiuKanshan\liu-kanshan-2.0-personal\extension
```

5. 确认卡片名称为“刘看山 AI 桌宠”，版本为 **0.37.0**。
6. 打开或刷新 <https://www.zhihu.com/>。
7. 右下角出现桌宠。

### Chrome

1. 地址栏输入 `chrome://extensions/`。
2. 打开右上角“开发者模式”。
3. 点击“加载已解压的扩展程序”。
4. 选择同一个 `extension` 目录。
5. 刷新知乎页面。

> 本项目在 Edge 上完成自动化与人工验证；当前构建环境未安装 Chrome，因此 Chrome 为**未实际验证**（标准 MV3 流程相同）。

---

### 6. 第一次自检

1. 知乎页面右下角有桌宠（约 128×128）。
2. 点击桌宠，面板打开。
3. 在“对话”发送“你好”。
4. 回复下方来源应为：
   - `GLM 主模型`（正常）；
   - `知乎直答（备用）`（GLM 失败、知乎可用）；
   - `本地备用回复`（前两级失败）。
5. 打开“今日任务”，创建一条任务，刷新页面，任务仍在。
6. “动作”页可开关情绪联动/动画、勿扰与手动姿态。
7. 拖动桌宠，刷新页面后位置保留；“动作”页可恢复默认位置。
8. 如果知乎页面显示 40362 安全验证，桌宠仍会出现，但正文读取会失败；这是知乎页面限制，不是安装失败。

---

### 7. 数据与升级（重要）

扩展数据保存在浏览器的 `chrome.storage.local` 中，与扩展 ID 绑定。

- **不要**把新版本加载到一个新的文件夹后假设旧数据还在；新路径可能产生新扩展 ID。
- 升级前，先备份：
  1. 在扩展管理页打开开发者工具/Service Worker 控制台；
  2. 执行 `chrome.storage.local.get(null, console.log)` 并保存输出；
  3. 或使用浏览器的扩展数据目录备份工具。
- 最稳妥的个人升级方式：**保持原加载路径不变**，用新版本文件覆盖原目录内容，再在扩展管理页点击“重新加载”。
- 本项目不提供云同步；聊天、记忆、学习、任务都只在本机。

---

### 8. 关闭与重启

关闭 AI：

1. 在运行 `npm start` 的 PowerShell 窗口按 `Ctrl+C`。
2. 扩展仍可显示，任务/番茄钟/纸条/签到可用；AI 聊天/摘要/学习不可用。

重新启动：

```powershell
cd "D:\LiuKanshan\liu-kanshan-2.0-personal\agent-core"
npm start
```

扩展不需要重新加载；刷新知乎页面即可恢复连接。

---

### 9. 卸载

1. 在 `edge://extensions/` 或 `chrome://extensions/` 中移除扩展。
2. 删除发布目录。
3. 如需彻底删除数据，在移除扩展前清除扩展存储；移除扩展通常会一并清除该扩展的本地数据。

> 卸载前请确认不再需要聊天、记忆、学习记录。

更多问题见 [TROUBLESHOOTING.md](TROUBLESHOOTING.md)。


### 阶段三十七：首次配置

1. 启动 Agent Core，加载扩展并刷新知乎/普通网页。
2. 桌宠“探索”→“打开知识工作台”。
3. 首次打开会显示向导；可填写 GLM API Key（输入只发送到本机 Agent Core，验证成功才保存），也可跳过。
4. 知乎搜索来自本机 `zhihu-cli`，向导只展示状态，不要求知乎 Key。
5. 设置页可重新打开向导、验证/替换/删除 GLM Key；验证失败不会覆盖原 Key。
