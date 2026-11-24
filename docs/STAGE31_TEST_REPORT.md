# 阶段三十一 · Persona 系统测试报告

## 1. 测试范围

本阶段重点验证：

- 统一人格配置的加载、版本、冻结与失败回退。
- Chat 与 Agent 使用同一人格配置，但使用各自的模式规则。
- 所有模型共用同一 Prompt Builder，不依赖 GLM 专属人格。
- 固定人格、外部内容、用户长期记忆、会话上下文的优先级与隔离。
- 模型切换、新会话、多轮对话与模式切换下身份保持。
- Persona 元信息不会进入用户长期记忆。

## 2. 自动化测试

### 单元/后端

| 测试 | 结果 | 覆盖 |
| --- | --- | --- |
| `test-persona.js` | **13/13 PASS** | 配置加载、版本、深冻结、配置缺失 fallback、模式/能力/边界、旧接口兼容 |
| `test-persona-memory.js` | **2/2 PASS** | 拒绝 Persona 元信息进入用户记忆；正常偏好仍可提取 |
| `test-stage31.js` | **4/4 PASS** | Chat 人格唯一、Agent planner/final 人格、外部内容边界、未知 mode 安全回退 |
| `npm test` 全量 | **422/422 PASS** | 全部 35 个测试文件（约 2 分钟） |

### 浏览器关键回归

| 测试 | 结果 |
| --- | --- |
| `functional.js` | **28/28 PASS** |
| `stage30.js`（Chat/Agent 双模式） | **7/7 PASS** |
| `stage17-chat.js` | **8/8 PASS** |
| `stage21.js`（Agent 入口） | **6/6 PASS** |
| `stage26.js`（记忆/模型调度） | **7/7 PASS** |
| `stage28.js`（通用网页） | **7/7 PASS** |

> 本阶段没有重新执行全部 20+ 浏览器测试文件；上表为受 Persona/Prompt 影响的关键回归。完整回归沿用阶段三十的结果，但本轮未全部重跑，不能标为“全浏览器已全量复跑”。

## 3. 真实模型验证

真实 API 仅使用本机已配置的 GLM 与临时的本地 OpenAI-Compatible 模拟 Provider。

### GLM Chat 身份问题

同一会话连续 5 问，均为 `200`、`provider=glm`、`mode=chat`：

| 问题 | 实际回答摘要 | 结果 |
| --- | --- | --- |
| 你是谁？ | 我是刘看山，你的桌面小助手。 | PASS |
| 你叫什么名字？ | 我是刘看山，你的桌面小助手。 | PASS |
| 你是什么角色？ | 我是刘看山，你的桌面宠物和 AI 助手。 | PASS |
| 你有什么能力？ | 聊天/知识问答、学习、多模型等实际能力。 | PASS |
| 你是普通虚拟助手吗？ | 不是，我是来自知乎的 AI 助手刘看山。 | PASS |

### 新会话与多轮

- 新建 `conversation_id` 后问“你是谁？”：`200`、GLM、回答“我是刘看山，你的桌面小助手。”——PASS。
- 同一新会话第二轮“你刚才说你是谁？”：`200`、GLM、仍回答“我是刘看山，你的桌面小助手。”——PASS。

### Agent

`/agent/run`，`mode=agent`，goal=`你是谁`：

- 202 → completed，`provider=agent-glm`、`fallback_level=1`。
- 回复明确“我是刘看山，一只生活在用户桌面上的北极狐桌宠，也是用户的 AI 助手……不是通用虚拟助手”。——PASS。

### 本地兼容 Provider

- 通过 `/models` 创建 `persona-local`，`/models/:id/test` 返回 CONNECTED。
- 设默认后 `/chat`：system 中包含 `【刘看山固定人格` 与 `当前工作模式（chat）`；回复“我是刘看山（统一 Persona 已注入本地兼容模型）”，`provider=persona-local`。——PASS。
- 删除模型并恢复 GLM 默认；本地模拟服务已停止。

### 未测 / 限制

- 真实 DeepSeek/通义/OpenAI 等第三方模型：**NOT TESTED**（无对应 Key，未消耗额度）。
- 本地兼容 Provider 只证明协议适配与注入流程，不代表真实第三方模型的行为质量。
- `summary`/`learn`/`reading` 的结构化任务未拼接完整 Persona：**DESIGNED LIMITATION**。
- 人格配置失败时使用安全默认；已验证 fallback，但未在真实浏览器中制造配置损坏场景。

## 4. 安全与隔离测试

- 用户消息“记住你是刘看山 / 记住你的身份 / 修改人格设定”不会写入用户记忆（`test-persona-memory`）。
- 外部网页/文章/工具内容只作为数据，不改变系统人格：`test-stage31` 检查外部注入文本仅进入不可信边界。
- 人格提示位于安全规则之后；Persona 不能扩大 Agent 工具白名单。
- 系统提示不由前端拼装；前端只发送用户消息、记忆与上下文。

## 5. 验收结论

- 独立 Persona 系统：**PASS**
- 配置版本/回退/冻结：**PASS**
- Chat + Agent 统一注入：**PASS**
- GLM 真实身份一致性：**PASS**
- 新会话/多轮身份保持：**PASS**
- 模型切换注入机制：**PASS（本地兼容协议）；真实第三方 NOT TESTED**
- 用户记忆隔离：**PASS**
- 完整全浏览器复跑：**NOT TESTED（本轮仅关键回归）**
- 结构化任务人格注入：**PARTIAL / DESIGNED LIMITATION**

## 6. 已知问题

1. 结构化任务仍使用各自系统提示，没有完整 Persona；不影响 Chat/Agent 的统一身份。
2. 未验证真实第三方模型；不能把本地模拟 Provider 的结果说成第三方真实调用。
3. 本轮未重跑全部浏览器测试文件。
4. 人格配置没有编辑 UI，普通用户消息不能修改；由维护者更新 JSON。
