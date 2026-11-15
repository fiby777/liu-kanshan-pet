# 刘看山 Agent Core（0.18.0 个人版）

> **当前版本 0.18.0。** 本 README 的第 1–12 节保留阶段八结构说明，部分旧端点/测试数字已过时；当前完整端点、模块与安全边界以 [AI_ARCHITECTURE.md](../AI_ARCHITECTURE.md)、[docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) 和 [README](../README.md) 为准。

这是刘看山 AI 桌宠的**独立后端**，负责“接收消息 → 选择模型 → 调用智谱 GLM / 知乎直答 → 失败自动降级 → 返回结构化回复”。当前提供 `/health`、`/chat`、`/summary`、`/learn`、`/memory/analyze`、`/intent`、`/stats` 等接口。

它**不修改**浏览器扩展的任何界面代码，也不直接操作桌宠、番茄钟、今日任务或 Chrome Storage。浏览器扩展只通过 Background Service Worker 访问 `http://127.0.0.1:3210`。

> **后端不会随扩展自动启动**，使用 AI 功能前需手动运行 `npm start`。发布包不包含 `.env` 与 `.data`。

---

## 一、目录结构

```text
agent-core/
├─ package.json          # ESM、依赖、npm 脚本
├─ package-lock.json     # 锁定依赖版本
├─ .env.example          # 环境变量模板（可提交 Git）
├─ .env                  # 你自己的密钥（绝不提交 Git）
├─ env.js                # 最先加载 .env
├─ config.js             # 端口、超时、限额、白名单、上下文/统计配置
├─ server.js             # Express 服务：/health、/chat、/stats、CORS、Host 校验、总时限、短时去重
├─ router.js             # 场景 → 主模型
├─ context.js            # 消息规范化 + system 合并
├─ conversation.js       # 阶段八：短期上下文裁剪（token 预算 + 轮数）
├─ response.js           # 阶段八：统一响应结构与校验
├─ persona.js            # 阶段八：人格配置入口（名称/身份/性格/说话风格/互动原则/禁止行为）
├─ intent.js             # 阶段八：本地规则意图识别（不额外调用模型）
├─ memory.js             # 阶段八：记忆接口预留（默认 noop）
├─ stats.js              # 阶段八：本地调用统计（.data/stats.json）
├─ prompts.js            # 场景提示词（业务提示词只在这里）
├─ quota-monitor.js      # 知乎额度缓存与 fail-open
├─ fallback.js           # 主模型 → 备用模型 → 本地预设（含额度冷却）
├─ presets.json          # 离线兜底短句（31 条）
├─ providers/
│  ├─ errors.js          # 统一 AppError 与 9 个错误码
│  ├─ parse.js           # 两层解析：HTTP 响应 + 模型 JSON 白名单（pet_state 非法回退 idle）
│  ├─ glm.js             # 智谱 GLM Provider（主模型）+ 队列/限流/取消/max_tokens
│  └─ zhihu.js           # 知乎直答 Provider（备用模型）+ 额度查询 + 取消
└─ test/
   ├─ test-parse.js      # 解析与白名单
   ├─ test-providers.js  # 两个 Provider 的请求、错误码、取消
   ├─ test-router.js     # 场景路由
   ├─ test-context.js    # 消息规范化
   ├─ test-quota.js      # 知乎额度监控
   ├─ test-fallback.js   # 三级降级、额度冷却、intent/request_id
   ├─ test-server.js     # HTTP 接口、总时限、去重、/stats
   ├─ test-response.js   # 统一响应结构
   ├─ test-conversation.js # 上下文裁剪
   ├─ test-intent.js     # 意图识别
   ├─ test-persona.js    # 人格配置与提示词一致性
   ├─ test-memory.js     # 记忆接口
   ├─ test-stats.js      # 调用统计
   └─ real-api-test.js   # 真实 API 手动测试（不在 npm test 内）
```

---

## 二、环境要求

