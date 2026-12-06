# 项目结构与调用关系

> 本文由实际文件系统与代码入口整理，未包含不存在的目录。版本 0.42.0。

## 1. 顶层目录

```
liu-kanshan-pet/
├── manifest.json          # MV3 扩展清单（仓库根目录即扩展源码）
├── background.js          # Service Worker：消息路由、模型与工作台请求转发
├── js/                    # 33 个前端模块（桌宠、聊天、工作台、阅读、学习、记忆…）
├── css/                   # 12 个样式表（设计系统、桌宠、工作台、模型中心…）
├── assets/                # 刘看山姿态与动作素材
├── popup/                 # 扩展弹窗
├── shared/                # 前后端共享的意图目录等
├── agent-core/            # 本机 Agent Core（Node 20+ / Express / ESM）
├── packaging/             # Inno Setup 脚本、启动器、构建脚本
├── scripts/               # 构建、打包、发布脚本
├── release/               # 安装包 / 扩展包 / 源码包与 SHA256SUMS
├── tests/                 # 后端与浏览器测试、测试报告、截图
├── docs/                  # 373 份阶段文档（架构、审计、测试报告）
├── submission/            # 参赛交付目录（本文件所在交付体系）
├── dist/                  # 历史扩展构建产物（早期版本，保留未删）
├── shots/                 # 历史调试截图（1 张）
└── README.md              # 项目主文档
```

> 说明：根目录另有 `46-installed-extension-chat.png`、`46-installed-extension-panel.png` 两张测试截图，属于阶段四十六的验证留档，未被文档引用；如需整洁可删除（本次未动）。

## 2. 前端（扩展端）

| 路径 | 职责 |
| --- | --- |
| `js/content.js` | 总入口：桌宠注入、面板、聊天、标签页、请求编排 |
| `js/knowledge-workspace.js` | 知识探索工作台：研究创建、实时进度、报告、证据、设置 |
| `js/first-run.js` | 首次配置引导（仅 GLM 必配；知乎直答可选） |
| `js/model-center.js` | 模型中心：模型 CRUD、连接测试、知乎直答独立配置/停用 |
| `js/agent-api.js` | 前端 → 本机核心的 API 封装（统一 Token、超时、错误映射） |
| `js/reading.js`、`js/web-content.js`、`js/zhihu-content.js` | 阅读卡片、通用网页适配、知乎内容识别与提取 |
| `js/learning.js` | 学习助手：讲解、练习、评估、计划、错题本、复习 |
| `js/memory*.js` | 长期记忆、语义记忆与候选确认 |
| `js/animation-controller.js`、`js/emotion-controller.js`、`js/idle-actions.js` | 姿态、情绪、待机动作 |
| `js/drag.js`、`js/proactive.js`、`js/pet-storage.js` | 拖动、主动提醒、本地存储 |
| `css/` | 设计 token 与各面板样式；`design-system.css` 为基座 |

## 3. 后端（agent-core）

| 路径 | 职责 |
| --- | --- |
| `server.js` | HTTP 入口：路由、鉴权中间件、CORS、错误封装 |
| `config.js` | 端口、模型超时、并发与限流参数 |
| `model-center.js`、`model-manager.js`、`providers/` | 模型注册/适配/健康检查；GLM、知乎直答、OpenAI 兼容 |
| `context/`、`context.js`、`conversation.js` | 上下文预算、滚动摘要、会话持久化 |
| `agent/` | 意图、规划、工具注册与执行、Runtime、DAG、任务存储 |
| `research/` | 研究任务：schema、planner、executor、events、task-store、报告与引用 |
| `exploration/` | 观点、关系、缺口、证据、质量、来源路由 |
| `kb/`、`knowledge/` | 知识库（资产/专题/标签/关系/图谱）与单篇知识分析 |
| `summary/` | 长文本分段、分块总结、聚合 |
| `learning/` | 学习动作与记录 |
| `security/` | 本地 Token、扩展 TOFU 信任、Windows ACL、DPAPI 调用 |
| `web/` | Web 检索（Bing/DDG）与安全抓取（SSRF 防护） |
| `zhihu/` | 知乎 CLI 封装、内容服务、直答助手 |
| `migrations/` | 数据 schema 迁移 |
| `test/`、`tests/` | 1384 个后端测试用例 |

## 4. 前后端调用链（真实）

```
扩展 UI (js/*)
  └─ chrome.runtime.sendMessage
       └─ background.js（Service Worker）
            └─ fetch http://127.0.0.1:3210 + X-LKS-Token
                 ├─ POST /chat            普通对话（GLM → 知乎 → 本地预设）
                 ├─ POST /agent/run       Agent 任务（意图 → 规划 → 工具 → 结果）
                 ├─ POST /research/tasks  创建研究 → decompose → plan → start
                 ├─ GET  /research/changes 增量事件（实时进度）
                 ├─ POST /research/tasks/:id/pause|resume|cancel
                 ├─ GET  /research/tasks/:id/report  报告与引用
                 ├─ POST /summary         长文本总结
                 ├─ POST /kb/*            知识库读写
                 └─ POST /models/*、/zhihu/assistant*  模型与知乎直答配置
```

## 5. 关键入口速查

| 关注点 | 入口 |
| --- | --- |
| Agent Core 启动 | `agent-core/server.js`（`npm start`）；生产由 `packaging/app/scripts/launcher.ps1` 拉起 |
| 模型管理 | `agent-core/model-center.js`、`agent-core/model-manager.js` |
| 工具注册 | `agent-core/agent/tools.js`（白名单，无 shell） |
| 研究执行 | `agent-core/research/executor.js` |
| 证据校验 | `agent-core/research/evidence-verify.js`、`report-references.js` |
| 报告生成 | `agent-core/research/executor.js`（`executeReport`）+ `report-sections.js` |
| 实时事件 | `agent-core/research/events.js` |
| 扩展入口 | 仓库根 `manifest.json`、`background.js`、`js/content.js` |
| 首次配置 | `js/first-run.js` |
| 测试入口 | `agent-core/package.json`（`npm test`）；`tests/browser/*.js` |
| 构建入口 | `scripts/build-release.js`、`packaging/build-windows.ps1`、`scripts/build-source-package.js` |

## 6. 数据与安全边界

- 运行数据：`agent-core/.data`（开发）或 `%LOCALAPPDATA%\LiuKanshan\.data`（安装版），支持 `LKS_DATA_DIR` / `LKS_HOME` 隔离。
- 凭证：Windows DPAPI 加密（`agent-core/.data/credentials.json`），接口只回 `apiKeyConfigured`。
- 网络：核心只监听 `127.0.0.1:3210`；扩展通过本地 Token 访问；CORS 只允许已配对扩展 ID。
- 仓库：`.env`、`.data/`、`node_modules/`、`*.log` 已忽略；已跟踪文件中不含凭据。