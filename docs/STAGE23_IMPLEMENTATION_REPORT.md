# 阶段二十三：实现报告

> 版本：0.23.0  
> 日期：2026-11-16  
> 范围：多模型 API 管理中心（模型配置、凭证、连接测试、默认切换、前端 UI）

## 1. 交付结论

阶段二十三完成了“普通用户通过桌宠界面配置模型”的闭环：

- 模型中心可在桌宠面板内打开；
- 可查看默认模型、模型列表、连接状态、能力与 Key 配置状态；
- 可添加、编辑、测试、启用/禁用、删除模型，设置默认；
- Key 只提交给本机 Agent Core，由 Windows DPAPI 加密保存；
- 新增 OpenAI-Compatible 模型可进入 ModelRegistry/ModelManager，并在设为默认后参与聊天；
- GLM-4-Flash 原链路保留，知乎直答完全独立。

**没有**把知乎并入模型列表，**没有**替换 GLM，**没有**接入真实第三方 Key 做验收，**没有**实现阶段二十六的 Windows 完整凭证管理。

## 2. 用户使用方式

### 打开

1. 打开知乎页面，点击刘看山桌宠。
2. 在聊天页顶部工具栏点击“模型”。
3. 进入模型中心，看到当前默认模型和已添加模型。

### 添加

1. 点击“+ 添加模型”。
2. 选择供应商预设（智谱 GLM / DeepSeek / 通义千问 / OpenAI-Compatible / 自定义），或直接填自定义。
3. 填写显示名称、Provider 标识、Base URL、Model ID、API Key。
4. 可选“测试连接”先验证，或保存后再测试。
5. 保存成功后状态为“未测试”，不会自动变成“已连接”。

### 测试/默认

- 在列表或默认卡点击“测试连接”；成功显示延迟与能力，失败显示安全错误码。
- 只有 `CONNECTED` 且启用的模型才能“设为默认”；GLM 始终可设。
- 默认模型持久化；刷新/重启后保留。
- 删除默认模型时必须回退到可用模型；GLM 不可删除。

### 编辑

- 打开编辑后，Key 输入留空表示“保持原 Key”；填写新 Key 则替换。
- 修改 Base URL/Model ID 会重置为“未测试”，需重新测试。

## 3. 后端实现

| 文件 | 职责 |
| --- | --- |
| `agent-core/model-center.js` | 模型业务：预设、列表、创建/更新/删除、测试、默认、启停、凭证协调 |
| `agent-core/model-config-store.js` | 普通配置 `.data/models.json`，校验、原子写、状态 |
| `agent-core/credential-store.js` | Key 的 DPAPI 加解密与 `.data/credentials.json` |
| `agent-core/credentials/dpapi.ps1` | Windows DPAPI CurrentUser 加解密脚本 |
| `agent-core/model-manager.js` | 动态注册/移除、默认切换、Manager 接口 |
| `agent-core/server.js` | `/models` 路由、CORS/Host/限流、统一响应、聊天桥接 |
| `agent-core/test/test-model-center.js` | 7 项模型中心单测 |
| `agent-core/test/test-server.js` | 55 项服务测试（含模型路由） |

### 聊天集成

新增 `completeWithConfiguredDefault`：

- 默认模型是 GLM：完全不改变原 `generateReply` 链路。
- 默认模型是自定义，且 `status=CONNECTED && enabled`：用 `buildPromptMessages` 构造人格/意图/上下文/记忆，调用 `modelManager.chat`。
- 自定义失败：返回 null，交回 GLM→知乎→本地预设，不把失败伪装成成功。
- 只有测试成功且启用的自定义模型才会成为聊天默认，避免“保存即接管”。

## 4. 前端实现

| 文件 | 职责 |
| --- | --- |
| `js/model-center.js` | 覆盖层 UI、列表、表单、测试/默认/启停/删除、状态提示 |
| `css/model-center.css` | 模型中心样式，复用阶段二十设计 token |
| `js/agent-api.js` | `/models` HTTP 客户端，字段校验，15/27s 超时 |
| `background.js` | `models-*` action、解包、超时与错误 |
| `js/content.js` | 聊天工具栏“模型”入口、挂载、关闭面板时关闭模型中心 |
| `manifest.json` | 加载 JS/CSS，版本 0.23.0 |

UI 细节：

- 默认模型卡 + 模型列表；状态徽章：未测试/已连接/失败/已禁用/配置不完整。
- 能力显示 `✓ / ✕ / ?（未验证）`；布尔和字符串三态都兼容。
- Key 始终为密码框，不提供显示/隐藏；保存后清空表单内存。
- 测试结果显示耗时/错误；失败不保存为可用状态。
- 删除二次确认（第一次点击变“确认删除”）。
- 凭证不可用 banner，禁用添加/保存。
- 编辑表单底部操作条 sticky，长表单滚动时仍可见。

## 5. 安全与限制

- Key 不写 `chrome.storage`，不回传前端，不写普通配置。
- DPAPI 不可用时明确 `CREDENTIAL_STORE_UNAVAILABLE`；**不降级明文**。
- 自定义 Base URL 拒绝非 http/https、私网/metadata，除非显式允许 localhost。
- `/models` 只监听 127.0.0.1，CORS/Host 白名单，32KB，60 次/分钟。
- 删除/禁用默认模型有保护；GLM 只读；知乎独立。
- 残余风险：重定向到私网尚未逐跳校验；本机单用户模型，不是多用户密钥系统。

## 6. 真实验证

| 场景 | 结果 |
| --- | --- |
| DPAPI `test-key-123` 往返 | PASS |
| 真实 GLM `/models/glm/test` | PASS（约 0.75–1.43s） |
| 真实 GLM `/chat` | PASS |
| 本地 OpenAI-Compatible 创建/测试/默认/聊天/删除 | PASS（测试上游在 3211，非第三方） |
| 真实第三方 DeepSeek/通义/OpenAI | NOT TESTED |
| 浏览器 Mock 主链路 | stage23 8/8 |
| 后端全量 | 373/373 |

## 7. 未完成/不在本阶段

- 真实第三方 API Key 验证（无 Key，未消耗额度）。
- 阶段二十六的 Windows Credential Manager/DPAPI 迁移与完整安全存储。
- 自动模型路由、故障转移、用量/费用 UI。
- summary/learning/intent 统一走 ModelManager。
- 模型能力自动探测（当前显示 UNKNOWN，让用户不误信）。
- 多用户/云端/账号体系（明确不在范围）。

## 8. 兼容性

- GLM 默认路径不变；模型中心不配置时，行为与阶段二十二一致。
- 知乎直答/搜索/Secret 不受模型切换、禁用、删除影响。
- 旧聊天、任务、番茄钟、纸条、签到、阅读、学习、记忆、动作、互动均通过全浏览器回归。
- 发布包仍排除 `.env`、`.data`、`tests`、`node_modules`。

## 8.1 发布

- 0.23.0 发布包：`release/liu-kanshan-2.0-personal/`，188 文件；ZIP 大小与 SHA-256 以 `release/SHA256.txt` 为准。
- stage18 6/6、package-smoke PASS；发布包不含 `.data`/凭证。

## 9. 结论

阶段二十三达到核心验收：普通用户可在 UI 内完成 OpenAI-Compatible 模型配置、测试、默认切换与删除，Key 由后端 DPAPI 管理，GLM/知乎/原有功能保持。真实第三方供应商 API 属于 **NOT TESTED**，不能宣称已验证。
