# 阶段二十四：测试报告

> 版本：0.24.0  
> 测试日期：2026-11-16 至 2026-11-17  
> 环境：Windows、Edge Headless、Node.js 20+、本机 GLM-4-Flash、本地 Agent Core `127.0.0.1:3210`。

## 1. 结论

阶段二十四核心实现通过：最近对话动态保留、滚动摘要、任务状态、Token 预算、持久化、旧路径兼容均已接入 `/chat`；50 轮真实 GLM 长对话实际执行通过。

仍有两类未验证项：

- 真实摘要模型超时/网络失败没有人为制造，只在单元测试中注入；
- 前端没有新增上下文管理面板，`context_info` 仅作为后端返回信息。

## 2. 单元 / 集成测试

| 范围 | 结果 |
| --- | --- |
| 后端全量 `npm test` | **386/386 PASS**（27 个测试文件，约 148s） |
| `test-context-manager.js` | **8/8 PASS** |
| `test-context-server.js` | **5/5 PASS** |
| `test-fallback.js` | **29/29 PASS** |
| `test-server.js` | **55/55 PASS** |
| 模型中心/Provider 既有测试 | 全部 PASS |

覆盖：

- 客户端消息与已存会话的最长重叠合并；
- prepare/commit 持久化与恢复；
- commit 幂等，不重复写同一轮；
- 12 轮触发摘要，保留早期事实与旧任务，原始消息不删除；
- 摘要失败不删除原文、不阻断 prepare；
- 非法 conversationId、超长当前消息返回 413；
- 损坏 JSON 隔离，conversationId 隔离；
- 50 轮 prompt 有界，原始消息保留。

## 3. 服务端集成测试

`test-context-server.js` 5/5：

1. 有 `conversation_id` 时使用 ContextManager，返回 `context_info` 并提交本轮；
2. ContextManager 装配失败回退旧裁剪，不阻断聊天；
3. 当前消息超预算返回 413，而不是静默截断；
4. commit 失败仍返回本轮回复，`persisted=false`；
5. 没有 `conversation_id` 的旧客户端仍走旧路径。

## 4. 浏览器测试

| 套件 | 结果 |
| --- | --- |
| functional | 28/28 PASS |
| stage9 | 16/16 PASS |
| stage10 | 9/9 PASS |
| stage11 | 10/10 PASS |
| stage12 | 8/8 PASS |
| stage13 | 6/6 PASS |
| stage13-semantic | 6/6 PASS |
| stage14 | 9/9 PASS |
| stage15 | 7/7 PASS |
| stage16 | 11/11 PASS |
| stage17 | 10/10 PASS |
| stage17-chat | 8/8 PASS |
| stage19 | 8/8 PASS |
| stage20 | 7/7 PASS |
| stage21 | 6/6 PASS |
| stage23 | 8/8 PASS |
| **stage24** | **4/4 PASS** |
| edge-cases | 7/7 PASS |

`stage24.js` 使用 Mock Agent Core，不是实际模型调用：

- 连续两轮使用同一 conversation_id；
- 刷新后 conversation_id 持久；
- 连续 15 轮保持同一会话并携带历史；
- 清空聊天生成新的 conversation_id。

## 5. 真实 GLM 长对话

### 5.1 50 轮

脚本：`tests/context/run-real-long.js`  
结果：`tests/results-stage24-real-long.json`

- **50/50 轮 PASS**；
- 全部 `provider=glm`、`fallback_level=1`；
- 总耗时约 117.2s；
- 最终问题“我最开始说我哪方面薄弱？”回答“辅助函数构造。”；
- 原始消息 100 条；
- 摘要 `version=2`、`source=model`、`coveredCount=94`、3 个主题；
- 早期事实保留：“用户在高等数学中遇到困难，特别是辅助函数构造。”；
- 第 31 轮开始出现 dropped_messages，prompt `messages_used` 稳定在 59；
- summary 未阻塞后续聊天，所有轮次均成功。

### 5.2 5 / 8 / 15 / 30 轮

脚本：`tests/context/run-real-lengths.js`  
结果：`tests/results-stage24-real-lengths.json`

