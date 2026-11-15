# 刘看山 AI 桌宠 · 阶段八 AI 测试报告

- 项目：刘看山 AI 桌宠 2.0
- 阶段：阶段八「AI 核心审计与基础优化」
- 测试日期：2026-11-13
- 版本：0.7.0
- 结论：**后端 Mock 单元测试 235/235 PASS；浏览器端到端（Mock Agent Core）45 PASS / 1 FAIL（既有缺陷）；真实模型测试 NOT TESTED（未消耗额度）。**

> 说明：本报告中凡标注「Mock」的测试都使用本地假后端或注入假 Provider，**没有调用任何真实模型**。Mock 通过不等于真实 API 通过，两者在本报告中严格分开记录。

---

## 一、测试环境

| 项目 | 值 |
| --- | --- |
| 操作系统 | Windows（开发机） |
| Node.js | 24.22.1（`engines: >=20`） |
| npm | 11.19.1 |
| 后端 | `agent-core/`，Express 4.22.3，监听 `127.0.0.1:3210` |
| 测试框架 | Node 内置 `node --test` |
| 浏览器 | Microsoft Edge headless + Chrome DevTools Protocol |
| 扩展 | 未打包源码目录直接加载（Manifest V3） |
| 假后端 | `tests/browser/mock-agent-core.js`（127.0.0.1:3210） |
| 真实模型 Key | 已配置在 `agent-core/.env`（本次未用于自动化测试） |

---

## 二、后端 Mock 单元测试

命令：

```powershell
cd agent-core
npm test
```

结果：**tests 235 / pass 235 / fail 0 / duration ≈1.0s，退出码 0。**

| 测试文件 | 覆盖内容 | 结果 |
| --- | --- | --- |
| `test/test-parse.js` | 代码围栏剥离、assistant 文本抽取、reply 校验、pet_state 非法/缺失回退 `idle`、超长拒绝 | PASS |
| `test/test-providers.js` | GLM/知乎请求体、超时、网络错误、额度码映射、1305 过载重试上限、外部取消、`usage` 归一化 | PASS |
| `test/test-router.js` | 六个场景全部路由到 `glm`，未知场景回退默认 | PASS |
| `test/test-context.js` | 消息条数/长度/角色/总量校验、scene 归一化、context 组装 | PASS |
| `test/test-quota.js` | 额度缓存、失败短缓存、fail-open、并发共享查询 | PASS |
| `test/test-fallback.js` | 三级降级、额度冷却、不可重试错误、`intent`/`request_id`/`usage` 透传 | PASS |
| `test/test-server.js` | `/health`、`/chat` 校验、总时限 504、短时去重、会话隔离、`/stats`、CORS/Host、错误脱敏 | PASS |
| `test/test-response.js` | 统一响应结构、字段回退、非法 provider/level、旧四字段兼容 | PASS |
| `test/test-conversation.js` | token 估算、相邻去重、按轮数/预算裁剪、会话隔离、TTL | PASS |
| `test/test-intent.js` | 6 类意图关键词、疑问句回退 `chat`、无匹配回退 `unknown` | PASS |
| `test/test-persona.js` | 人格配置读取/局部更新/重置、`getBaseRules()` 与阶段七提示词逐字一致 | PASS |
| `test/test-memory.js` | noop 存储、写入/读取/检索/删除、容量上限、默认不落盘 | PASS |
| `test/test-stats.js` | 计数、降级/超时、平均耗时、Token 仅有真实值才累加、脏数据归一、写盘恢复 | PASS |

### 2.1 模型路由 Mock 测试（对照阶段八 12.2 的 9 项要求）

| 要求场景 | 测试位置 | 结果 |
| --- | --- | --- |
| 1. GLM 正常返回 | `test-fallback.js`「主模型成功，不再调用知乎」 | PASS |
| 2. GLM 超时 | `test-providers.js` 超时用例 + `test-fallback.js` 失败后降级 | PASS |
| 3. GLM 额度不足 | `test-providers.js` 1113/1302/1308/429 映射；`test-fallback.js` 额度冷却 | PASS |
| 4. GLM 密钥错误 | `test-providers.js` `PROVIDER_NOT_CONFIGURED`；`test-fallback.js` 仍尝试知乎 | PASS |
| 5. GLM 失败、知乎成功 | `test-fallback.js`「主模型失败时降级到知乎」 | PASS |
| 6. GLM 与知乎均失败 | `test-fallback.js`「两个模型都失败时使用本地预设」 | PASS |
| 7. 两者失败后本地预设正常 | 同上，断言 `provider === "preset"`、`fallback_level === 3` | PASS |
| 8. `provider` 返回正确 | `test-fallback.js` / `test-server.js` 分字段断言 | PASS |
| 9. `fallback_level` 返回正确 | 1/2/3 三个分支均有断言 | PASS |

