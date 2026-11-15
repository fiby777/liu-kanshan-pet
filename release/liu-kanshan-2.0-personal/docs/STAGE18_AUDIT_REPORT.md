# 阶段十八 · 完整测试、综合验收与个人版发布 · 审计报告

> 审计日期：2026-11-15  
> 审计对象：`C:\Users\郑铄林\Desktop\liu-kanshan-pet`  
> 当前提交：`4887232 feat阶段十七聊天体验、性能与稳定性优化`  
> 当前版本：`0.17.0`（`manifest.json`、`agent-core/package.json`、`package-lock.json`）  
> 审计方式：当前代码 + 当前运行实例 + 现有自动化测试 + 文档交叉核对  
> 说明：本报告只做审计和测试计划，尚未修改产品代码。

---

## 一、结论先行

- **P0：0 项。** 未发现会导致核心功能完全不可用、用户数据被破坏或密钥泄露的确定缺陷。
- **P1：4 项。** 主要集中在“发布物与安装文档过期/缺失”和“升级路径的数据保护说明”，不影响源码直接运行，但**当前状态还不能称为最终个人发布版**。
- **P2：7 项。** 真实知乎受限、Chrome 未安装、长时运行/故障注入未测、上下文窗口限制、旧文档堆积等。
- **P3：3 项。** 历史阶段报告、失败截图、备份素材等整理项。
- **当前可否日常使用：可以（以源码目录 + 已启动 Agent Core 的方式）。**
- **当前可否作为最终个人发布包直接交付：不可以。** 必须先完成 `dist`/`release` 重建、安装文档更新、发布前全量回归和真实模型抽测。
- 当前运行实例：Agent Core `0.17.0`，`GET /health` 返回 `{"ok":true}`；后端测试 **315/315 PASS**。

---

## 二、项目实际目录结构（高层）

```text
liu-kanshan-pet/
├── manifest.json                 # MV3，0.17.0，20 个 content scripts，仅 storage + 本机 host
├── background.js                 # Service Worker：/chat、/summary、/intent、/memory/analyze、/learn 代理
├── js/                           # 原生 JS 前端（约 20 个模块）
│   ├── content.js                # 桌宠 DOM、9 标签、聊天、任务、番茄钟、纸条、签到、阅读、学习、互动、拖动
│   ├── pet-state.js              # 9 姿态资源与状态订阅
│   ├── pet-storage.js            # chrome.storage.local 归一化/读写/写队列/主动交互/位置
│   ├── agent-api.js              # 前端到 background 的统一请求层
│   ├── chat-format.js            # 安全 Markdown 渲染（阶段十七）
│   ├── memory.js / memory-semantic.js
│   ├── emotion-controller.js / animation-controller.js
│   ├── learning.js / proactive.js / drag.js
│   ├── zhihu-content.js / zhihu-reader.js / summary.js / reading.js
│   └── intent-engine.js / intent-router.js
├── css/pet.css                   # 主题、桌宠、面板、9 标签、聊天、学习、互动、拖动、响应式
├── assets/character/             # 9 张姿态图；note_push 为 1254×1254 新图
├── assets/backup/                # 旧 note_push 备份（不进入发布包）
├── agent-core/                   # Node/Express/ESM 后端，127.0.0.1:3210
│   ├── server.js                 # 路由与统一错误/超时
│   ├── fallback.js               # GLM → 知乎直答 → 本地预设
│   ├── prompt-builder.js / persona.js / context.js
│   ├── memory*.js / emotion*.js / learning*.js
│   ├── summary/                  # 长文分段、解析、聚合
│   ├── providers/                # glm.js、zhihu.js、parse.js、errors.js
│   ├── test/                     # 19 个测试文件，315 项
│   ├── .env.example              # 已跟踪模板；.env 被忽略
│   └── .data/stats.json          # 运行时统计，已忽略
├── shared/intent-catalog.json    # 48 个意图（10 类学习意图）
├── tests/browser/                # Edge + CDP + Mock Agent Core 浏览器测试
│   ├── stage9–17、stage17-chat、functional、edge-cases、package-smoke、perf
│   ├── results-*.json
│   └── shots/                    # 阶段截图与失败截图
├── docs/                         # 安装、功能、隐私、阶段七/八历史文档
├── release/                      # 当前不存在（待创建）
├── dist/                         # 当前存在旧 0.6.0 打包目录（已忽略，不可作为发布物）
└── *.md                          # README、架构文档与阶段 9–17 报告
```