| 项目 | 要求 |
| --- | --- |
| Node.js | 20 或更高（开发机为 24.22.1） |
| npm | 随 Node 安装即可（开发机为 11.19.1） |
| 操作系统 | Windows / macOS / Linux 均可，下面以 Windows PowerShell 为例 |

检查版本（在 PowerShell 里执行）：

```powershell
node -v
npm -v
```

预期：`node -v` 输出 `v20` 以上；`npm -v` 输出 `10` 或 `11` 以上。

---

## 三、安装依赖

```powershell
cd "C:\Users\郑铄林\Desktop\liu-kanshan-pet\agent-core"
npm install
```

预期：出现 `added ... packages`，目录下生成 `node_modules/`。

本项目只依赖三个包，版本已固定：

- `express@4.22.3`
- `dotenv@18.0.10`
- `p-queue@8.1.1`

> 不要额外安装 node-fetch 等包。Node 20 自带 `fetch`。

---

## 四、配置 `.env`（密钥只放在这里）

1. 复制模板：

```powershell
cd "C:\Users\郑铄林\Desktop\liu-kanshan-pet\agent-core"
Copy-Item .env.example .env
```

2. 用记事本打开：

```powershell
notepad .env
```

3. 按下面说明填写（**不要把密钥发到聊天窗口、不要截图、不要提交 Git**）：

```dotenv
# 智谱 GLM 的 API Key（主模型，必填；https://bigmodel.cn/usercenter/proj-mgmt/apikeys）
GLM_API_KEY=你的智谱密钥

# 知乎直答的 Access Secret（备用模型，可选；不填也能运行）
# ZHIHU_ACCESS_SECRET=你的知乎密钥

# 服务端口，默认 3210
PORT=3210

# 允许跨源访问的前端来源，多个用英文逗号分隔
ALLOWED_ORIGINS=https://www.zhihu.com

# 默认允许任意 chrome-extension:// 来源（精确回显，不使用 *）
# 如需收紧，可只允许指定扩展 ID：
# ALLOWED_EXTENSION_IDS=你的扩展ID
# 或完全关闭扩展来源：
# ALLOW_CHROME_EXTENSION_ORIGINS=off

# 知乎剩余额度低于等于该值时跳过知乎
ZHIHU_QUOTA_THRESHOLD=50
```

可选配置（不填就用默认值）：

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `GLM_TIMEOUT_MS` | 12000 | GLM 单次请求执行超时 |
| `GLM_QUEUE_TIMEOUT_MS` | 12000 | GLM 排队等待超时 |
| `GLM_THINKING` | `disabled` | 设为 `enabled` 开启深度思考（更慢） |
| `GLM_JSON_MODE` | 开启 | 设为 `off` 关闭 `response_format` |
| `ZHIHU_TIMEOUT_MS` | 5000 | 知乎单次请求超时 |
| `ZHIHU_QUOTA_TIMEOUT_MS` | 5000 | 额度查询超时 |
| `ZHIHU_QUOTA_CACHE_MS` | 300000 | 额度成功缓存 5 分钟 |
| `ZHIHU_QUOTA_FAILURE_CACHE_MS` | 30000 | 额度失败短缓存 30 秒 |
| `GLM_BASE_URL` / `GLM_MODEL` | 官方地址 / `glm-4-flash` | 一般不用改 |
| `ZHIHU_BASE_URL` / `ZHIHU_MODEL` | 官方地址 / `zhida-fast-1p5` | 一般不用改 |
| `ALLOW_CHROME_EXTENSION_ORIGINS` | 开启 | 设为 `off` 拒绝所有扩展来源 |
| `ALLOWED_EXTENSION_IDS` | 空（允许任意扩展 ID） | 逗号分隔的扩展 ID 白名单 |

4. 保存并关闭记事本。

5. 确认 `.env` 不会被提交：

```powershell
cd "C:\Users\郑铄林\Desktop\liu-kanshan-pet"
git check-ignore -v agent-core/.env
```

