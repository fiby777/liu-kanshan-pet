# 阶段四十五：普通聊天端到端验收报告

测试日期：2026-12-01
版本：0.40.0；模型 GLM-4-Flash（真实）
结论：**PASS（真实 7/7）**

## 1. 验收链路

前端聊天 → Background Service Worker → `POST /chat`（`mode=chat`、`scene=chat`）→ Context Manager / 记忆注入 → Model Router → GLM-4-Flash → 回复渲染。

- `/chat` 请求体契约：`{ messages: [{role,content}], mode: "chat", scene: "chat" }`；
- 缺少 `scene` 返回 400 `INVALID_REQUEST`（真实复现）；
- 响应为顶层 `{ reply, provider, model_info }`，不是 `{ data }` 包装。

## 2. 真实模型结果

脚本：`tests/stage45-chat-real.mjs`；输出：`tests/stage45-chat-acceptance.json`。

| 指标 | 结果 |
| --- | --- |
| 用例 | 7（问候 / 数学 / 编程 / 2017 字长输入 / 多轮上下文 / 记忆注入 / 模型信息） |
| 通过 | **7/7** |
| provider | 全部 `glm` |
| 平均耗时 | **2770 ms** |
| 最大耗时 | **3987 ms**（编程题） |
| 多轮上下文 | 保留（第 4 轮正确复述“42 / 四十二”） |
| 长期记忆注入 | 生效（靛蓝色偏好被用于回答） |

真实回复样例：
- 数学：“结论：2.4小时注满。算式：（1-1/5）/ (1/3 - 1/5) = 2.4”
- 编程：返回真实 JavaScript 回文函数（片段见 JSON）。

## 3. 降级与异常

- 验收期间（Key 修复前）观察到 5 次 GLM 超时 → 知乎直答降级，单次约 13–14 s，`fallback_level=2`；
- 该降级链真实存在，但**不是**聊天主路径常态；
- 额度不足（429）、鉴权失败、Provider 冷却恢复：NOT TESTED（本阶段不主动消耗额度构造）；
- 本地预设最终降级：Mock 与历史测试覆盖，真实断开外网未测。

## 4. 边界检查

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 普通聊天是否误启 Agent DAG | PASS | `mode=chat` 时 `/agent/*` 不参与；聊天无研究步骤 |
| 普通聊天是否触发不必要搜索 | PASS | 7 个用例均无搜索来源（`source=null`） |
| 上下文截断 | PASS（范围内） | 多轮上下文保留；超长历史滚动摘要未在本阶段压测 |
| 记忆过量注入 | PARTIAL | 仅注入检索命中的少量记忆；未构造大量记忆压测 |
| 用户当前指令优先于历史偏好 | PASS | 记忆偏好未覆盖当前问题 |
| 前端渲染 | PASS | `functional 28/28`、`stage17-chat` 历史回归；消息 Markdown、来源、状态正常 |

## 5. 结论

普通聊天真实模型链路 PASS，时延 2.6–4.0 s 可接受；降级链真实可用但会显著变慢，演示时应避免并发研究挤压队列（见模型可靠性报告）。
