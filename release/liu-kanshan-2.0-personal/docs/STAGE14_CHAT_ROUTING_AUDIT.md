# 连续对话 GLM 只调用第一轮：排查报告

- 项目：刘看山 AI 桌宠 2.0
- 版本：0.13.0（阶段十四完成后）
- 排查时间：2026-11-14
- 范围：前端聊天上下文 → Background → `/chat` → Prompt Builder → GLM / 知乎直答 → 响应解析 → 本地预设 → 前端展示
- 结论：**不是 GLM 路由被跳过，也不是 fallback 状态污染；是历史 assistant 消息的格式与模型输出协议不一致，导致第二轮起真实 GLM 返回纯文本，严格 JSON 解析把正常文本判为 `INVALID_RESPONSE`。**

## 1. 问题现象

用户连续对话时：

1. 第一条消息正常使用 GLM-4-Flash。
2. 第二条起持续返回 Agent Core 本地预设回复。
3. 继续发送仍无法恢复。

## 2. 真实调用链复现

### 2.1 复现方式

直接向本机 Agent Core `POST /chat`，使用同一 `session_id`，逐轮把上一轮 user/assistant 文本追加进 `messages`。没有使用 Mock Provider。

### 2.2 五轮实际结果

| 轮次 | HTTP | 耗时 | provider | fallback_level | 回复 |
| --- | --- | --- | --- | --- | --- |
| 1 | 200 | 约 4s | `glm` | 1 | 你好，小林！ |
| 2 | 200 | 约 4s | `preset` | 3 | 先坐一会儿吧，我陪着你。 |
| 3 | 200 | 约 4s | `preset` | 3 | 先坐一会儿吧，我陪着你。 |
| 4 | 200 | 约 4s | `preset` | 3 | 先坐一会儿吧，我陪着你。 |
| 5 | 200 | 约 4s | `preset` | 3 | 先坐一会儿吧，我陪着你。 |

### 2.3 后端日志

每轮都出现：

```text
模型调用失败 { level: 1, provider: 'glm', code: 'INVALID_RESPONSE', status: null }
模型调用失败 { level: 2, provider: 'zhihu', code: 'INVALID_RESPONSE' }
两个模型均失败，使用本地预设
```

观察到的事实：

- GLM 每轮都真实发起请求，耗时约 3–4 秒，不是被缓存或路由跳过。
- 错误码是 `INVALID_RESPONSE`，不是 `QUOTA_EXCEEDED`、`TIMEOUT` 或 429。
- 没有出现 GLM 熔断/额度冷却；`cooldowns` 仅在 `QUOTA_EXCEEDED` 时写入（`agent-core/fallback.js:240`）。
- 知乎直答收到同一份 messages，也返回纯文本，因此同样解析失败。
- 每一轮都是新的独立请求，下一轮仍会重新尝试 GLM；不存在“第一次失败后永久切换本地预设”的全局标记。

## 3. 原始模型输出对比

绕过响应解析，直接把同一个 `buildPromptMessages` 产物交给 `providers/glm.js complete`：

### 3.1 单轮（system + 1 条 user）

```json
{"reply":"你好，小林！","pet_state":"happy_wave","emotion":{"type":"happy","intensity":0.5,"reason":"认识新朋友"}}
```

### 3.2 多轮（system + user + assistant + user）

```text
数学挺有意思的，学得怎么样？
```

多轮时 GLM 返回的是**纯文本**，不是协议要求的 JSON。阶段十四新增的 `emotion/action` 在这里不是决定性因素；纯文本连 `reply` 字段都没有。

## 4. 根因链

1. `js/content.js:5654-5660` 成功后把回复写入聊天上下文：
   ```js
   chatContext = trimChatContext(
     chatContext.concat([
       { role: "user", content: text },
       { role: "assistant", content: data.reply },
     ])
   );
   ```
   这里保存的是可见回复纯文本，不是协议 JSON。

2. `agent-core/prompt-builder.js:166-177` 的 `buildPromptMessages()` 原样把历史消息拼进 provider messages：
   ```js
   ...list.map((item) => ({ role: item.role, content: item.content }))
   ```
   于是 GLM 看到的上一条 assistant 是纯文本。

3. 模型模仿历史格式。虽然 system prompt 要求 JSON，但上下文中已有一条“纯文本 assistant 示例”，第二轮起模型倾向返回纯文本。

4. `agent-core/providers/parse.js:92-107` 的 `parseModelReply()` 对模型文本执行严格 `JSON.parse`；纯文本抛：
   ```text
   模型输出不是合法 JSON
   ```
   错误码 `INVALID_RESPONSE`。

5. `agent-core/fallback.js` 把 `INVALID_RESPONSE` 视为可重试，继续调用知乎直答；知乎直答收到相同上下文，也返回纯文本，再次失败。

6. 两个模型均失败，进入第三级本地预设。下一轮历史继续包含纯文本 assistant，所以问题自我延续，直到清空对话。

## 5. 关键问答

