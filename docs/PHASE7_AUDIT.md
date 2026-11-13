# 阶段七审计报告（前端接入 Agent Core）

> 审计时间：2026-11-13  
> 审计范围：仓库根目录前端 + `agent-core/` 阶段六后端。  
> 原则：以实际代码和已通过测试的配置为准，不按提示词猜测。
>
> **说明：本文是接入前的现状审计，其中“没有 background Service Worker / 聊天完全本地 / 没有 host_permissions”等描述仅代表修改前的版本。阶段七实施后的实际架构与测试结果见 [PHASE7_TEST_REPORT.md](PHASE7_TEST_REPORT.md) 和根目录 [README](../README.md)。**

## 1. 当前前端架构

- Manifest V3，版本 `0.5.0`，权限只有 `storage`。
- **没有 background service worker**，没有任何 `host_permissions`。
- 唯一 content script 运行在 `https://www.zhihu.com/*`，注入顺序：
  1. `js/pet-state.js`（九种姿态、状态订阅）
  2. `js/pet-storage.js`（`chrome.storage.local` 封装与归一化）
  3. `js/pet-replies.js`（12 条本地正则回复）
  4. `js/pomodoro.js`
  5. `js/zhihu-reader.js`（用户主动点击后读取正文，最多 8000 字符）
  6. `js/summary.js`（纯本地规则摘要）
  7. `js/content.js`（DOM、面板、聊天、页面辅助）
- 聊天完全本地：`sendMessage()` 同步调用 `LiuKanshanReplies.getReply()`，260ms 后用 `setTimeout` 显示回复并切到 `happy_wave`。
- 聊天记录**没有持久化**，刷新页面后只剩欢迎语。
- 知乎分析完全本地：`runPageSummary()` → `LiuKanshanSummary.generateLocalSummary()`。
- 不使用 `innerHTML` 渲染消息，统一 `textContent`。
- 未使用远程脚本/CDN。

## 2. 当前后端架构

- Node.js + Express 4，ES Modules，监听 `127.0.0.1:3210`。
- `server.js`：Host 校验、CORS 白名单、JSON 体积限制、`/health`、`/chat`、统一错误格式。
- `router.js`：所有已知场景（`emotion/study/zhihu/chat/task/knowledge`）主模型均为 `glm`。
- `fallback.js`：`GLM → 知乎 → presets.json` 三级降级；返回
  `{ reply, pet_state, provider, fallback_level }`。
- `quota-monitor.js`：调用知乎前检查剩余额度，默认低于 50 次跳过。
- `context.js`：`messages` 最多 20 条、单条 8000 字符、总计 20000 字符。
- `providers/parse.js`：严格解析模型输出 JSON，`pet_state` 必须命中九种白名单。
- 测试：`agent-core/test/*` 全部使用 Mock，不消耗真实额度。

## 3. GLM Provider 实际配置

| 项 | 实际值 |
| --- | --- |
| 代码文件 | `agent-core/providers/glm.js` |
| API 根地址 | `https://open.bigmodel.cn/api/paas/v4` |
| 请求路径 | `/chat/completions` |
| 默认模型 | **`glm-4-flash`**（`config.js` 默认值） |
| `.env` 是否覆盖 `GLM_MODEL` | 否 |
| 密钥变量 | `GLM_API_KEY` |
| 超时 | 单次请求 12000ms；排队 12000ms |
| 队列 | 并发 1，每 1000ms 最多启动 2 个 |
| thinking | 默认 `disabled` |
| JSON 模式 | 默认开启 `response_format: { type: "json_object" }` |
| 重试 | 仅对上游 1305 平台过载重试 2 次 |

**重要差异**：提示词要求“主模型 GLM-4.7-Flash”，但阶段六实际配置默认是
`glm-4-flash`，`.env` 没有设置 `GLM_MODEL`，代码注释也明确说明
`glm-4.7-flash` 高峰期常返回 1305。按“以已验证代码为准”的要求，本阶段
**不擅自改模型名**，前端来源标签使用“GLM 主模型”，README 中如实说明。

## 4. 知乎 Provider 实际配置

| 项 | 实际值 |
| --- | --- |
| 代码文件 | `agent-core/providers/zhihu.js` |
| API 根地址 | `https://developer.zhihu.com` |
| 对话路径 | `/v1/chat/completions` |
| 额度路径 | `/api/v1/quota?APIIDs=zhida_openai` |
| 模型 | `zhida-fast-1p5` |
| 密钥变量 | `ZHIHU_ACCESS_SECRET` |
| 鉴权头 | `Authorization: Bearer` + `X-Request-Timestamp`（秒级） |
| 超时 | 对话 5000ms；额度 5000ms |
| 额度阈值 | 剩余 ≤ 50 次时跳过知乎 |

## 5. 当前模型路由与降级顺序

1. `router.getPrimaryProvider(scene)` → 所有场景 `glm`。
2. 第一级：GLM；失败后进入第二级。
3. 第二级：知乎直答；调用前先过额度检查。
4. 第三级：`presets.json` 本地预设，`provider: "preset"`、`fallback_level: 3`。

顺序正确，**不需要重写**。

## 6. `/chat` 实际请求格式

```http
POST http://127.0.0.1:3210/chat
Content-Type: application/json

{
  "scene": "chat",
  "messages": [
    { "role": "user", "content": "你好" }
  ]
}
```

