# 阶段二十三前置审计报告：多模型 API 管理中心

> 版本基线：0.22.0  
> 审计日期：2026-11-16  
> 审计方式：只读检查当前工作区、阶段二十二代码与真实接口，不假设目录干净。

## 1. 结论摘要

阶段二十二已经建立可复用的多模型 Provider 基础：

- `agent-core/model-manager.js`：Adapter / Registry / Manager / 能力三态 / 统一错误。
- `agent-core/providers/openai-compatible.js`：OpenAI-Compatible Adapter，支持 Chat Completions、工具字段、SSE、超时/取消。
- 默认 Manager 只注册 GLM，知乎直答不在通用 Provider 列表。
- Agent Runtime 已经通过 ModelManager 做规划与最终整理。

但阶段二十三所需的能力尚不存在：

- 没有模型配置持久化与管理 API。
- 没有前端模型管理中心。
- 没有安全凭证存储（当前只有后端 `.env` 读取）。
- 不支持运行时注册/删除/启停/切换模型。
- 没有可供普通用户使用的连接测试流程。

因此，本阶段是在现有 Provider 架构上的增量建设，不重写阶段二十二。

## 2. 当前项目结构（相关部分）

```text
agent-core/
  server.js                       Express 路由与 createApp 依赖注入
  model-manager.js                Adapter/Registry/Manager
  model-errors.js                 统一模型错误
  model-url.js                    Base URL 安全校验
  providers/
    glm.js                        GLM 现有调用
    openai-compatible.js          OpenAI 兼容 Adapter
    zhihu.js                      知乎直答（独立）
  agent/
    completer.js                  Agent 规划/整理使用 ModelManager
  .env                            GLM/知乎配置（不进入前端/仓库）
js/
  content.js                      桌宠面板、9 个标签、动作设置
  agent-api.js                    Background 消息封装
  agent-api.js / background.js    与 Agent Core 通信
css/
  design-system.css               阶段二十设计系统
```

## 3. 阶段二十二成果核验

| 能力 | 实际状态 | 说明 |
| --- | --- | --- |
| Provider Interface | 已实现 | `createProviderAdapter` |
| Model Registry | 已实现 | 支持 register/get/list/setEnabled/findModel/resolve |
| Model Manager | 已实现 | 统一 complete/chat/capability/invoke |
| OpenAI-Compatible Adapter | 已实现（Mock 测试） | 真实第三方未测试 |
| GLM Adapter | 已实现 | 默认主模型，未改变 HTTP 行为 |
| 能力声明 | 已实现 | unknown 不当作 supported |
| 统一错误 | 已实现 | `model-errors.js` |
| Agent Runtime 解耦 | 已实现 | Agent completer 经 Manager |
| 运行时增删模型 | 未实现 | Registry 只能在启动时组合 |
| 动态默认模型 | 未实现 | `primary` 当前是构造时固定 |
| 配置持久化 | 未实现 | 无 models.json / credential store |
| 模型管理 UI | 未实现 | 前端没有模型中心 |
| 连接测试 API | 未实现 | 只有测试代码，无管理接口 |

## 4. 当前模型配置与密钥

- GLM：`agent-core/config.js` 的 `GLM`，读取 `GLM_API_KEY` / `GLM_BASE_URL` / `GLM_MODEL` 等环境变量。
- 知乎直答：`ZHIHU` 与 `providers/zhihu.js`，使用独立 `ZHIHU_*` 配置，不进入通用模型列表。
- 当前没有数据库、没有模型配置文件、没有用户 Key 存储。
- `.env` 由 `dotenv` 读取，`.gitignore` 已忽略；`.env.example` 已跟踪。
- 前端不读取 `.env`，不接触 API Key。

## 5. 现有前端入口与组件

- 桌宠面板有 9 个标签：对话、今日任务、番茄钟、知识纸条、情绪签到、学习、动作、互动、页面辅助。
- “动作”页已有分组设置卡、开关、下拉、按钮、状态提示；阶段二十设计系统已提供表单/卡片样式。
- 没有独立设置页路由；模型中心应作为面板内覆盖视图，避免新增标签破坏 3×3 布局。
- `js/agent-api.js` 通过 `background.js` 与 Agent Core 通信，已有统一 action 请求封装；可扩展 `models-*` action。
- 前端没有持久化模型配置，模型 Key 不得进入 `chrome.storage`。

## 6. 现有后端接口与安全

- 只监听 `127.0.0.1:3210`。
- 已有 Host 校验、CORS Origin 白名单、JSON body 限制、统一错误、请求 ID、超时。
- 现有 `/chat`、`/summary`、`/learn`、`/agent`；没有 `/models`。
- `createApp` 支持注入 `modelManager` / `agentRuntime`，适合测试。
- 模型配置接口应继续使用本机校验与 Origin 白名单，不能暴露给任意网页。

