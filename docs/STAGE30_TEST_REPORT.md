# 阶段三十：对话系统双模式测试报告

## 1. 结论

阶段三十验收项全部通过；既有模型调用、上下文、长期记忆、模型中心、知乎工具、本地功能和桌宠功能回归通过。

## 2. 后端测试

- `agent-core` 全量：**414/414 PASS**（31 个测试文件，约 127s）。
- `test-server.js` 新增并验证：
  - `/chat` 缺省/`mode=chat` → 200；
  - `/chat` `mode=agent` → 409 `MODE_MISMATCH`；
  - `/chat` 非法 mode → 400；
  - `/agent/run` `mode=agent` → 202 且响应 `mode:"agent"`；
  - `/agent/run` `mode=chat` → 409。

## 3. 浏览器双模式测试

`tests/browser/stage30.js`：**7/7 PASS**。

1. 模式栏默认普通聊天；切到 Agent 后有 active/aria-pressed；刷新后恢复。
2. 普通聊天请求“创建今日任务”不修改 `tasks`、不启动 Agent、不进入模型聊天，回复提示切换 Agent。
3. 普通聊天可讨论“怎么创建任务”，不修改任务、不启动 Agent。
4. 普通聊天两轮问候均带 `mode=chat`，携带上下文，不启动 Agent。
5. Agent 模式调用 `/agent/run` 且 `mode=agent`；不调用 `/chat`；Agent 回复带模式标识；`agentContext` 与 `chatContext` 隔离；两套 conversation id 不同。
6. 切换/快速切换保留展示记录，不重复执行 Agent。
7. 旧版无 mode 的 `chatDisplay/chatContext` 可兼容读取。

截图：

- `tests/browser/shots/30-dual-mode.png`
- `tests/browser/shots/30-agent-mode.png`

## 4. 回归

- `stage21`：**6/6 PASS**（原有 Agent 启动/取消/失败/错误与 Chat 问候）。
- `stage17-chat`：**8/8 PASS**（Markdown、滚动、输入法、fallback、多轮、防重复、持久化）。
- `stage26`：**7/7 PASS**（模型调度/记忆/聊天 model_info）。
- 全浏览器回归（stage12 改为显式模式后整轮复跑，job `bash-092bf32988d34c31`，exit 0）：functional 28、stage9 16、stage10 9、stage11 10、stage12 8、stage13 6、stage13-semantic 6、stage14 9、stage15 7、stage16 11、stage17 10、stage17-chat 8、stage19 8、stage20 7、stage21 6、stage23 8、stage24 4、stage25 5、stage26 7、stage27 8、stage28 7、stage29 3、stage30 7、edge 7。

## 5. 真实服务

- 双模式浏览器自动化使用 Mock Agent Core，不调用真实模型、不消耗额度。
- 真实 GLM `/chat` `mode=chat`：200，`provider=glm`，返回正常中文回复。
- 真实 `/chat` `mode=agent`：409 `MODE_MISMATCH`，未进入普通聊天入口。
- 真实 `/agent/run` 的 `mode=agent` 完整任务执行本轮未单独重跑（既有阶段二十一真实 Agent 结果仍有效，阶段三十只增加 mode 校验）。
- 既有真实 GLM、真实 `/agent`、知乎 CLI 与其他真实测试结果见 `STAGE30_IMPLEMENTATION_REPORT.md` 与阶段二十九报告；本阶段没有改变模型链。

## 6. 未测试/限制

- **PASS（Mock 浏览器）**：Agent 模式下本地任务/番茄钟/纸条/情绪快捷动作仍可执行；这些动作由前端 IntentRouter 执行，未经后端 Tool Registry，属于架构债。
- **NOT TESTED**：真实模型下普通聊天与 Agent 的端到端人工体验。
- **PARTIAL**：Agent 历史的跨任务摘要未做；Agent 工具层级仍以后端 Runtime 为准。
- 旧聊天迁移仅兼容读取，未改写历史数据。
- Chrome 与触摸端未单独测试。