| 轮数 | 结果 | provider | used | summary_v | 早期事实 |
| --- | --- | --- | --- | --- | --- |
| 5 | PASS | glm | 9 | 0 | 正确 |
| 8 | PASS | glm | 15 | 0 | 正确 |
| 15 | PASS | glm | 29 | 0 | 正确 |
| 30 | PASS | glm | 59 | 0 | 正确 |

说明：5/8/15/30 均未发生裁剪，早期事实来自最近完整对话，不能据此宣称摘要被使用；摘要能力由 50 轮测试验证。

## 6. 摘要质量检查

- 保留用户背景：通过（50 轮摘要）；
- 保留早期薄弱点：通过；
- 保留多个主题：通过（3 个主题）；
- 保留未解决问题：通过；
- 摘要来源标记为 `model`：通过；
- 摘要失败保留原始历史：单元 Mock 通过；
- 摘要失败/超时真实网络场景：**NOT TESTED**；
- 摘要重复/冲突自动消解：单元合并测试通过，真实长对话未构造冲突。

## 7. 安全与异常

| 项目 | 状态 |
| --- | --- |
| 不保存 API Key | PASS（未涉及 Key） |
| 不删除原始聊天 | PASS（50 轮原文 100 条） |
| 损坏 JSON 隔离 | PASS（单元测试） |
| 非法 conversationId | PASS（单元测试） |
| 超长当前消息 | PASS（413） |
| 摘要失败不影响回复 | PASS（单元 Mock / server 测试） |
| 服务重启恢复 | PASS（stage24 浏览器刷新 + 单元持久化） |
| 真实进程异常退出 | NOT TESTED |
| 并发多标签写同一会话 | 部分覆盖（进程内锁；未做多进程测试） |

## 8. 回归

阶段九至二十三全部浏览器套件通过；阶段二十三模型中心 8/8；普通聊天、Agent、知乎、任务、番茄钟、纸条、签到、拖动、待机动作、UI 均未因上下文改造损坏。

## 9. 发布验证

- 0.24.0 发布包构建成功：`release/liu-kanshan-2.0-personal/`；ZIP 大小与 SHA-256 以 `release/SHA256.txt` 为准（避免把哈希写进包内造成自引用）。
- 发布包静态验收 `stage18`：**6/6 PASS**（版本 0.24.0、22 个 content scripts、仅 `storage` 权限、无 `.env`/`.data`/`node_modules`/`tests`；发布扩展加载、聊天、任务、页面读取、拖动）。
- 发布包扩展烟测 `package-smoke`：**PASS**（无 Key 时明确本地规则摘要）。
- 发布包包含 `agent-core/context/` 与 7 份 `STAGE24_*.md`。

## 10. 未完成 / 未测试

- 真实摘要 Provider 超时/断网：**NOT TESTED**（只有 Mock）。
- Chrome 浏览器：**NOT TESTED**（使用 Edge Headless）。
- 多进程/多实例同时写同一 conversationId：**NOT TESTED**。
- 供应商真实 token 计数校准：**NOT TESTED**（字符估算）。
- 前端上下文状态面板：**NOT IMPLEMENTED**（仅 `context_info`）。
- 真实任务状态提取在 50 轮中为 `null`：模型没有返回可验证 activeTask，当前仅保留结构，不应宣称已稳定识别任务。

## 11. 最终状态

| 项目 | 状态 |
| --- | --- |
| 动态最近对话 | PASS |
| 滚动摘要 | PASS（真实 50 轮 + 单元） |
| 早期信息保留 | PASS（50 轮） |
| 当前任务状态 | PARTIAL（模型/本地可生成，真实长对话任务为 null） |
| 指代理解 | PASS（真实 50 轮“辅助函数构造”；其他指代未穷举） |
| 主题隔离 | PARTIAL（摘要保留 3 主题；未构造强干扰测试） |
| Token 预算 | PASS（50 轮 prompt 有界；估算非精确） |
| 超预算处理 | PASS（413/裁剪/摘要） |
| 持久化 | PASS（文件 + 浏览器刷新） |
| 异常恢复 | PARTIAL（单元 Mock；真实故障未测） |
| 多模型兼容 | PARTIAL（预算读取 Manager；真实第三方未测） |
| 工具兼容 | PASS（Agent 套件回归） |
| 原功能回归 | PASS |
| 50 轮压力测试 | PASS |
