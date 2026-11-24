# 阶段二十一补充审计：模型调用架构与多模型扩展前置审计

- 审计日期：2026-11-16
- 项目版本：0.21.0
- 范围：`agent-core/` 中所有模型调用、Provider 实现、路由、降级与调用方
- 性质：只读审计 + 最小增量设计依据；不新增供应商、不改变 GLM 主模型、不改变知乎直答定位

## 1. 当前调用链

### 1.1 聊天

```
js/content.js sendMessage()
  → js/agent-api.js chat()
  → background.js /chat
  → agent-core/server.js POST /chat
  → fallback.js createGenerateReply()
  → router.js getPrimaryProvider(scene)
  → providers/glm.js chat() 或 providers/zhihu.js chat()
  → parse.js parseModelReply()
  → response.js createResponse()
```

### 1.2 长文总结

```
server.js /summary
  → summary/pipeline.js
  → summary/complete.js createSummaryCompleter()
  → providers/glm.js complete() → providers/zhihu.js complete()
```

`summary/complete.js` 直接 `import * as glm` / `zhihu`，并以 `order = ["glm","zhihu"]` 选择。

### 1.3 学习助手

```
server.js /learn
  → learning-engine.js generateLearningReply()
  → providers/glm.js complete() / providers/zhihu.js complete()
```

`learning-engine.js` 顶部直接导入两个 provider，并在结果里硬编码 `provider: "glm"|"zhihu"`。

### 1.4 语义记忆与意图辅助

- `server.js` 的 `createSemanticAnalyzer()` 直接导入 `complete as completeGlm` / `completeZhihu`。
- `intent-assist.js` 直接导入 `complete as defaultComplete`（GLM）。

### 1.5 Agent Runtime

```
server.js /agent/run
  → agent/runtime.js (注入 complete)
  → agent/completer.js createAgentCompleter()
  → providers/glm.js complete() → providers/zhihu.js complete()
```

Agent Runtime 本身只依赖 `complete({messages,...})`，这是当前最好的解耦点；但默认 `createAgentCompleter()` 内部直接导入并硬编码两个 provider。

## 2. 直接依赖 GLM 的位置

| 文件 | 依赖方式 | 是否硬编码 provider 名称 |
| --- | --- | --- |
| `agent-core/providers/glm.js` | GLM HTTP/队列/超时实现 | 是（自身） |
| `agent-core/fallback.js` | 导入 glm/zhihu，primary 由 router 决定 | 是（providers 映射） |
| `agent-core/router.js` | 场景到 `"glm"` 的映射 | 是（模型名） |
| `agent-core/agent/completer.js` | 导入 glm/zhihu，默认 order | 是 |
| `agent-core/summary/complete.js` | 导入 glm/zhihu，默认 order | 是 |
| `agent-core/learning-engine.js` | 导入 complete，硬编码结果标签 | 是 |
| `agent-core/intent-assist.js` | 直接导入 GLM complete | 是 |
| `agent-core/server.js` | 语义分析默认注入两个 complete | 是 |
| `agent-core/config.js` | GLM/ZHIHU 固定配置与环境变量 | 是（配置层，合理） |

## 3. 现有优点

1. `providers/glm.js` 与 `providers/zhihu.js` 已经封装了 HTTP、认证、超时、错误码、响应解析，没有把 API 细节泄漏到业务层。
2. `providers/parse.js` 统一了聊天响应协议；阶段十七已修复纯文本容错。
3. `fallback.js` 已抽象为可注入 `providers`，并实现 GLM→知乎→本地预设三级降级、额度冷却与时间限制。
4. `agent/runtime.js` 通过注入 `complete` 使用模型，不直接 import Provider；业务与模型调用边界已经存在。
5. Provider 均从 `process.env` 读取 Key，不打印 Key；`.env` 未被 Git 跟踪。

## 4. 主要缺口

1. **没有统一的 Provider 接口/契约**：`chat`、`complete`、`isConfigured`、`getQuota` 的返回结构靠约定，没有类型或运行时校验。
2. **没有注册表与模型能力描述**：无法列出可用模型，也无法判断是否支持流式、工具调用、结构化输出和上下文长度。
3. **Agent 默认注入仍绑定 GLM/知乎**：Runtime 本身已解耦，但默认 completer 仍直接 import 两家 provider。
4. **学习/总结/语义/意图各自复制降级循环**：`glm → zhihu` 逻辑重复，未来新增模型需要改多处。
5. **Provider 标识硬编码**：`"glm"`、`"zhihu"` 同时承担配置键、显示名和 fallback level 语义，未来自定义模型无法自然接入。
6. **没有模型配置 schema**：只有环境变量，没有面向未来的声明式配置（id、adapter、model、baseUrl、capabilities、priority）。
7. **没有能力检测**：没有任何对 `tools`、`stream`、`json`、`contextTokens` 的声明或探测。

## 5. 安全审计

- Key 仅从 `.env`/环境变量读取；未发现源码硬编码 Key。
- 日志不输出 Authorization；`providers/glm.js`、`zhihu.js` 的错误只带 provider/code/status。
- `.env` 未跟踪；`.env.example` 为空模板。
- 风险：审计过程中使用代码检索时可能把 `.env` 内容输出到本地终端；建议轮换一次开发 Key，并确保日志/终端不回显。
- 未来自定义 baseUrl 必须只允许 http(s)、禁止内网/回环/文件协议，并做长度与域名校验；本阶段不实现自定义管理 UI。

## 6. 决策

采用“**新增独立模型管理层 + 先迁移 Agent Runtime，保留聊天/总结/学习现有链路**”的最小增量方案：

1. 新增 `agent-core/model-manager.js`：
   - `createProviderAdapter()`：把现有 provider 包装成带 `id/label/capabilities/complete/chat/isConfigured` 的统一适配器。
   - `createModelRegistry()`：注册、查找、列出安全元数据、主/备顺序。
   - `createModelManager()`：按顺序调用 `complete`，统一 `provider/fallback_level/usage`，不泄露 Key。
   - `createDefaultModelManager()`：包装现有 GLM/知乎，不新增供应商。
2. `agent-core/agent/completer.js` 优先使用 `modelManager`；默认改为 `createDefaultModelManager()`，保留旧 `providers` 注入以兼容现有测试。
3. 不改 `fallback.js` 的聊天路由、不改 `router.js` 的场景映射、不改学习/总结的结果协议，避免影响阶段九至二十一。
4. 在报告中明确：总结/学习/意图辅助仍保留现有直接调用，作为后续阶段迁移项；本阶段只完成“接口 + Agent Runtime 默认路径”。

## 7. 兼容性与风险

- `createAgentCompleter({ providers })` 旧签名保留；现有 331 个后端测试不应受影响。
- 新 Manager 的 `complete` 返回结构与 Agent completer 现有返回一致：`{text, provider, fallback_level, usage}`。
- 不把 Provider 实例暴露到 HTTP 响应；`listModels()` 不返回 Key、Authorization、完整 baseUrl 敏感参数。
- 未来接入自定义 API 时，需要在阶段二十三/二十六增加密钥存储、地址校验与用户配置，不在本阶段实现。

## 8. 审计结论

- 当前架构“Provider 层已存在、业务层有注入点，但缺少统一契约与注册表”。
- 最小可行改造是 **Model Adapter + Registry + Manager**，先让 Agent Runtime 通过 Manager 调用，其余链路保持原样。
- 本阶段不增加新供应商、不改模型链、不改前端、不改数据库。