模型优先级在测试中**未被修改**：`SCENE_PROVIDERS` 仍全部指向 `glm`，知乎只作为第二级。

---

## 三、后端 HTTP 冒烟测试

| 项目 | 操作 | 结果 |
| --- | --- | --- |
| 启动 | `cd agent-core && node server.js` | PASS |
| 健康检查 | `GET /health` → `{"ok":true}` | PASS |
| 统计接口 | `GET /stats` → 空快照，`tokens.available:false`，无密钥字段 | PASS |
| 端口释放 | 停止进程后 3210 未被占用 | PASS |
| 统计落盘 | 冒烟期间未生成 `.data/stats.json`（无真实请求） | PASS |

---

## 四、浏览器端到端测试（Edge headless + Mock Agent Core）

> 全部使用 `tests/browser/mock-agent-core.js`，**不是真实模型**。

| 脚本 | 覆盖内容 | 结果 |
| --- | --- | --- |
| `node tests/browser/functional.js` | 桌宠显示/点击、聊天、九种姿态、任务、番茄钟、知识纸条、情绪签到、知乎提取、持久化 | **PASS 26 / FAIL 1** |
| `node tests/browser/agent-core.js` | 来源标签、三级降级、离线提示、慢响应重复提交、刷新恢复、知乎分析、本地功能不调用模型 | PASS 7 / FAIL 0 |
| `node tests/browser/edge-cases.js` | 重复注入、快速点击、多次开关、小窗口、损坏存储、扩展重载 | PASS 7 / FAIL 0 |
| `node tests/browser/phase8.js` | 清空对话两次确认、清空上下文、在途请求丢弃、任务数据隔离 | PASS 5 / FAIL 0 |

合计：**45 PASS / 1 FAIL**。

### 4.1 唯一 FAIL 项

| 项目 | 状态 | 说明 |
| --- | --- | --- |
| 今日任务文本修改 | FAIL | 阶段三起就没有任务文本编辑入口（双击无编辑框、无编辑按钮）。这是**既有功能缺口**，不属于阶段八引入，也未被本阶段修改。已记录，建议在后续阶段处理。 |

### 4.2 阶段八专项（`phase8.js`）

| 用例 | 结果 |
| --- | --- |
| 第一次点击「清空对话」只进入待确认状态，5 秒后自动取消 | PASS |
| 第二次点击清空聊天记录与多轮上下文，并重建欢迎语 | PASS |
| 清空后新消息的请求体只含当前 1 条消息 | PASS |
| 清空时在途的慢响应返回后被丢弃，不污染界面与上下文 | PASS |
| 清空对话不影响任务等其他本地数据 | PASS |

---

## 五、上下文管理测试

| 测试项 | 方式 | 结果 |
| --- | --- | --- |
| 单轮对话 | `test-server.js` + 浏览器首轮断言 `messages.length === 1` | PASS |
| 连续多轮 | `test-conversation.js`、浏览器 `agent-core.js` 两轮上下文 | PASS |
| 长对话 | `test-conversation.js` 预算裁剪、前端 12000 字符裁剪 | PASS |
| 页面刷新 | 浏览器「刷新后记录与上下文保留」 | PASS |
| 清空聊天 | 浏览器 `phase8.js` + `pet-storage.clearChat()` | PASS |
| 新建会话 | `test-conversation.js` 会话隔离、`normalizeSessionId` | PASS |
| 快速连续发送 | 浏览器「慢响应时重复提交不并发」+ `isSending` 防重入 | PASS |
| 多请求并发 | `test-server.js` 不同会话相同消息不被去重 | PASS |
| 上下文长度限制 | 前后端双重裁剪（8 轮 / 6000 token / 12000 字符） | PASS |
| 不同会话隔离 | `test-conversation.js` + `test-server.js` 去重隔离 | PASS |

