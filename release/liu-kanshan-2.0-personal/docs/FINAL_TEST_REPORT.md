> 阶段二十一（0.21.0）验收见根目录 `STAGE21_TEST_REPORT.md`；本文保留阶段十八发布验收记录。

# 刘看山 2.0 · 阶段十八最终测试报告

> 历史说明：本文件记录阶段十八 **0.18.0** 的验收结论。当前版本为 **0.21.0**；阶段十九视觉生命感见 [STAGE19_TEST_REPORT.md](../STAGE19_TEST_REPORT.md)，阶段二十 UI 与交互验收见 [STAGE20_TEST_REPORT.md](../STAGE20_TEST_REPORT.md)，阶段二十一 Agent 验收见 [STAGE21_TEST_REPORT.md](../STAGE21_TEST_REPORT.md)。

> 版本：**0.18.0**  
> 基线提交：`4887232`（阶段十七交付）  
> 执行日期：2026-11-15  
> 执行环境：Windows / Microsoft Edge（headless CDP）/ Node v24.22.1 / npm 11.19.1 / Agent Core `127.0.0.1:3210`  
> 结论：**PASS（个人本地使用版）**；仍有明确的非阻断限制，详见“九、已知问题与未测项”。

---

## 一、阶段目标与范围

阶段十八目标不是新增功能，而是：

1. 对阶段九至十七的完整功能、异常路径和回归做一次真实验收。
2. 验证模型链路仍为 **GLM-4-Flash → 知乎直答 → Agent Core 本地预设**。
3. 验证发布包能独立解压、安装依赖、启动后端、加载扩展。
4. 更新过期文档，建立验收清单、架构/排障/隐私说明。
5. 检查发布包不含 `.env`、`.data`、`node_modules`、`tests/`、`assets/backup/` 等敏感或无关内容。

阶段十八未改模型架构，未新增云端、账号、数据库、向量库或新供应商，未删除用户数据键。

---

## 二、版本与改动

- `manifest.json` / `agent-core/package.json` / `agent-core/package-lock.json`：**0.18.0**。
- 新增 `scripts/build-release.js`：生成 `dist/extension`、`release/liu-kanshan-2.0-personal/` 与 ZIP。
- 新增 `tests/browser/stage18.js`：发布包静态验收 + 发布扩展加载/聊天/任务/页面读取/拖动。
- `tests/browser/lib.js`：补充 CDP 鼠标辅助（`mouseDown/mouseMove/mouseUp`）。
- 新增/更新文档：`docs/INSTALL.md`、`docs/PRIVACY.md`、`docs/ARCHITECTURE.md`、`docs/TROUBLESHOOTING.md`、`docs/FEATURES.md`、`docs/FINAL_ACCEPTANCE_CHECKLIST.md`、`STAGE18_AUDIT_REPORT.md`、README、AI_ARCHITECTURE。
- 产品运行逻辑未改；阶段十七的聊天安全渲染、拖动、学习、主动交互等保持不变。

---

## 三、自动化测试结果

### 3.1 后端

```text
cd agent-core
npm test
```

结果：**315 / 315 PASS**（21 个测试文件，Mock Provider）。

覆盖：聊天路由/降级、纯文本解析、历史协议归一化、429 冷却、下一轮恢复、情绪/动作、长文、记忆语义、学习引擎、`/learn`、健康检查、错误处理等。

### 3.2 浏览器（Edge headless + Mock Agent Core）

| 套件 | 结果 | 说明 |
|---|---|---|
| `stage18.js` | **6/6 PASS** | 发布包版本/脚本/无密钥；发布扩展加载；聊天；任务持久化；页面读取；拖动 |
| `stage17.js` | 10/10 PASS | 自由拖动、边界、持久化、气泡/面板 |
| `stage17-chat.js` | 8/8 PASS | 安全 Markdown、时间、滚动跳转、textarea/IME、GLM/知乎/本地降级、多轮、快速发送、持久化 |
| `stage16.js` | 11/11 PASS | 主动交互设置、任务/番茄/学习事件、勿扰、定时、去重、反馈 |
| `stage15.js` | 7/7 PASS | 学习入口、讲解、辅导、练习、笔记、计划、失败降级 |
| `stage14.js` | 9/9 PASS | 九姿态、AI 情绪/动作、手动/勿扰、关闭动画、安全边界 |
| `stage13-semantic.js` | 6/6 PASS | 语义记忆、更新确认、冲突/失败/敏感/幂等 |
| `stage13.js` | 6/6 PASS | 基础记忆、候选、注入、开关、短期上下文 |
| `stage12.js` | 8/8 PASS | 意图/本地任务/澄清/阅读路由 |
| `stage11.js` | 10/10 PASS | 阅读卡片、文章对话、纸条、历史、小窗口 |
| `stage10.js` | 9/9 PASS | 长文、回退、离线、取消、重复点击 |
| `stage9.js` | 16/16 PASS | 知乎内容识别/提取/选中文字/降级/受限页 |
| `functional.js` | **28/28 PASS** | 桌宠基础、九姿态、聊天、任务、番茄钟、纸条、签到、页面读取、长文、SPA、复制 |
| `edge-cases.js` | **7/7 PASS** | 重复注入、快速点击、小窗口、重新加载、损坏存储 |