预期：输出含 `.gitignore` 与 `agent-core/.env` 的一行。若没有输出，说明 `.gitignore` 被改坏了，请先修好再继续。

**安全提醒**

- API Key 只从环境变量读取，代码里没有任何硬编码密钥。
- 日志只记录错误码、Provider、耗时等，不打印 Key、Authorization、完整消息。
- 如果密钥曾经泄露（贴到聊天、截图、提交 Git），请立刻去平台重置。

---

## 五、启动服务

```powershell
cd "C:\Users\郑铄林\Desktop\liu-kanshan-pet\agent-core"
npm start
```

预期输出类似：

```text
[agent-core] 未检测到任何模型密钥，所有回复都会走本地预设
[agent-core] 服务已启动：http://127.0.0.1:3210
[agent-core] 仅监听本机回环地址，公网与局域网无法直接访问
```

- 服务**只监听 127.0.0.1**，同一局域网的其它设备访问不到，公网更访问不到。
- 没有配置任何密钥也能启动，只是请求会走本地预设兜底，并在日志里提示未配置。
- 停止服务：在该窗口按 `Ctrl + C`。

### 健康检查（另开一个 PowerShell 窗口）

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:3210/health"
```

预期：

```text
ok
----
True
```

（返回 JSON `{"ok":true}`。不包含密钥、额度、环境变量。）

---

## 六、调用 `/chat`

### 6.1 用 PowerShell 发一条消息

```powershell
$body = @{
  scene    = "emotion"
  messages = @(
    @{ role = "user"; content = "今天有点累" }
  )
} | ConvertTo-Json -Depth 5

$bytes = [System.Text.Encoding]::UTF8.GetBytes($body)

Invoke-RestMethod -Uri "http://127.0.0.1:3210/chat" `
  -Method Post `
  -ContentType "application/json; charset=utf-8" `
  -Body $bytes
```

预期返回（内容会变化）：

```json
{
  "reply": "那就先休息一会儿吧。",
  "pet_state": "tired",
  "intent": "emotion",
  "provider": "glm",
  "fallback_level": 1,
  "metadata": { "request_id": "b6f1c1a0-6d7e-4b0b-9d3e-9c0f1f5a2e11" },
  "usage": { "available": false, "reason": "unavailable" }
}
```

字段含义：

| 字段 | 含义 |
| --- | --- |
| `reply` | 给用户看的中文回复（安全字符串，已去除首尾空白） |
| `pet_state` | 建议姿态，只能是九种之一：`idle observing thinking focus happy_wave worried_hold tired rest note_push`；非法值回退 `idle` |
| `intent` | 阶段八新增，供后续人格/记忆模块使用：`chat study task timer knowledge emotion unknown`；无法可靠识别时返回 `unknown` |
| `provider` | 实际回答者：`glm` / `zhihu` / `preset`（由后端真实调用结果决定） |
| `fallback_level` | 1=主模型成功，2=备用模型成功，3=本地预设兜底 |
| `metadata.request_id` | 本次请求标识；前端传入则沿用，否则后端生成 UUID |
| `usage` | 供应商真实 Token 用量；供应商未返回时为 `{ available: false, reason: "unavailable" }`，**绝不伪造** |

请求体可选字段：

| 字段 | 说明 |
| --- | --- |
| `request_id` | 前端请求标识（≤64 字符），用于日志与排查 |
| `session_id` | 会话标识（≤64 字符，缺省 `default`），仅用于短时去重隔离 |

### 6.2 可用的 `scene`

`emotion` `study` `zhihu` `chat` `task` `knowledge`，以及任何其它字符串（未知场景默认按 `glm` 主模型处理）。

### 6.3 请求限制