---

## 六、安全测试

| 检查项 | 方式 | 结果 |
| --- | --- | --- |
| 前端不存在 API Key | grep `GLM_API_KEY|ZHIHU_ACCESS_SECRET|Authorization`，前端与 `background.js` 0 命中 | PASS |
| 日志不存在 API Key | 后端日志统一走 `redactValue`，`/stats` 输出不含密钥字段 | PASS |
| 模型异常不泄露堆栈 | 错误中间件只返回固定文案；`test-server.js` 断言 | PASS |
| 模型输出不当作 HTML 执行 | grep `innerHTML|outerHTML|insertAdjacentHTML|eval(|new Function(` 生产代码 0 命中；前端全部 `createElement + textContent` | PASS |
| 知乎文本不覆盖系统指令 | 知乎正文放入不可信分隔符，prompt 显式声明只作分析文本；`js/zhihu-reader.js` 只提取文本 | PASS |
| 非法 `pet_state` 被拦截 | 后端 `sanitizePetState` + 前端 `isValidState` 双保险 | PASS |
| 不执行模型返回的命令 | 回复只作为纯文本渲染，不存在命令执行路径 | PASS |
| 请求体/聊天内容不写入日志 | `/chat` 日志只记条数与字数；纯文本不入统计文件 | PASS |
| Host / CORS 限制 | `test-server.js` 403 用例 | PASS |
| 请求总时限与取消 | `test-server.js` 504 用例 + Provider 取消用例 | PASS |

---

## 七、成本控制测试

| 检查项 | 结果 |
| --- | --- |
| 本地功能（任务、番茄钟、纸条、情绪、姿态、设置）不调用模型 | PASS（`pet-replies.js` 本地规则 + 浏览器断言 `chatRequests()` 不增加） |
| 重复提交受控（2 秒去重 + `isSending` 防重入） | PASS |
| 请求次数统计正确 | PASS（`test-stats.js`） |
| 失败重试次数有限（仅 GLM 1305 最多 2 次） | PASS（`test-providers.js`） |
| 上下文不会无限增长 | PASS（双重裁剪） |
| 额度不足后进入冷却，不连续打空请求 | PASS（`test-fallback.js` 冷却用例） |
| 统计数据不会被标成真实 Token | PASS（无 usage 时 `available:false`） |

---

## 八、真实模型测试

| 项目 | 状态 | 说明 |
| --- | --- | --- |
| GLM 真实调用 | **NOT TESTED** | 本次阶段八未执行 `npm run test:real`，避免自动消耗免费额度。历史上（阶段六/七）`glm-4-flash` 真实调用曾通过，详见 `agent-core/README.md` 第十节。 |
| 知乎直答真实调用 | **NOT TESTED** | 近期额度已用尽（历史上返回 429 / `insufficient_quota`），恢复时间未知。 |
| 三级降级真实链路 | **NOT TESTED** | 需要真实模型失败才可触发，Mock 已覆盖逻辑分支。 |
| 真实 Token 统计 | **NOT TESTED** | 取决于供应商是否返回 `usage`；代码在缺失时标记 `unavailable`。 |

复跑方式（会消耗额度，需用户自行确认）：

```powershell
cd agent-core
npm run test:real
```

脚本会逐项输出 `PASS / FAIL / NOT TESTED`，不打印 Key 与完整消息。

---

## 九、未测试项目

| 项目 | 状态 | 原因 |
| --- | --- | --- |
| 真实 GLM / 知乎调用与降级链路 | NOT TESTED | 未执行，避免消耗额度；需用户确认后运行 `npm run test:real` |
| Chrome（非 Edge）实机 | NOT TESTED | 本机仅用 Edge headless 验证；两者同为 Chromium MV3，风险低但未实测 |
| 长时间（数小时）稳定性 / 内存 | NOT TESTED | 需要长跑，本阶段未安排 |
| 多用户 / 云端部署 | BLOCKED | 明确不在本阶段范围（单用户本地模式） |
| 番茄钟整分钟真实计时 | PASS（既有 `functional.js`） | 已包含在 26 项内 |
| 人格设置 UI、长期记忆落盘、主动交互 | BLOCKED | 明确属于后续阶段（阶段九及以后） |

---

## 十、已发现问题