1. **每条消息都进入 `/chat` 吗？** 是。前端正常构造 messages 并发送。
2. **第二条真正触发 GLM 请求吗？** 是。日志有 `level:1 provider:'glm'` 的失败记录，耗时约 4 秒。
3. **在哪个分支被拦截？** 不在路由分支；在 GLM 已经返回后，`parseModelReply()` 的严格 JSON 解析失败。
4. **GLM 返回了什么状态？** HTTP 请求本身成功，返回纯文本 content；失败发生在本地解析层。
5. **具体错误？** `INVALID_RESPONSE` / `模型输出不是合法 JSON`，没有 HTTP 4xx/5xx。
6. **失败后是否直接本地预设？** 先尝试知乎直答；它也解析失败后才进入本地预设。
7. **后续能否重新尝试 GLM？** 能。每轮都会重新路由，没有永久 fallback 标记；但上下文未修复，所以每轮都重复同样的解析失败。

## 6. 是否阶段十四导致

- 阶段十四新增 `emotion/action` 为可选字段；`parseModelReply` 缺失这两个字段不会失败，`response.js` 会补本地默认值。
- 阶段十四没有把上一轮回复写入全局 fallback 状态，也没有改变三级降级顺序。
- 真正的问题是“前端历史保存纯文本”与“模型协议要求 JSON”的长期不一致。阶段十四的 JSON 合同更完整，使模型模仿纯文本的问题更容易暴露；Mock 测试一直返回合法 JSON，因此没有覆盖真实多轮。
- 不应通过伪造 `provider` 或放宽所有非法 JSON 来修复；需要同时做 **历史协议归一化** 和 **文本/情绪解耦**。

## 7. 修复方案（审计后执行）

1. `agent-core/prompt-builder.js`
   - 对历史 `assistant` 消息做协议归一化：
     - 已是含字符串 `reply` 的 JSON 对象：保持原样；
     - 否则包装为 `{"reply":"<原文>","pet_state":"idle"}`。
   - 只改变发送给模型的 messages，不改变前端显示和存储。
2. `agent-core/providers/parse.js`
   - 非 JSON 形态的纯文本（不以 `{`、`[` 或代码围栏开头）按聊天文本接收，返回 `reply` + `pet_state:"idle"`。
   - JSON 形态但非法时仍拒绝，避免展示坏 JSON。
   - 对截断但仍含合法 `"reply"` 字符串的 JSON，有限提取 `reply`，其余字段用默认值。
3. 确保 `emotion/action` 缺失或非法不影响 `reply`；情绪/动作由 `response.js` 本地白名单补默认值。
4. 增加单元测试和真实多轮测试（A–H），真实与 Mock 分开记录。

## 8. 测试计划

| 编号 | 场景 | 期望 |
| --- | --- | --- |
| A | 连续五轮 | 每轮都尝试 GLM；正常时五轮均由 GLM 返回 |
| B | 第二轮模拟 GLM 失败 | 第二轮降级；第三轮重新尝试 GLM |
| C | GLM 返回有效 reply、缺 emotion | 正常显示 reply，本地默认情绪 |
| D | GLM 返回有效 reply、非法 action | 拒绝非法动作，正常显示 reply |
| E | 第二轮携带历史上下文 | 历史格式合法，GLM 正常调用 |
| F | 模拟 GLM 429 | 记录限流原因，按现有策略降级，不无限重试 |
| G | 模拟 GLM 超时 | 本次安全降级，下一轮仍尝试 GLM |
| H | 连续十轮 | 路由、上下文、情绪、动作正常 |

## 9. 结论

- 根因位置：`js/content.js:5654` 的历史保存格式 + `agent-core/prompt-builder.js:166` 的原样透传 + `agent-core/providers/parse.js:92` 的严格解析。
- 不是 GLM 未调用，不是全局 fallback 污染，不是阶段十四情绪字段缺失。
- 修复优先级：历史协议归一化（治本）→ 纯文本容错解析（兜底）→ 解耦情绪/动作（防回归）。

## 10. 修复实现

### 10.1 历史 assistant 协议归一化

`agent-core/prompt-builder.js` 新增：

- `isProtocolAssistantContent(content)`：仅当文本 trim 后以 `{` 开头、以 `}` 结尾、可 JSON 解析，且对象含非空字符串 `reply` 时，视为已是协议消息。
- `normalizeAssistantHistory(content)`：空内容或协议消息原样保留；其余纯文本包装为
  `{"reply":"<原文>","pet_state":"idle"}`。
- `buildPromptMessages()` 只对 `role === "assistant"` 应用归一化；system/user 消息不变。

该处理只影响发送给模型的 messages，不改变前端显示、存储和历史记录。

### 10.2 文本回复容错

`agent-core/providers/parse.js` 新增：

- `buildPlainTextReply(text, { provider, maxReplyChars })`：trim 后校验空/超长，返回 `{ reply, pet_state: "idle" }`。
- `looksLikeJson(text)`：以 `{`、`[` 或代码围栏开头视为 JSON 形态。
- `extractReplyFromBrokenJson(text)`：对截断/损坏 JSON 有限提取 `"reply":"..."` 并反转义。

