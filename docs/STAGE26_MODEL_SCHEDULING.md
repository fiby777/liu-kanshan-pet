# 阶段二十六：智能模型调度

## 1. 范围

在阶段二十三模型管理中心之上增加“任务分类 + 模型选择”，不重写 Provider、Registry、凭证或模型配置。

调度决策只使用公开 DTO（id、label、enabled、status、capabilities、priority、tags、contextTokens），不读取 API Key，不调用模型来做路由判断。

当前接入范围：`/chat`。`/summary`、`/learn`、`/memory/analyze`、`/agent` 继续走各自原有模型路径。

## 2. 任务分类

`agent-core/model-router.js` 的 `classifyTask({message,intent,scene})` 使用简单规则：

| 任务 | 主要信号 |
| --- | --- |
| `coding` | 代码/编程/函数/接口/bug/调试/语言名 |
| `math` | 数学/高数/证明/求导/积分/定理 |
| `reasoning` | 证明/多步/为什么/因果/权衡/逻辑 |
| `long_text` | 总结/摘要/长文/文档 + 长度 >800 或 >6000 |
| `creative` | 写文案/改写/润色/创作/邮件 |
| `tool` | 工具/搜索/查一下/知乎 + 请求动作 |
| `knowledge` | 是什么/为什么/如何/解释/区别/问号结尾/学习意图 |
| `chat` | 未命中专用信号 |

分类不产生模型调用；无法判断时按 `chat`，最终回退默认模型。

## 3. 三种模式

### manual

- 用户指定模型；不存在/不可用时返回错误，不静默替换。
- `allowFallback=true` 时才给出备用模型；关闭后指定模型失败直接提示，不换模型。
- 只有用户显式选择才进入 manual。

### default

- 使用阶段二十三模型中心的默认模型。
- 默认模型不可用时回 GLM（若 GLM 可用）。
- 当前默认仍为 GLM-4-Flash。

### auto

- 只在 enabled 且可用（GLM 或 CONNECTED）的模型中选择。
- 排除明确 `textChat=false` 的模型。
- 已知 `contextTokens` 且当前估算超限时排除。
- 评分：适用任务 tags（+4）、代码/推理/长上下文能力或 tags（+2）、文本聊天（+0.5）、priority/100、默认模型（+0.2）、GLM（+0.1）。
- 能力未知不当作“已确认支持”，只在 reason/warnings 标“窗口未知/未验证”。
- 无匹配时回 GLM；没有可用模型时报 `MODEL_UNAVAILABLE`。

## 4. 配置

- 持久化：`.data/model-routing.json`，`{version:1,mode,manualModelId,allowFallback,updatedAt}`。
- 默认：`mode=default`、`manualModelId=""`、`allowFallback=true`。
- 模型配置新增：
  - `priority`：0–100，默认 50。
  - `tags`：`chat/knowledge/math/coding/long_text/reasoning/creative/tool` 子集，默认空。
- 模型能力新增可选键：`code`、`reasoning`、`longContext`，默认 `unknown`。

## 5. 接口

- `GET /models/routing`：返回 routing、availableModes、模型摘要。
- `PUT /models/routing`：校验 mode、manualModelId 存在/启用、manual 必须有模型，保存。
- `/chat` 可选字段：
  - `model_mode`：manual/default/auto
  - `model_id`：manual 指定模型
  - `allow_model_fallback`：是否允许降级
- `/chat` 响应新增 `model_info`：
  `mode/task/task_label/selected_model_id/selected_model_label/reason/requested_model_id/fallback_allowed/fallback_used/final_provider/warnings`。

## 6. 失败与降级

- manual 禁止降级：选中模型失败返回 502，不假装成功。
- 允许降级：`ModelManager.chat` 按选中模型、默认、GLM 的顺序尝试；失败才进入原有 GLM→知乎→本地预设链。
- default/auto 指向 GLM 时不重复调用，直接保留原链路。
- 旧请求不带调度字段：完全保持阶段二十五行为。
- 知乎直答仍独立，不进入 Provider Registry，也不作为自动调度候选。

## 7. UI

模型中心新增“智能调度”卡：

- 模式选择。
- 手动模型选择。
- 允许自动降级开关。
- 保存状态。
- 模型编辑高级选项：priority、适用任务 8 个复选。
- 模型卡显示优先级与适用任务。

聊天卡片显示 `model_info` 摘要（模式 · 任务 · 实际模型，降级时加“已降级”，hover 显示原因）。

## 8. 已知限制

- 真实第三方模型未配置/未测试；自动模式目前最可靠的选择是 GLM。
- 自定义模型的能力元数据取决于用户填写或连接测试，未知能力不做推断。
- 没有成本数据，不按费用选择。
- 调度只覆盖 `/chat`；其他模型调用点未迁移。
- 模型名称不能作为能力证据。