1. **既有缺陷：今日任务没有文本编辑入口**（`functional.js` FAIL）。阶段八未改动任务模块，建议后续补一个编辑按钮或双击编辑。
2. **模型标识偏差**：`.env` 未设置 `GLM_MODEL`，实际主模型为 `glm-4-flash`；`glm-4.7-flash` 高峰期常返回 1305。已按用户确认保留默认值，并在 `AI_ARCHITECTURE.md` 与 `README.md` 注明原因与切回方法。
3. **知乎额度已用尽**：额度接口此前返回 `RemainingQuota=0`，在恢复前知乎备用会被额度监控跳过，直接进入本地预设。这是账户状态，不是代码缺陷。
4. **知乎 JSON 遵循较弱**：历史真实调用曾返回自然语言，被正确判为 `INVALID_RESPONSE` 并降级，不会把散文当成功。
5. **真实模型链路尚未在本阶段复测**：Mock 全绿不代表真实 API 全绿，见第八节。

---

## 十一、阶段八验收清单（24 项）

| # | 验收项 | 状态 | 依据 |
| --- | --- | --- | --- |
| 1 | GLM-4.7-Flash 仍然是主模型 | PASS（有偏差说明） | 路由仍全部指向 `glm`；实际模型为 `glm-4-flash`，用户已确认保留并记录原因 |
| 2 | 知乎直答仍然是辅助模型 | PASS | 仅在 GLM 失败后作为第 2 级 |
| 3 | 本地预设回复仍然是第三级降级 | PASS | `test-fallback.js` 预设分支 |
| 4 | 原有模型调用逻辑没有被破坏 | PASS | 235 个后端用例 + 7 个接入用例 |
| 5 | 多轮上下文正常 | PASS | 浏览器两轮上下文、刷新恢复 |
| 6 | 上下文长度受到控制 | PASS | 前端 8 轮/12000 字符 + 后端 6000 token |
| 7 | 不同会话不会互相污染 | PASS | `test-conversation.js` / 去重隔离 |
| 8 | 统一 AI 响应处理完成 | PASS | `response.js` + `test-response.js` |
| 9 | `pet_state` 白名单有效 | PASS | 后端回退 `idle`、前端 `isValidState` |
| 10 | `intent` 字段或接口已合理预留 | PASS | `intent.js`，无法识别返回 `unknown` |
| 11 | `provider` 和 `fallback_level` 正确 | PASS | 分字段断言 |
| 12 | 模型异常处理正常 | PASS | 9 类错误码 + 冷却 + 安全文案 |
| 13 | 请求超时有效 | PASS | Provider 超时 + 30 秒总时限 504 |
| 14 | 并发处理正常 | PASS | 防重入、队列、会话隔离 |
| 15 | 不存在无限重试 | PASS | 仅 1305 最多 2 次 |
| 16 | 本地功能不产生不必要的模型调用 | PASS | 本地规则 + 浏览器断言 |
| 17 | 模型调用统计正常 | PASS | `/stats` + `test-stats.js` |
| 18 | 没有伪造 Token 数据 | PASS | 无 usage 时 `available:false` |
| 19 | API Key 没有进入前端 | PASS | grep 0 命中 |
| 20 | 原有九种姿态正常 | PASS | `functional.js` 姿态用例 |
| 21 | 原有桌宠功能正常 | PASS | 26 项功能回归 |
| 22 | Chrome 和 Edge 兼容性没有退化 | PASS（Edge 验证） | Chromium MV3，Chrome 未实机 |
| 23 | Mock 测试通过 | PASS | 235 + 45 |
| 24 | 文档更新完成 | PASS | `README.md` / `AI_ARCHITECTURE.md` / 本报告 / `agent-core/README.md` |

---

## 十二、如何复跑

```powershell
# 1. 后端 Mock 单元测试（不消耗额度）
cd agent-core
npm test

# 2. 浏览器端到端（Mock 后端，不消耗额度）
cd ..
node tests/browser/functional.js
node tests/browser/agent-core.js
node tests/browser/edge-cases.js
node tests/browser/phase8.js

# 3. 真实模型（会消耗额度，需自行确认）
cd agent-core
npm run test:real
```

浏览器脚本结果会写入 `tests/browser/results-*.json`，失败截图在 `tests/browser/shots/`。
