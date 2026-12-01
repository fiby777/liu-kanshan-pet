# 阶段四十五：Chrome / Edge 与 Windows 环境兼容性报告

测试日期：2026-12-01
结论：**Edge PASS；Chrome NOT TESTED（本机未安装）**

## 1. 实测环境

| 项 | 值 |
| --- | --- |
| Windows | 10.0.26200.9974 |
| Node.js | v24.22.1 |
| Edge | 158.0.4370.45（headless + 扩展加载） |
| Chrome | **未安装** → NOT TESTED |
| 扩展 | Manifest V3，0.40.0，32 个 content scripts |
| Agent Core | 0.40.0，127.0.0.1:3210 |

## 2. Edge 结果（真实浏览器 + 扩展）

| 项 | 状态 | 证据 |
| --- | --- | --- |
| 扩展正常加载 | PASS | 全部浏览器测试在 Edge 运行 |
| 桌宠显示/点击 | PASS | `stage44` 11/11、`stage45-demo` 6/6 |
| 消息通信（background ↔ content） | PASS | `functional` 28/28 |
| Agent Core 通信 | PASS | Mock（`stage37/38`）；真实 `stage37-real` 1/1（前序） |
| Service Worker 基本工作 | PASS | 请求经 background 转发成功 |
| 页面刷新恢复 | PASS | `edge-cases` 7/7、`stage38-lifecycle` 真实刷新 |
| 扩展重新加载 | PASS | `edge-cases` 7/7 |
| 360×640 / 640×400 视口 | PASS | `edge-cases` 7/7、`stage45-demo` 360 宽 |
| 重复注入/快速连点 | PASS | `edge-cases` 7/7 |

## 3. Chrome

`C:/Program Files/Google/Chrome` 与用户目录均不存在，`chrome.exe` 无法启动 → 全部 Chrome 项 **NOT TESTED**，不写“兼容”。

## 4. Windows 路径

| 场景 | 状态 | 说明 |
| --- | --- | --- |
| 中文用户名路径 | PASS | 项目位于 `C:/Users/郑铄林/Desktop/liu-kanshan-pet`，全流程可运行 |
| 路径含空格 | PASS | `test-data-dir` 使用 `.../隔离 数据/data` 启动成功并读写 |
| 非系统盘 | NOT TESTED | 未搬迁项目 |
| 权限受限目录 | NOT TESTED | 未构造 ACL 拒绝场景 |
| 项目路径变化 | NOT TESTED | 未移动后重启验证 |
| Agent Core 启动目录变化 | PASS | 隔离实例从临时 cwd 启动，数据仍落 `LKS_DATA_DIR` |
| 中文/空格 + 安装目录 | PASS（历史） | Inno Setup 默认 `%LOCALAPPDATA%\Programs\LiuKanshan`，阶段三十九真实升级 PASS（本阶段未复测安装） |

## 5. Service Worker 与多用户

- SW 被浏览器暂停后唤醒：PARTIAL（靠 `chrome.storage` 恢复状态；未主动 kill SW 专项）。
- 多用户（不同浏览器 profile / 隔离实例）：数据目录隔离 PASS（3 实例），Key/聊天/记忆/KB/Agent 不串线；真实双 profile 未测。

## 6. 结论

Edge 与 Windows 中文路径达标；Chrome 与权限受限目录必须保留 NOT TESTED，阶段四十六在装有 Chrome 的机器上补齐。