| 限制 | 值 |
| --- | --- |
| 请求体大小 | 64KB |
| 消息条数 | 最多 20 条 |
| 单条消息 | 最多 8000 字符 |
| 全部消息合计 | 最多 20000 字符 |
| 上下文裁剪 | 后端第二道：最近 8 轮（16 条）+ 约 6000 token 预算，保留 system 提示词 |
| 单次聊天总时限 | 30 秒（`CHAT_DEADLINE_MS`），超时返回 504 与安全文案 |
| 短时去重 | 同一 `session_id` + 同一条消息 2 秒内重复提交，直接复用上次结果，不再消耗额度 |
| 单次回复长度 | 最多 1000 码点，超出截断 |

超出限制返回 HTTP 413 或 400，错误格式统一为：

```json
{ "error": { "code": "INVALID_REQUEST", "message": "请求参数不合法" } }
```

错误响应不会包含 Key、堆栈、模型原始报错。

`GET /stats` 返回本地调用统计（总请求、各 provider 次数、降级次数、超时次数、平均耗时、Token 可用性），不含任何聊天正文或密钥。

---

## 七、运行测试

### 7.1 Mock 测试（默认，绝不调用真实模型）

```powershell
cd "C:\Users\郑铄林\Desktop\liu-kanshan-pet\agent-core"
npm test
```

预期：235 个用例全部 PASS，最后 `fail 0`，退出码 0（阶段八新增 6 个测试文件）。

只跑某个文件：

```powershell
node --test test/test-fallback.js
```

### 7.2 真实 API 测试（手动、会消耗额度）

先确认 `.env` 已填好，然后：

```powershell
npm run test:real
```

- 每个 Provider 只发一条极短消息（“在吗”）。
- 没有配置密钥的项显示 `NOT TESTED`。
- 不打印 Key、Authorization、完整消息。
- 有失败时退出码为 1。

**注意：Mock 测试通过 ≠ 真实 API 通过。真实结果以本脚本输出为准。**

---

## 八、安全设计说明

1. 只监听 `127.0.0.1`，拒绝公网/局域网访问。
2. CORS 使用白名单（`ALLOWED_ORIGINS`），**从不**返回 `Access-Control-Allow-Origin: *`；不在白名单的来源返回 403。扩展 Service Worker 的 `chrome-extension://` 来源默认被精确回显，可用 `ALLOWED_EXTENSION_IDS` 或 `ALLOW_CHROME_EXTENSION_ORIGINS=off` 收紧。
3. 校验 `Host` 头只允许 `127.0.0.1`、`localhost`、`::1`，缓解 DNS 重绑定。
4. 只接受 `Content-Type: application/json`。
5. 日志脱敏：`key/secret/token/authorization/cookie/password/access` 字段不打印，字符串截断 200 字。
6. 错误对外只返回固定安全文案，内部原因保留在 `cause` 里。
7. 每次模型调用都有超时；整个聊天请求另有 30 秒总时限，超时会中止上游请求（`AbortController`），返回 504 与固定文案。
8. 统计数据只写入 `.data/stats.json`（已被 `.gitignore` 忽略），只含计数与耗时，**不含聊天正文、密钥或用户标识**。

### 关于“本地访问令牌”

目前**没有**令牌认证。CORS 只能阻止“浏览器里的其它网页”随便调用，不能阻止本机上任意程序直接访问 `127.0.0.1:3210`。

如果以后要加本地令牌，需要先确认：

- 为什么需要：防止本机其它软件盗用你的模型额度。
- 如何生成：随机 32 字节，写入 `.env` 的 `AGENT_TOKEN`。
- 如何存储：只存在 `.env`，前端存 `chrome.storage.local`。
- 如何传递：前端加 `Authorization: Bearer <token>` 或自定义头。
- 影响：会改变接口认证约定，需要同步改前端和测试。

**这一步尚未实施，必须等你确认后才做。**

---

## 九、常见问题

### 9.1 `EADDRINUSE: address already in use 127.0.0.1:3210`

3210 端口被占用。先找占用进程：

