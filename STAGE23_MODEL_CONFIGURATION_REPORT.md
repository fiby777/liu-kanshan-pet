# 阶段二十三：模型配置管理报告

> 版本：0.23.0  
> 实现：`agent-core/model-config-store.js`、`agent-core/model-center.js`

## 1. 文件与结构

普通配置：`agent-core/.data/models.json`（运行时文件，已被 `.gitignore` 忽略，不进入发布包）。

```json
{
  "version": 1,
  "defaultId": "glm",
  "models": [
    {
      "id": "deepseek",
      "label": "我的 DeepSeek",
      "provider": "deepseek",
      "kind": "openai-compatible",
      "protocol": "openai-chat",
      "baseUrl": "https://api.deepseek.com/v1",
      "model": "deepseek-chat",
      "allowLocalhost": false,
      "authType": "bearer",
      "credentialId": "cred_...",
      "enabled": true,
      "status": "NOT_TESTED",
      "lastTestedAt": null,
      "lastError": "",
      "capabilities": {},
      "createdAt": 179...,
      "updatedAt": 179...
    }
  ]
}
```

**GLM 不写入 models.json**：它是内置模型，由环境变量配置；列表里由 `glmInfo()` 动态生成，ID 保留为 `glm`。

## 2. 字段规则

| 字段 | 规则 |
| --- | --- |
| `id` | `^[a-z][a-z0-9_-]{2,39}$`；保留 `glm`、`zhihu`；最多 20 个模型 |
| `label` | 1–60 字符，用户可读 |
| `provider` | 小写标识，用于显示，不决定协议 |
| `kind` | 当前仅 `openai-compatible` |
| `protocol` | 当前仅 `openai-chat` |
| `baseUrl` | 必填；通过 `validateModelBaseUrl` |
| `model` | 必填，实际 Model ID |
| `allowLocalhost` | 默认 false；显式允许才可指向 loopback |
| `enabled` | 是否参与调用 |
| `status` | NOT_TESTED/CONNECTED/FAILED/DISABLED/CONFIG_INCOMPLETE |
| `credentialId` | 指向凭证库，不保存 Key |
| `capabilities` | 三态能力；未知不伪造 |

## 3. 写入安全

- 原子写：先写临时文件，再 rename；避免半截 JSON。
- 目录不存在时自动创建；Windows 下尽量收紧权限。
- 读取时逐条校验；损坏条目跳过并记录 warning，不使整个列表崩溃。
- 顶层损坏（非法 JSON）→ 返回空库并记录；不覆盖原文件，便于人工恢复。
- `.data/` 在 `.gitignore`，发布脚本排除。

## 4. 业务规则

### 创建

1. 规范化字段。
2. 拒绝 `baseUrl + model` 重复（`MODEL_DUPLICATE`）。
3. 检查模型数量上限（20）。
4. 写配置（生成 id/credentialId）。
5. 写凭证；失败回滚配置。
6. 注册 Adapter；状态 `NOT_TESTED`。
7. 不自动设默认。

### 编辑

- 更新 label/provider/baseUrl/model/allowLocalhost。
- Key 为空 → 保留旧 credentialId；Key 非空 → 更新并重置 `NOT_TESTED`。
- 修改后清理旧连接状态，必须重新测试。
- 默认模型被编辑后仍是默认，但未测试前不会参与聊天（`completeWithConfiguredDefault` 只接受 CONNECTED）。

### 删除

- `glm` 拒绝删除。
- 默认模型：必须提供 `fallbackDefault`，且回退目标可用（当前 GLM），否则 `MODEL_DEFAULT_REQUIRED`。
- 删除：Registry → 配置 → 凭证；不影响其他模型。
- 删除不存在的模型返回 false/404。

### 默认

- 持久化 `defaultId`；重启后恢复。
- 自定义默认必须 `enabled && CONNECTED`。
- 默认切换后立即调用 `manager.setDefault`；非 GLM 的 fallback 设为 `glm`。
- `glm` 可随时设回默认。

### 启停

- 禁用默认模型：409 `MODEL_DEFAULT_IN_USE`。
- 禁用后 `manager.setEnabled(false)`，不会被调用。
- 重新启用后仍需测试？当前保留原 `CONNECTED` 状态；这是已知行为，不把禁用当作重新验证。

## 5. 损坏与恢复

| 场景 | 行为 |
| --- | --- |
| models.json 非法 JSON | 空库 + warning；不自动覆盖 |
| 单条字段缺失 | 跳过该条，保留其他 |
| credentialId 对应凭证丢失 | 模型 `CONFIG_INCOMPLETE`；测试返回 `INVALID_API_KEY` |
| 默认 ID 不存在 | 回落 `glm` |
| 重复 ID/重复 baseUrl+model | 拒绝创建 |
| `.data` 权限失败 | 500/安全错误；不静默丢配置 |

## 6. 与旧配置兼容

- 现有 GLM 环境变量（`GLM_API_KEY`、`GLM_BASE_URL`、`GLM_MODEL`）继续由 `config.js` 读取。
- 没有 models.json 时，系统等价于原 0.22：只有 GLM，默认 GLM。
- 模型中心不会改写 `.env`，不会删除 GLM 配置。
- 知乎 `ZHIHU_*` 不在本文件、不受默认模型影响。

## 7. 验证

- `test-model-center.js` 7/7：创建/编辑/删除/默认/启停/凭证分离/凭证不可用/草稿校验/重复/SSRF。
- 真实本地 OpenAI-Compatible：创建 → 测试 → 设默认 → `/chat` → 删除 → 默认回落 GLM，PASS。
- 真实第三方供应商配置：NOT TESTED（无 Key）。

## 8. 已知限制

- 没有配置导入/导出/版本迁移 UI。
- 没有模型分组/排序/标签。
- 没有自动能力探测；能力来自 Adapter 默认 + 测试响应，未知保持 `unknown`。
- 没有多用户隔离（本项目是个人本地使用）。
