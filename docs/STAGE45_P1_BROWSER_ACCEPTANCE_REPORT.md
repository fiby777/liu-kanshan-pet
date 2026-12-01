# 阶段四十五 P1：真实浏览器首启、Service Worker 恢复与 Chrome 兼容性

- 日期：2026-12-01
- 环境：Windows 10.0.26200.9974 / Edge 158.0.4370.45（headless=new，真实扩展加载）/ Node v24.22.1
- 结论：首启与 SW 恢复 **PASS**；Chrome **BLOCKED（未安装）**。

## 1. 真实首启全链路（PASS）

为避免“读已有配置”造成假通过，测试用独立数据目录 + 干净 cwd 启动 Agent Core（cwd 不在 `agent-core`，dotenv 不加载 `.env`），确认 `/health` 的 `modelConfig.apiKeyConfigured=false` 后才开始。

脚本：
- `agent-core/scripts/stage45p1-firstrun-run.mjs`：准备干净实例（`.data-p1b`）、启动服务、执行浏览器验收、结束后关闭服务。
- `tests/browser/stage45p1-real-firstrun.js`：真实 Edge + 真实扩展 + 真实 GLM Key（运行时从 `agent-core/.env` 读取，**不写入报告/截图/日志**）。

结果（`tests/browser/results-stage45p1-firstrun.json`，`mock:false`）：

| 步骤 | 结果 | 依据 |
| --- | --- | --- |
| 干净配置下打开桌宠进入首次配置引导 | PASS | 引导层可见；不含知乎直答字段 |
| 输入真实 GLM Key 后连接并保存 | PASS | `POST /models/glm-key` 200，`/health` `connectionTest.status=CONNECTED`，引导层关闭 |
| 真实 GLM 普通聊天 | PASS | 回复 18 字，来源标签 **GLM 主模型** |
| Service Worker 重启后恢复 | PASS | `chrome.runtime.reload()` + 页面刷新后重新打开：无首启引导、无配置提示栏、聊天记录 3→3 条 |
| 页面无脚本异常 | PASS | `exceptions=[]` |

合计 **5/5 PASS**，全程真实网络、真实模型、真实扩展，无 Mock 数据。

截图：
- `tests/browser/shots/45p1-firstrun-unconfigured-real.png`（未配置引导，Key 输入为空）
- `tests/browser/shots/45p1-firstrun-configured-real.png`（保存后，输入框已隐藏）
- `tests/browser/shots/45p1-firstrun-after-restart-real.png`（SW 重启后恢复）

## 2. 知乎直答配置原则（PASS）

- 首启只要求 GLM：引导层没有知乎直答字段（测试断言）。
- 知乎直答是可选辅助：未配置时普通聊天仍走 GLM（本机 `.env` 保留原有知乎配置，但首启不读取、不要求）。
- 模型中心仍保留知乎直答配置入口；`.env` 中 `ZHIHU_*` 未被修改（数据完整性报告核对哈希）。
- 未发现重复/冲突的知乎配置来源（`config.js` 只从环境变量读取一次）。

## 3. Service Worker 恢复（PASS，含边界）

- 已测：`chrome.runtime.reload()` 触发扩展重载（SW 重新创建）→ 配置、聊天记录、首启状态均恢复，未回到引导。
- 已测（前序）：Edge 测试中“扩展重新加载后页面仍可恢复桌宠”（`edge-cases` 7/7）。
- 未测：浏览器/操作系统主动回收 SW（非扩展重载）后的唤醒时序 → **PARTIAL**；产品侧不依赖 SW 内存状态（配置在 `chrome.storage`、后端在 3210）。

## 4. Chrome 兼容性（BLOCKED）

- 检查：`C:\Program Files\Google\Chrome`、`C:\Program Files (x86)\Google\Chrome`、`%LOCALAPPDATA%\Google\Chrome` 均不存在；Edge 已安装。
- 未安装 Chrome（不修改系统安全策略、不引入外部下载）。
- 复核方式（在装有 Chrome 的机器上）：
  1. `chrome://extensions` → 打开开发者模式 → 加载 `release/LiuKanshan-Extension-0.40.0.zip` 解压目录或仓库根目录；
  2. 打开任意 `https://www.zhihu.com/...` 页面，点击桌宠，检查首启引导；
  3. 输入 GLM Key → 连接测试 → 保存 → 发一条聊天，检查来源标签为“GLM 主模型”；
  4. 刷新页面、`chrome://serviceworker-internals` 停用 SW 后再唤醒，确认配置与聊天记录仍在；
  5. 打开知识工作台，创建一次研究并查看来源/引用。

## 5. 结论
- 首启 + 真实 GLM + SW 恢复：**PASS**（Edge）。
- Chrome：**BLOCKED**（环境未安装），未伪造通过。