```powershell
Get-NetTCPConnection -LocalPort 3210 -State Listen |
  Select-Object -ExpandProperty OwningProcess |
  ForEach-Object { Get-Process -Id $_ }
```

确认是自己之前的 node 进程后结束它：

```powershell
Stop-Process -Id <上面显示的进程号>
```

或者临时换端口（改 `.env` 里的 `PORT`，同时前端地址也要改）。

### 9.2 返回 403

- 浏览器来源不在 `ALLOWED_ORIGINS` 里：把来源加到 `.env`，重启服务。
- 用了 `localhost:3210` 之外的 Host：请统一用 `127.0.0.1`。

### 9.3 一直是 `fallback_level: 3`（本地预设）

说明两个模型都没成功。看启动窗口日志里的 `code`，常见原因：

- `PROVIDER_NOT_CONFIGURED`：`.env` 没填或没重启。
- `QUOTA_EXCEEDED`：额度/频率用尽。
- `TIMEOUT`：网络慢或服务不稳定。
- `INVALID_RESPONSE`：模型没有按 JSON 格式输出（会被判为失败，不会假装成功）。

### 9.4 PowerShell 中文乱码

上面的示例已经把请求体转成 UTF-8 字节。如果仍乱码，确认 PowerShell 版本，或改用 Git Bash / curl。

### 9.5 `npm test` 报找不到测试

请确认在 `agent-core` 目录下执行，且 Node 为 20+。测试脚本显式列出 7 个 `test-*.js` 文件（故意不包含 `real-api-test.js`，避免误调真实 API）。

### 9.6 GLM 报鉴权失败、限流或模型不存在

先看 `npm run test:real` 打印的 `code=` 和 `upstreamCode=`：

| 现象 | 含义 | 处理 |
| --- | --- | --- |
| `PROVIDER_HTTP_ERROR status=401`，`upstreamCode=1000/1001` | 密钥无效或没带 | 到 https://bigmodel.cn/usercenter/proj-mgmt/apikeys 重新复制完整密钥（形如 `xxxxxxxx.yyyyyyyy`，含中间的点），填到 `GLM_API_KEY`，重启服务 |
| `QUOTA_EXCEEDED`，`upstreamCode=1113` | 账户欠费 | 到智谱控制台检查余额；`glm-4-flash` 本身免费，但仍需账户状态正常 |
| `QUOTA_EXCEEDED`，`upstreamCode=1302/1308` | 并发或用量受限 | 稍后重试；本服务已用队列把并发压到 1、每秒最多 2 个 |
| `PROVIDER_HTTP_ERROR`，`upstreamCode=1305` | 平台过载（不是额度问题） | 自动重试 2 次仍失败才会降级；可稍后重试，或确认 `GLM_MODEL=glm-4-flash` |
| `PROVIDER_HTTP_ERROR`，`upstreamCode=1211` | 模型名不存在 | 确认 `GLM_MODEL=glm-4-flash` |
| `PROVIDER_HTTP_ERROR`，`upstreamCode=1261` | 提示词超长 | 缩短消息；本项目已限制单条 8000 字、合计 20000 字 |
| `INVALID_RESPONSE` | 模型没按 JSON 输出 | 线上会自动降级到知乎或本地预设，不会把散文当成功 |

本项目默认给 GLM 传 `response_format: {"type":"json_object"}` 并要求关闭 thinking，能显著提高 JSON 遵循率；如果换成不支持这两个参数的模型，把 `GLM_JSON_MODE=off`、`GLM_THINKING=disabled` 写进 `.env`。

---

## 十、真实 API 实测记录与已知问题（2026-11-13 更新）

架构变更：2026-11-13 起主模型改为**智谱 GLM**（免费），删除讯飞 Spark；知乎直答保留为**备用模型**。正常路径不会调用知乎。默认模型为 `glm-4-flash`；`glm-4.7-flash` 在高峰期经常返回 1305（平台过载），如要使用可通过 `GLM_MODEL` 切换。