| 项目 | 实际值 |
|---|---|
| 版本 | `0.17.0` |
| content scripts | 20 个 |
| 权限 | `storage` |
| Host 权限 | `http://127.0.0.1:3210/*` |
| 后端依赖 | `dotenv@18.0.10`、`express@4.22.3`、`p-queue@8.1.1` |
| 依赖漏洞 | `npm audit --omit=dev`：0 |
| Node / npm / Python | v24.22.1 / 11.19.1 / 3.12.10 |
| 浏览器 | Edge 可执行文件存在；Chrome 命令不存在 |
| Agent Core | 0.17.0，`/health` ok |
| 后端测试 | 315/315 PASS |
| 发布包 | `release/` 不存在；`dist/extension` 仍为 0.6.0 |

---

## 三、前后端架构与调用关系

### 3.1 启动与通信

```text
知乎/普通网页
  → content script（桌宠、9 标签、阅读、学习、互动）
  → background service worker（唯一网络出口）
  → http://127.0.0.1:3210
      → /chat          聊天（GLM → 知乎 → 本地预设）
      → /summary       长文分段总结
      → /intent        意图辅助（只分类，不执行）
      → /memory/analyze 语义记忆提案
      → /learn          学习助手结构化结果
  → 前端渲染（安全 DOM，不使用 innerHTML）
```

- 前端不保存、不发送真实 API Key；Key 只在 `agent-core/.env` 读取。
- 前端不直接请求模型或知乎 API；所有模型调用由 Agent Core 统一负责。
- `/chat` 保持旧响应字段兼容；阶段十四起增加可选 `emotion/action`，前端二次校验。
- 阶段十七起聊天使用安全 Markdown 渲染（`textContent`/DOM，不使用 `innerHTML`），显示时间、状态、滚动跳转和降级提示。

### 3.2 模型路由

```text
GLM-4-Flash（主）
  ↓ 失败/非法响应
知乎直答（辅助）
  ↓ 失败/未配置/额度冷却
Agent Core 本地预设（第三级）
```

- 每次聊天请求重新路由；只有 `QUOTA_EXCEEDED` 触发 60s 冷却；平台 1305 最多重试 2 次；`INVALID_REQUEST` 不重试。
- `/chat` 单次总时限 30s；前端页面侧超时 38s；background 超时 35s。
- 阶段十七真实 10 轮浏览器验证：10/10 显示 `GLM 主模型`。

### 3.3 配置与安全边界

- `.env` 被 `.gitignore` 忽略，当前未跟踪；`.env.example` 已跟踪。
- `git grep` 未发现真实 Key/Bearer 值；日志不打印 Key（`test/real-api-test.js` 只显示“已检测到，值不显示”）。
- 外部文章、网页、模型输出全部按不可信数据处理；Prompt Builder 含“不执行文章内指令”边界。
- 主动交互不调用模型，仅在页面存活时本地调度；不新增 `alarms`/`notifications`。
- 学习记录与长期记忆分离；临时学习内容不自动升级长期记忆。

---

## 四、阶段一至阶段十七验收矩阵（审计视角）

> “代码存在”不等于“功能通过”。下表区分“代码/历史测试证据”和“阶段十八复测状态”。  
> 本表是审计结论，**PASS 指历史上确有自动化/真实测试证据**，阶段十八仍需按清单复跑。

| 阶段 | 核心功能 | 当前证据 | 审计结论 |
|---|---|---|---|
| 1 | 桌宠显示、本地聊天 | functional/edge 历史通过 | 代码在；待复测 |
| 2 | 九姿态、基础动画 | stage14 9/9、截图 | 代码在；待复测 |
| 3 | 任务/番茄钟/纸条/签到 | functional 28/28 历史 | 代码在；待复测 |
| 4 | 知乎读取 | stage9 16/16（Mock） | 代码在；真实知乎 40362 受限 |
| 5 | 测试、打包、文档 | 历史有 dist，但当前 0.6.0 | **P1 过期** |
| 6 | Agent Core、模型链 | 315/315；当前 health | 代码在；真实模型抽测待复跑 |
| 7 | 前端接入后端 | stage9–17 历史通过 | 代码在；待复测 |
| 8 | AI 核心审计优化 | 315 后端、多轮修复 | 代码在；待复测 |
| 9 | 知乎多类型提取 | stage9 16/16（Mock） | 代码在；真实页面受限 |
| 10 | 长文总结 | stage10 9/9（Mock） | 代码在；真实长文未复测 |
| 11 | 阅读界面/知识卡片 | stage11 10/10 | 代码在；待复测 |
| 12 | 人格与意图 | stage12 8/8；意图 48 | 代码在；真实六场景未复测 |
| 13 | 上下文/长期记忆 | stage13 6/6、semantic 6/6 | 代码在；真实语义链路未复跑 |
| 14 | 情绪与动作 | stage14 9/9；真实单条 emotion/action | 代码在；真实八场景未复测 |
| 15 | 学习助手 | stage15 7/7；真实 explain/plan/practice | 代码在；practice_evaluate/tutor 未真实覆盖 |
| 16 | 主动交互 | stage16 11/11；页面内限制 | 代码在；无 alarms，关闭页面不提醒 |
| 17 | 聊天体验/性能 | stage17-chat 8/8；真实 10/10 | 代码在；8 轮窗口限制 |
| 拖动 | 自由拖动 | stage17 10/10 | 代码在；触摸/缩放未测 |