> 组合运行 `functional` 在本机超过 10 分钟，已改为单独进程完成；结果为单独进程 28/28。

### 3.3 发布包独立验证

1. `node scripts/build-release.js` 成功。
2. `release/liu-kanshan-2.0-personal.zip` 解压到独立目录（`release/_install-test`）。
3. `npm ci --omit=dev`：72 packages，0 vulnerabilities。
4. `.env.example` 复制为 `.env`（无 Key），`node server.js` 在 3210 启动；`/health` 返回 `{"ok":true}`；日志明确“所有回复走本地预设”。
5. `package-smoke.js` 使用发布扩展：
   - injected = 1；
   - version = **0.18.0**；
   - 摘要卡片 `hidden=false`，标题“把学习变成习惯”，2 段、3 点；
   - 状态“AI 分析暂时不可用，已使用本地规则摘要。”；
   - `consoleErrors=[]`、`exceptions=[]`；
   - **PASS**。
6. 发布包静态检查：无 `.env`、无 `.data`、无 `node_modules`、无 `tests/`、无 `assets/backup/`；包含 `shared/intent-catalog.json`。

### 3.4 真实模型与真实浏览器

- 真实 GLM `/chat` 连续 **10/10** 均返回 `provider=glm`、`fallback_level=1`（阶段十八启动 0.18.0 后再跑一次）。
- 第 4 轮“它”能承接“中值定理”；第 6 轮可切换矩阵话题。
- 第 9 轮无法回忆第 1 轮姓名：8 轮上下文窗口裁剪所致，不是模型路由失败。
- 真实 `/learn`（阶段十五记录）：`explain`、`plan`、`practice_generate` 均 `provider=glm`。
- 真实知乎页面读取：**BLOCKED**，当前知乎返回 40362 安全验证；桌宠注入和聊天仍可用。

### 3.5 性能探针（Mock，短时）

- DOM 节点 642 → 646；
- 事件监听 116 → 118；
- JS 堆 1.2 → 1.3 MB；
- 非知乎网络请求 0；
- 控制台错误 0。

仅代表短时交互，不代表长时间运行/Service Worker 休眠表现。

---

## 四、验收清单映射（A–L）

| 区块 | 状态 | 证据/说明 |
|---|---|---|
| A 基础与拖动 | **PASS** | stage18 6/6、stage17 10/10、edge 7/7、functional |
| B 九姿态与动画 | **PASS** | stage14 9/9、functional、九图逐一加载 |
| C 聊天体验与稳定性 | **PASS** | stage17-chat 8/8、real 10/10、functional |
| D 模型架构与降级 | **PASS（真实部分受外部限制）** | 后端 315、stage17-chat、真实 10/10；真实知乎/429/超时故障注入未做 |
| E 人格/意图/记忆 | **PASS（真实语义部分 PARTIAL）** | stage12 8/8、stage13 6/6、stage13-semantic 6/6；真实语义仅部分场景 |
| F 情绪/动作 | **PASS** | stage14 9/9、stage16 11/11 |
| G 任务/番茄钟/纸条/签到 | **PASS** | functional 28/28、stage18 任务持久化 |
| H 知乎/长文 | **PARTIAL / BLOCKED** | stage9 16/16、stage10 9/9；真实知乎正文 40362 |
| I 学习助手 | **PASS（真实全模式 PARTIAL）** | stage15 7/7；真实 explain/plan/practice 通过，tutor/weakness 未全测 |
| J 主动交互 | **PASS（页面内限制）** | stage16 11/11；无 alarms，关闭页面不提醒 |
| K 异常/性能/安全 | **PASS（长时未测）** | edge 7/7、安全渲染、发布包无密钥；长时/Service Worker 未测 |
| L 发布/文档 | **PASS** | release 构建、独立启动、package-smoke、文档更新 |