1. **Spark 已移除**：此前真实调用返回 `11200 AppIdNoAuthError`，原因是 HTTP 接口需要控制台的 **APIPassword**，而不是 `APIKey:APISecret`。按方案 B，相关文件与依赖配置已删除。
2. **GLM 真实调用已通过（2026-11-13）**：`glm-4-flash` 返回 HTTP 200，`provider=glm`，JSON 解析成功；`glm-4.7-flash` 当时持续返回 1305（平台过载），因此默认模型改为 `glm-4-flash`，并对 1305 做最多 2 次自动重试。Mock 测试全部通过不代表真实 API 通过，脚本会如实标记 `PASS / FAIL / NOT TESTED`。
3. **知乎额度已用尽**：额度接口返回 `TotalQuota=2、TotalUsed=2、RemainingQuota=0`，再调用返回 HTTP 429 + `{"error":{"code":"insufficient_quota"}}`。代码已正确映射为 `QUOTA_EXCEEDED`；额度恢复前，知乎备用会被额度监控跳过，直接进入本地预设。
4. **知乎 JSON 遵循较弱**：额度用尽前的真实调用（带完整 system 提示词）返回自然语言（如“在。有什么可以帮你的？”），被判为 `INVALID_RESPONSE`。线上会自动降级，不会把散文当成功返回。
5. **知乎超时**：默认 5 秒是否偏紧，需要真实网络下继续观察，可用 `ZHIHU_TIMEOUT_MS` 调整。
6. **GLM 错误码映射**：429/1113/1302/1308 等已按官方文档实现；其中 1305（平台过载）已于 2026-11-13 真实触发并验证（不再误判为额度不足，改为自动重试），其余错误码仍待真实触发验证；`upstreamCode` 会打印在 `test:real` 输出里。

---

## 十一、阶段八 AI 核心改造（已实施）

在不改变模型优先级（GLM → 知乎直答 → 本地预设）的前提下，阶段八完成后端做了以下加固：

1. **统一响应**：`response.js` 统一产出 `{ reply, pet_state, intent, provider, fallback_level, metadata, usage }`；`pet_state` 非法回退 `idle`，`intent` 非法回退 `unknown`，`provider` / `fallback_level` 必须来自真实调用结果。
2. **短期上下文**：`conversation.js` 提供 token 估算与裁剪；`/chat` 在 `context.js` 规范化之后再做第二道裁剪（保留 system、最近 8 轮、约 6000 token）。
3. **总时限与取消**：`/chat` 用 `AbortController` + 30 秒总时限，超时中止正在进行的 GLM/知乎请求并返回 504。
4. **额度冷却**：`QUOTA_EXCEEDED` 后该 Provider 进入 60 秒冷却，避免额度不足时反复打空请求。
5. **短时去重**：同一 `session_id` + 同一条消息 2 秒内重复提交直接复用结果，不重复消耗额度。
6. **输出 Token 限制**：GLM 请求带 `max_tokens`（chat 512 / study 1024 / zhihu 1200），知乎官方接口不支持该参数，因此不发送。
7. **本地统计**：`stats.js` 记录总请求、各 provider 次数、降级次数、成功/失败/超时、平均耗时；真实 Token 只有供应商返回时才记录，否则 `available: false`。
8. **预留接口**：`persona.js`（人格配置入口，`getBaseRules()` 与实际提示词逐字一致）、`memory.js`（默认 noop，不写盘）、`intent.js`（纯本地规则，不额外调用模型）。

浏览器侧同步完成：`background.js` / `js/agent-api.js` 透传新增字段且保持旧四字段兼容；聊天视图新增「清空对话」按钮（两次点击确认），清空时同步清空多轮上下文并丢弃在途请求的晚到结果。

详细架构见项目根目录 `AI_ARCHITECTURE.md`，测试结果见 `AI_TEST_REPORT.md`。

**后端仍然需要手动启动：`cd agent-core && npm start`。** 扩展不会自动拉起本机 Node 进程。
