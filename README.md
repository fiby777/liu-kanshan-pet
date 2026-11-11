# 刘看山 AI 桌宠

一个运行在 Chrome / Edge 浏览器知乎网页中的“刘看山”桌面宠物扩展初版。

## 项目目标

用原生 Web 技术做一个轻量的浏览器桌宠，初版包含：

- 知乎网页右下角显示刘看山
- 点击展开交互面板
- 本地预设对话
- 九种姿态切换与简单动画
- 今日任务、番茄钟
- 知识纸条、情绪签到
- 用户主动触发当前知乎页面文本读取，并做本地规则式摘要
- 刷新页面后保留必要数据

## 技术约束

- Chrome Extension Manifest V3
- 原生 HTML、CSS、JavaScript
- 不使用 React / Vue / Electron
- 不使用远程 CDN、远程 JavaScript
- 不引入不必要的 npm 依赖
- 不接入付费 API，不依赖云端服务器
- 使用 `chrome.storage.local` 保存数据
- 只在 `https://www.zhihu.com/*` 运行
- 不修改知乎原有核心功能
- 不在后台自动抓取知乎页面内容
- 不收集或上传用户浏览记录
- 读取页面文本必须由用户主动点击按钮触发

## 当前进度

**阶段 0「项目初始化与素材检查」已完成，等待确认后进入阶段 1。**

目前只有素材、目录骨架和文档；**还没有** `manifest.json` 和任何功能代码，因此扩展暂时不能加载运行。

| 内容 | 状态 |
| --- | --- |
| 九张角色图片 | ✅ 已就位（418 × 418 PNG，原始文件名未改） |
| 素材检查报告 | ✅ 见 `docs/ASSET_MAPPING.md` |
| README / 开发计划 / .gitignore | ✅ 已完成 |
| 目录骨架（css / js / popup） | ✅ 已建立（暂为空） |
| `manifest.json` | ❌ 计划在阶段 1 创建 |
| 桌宠显示与交互 | ❌ 尚未开发 |
| 存储、番茄钟、摘要等 | ❌ 尚未开发 |

## 目录结构

```
liu-kanshan-pet/
├─ manifest.json          # 阶段 1 创建（尚未创建）
├─ README.md
├─ .gitignore
├─ assets/
│  └─ character/          # 九张原始角色图片（不要修改或重命名）
├─ css/                   # 阶段 1 起放样式
├─ js/                    # 阶段 1 起放脚本
├─ popup/                 # 阶段 2 起视需要创建弹出页
└─ docs/
   ├─ ASSET_MAPPING.md    # 素材检查报告与九种状态映射
   └─ DEVELOPMENT_PLAN.md # 六阶段开发计划
```

> `css/`、`js/`、`popup/` 目前只有 `.gitkeep` 占位文件，没有功能代码。
> `manifest.json` 在阶段 1 才会创建，避免提前开发。

## 素材情况

九张图片均位于 `assets/character/`，均为：

- PNG 格式
- 418 × 418 像素
- RGB，8 bit/通道
- **没有 Alpha 透明通道**
- 背景近白色且完全不透明

完整文件名、逐张检查结果和状态映射见 [docs/ASSET_MAPPING.md](docs/ASSET_MAPPING.md)。

⚠️ 不要直接批量把所有白色像素设为透明：角色身体内部也是白色，会导致身体被挖空。

### 关于推荐目录中的英文文件名

推荐结构里写的是 `idle.png`、`thinking.png` 等英文名，但当前九张图片使用原始中文文件名。
为了遵守“不修改原始图片、不擅自重命名”的要求，**本阶段保留原文件名**，没有改成英文名。是否重命名需要你确认。

## Git 状态

- 本机已安装 Git：`git version 2.56.0.windows.4`
- 当前项目目录**还不是 Git 仓库**（没有 `.git`）
- 本阶段没有执行 `git init`，避免擅自改变项目状态

确认后可在项目根目录手动初始化：

```bash
cd "C:\Users\郑铄林\Desktop\liu-kanshan-pet"
git init
git add .
git commit -m "chore: 初始化刘看山桌宠项目与素材文档"
```

如果提交时提示缺少身份信息，再按 Git 提示设置一次：

```bash
git config user.name "你的名字"
git config user.email "你的邮箱"
```

## 文档入口

- [素材检查与状态映射](docs/ASSET_MAPPING.md)
- [六阶段开发计划](docs/DEVELOPMENT_PLAN.md)

## 如何查看素材

直接在文件资源管理器中打开 `assets/character/` 文件夹即可预览九张图片。
当前阶段不需要安装依赖，也不需要运行任何构建命令。
