# 阶段四十六续：模型超时与点击卡顿的根因修复（0.41.1）

- 日期：2026-12-02
- 触发：`npm start` 后“桌宠模型总是请求超时”，且点击按钮有明显延迟。

## 1. 用户可感知现象

| 现象 | 真实表现 |
| --- | --- |
| 聊天经常超时 | 前端 38s 兜底超时；服务端先是 GLM 队列/请求超时，再降级知乎直答，最终回退本地预设 |
| 点击按钮卡顿 | 打开面板、切页、读取任务列表都要额外等 1~2 秒 |
| 研究列表很慢 | `/research/tasks` 单次约 2.3 秒 |

## 2. 根因（两个叠加）

### 2.1 P0：每个请求都在跑 PowerShell 校验文件 ACL（阶段四十五 P1 引入的回归）

`agent-core/security/local-auth.js` 的鉴权中间件对**每一个请求**调用 `ensureToken()`；
`ensureToken()` 即使 token 已存在也会执行 `ensureTokenAcl(file)` → `verifyAcl()` →
`powershell.exe -Command "Get-Acl ..."`。实测单次 PowerShell 约 **1.31 s**，Node 是单线程，
于是所有需要鉴权的接口都被串行拖慢：

| 接口 | 修复前 | 说明 |
| --- | --- | --- |
| `/health` | 5 ms | 免鉴权 |
| `/version` | 10 ms | 免鉴权 |
| `/models` | 2.16–2.27 s | 需鉴权 |
| `/kb/stats` | 2.20 s | 需鉴权 |
| `/workspace/status` | 2.38 s | 需鉴权 |
| `/research/tasks` | 2.37 s | 需鉴权 |

发一条消息要串好几个鉴权请求，先付 4–6 秒；GLM 客户端 12 s 请求超时 + 12 s 队列超时被耗尽，
于是出现 `QUEUE_TIMEOUT` / `TIMEOUT`，继续降级到知乎直答或本地预设。上游 GLM 本身正常
（直连 `open.bigmodel.cn` 三次均 200，0.60 / 0.73 / 1.51 s）。

### 2.2 P1：任务列表逐个串行读文件

`agent-core/research/task-store.js` 的 `list()` 对 75 个任务文件逐个 `await load()`（读 + 解析 +
规范化）。单次 list 约 2.3 s；而 `save()` 每次都 `prune()`→`list()`，Agent 页每 2.5 s 又轮询一次列表，
事件循环被反复占满。

## 3. 修复

| 编号 | 文件 | 变更 |
| --- | --- | --- |
| P0 | `agent-core/security/local-auth.js` | ACL 只在进程启动时校验一次（`ensureTokenAclOnce`）；中间件只比对内存 token；新建 token 时收紧 ACL 后置位 |
| P1 | `agent-core/research/task-store.js` | 列表改为有限并发读取（`LIST_CONCURRENCY = 8`）；新增 `count()`；`prune()` 先数文件，未超上限不再全量 list |
| P2 | `agent-core/research/service.js`、`config.js`、`schema.js` | 服务启动把残留的非终态研究任务标为 `interrupted` 并写 `stopReason`/`interruptions`；`interrupted` 进入状态枚举；前端提供“继续研究” |
| P3 | `agent-core/config.js`、`agent-core/providers/glm.js` | 聊天请求预算 12 s → 20 s（`GLM_CHAT_TIMEOUT_MS`），队列等待 12 s → 20 s；聊天路径默认 20 s，但调用方或 Provider 显式配置的超时仍然优先；页面隐藏时轮询降频到 15 s 且不发请求 |

## 4. 修复后实测（真实进程）

| 接口 | 修复前 | 修复后 |
| --- | --- | --- |
| `/models` | 2.16–2.27 s | **3.3 ms**（冷启动首请求 24.8 ms） |
| `/kb/stats` | 2.20 s | **13 ms** |
| `/workspace/status` | 2.38 s | **1.9 ms** |
| `/research/tasks` | 2.37 s | **97 ms** |
| `/agent/tasks` | — | **2.8 ms** |

真实聊天：连续提问均返回 `provider=glm`，不再出现 `QUEUE_TIMEOUT`。

## 5. 僵尸任务处理

`.data/research-tasks` 中 4 个长期非终态任务（2 个 `analyzing`、2 个 `searching`）已标记为
`interrupted`（`stopReason:"服务重启，任务已中断"`），前端显示“已中断”并提供“继续研究”；
不会伪造“已完成”，也不会自动重放。

## 6. 回归

- 后端：**1384 用例 / 1383 PASS / 1 SKIP / 0 FAIL**（跳过项为非 Windows 的 ACL 分支）。
- 新增：`test-local-auth-acl-cache.js` 2/2、`test-research-interruption.js` 3/3、`test-research-task-store.js` 4/4。
- 浏览器：`stage37` 9/9、`stage44` 11/11、`stage35` 8/8、`stage38` 3/3、`stage45-demo` 6/6、`functional` 28/28、`edge-cases` 7/7。
- 安装包扩展：`stage46-installed-extension` 5/5（真实 Edge + 真实核心 + 真实 GLM 对话）。

## 7. 已知边界

- ACL 校验改为启动一次：若运行期间 token 文件被外部改写权限，需重启服务才会重新收紧。
- 列表并发为 8：极端情况下（磁盘极慢）仍可能超过 100 ms，但不再是 O(文件数) 串行阻塞。
- 僵尸任务只标记中断，不自动恢复执行；用户点“继续研究”才真正续跑。