### 4.1 当前自动化测试清单

- 后端：`agent-core/npm test`，19 个测试文件，**315/315 PASS**（本次审计实际执行）。
- 浏览器历史结果文件：stage9 16、stage10 9、stage11 10、stage12 8、stage13 6、stage13-sem 6、stage14 9、stage15 7、stage16 11、stage17 10、stage17-chat 8、functional 28、edge 7、phase8 5、agent-core 7 等。
- 真实模型脚本：`tests/browser/stage17-real-chat.js`（手动、消耗真实 API）、`agent-core/test/real-api-test.js`。
- 发布包脚本：`tests/browser/package-smoke.js`（当前会加载旧 `dist`，必须在重建后复跑）。

### 4.2 测试覆盖缺口

- 真实知乎正文读取仍被 40362 安全验证阻断；Mock 覆盖不能等同于真实页面通过。
- 真实 429/500/超时/空响应故障注入未在本阶段执行；单元/Mock 有覆盖。
- Chrome 未安装，仅有 Edge；触摸、浏览器缩放、多标签、Service Worker 休眠未测。
- 长时间运行、内存增长、定时器泄漏未做小时级压测。
- 真实学习 practice_evaluate、tutor 四模式、薄弱点双证据仅部分覆盖。
- 真实知乎直答情绪字段、真实八类情绪识别准确率未测。

---

## 五、问题分级

### P0（必须立即修复，当前无）

- 无已知 P0。
- 说明：用户数据仍在 `chrome.storage.local`，未发现未经授权上传；本机 `.env` 未跟踪。

### P1（发布前必须解决）

1. **发布物过期/缺失**：`dist/extension` 为 **0.6.0**（8 个脚本），`release/` 不存在，`*.zip` 未生成；`package-smoke` 目前会验证旧包。
2. **安装文档错误**：`docs/INSTALL.md` 仍写 0.6.0、`extension.zip`，与 0.17.0 源目录/发布包不一致，新用户会装错或找不到文件。
3. **隐私文档不完整**：`docs/PRIVACY.md` 仍只列 `/health`、`/chat` 和旧数据结构；未覆盖 `/summary`、`/intent`、`/memory/analyze`、`/learn`，也未覆盖记忆、学习、主动交互、拖动位置等存储键。
4. **升级路径的数据保护说明缺失**：Chrome 未打包扩展的 ID 与加载路径相关。若用户从当前项目目录切换到新的 `release/` 目录加载，可能得到新扩展 ID，原有 `chrome.storage.local` 数据不可见。发布说明必须要求保持原加载路径或先做数据备份/迁移说明；当前没有自动导出工具。

### P2（影响体验/兼容性，发布前尽量处理）

5. 真实知乎页面 40362 安全验证，真实正文读取 **BLOCKED**（外部条件）。
6. Chrome 未安装；Chrome 兼容、触摸、页面缩放未测。
7. 长时运行、内存/定时器、Service Worker 休眠、多标签未测。
8. `/chat` 8 轮上下文窗口限制；第 9 轮无法回忆第 1 轮姓名已被真实验证记录。
9. 真实故障注入（429/500/超时）未在真实模型上执行。
10. `docs/FEATURES.md`、`docs/TEST_REPORT.md`、`docs/DEVELOPMENT_PLAN.md`、`agent-core/README.md` 仍是阶段 6/7/8 的旧口径。
11. `dist/extension` 未纳入版本控制且已过期；仓库内没有构建脚本，发布依赖人工复制，易再次过期。

### P3（整理项）

12. 根目录阶段 9–17 报告与截图较多，可归档到 `docs/history/` 或保持只读，不影响运行。
13. `tests/browser/shots/fail-*.png` 为历史失败截图，可清理或归档。
14. `assets/backup/` 为旧 note_push 备份，保留可追溯，但不应进入发布包。

---

## 六、数据安全与隐私审计