- `scene`：非空字符串，≤64 字符；未知场景由 router 安全回退到 `chat`。
- `messages`：非空数组，≤20 条；`role` 只允许 `system/user/assistant`；
  单条 ≤8000 字符；合计 ≤20000 字符；不允许额外字段。
- 不接收 provider、模型名、API Key。

## 7. `/chat` 实际响应格式

成功：

```json
{
  "reply": "……",
  "pet_state": "happy_wave",
  "provider": "glm",
  "fallback_level": 1
}
```

- `provider` 实际取值：`glm` / `zhihu` / `preset`。
- `fallback_level`：`1` / `2` / `3`。
- `reply`：非空字符串，≤1000 字符；`pet_state` 必须在九种白名单内。
- 失败：HTTP 4xx/5xx + `{ "error": { "code", "message" } }`，无堆栈、无密钥。

`GET /health` 返回 `{ "ok": true }`。

## 8. 前后端目前是否已连接

**没有连接。** 前端没有任何网络请求、没有 background、没有 Agent Core 地址，
聊天和知乎摘要都是本地实现。“阶段六双模型后端”目前只能通过 curl/测试脚本访问。

## 9. 接入前端需要修改的文件

| 文件 | 操作 | 说明 |
| --- | --- | --- |
| `manifest.json` | 修改 | 增加 `background.service_worker`、`host_permissions: http://127.0.0.1:3210/*` |
| `background.js` | 新增 | Service Worker 转发 `/health`、`/chat`，超时、取消、响应校验 |
| `js/agent-api.js` | 新增 | 页面侧统一 API：发消息、超时、字段校验、错误归一化 |
| `js/content.js` | 修改 | 聊天改走 Agent Core；上下文；来源标签；加载态；知乎分析接模型 |
| `js/pet-storage.js` | 修改 | 新增聊天展示记录/模型上下文读写 |
| `js/pet-replies.js` | 修改 | 新增“本地功能查询”入口，任务/番茄钟/情绪仍本地回答 |
| `css/pet.css` | 修改 | 加载点、来源标签、错误气泡、禁用态样式 |
| `agent-core/server.js` | 最小修改 | 允许扩展 Service Worker 的 `chrome-extension://` 来源（精确回显，不用 `*`） |
| `agent-core/config.js` | 最小修改 | 新增扩展来源开关与可选扩展 ID 白名单 |
| `agent-core/prompts.js` | 最小修改 | 知乎/学习场景放宽回复长度；知乎场景加入结构化分析与提示词注入防护 |
| `agent-core/test/test-server.js` | 修改 | 增加扩展来源 CORS 测试 |
| `agent-core/.env.example` | 修改 | **删除真实 GLM Key**，改为占位符；补充扩展来源说明 |
| `README.md` | 修改 | 阶段七启动方式、模型来源、隐私与已知问题 |
| `tests/browser/*` | 修改/新增 | Mock Agent Core、聊天/降级/离线/回归测试 |

## 10. 跨域、权限、超时与通信风险

1. **CORS 实测**：MV3 Service Worker 请求 `127.0.0.1` 时，实测请求头带
   `Origin: chrome-extension://<扩展ID>`，`Sec-Fetch-Mode: cors`，且因
   `host_permissions` 不触发 OPTIONS 预检。现有后端只白名单
   `https://www.zhihu.com`，会返回 403，必须做最小兼容。
2. **不能用 `Access-Control-Allow-Origin: *`**；方案是精确回显该扩展来源，
   并提供可选的扩展 ID 白名单。CORS 不是身份认证，服务仍只监听回环地址。
3. **扩展 ID 不稳定**：未打包扩展的 ID 由路径派生，不能硬编码到 `.env`；
   因此默认允许 `chrome-extension://` 协议来源，可用 `ALLOWED_EXTENSION_IDS` 收紧。
4. **Service Worker 生命周期**：MV3 空闲会被回收；长请求可能遇到
   “message port closed”。前端必须把这种情况归一化为“AI 服务未连接/请求中断”，
   不能崩溃，也不能自动重发（避免重复消耗额度）。
5. **前端超时**：后端最坏情况为 GLM 排队 12s + 请求 12s + 过载重试 + 知乎 5s。
   前端固定 20s 容易误判超时。本阶段使用 35s，并在超时后发送取消消息。
6. **上下文长度**：后端单条上限 8000 字符。知乎正文 8000 字符 + 指令会超限，
   必须在前端再截断（计划 7200 字符正文 + 标题/指令）。
7. **提示词冲突**：阶段六 `BASE_RULES` 要求 `reply ≤ 60 个汉字`，无法生成
   完整知识卡片。需要对 `prompts.js` 做最小调整：闲聊仍 60 字，学习和知乎
   分析允许更长，但不超过后端 1000 字硬上限。
8. **安全**：`.env.example` 当前含有一串真实格式的 GLM Key，属于敏感信息泄露，
   本阶段必须替换为占位符；`.env` 已被 `.gitignore` 忽略。
9. **模型名差异**：实际默认 `glm-4-flash`，不是 `glm-4.7-flash`；前端不得伪造标签。
10. **请求并发**：原聊天没有防重复提交；本阶段增加 `isSending` 请求锁与请求序号，
    旧响应不得覆盖新状态。

## 11. 阶段六是否存在重大阻塞问题

没有需要大规模重构的问题。需要且仅需要三处最小后端改动：

1. CORS 兼容扩展来源；
2. 提示词放宽知乎/学习场景回复长度并加入结构化格式；
3. 测试与 `.env.example` 安全修正。

模型主备顺序、Provider 实现、降级逻辑、接口字段均保持不变。