完整逐行清单见 `docs/FINAL_ACCEPTANCE_CHECKLIST.md`。该文件保留审计初始行，最终结论以本报告和清单顶部汇总为准。

---

## 五、数据与安全

- 发布包不包含 `.env`、`.data`、`node_modules`、`tests/`、`assets/backup/`。
- 发布包不包含聊天记录、记忆、学习记录、任务或任何 `chrome.storage.local` 数据。
- `.env` 被 `.gitignore` 忽略且未跟踪；发布包仅含 `.env.example`。
- 前端不含 GLM/知乎 Key；模型调用均经本机 Agent Core。
- 聊天 Markdown 渲染不使用 `innerHTML`，链接仅 http(s)，不可信 HTML 文本按纯文本显示。
- 主动交互不调用模型、不新增网络请求。
- 数据删除：清空对话不影响任务/番茄钟/情绪/记忆；移除扩展会清除该扩展本地数据。
- **升级警告**：Chrome/Edge 的 `chrome.storage.local` 与扩展 ID 绑定。把扩展加载到新文件夹可能产生新 ID，旧数据不会自动迁移。升级前请按 `docs/INSTALL.md` 备份，或保持原加载路径覆盖文件后“重新加载”。

---

## 六、发布产物

```text
release/liu-kanshan-2.0-personal/
├── extension/          # Edge/Chrome 加载这一层
├── agent-core/         # 本机后端（不含 node_modules/.env/.data/test）
├── shared/             # 意图目录（发布后端必需）
├── docs/
├── README.md
├── AI_ARCHITECTURE.md
└── STAGE18_AUDIT_REPORT.md

release/liu-kanshan-2.0-personal-release.zip
```

本机验证构建：约 90 个文件，ZIP 约 2.44 MB。最终 ZIP 请以构建后文件为准。

启动：

```powershell
cd release\liu-kanshan-2.0-personal\agent-core
Copy-Item .env.example .env
# 填入 GLM_API_KEY
npm install
npm start
```

扩展：Edge `edge://extensions` → 开发者模式 → 加载解压缩的扩展 → 选择 `release\liu-kanshan-2.0-personal\extension`。

---

## 七、已知问题与未测项

| 项目 | 状态 | 说明/后续 |
|---|---|---|
| 真实知乎正文读取 40362 | **BLOCKED** | 外部安全验证；不绕过登录/验证码，记录为限制 |
| Google Chrome | **NOT TESTED** | 本机未安装 Chrome；Edge 已验证，Manifest V3 代码应兼容 |
| 真实 429/500/网络超时故障注入 | **NOT TESTED** | Mock/单测覆盖 429 冷却与下一轮恢复，真实故障未注入 |
| 8 轮上下文 | **PARTIAL** | 超窗信息会被裁剪；第 1 轮姓名在第 9 轮不可回忆 |
| 长时间运行/Service Worker 休眠 | **NOT TESTED** | 只有短时性能探针 |
| 触摸拖动/浏览器缩放 | **NOT TESTED** | 鼠标拖动已验证 |
| 真实 tutor/weakness 全模式 | **PARTIAL** | 学习真实 explain/plan/practice 已测，其余 Mock |
| 扩展 ID/数据迁移 | **PARTIAL** | 文档给出备份警告，未提供自动导入/导出工具 |
| `dist/extension` | 已重建 0.18.0 | 作为 package-smoke 产物；正式使用 release 目录 |
| 自动更新/代码签名 | 未实现 | 个人版手动加载解压扩展 |

---

## 八、最终结论

阶段十八在以下意义上是 **PASS**：

- 阶段九至十七的核心功能均有自动化/发布包证据，回归未发现阻断性缺陷；
- 主模型链路真实连续 10 轮使用 GLM；
- 发布包可以独立安装、启动、加载扩展并完成页面读取；
- 发布包不含密钥、用户数据、依赖和测试目录；
- 文档、验收清单、架构、排障、隐私说明齐全。

但这不是“所有外部条件都验证完毕”的绝对 PASS：真实知乎正文被 40362 阻断、Chrome/长时/真实故障注入未测、扩展 ID 迁移无自动工具。这些已在文档中明示，不把 Mock 或历史证据冒充为阶段十八真实通过。

**建议：可以进入个人日常使用；不建议在未备份旧扩展数据的情况下直接换加载路径。**