| 检查项 | 结果 | 说明 |
|---|---|---|
| `.env` 是否忽略 | PASS | `.gitignore` 命中 `agent-core/.env` |
| `.env` 是否被 Git 跟踪 | PASS | 未跟踪 |
| `.env.example` 是否跟踪 | PASS | 已跟踪 |
| 示例文件是否含真实 Key | PASS | 只有占位符/注释 |
| 前端是否保存 Key | PASS | 前端无 Key；仅 background 请求本机 |
| 日志是否输出 Key | PASS（代码审查） | 未发现；真实 API 测试只提示“已检测到，值不显示” |
| 打包是否排除 Key | **待验证** | 必须在新 release 中检查 |
| 用户数据是否上传 | PASS（代码审查） | 只向本机 3210 发送必要文本；外部模型由后端按配置调用 |
| 升级是否丢数据 | **风险** | 见 P1-4：新加载路径可能改变扩展 ID |
| 外部 HTML 是否直插 | PASS | 阶段十七 `chat-format` 使用 DOM/textContent |
| 主动交互是否调用模型 | PASS | 页面内本地模板，不调用模型 |

---

## 七、发布状态

| 项目 | 当前状态 |
|---|---|
| 源码运行 | PASS（源码 + Agent Core 0.17.0） |
| `dist/extension` | **过期 0.6.0，不可发布** |
| `release/` | 不存在 |
| ZIP | 不存在 |
| 安装文档 | 过期（0.6.0） |
| 隐私文档 | 不完整 |
| 架构文档（`AI_ARCHITECTURE.md`） | 0.17.0，较新；需要最终校对 |
| 测试报告 | 阶段 9–17 分散；缺统一 `FINAL_TEST_REPORT` |

---

## 八、阶段十八测试计划（摘要）

完整清单见 `docs/FINAL_ACCEPTANCE_CHECKLIST.md`。

1. **回归基线**：`agent-core/npm test`（315）；浏览器 stage9–17、functional、edge、stage17-chat；后端 health。
2. **真实模型**：至少 5/10 轮聊天、1 次摘要、1 次学习 explain/plan；记录 provider/耗时/token；不伪造。
3. **发布包**：重建 `dist/extension`（20 scripts、0.17.0），构建 `release/`，ZIP；在独立副本解压、`npm install`、启动、`/health`、加载扩展、验证 package-smoke。
4. **数据安全**：检查 `.env` 不入包、ZIP 无用户数据/测试数据、扩展路径迁移说明、备份步骤。
5. **文档**：README、INSTALL、TROUBLESHOOTING、ARCHITECTURE、PRIVACY、FINAL_TEST_REPORT、CHECKLIST 与代码一致。
6. **人工验收**：Edge 中按清单逐项操作；Chrome/真实知乎受限项标 BLOCKED，不冒充 PASS。

---

## 九、预计修改文件（发布前）

### 必须修改/新建

- `docs/FINAL_ACCEPTANCE_CHECKLIST.md`（新建）
- `STAGE18_AUDIT_REPORT.md`（本文件，新建）
- `docs/INSTALL.md`（0.17.0，release/ZIP 步骤）
- `docs/PRIVACY.md`（补全端点、存储键、模型转发、学习/记忆/主动交互/拖动）
- `docs/TROUBLESHOOTING.md`（新建）
- `docs/ARCHITECTURE.md`（新建；与 `AI_ARCHITECTURE.md` 对齐，不复制大段）
- `docs/FINAL_TEST_REPORT.md`（新建，最终实测）
- `dist/extension/`（重建，20 个脚本、0.17.0）
- `release/liu-kanshan-2.0-personal/`（新建）
- `release/liu-kanshan-2.0-personal-release.zip`（新建；ZIP 被 gitignore，作为交付文件）
- `README.md`、`agent-core/README.md`（版本/发布说明/旧阶段口径）
- `docs/FEATURES.md`、`docs/TEST_REPORT.md`、`docs/DEVELOPMENT_PLAN.md`（更新或明确标注历史）

### 预计不修改

- 模型供应商、`manifest.json` 权限、Agent Core 路由、核心业务代码（除非验收发现 P0/P1 代码缺陷）。
- 用户现有 `chrome.storage.local` 数据不迁移、不清空。

---

## 十、风险与结论

- **最大风险不是代码无法运行，而是发布物和文档不一致**：源码 0.17.0 与 `dist` 0.6.0、安装文档 0.6.0 并存。
- **第二风险是升级数据路径**：新目录加载扩展可能换 ID，需在安装文档中明确“保持原路径或备份”。
- **真实知乎受限**属于外部条件，应如实标 BLOCKED；不能用 Mock 通过替代真实页面。
- **8 轮上下文**是已记录的设计边界，不应在发布报告中包装成“无限上下文”。

**审计结论：核心源码已具备个人日常使用基础，但当前仓库还不能直接作为“最终个人发布版”交付。先完成发布物、安装/隐私文档、数据保护说明和阶段十八全量回归，再生成 release/ZIP。**
