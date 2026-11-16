# 阶段二十二：GLM 迁移报告

> 目标：GLM-4-Flash 仍是主模型，聊天/Agent/知乎行为不变。  
> 结论：**GLM 仍默认；未改 GLM HTTP 实现，仅增加 Manager 包装与默认注册。**

## 1. 迁移前

```text
/chat → fallback.createGenerateReply
          → providers/glm.chat()
          → providers/zhihu.complete()
          → preset

/agent → agent/completer
          → providers.glm.complete / providers.zhihu.complete
```

`fallback.js` 直接读取 GLM provider；Agent completer 直接持有 provider。

## 2. 迁移后

```text
/chat → fallback.js（完全未改）
          GLM → 知乎直答 → preset

/agent → Agent Runtime → ModelManager.complete()
          → Registry 默认只注册 GLM
          → GLM Adapter → providers/glm.js
          → 失败时 Runtime 本地模板
```

- `createDefaultModelManager()` 注册 `glm`，`model = GLM.model`，`protocol = "glm-chat"`。
- `createAgentCompleter({ modelManager })` 优先走 Manager。
- 保留旧 `createAgentCompleter({ providers })` 兼容路径。
- `server.js` 支持注入 `options.modelManager`，默认使用仅 GLM 的 Manager。
- `fallback.js` 一行未改；聊天仍由 GLM 主模型开始，知乎辅助保持独立。

## 3. 改动文件

| 文件 | 改动 |
|---|---|
| `agent-core/model-manager.js` | 默认 Manager 只注册 GLM；移除知乎 |
| `agent-core/agent/completer.js` | 优先 `modelManager`；无则默认 Manager；旧 providers 兼容 |
| `agent-core/server.js` | `createApp` 支持 `modelManager`；默认传入 Agent completer |
| `agent-core/package.json` | 新增 Manager/OpenAI 测试 |
| `providers/glm.js` | 未改 HTTP/队列/超时/解析 |
| `providers/zhihu.js` | 未改 |
| `fallback.js` | 未改 |

## 4. 行为对比

| 场景 | 迁移前 | 迁移后 |
|---|---|---|
| `/chat` 主模型 | GLM | GLM（fallback 未改） |
| `/chat` 备用 | 知乎直答 | 知乎直答（未改） |
| `/chat` 第三级 | 本地预设 | 本地预设（未改） |
| Agent 规划/整理 | 直接 provider | Manager → GLM Adapter |
| 知乎直答 | 独立 | 仍独立，不进入通用模型 |
| summary/learning/intent | 直接 provider | **未迁移**（审计记录） |

## 5. 验证

- `test-model-manager.js` 14/14：默认只注册 GLM；Manager 成功、备用、跳过、错误、abort、能力。
- 后端全量 **355/355 PASS**。
- 真实 Agent Core + 真实 `/agent/run`：经 Manager 完成，`provider=agent-glm`，5 条知乎来源。
- 真实 `/chat` 由 fallback 原链路处理，GLM 默认；阶段十七连续 10 轮回归仍保留。
- 未真实调用 DeepSeek/通义/第三方 OpenAI 兼容服务。

## 6. 兼容与风险

- 旧调用方仍可直接 import `providers/glm.js`；Manager 只是新增路径。
- 旧 `providers.zhihu` 注入会被 Manager 跳过，避免误把知乎当通用模型。
- 聊天 `fallback.js` 与 Manager 是两条独立链路：本阶段没有把聊天迁移到 Manager，以避免行为回归。
- 后续若要统一聊天，应单独阶段做等价测试，不能在本阶段顺手改。

## 7. 结论

| 项 | 状态 |
|---|---|
| GLM 仍默认主模型 | PASS |
| GLM HTTP/配置未破坏 | PASS |
| Agent 经统一 Manager | PASS |
| 知乎独立 | PASS |
| 聊天 fallback 未改 | PASS |
| summary/learning/intent 迁移 | NOT DONE（设计上延后） |