## 7. 缺口清单

### 必需（阻塞）

1. 模型配置持久化（普通配置与凭证分离）。
2. 模型管理 API（列表、添加、编辑、删除、默认、启停、测试）。
3. 安全凭证存储。当前无可复用的系统凭证能力。
4. 运行时注册/移除/切换 Provider。
5. 前端模型中心与表单/状态。
6. 新模型测试连接与能力展示。
7. 保留 GLM 与知乎独立。

### 本阶段不做

- 模型管理云同步、账号、付费。
- 自动路由/多 Agent 调度。
- 重写 Model Provider Interface。
- 真实第三方 API 消耗（除非用户明确提供 Key 并同意）。
- 阶段二十四功能。

## 8. 凭证存储决策

当前项目没有系统凭证库封装；Node 标准库没有 Windows DPAPI 接口。

计划：

- 实现 `CredentialStore` 抽象（save/get/update/delete/has）。
- Windows 下使用 **DPAPI（CurrentUser）**，通过受控 PowerShell 脚本加密/解密；密文写入本地 `.data/credentials.json`，不写明文。
- 非 Windows 或 DPAPI 不可用时，凭证不可持久化：返回明确 `CREDENTIAL_STORE_UNAVAILABLE`，不降级到明文文件。
- 模型普通配置写入 `.data/models.json`，只保存 `credentialId`，不保存 Key。
- `.data/` 已在 `.gitignore`；发布包排除。
- 密钥不返回前端、不写日志、不进入错误详情。

限制：DPAPI 适配属于本机单用户方案；阶段二十六再做更完整的 Windows 凭证管理与迁移。

## 9. 计划修改文件

新增：

- `agent-core/model-config-store.js`：普通配置持久化、原子写、默认模型、迁移/校验。
- `agent-core/credential-store.js`：CredentialStore + Windows DPAPI adapter。
- `agent-core/credentials/dpapi.ps1`：固定 PowerShell DPAPI 脚本。
- `agent-core/model-center.js`：业务服务（增删改、测试、注册到 Manager）。
- `agent-core/test/test-model-config-store.js`
- `agent-core/test/test-credential-store.js`
- `agent-core/test/test-model-center.js`
- 前端 `js/model-center.js`（或模型中心 UI 逻辑）。
- `tests/browser/stage23.js`
- 9 份阶段二十三文档。

修改：

- `agent-core/model-manager.js`：动态注册/移除/默认切换、描述增强。
- `agent-core/server.js`：`/models` 路由、服务注入、body 限制。
- `agent-core/package.json`：测试脚本/版本。
- `background.js` / `js/agent-api.js`：模型管理 action 代理。
- `js/content.js`：动作页入口/模型中心挂载、`window.__lksModelCenterTest`。
- `css/design-system.css` 或 `css/pet.css`：模型中心样式。
- `manifest.json`：脚本/版本。
- README/AI_ARCHITECTURE/docs。

## 10. 兼容性风险

1. 动态 Manager 默认模型会改变 Agent 规划/整理模型；聊天 `fallback.js` 仍保持 GLM→知乎→预设，需在 UI/文档明确“默认模型用于 Agent/统一模型层”，避免误称聊天已切换。
2. 删除默认模型必须拒绝或要求先切换；GLM 内置项不可删除。
3. DPAPI 不可用时不保存 Key，不能假装成功。
4. 保存未测试配置必须标记 `NOT_TESTED`，不能标记 `CONNECTED`。
5. 模型列表不能返回 Key、Authorization、完整 Base URL 中的敏感查询。
6. 自定义 Base URL 必须过 SSRF 校验（协议、私网、metadata、重定向）。
7. 模型测试会真实调用外部 API；测试超时/额度/费用由用户配置决定。
8. 前端 9 标签布局不能破坏；模型中心作为覆盖层，不新增第 10 个标签。

## 11. 需要保留的原有功能

- GLM-4-Flash 默认主模型与聊天链路。
- 知乎直答独立 API/Secret/搜索工具，不进入模型列表。
- Agent Runtime 规划/工具/任务状态。
- 九姿态、阶段十九动画、阶段二十 UI、拖动、主动交互。
- 任务、番茄钟、纸条、签到、阅读、学习、记忆。
- 本地服务只监听 127.0.0.1、Origin 白名单、无前端 Key。

## 12. 审计结论

阶段二十二的 Provider 架构可以直接复用，但不能直接满足“用户可视化配置模型”。本阶段必须新增配置存储、凭证抽象、运行时注册与模型中心 UI；在此之前不应改动 Provider Interface 或聊天链路。

审计完成，进入实施。