`parseModelReply()` 的 JSON 解析失败分支改为：

1. 非 JSON 形态的纯文本：按有效聊天回复接收，`pet_state` 回退 `idle`；
2. JSON 形态但损坏：尝试提取 `reply`，成功则保留文本；
3. 仍无法提取：抛 `模型输出不是合法 JSON`，避免把坏 JSON 当正文展示。

`emotion/action` 缺失或非法仍不影响 `reply`；`response.js` 会补本地默认情绪和动作。

### 10.3 测试补充

- `agent-core/test/test-parse.js`：纯文本、围栏纯文本、纯文本长度上限、截断 JSON 提取 reply、缺失 emotion/action。
- `agent-core/test/test-prompt-builder.js`：纯文本 assistant 历史归一化、已有协议 JSON 不被二次包装。
- `agent-core/test/test-fallback.js`：第二轮超时后第三轮恢复 GLM、历史纯文本在 provider messages 中被归一化、429 冷却期内不重复请求且到期后重试。
- `agent-core/test/test-response.js`：缺失 emotion、非法 action 时聊天文本仍返回，情绪/动作安全回退。

## 11. 验证结果

### 11.1 后端全量（Mock Provider）

```text
tests 313
pass 313
fail 0
```

新增用例全部通过；原有 302 项无回归。修复后重新执行 `tests/browser/stage14.js`，**9/9 PASS**（Mock Agent Core，验证聊天/情绪/动画/设置未回归）。

### 11.2 真实 GLM 多轮（真实 `/chat`，非 Mock）

- **五轮**（session `audit-fixed-*`）：5/5 `provider=glm`、`fallback_level=1`，耗时 2.35s / 1.36s / 1.55s / 1.40s / 4.05s；情绪字段正常返回。
- **十轮**（session `audit-ten-*`）：10/10 `provider=glm`、`fallback_level=1`，耗时 5.39s 起，后续 0.74–2.43s；服务日志全部为 `chat 完成 provider: 'glm'`，无 `INVALID_RESPONSE`，无降级。
- 每轮请求都携带上一轮 `data.reply` 作为纯文本 assistant 历史，正是原故障场景。
- 直接原始输出验证：归一化后历史为 `{"reply":"你好，小林！","pet_state":"idle"}`，GLM 原始输出恢复为 JSON：
  `{"reply":"数学很有趣呢！","pet_state":"observing"}`。

### 11.3 逐项测试结论

| 编号 | 场景 | 方式 | 结果 |
| --- | --- | --- | --- |
| A | 连续五轮 | 真实 GLM `/chat` | PASS |
| B | 第二轮失败、第三轮恢复 | 单元（fallback 超时注入） | PASS |
| C | 缺 emotion 仍显示 reply | 单元（parse/response） | PASS |
| D | 非法 action 仍显示 reply | 单元（response） | PASS |
| E | 历史上下文格式 | 单元 + 真实多轮 | PASS |
| F | 429 限流与冷却 | 单元（fallback） | PASS |
| G | 超时后下一轮重试 | 单元（fallback） | PASS |
| H | 连续十轮 | 真实 GLM `/chat` | PASS |
| — | 真实浏览器 UI 连续对话 | 真实浏览器 + 真实 GLM（3 轮） | PASS |

说明：

- A/H 为真实 GLM 调用；B–G 为单元测试，不使用真实 API。
- 真实浏览器 UI 已补测 3 轮：页面输入 → 扩展 → 真实 Agent Core → 页面来源标签，三轮均为 `GLM 主模型`；截图 `tests/browser/shots/14-chat-multiturn-fix.png`。
- `agent-core` 进程已加载修复代码并在 `127.0.0.1:3210` 运行。

## 12. 结论

- 根因不是模型未被调用，也不是 fallback 状态污染；是历史 assistant 纯文本与 JSON 输出协议不一致，叠加严格解析。
- 修复采用“历史协议归一化（治本）+ 纯文本容错（兜底）+ 文本/情绪解耦”，没有更换模型、没有改三级降级顺序、没有伪造 provider。
- 原故障场景真实验证：连续 5 轮、10 轮均恢复为 GLM 主模型；后端单元测试 313/313。
- 剩余风险：模型若返回“JSON 形态但严重损坏”的文本，仍会拒绝而不是猜测正文；这类情况有明确错误/日志，不会静默伪造。

## 13. 后续建议

1. 将本次真实浏览器 UI 多轮检查（页面输入 → 扩展 → 后端 → 页面来源标签）固化为自动化回归用例；当前为一次性脚本验证。
2. 在 `/chat` 日志中补充可选的 `session_id` 与轮次字段（不记录聊天内容），便于长期排查多轮问题。
3. 对模型输出协议增加轻量指标（JSON/纯文本/损坏 JSON 比例），观察不同模型版本的输出稳定性。
