# STAGE37 架构：知识探索工作台

版本：0.37.0  
形态：浏览器扩展内全屏工作台 + 现有 Agent Core API，不新增运行时或前端框架。

## 1. 分层

```
content.js
  └─ exploreView 入口
       └─ LiuKanshanKnowledgeWorkspace
            ├─ /workspace/status
            ├─ /research/tasks/*（create/decompose/plan/start/pause/resume/cancel/delete/deposit）
            ├─ /zhihu/search|hot|content
            ├─ /kb/*
            ├─ /models/*（status、glm-key）
            ├─ /security/*（打开现有安全中心）
            └─ 既有 LiuKanshanKnowledge / KnowledgeSpace / LearningCenter / ModelCenter
```

工作台只做聚合与导航；不复制研究执行器、知识引擎、KB 服务、学习服务或模型调用。

## 2. 工作台状态

`GET /workspace/status` 聚合：

```json
{
  "model": {"defaultId":"glm","label":"智谱 GLM","model":"glm-4-flash","configured":true,"credentialStoreAvailable":true},
  "zhihu": {"available":true,"source":"local-cli","keyRequired":false},
  "research": {"total":0,"active":0,"completed":0},
  "kb": {"assets":0,"topics":0,"tags":0,"relations":0},
  "paths": {"workspace":"explore","onboarding":true}
}
```

不使用该接口伪造任务状态；任务进度仍从 `/research/tasks/:id` 轮询。

## 3. 导航与页面

| 区域 | 数据来源 | 真实操作 |
| --- | --- | --- |
| 工作台 | status + research list/get | 创建、拆解、计划、启动、暂停、取消、轮询 steps |
| 发现 | `/zhihu/search`、`/zhihu/hot`、`/zhihu/content` | 保存到 `/kb/assets`、以标题创建研究 |
| 报告 | research list/get | 13 节报告、引用、Markdown、KB deposit、删除任务 |
| 知识库 | `/kb/stats`、`/kb/assets` | 打开现有知识空间/知识理解 |
| 设置 | status + `/models` | GLM Key 保存/删除、打开模型中心/安全中心 |

## 4. 首次向导

- 触发：`lks_workspace_onboarded_v1` 不存在或 false，且工作台打开。
- 步骤：欢迎 → GLM Key（可跳过）→ 知乎能力（仅展示，不强制 Key）→ 完成。
- 模型名/Provider 来自 `/workspace/status`，不硬编码模型。
- Key 验证：前端只提交到 background → `/models/glm-key`；失败保留原 Key；成功只返回 `configured`，不回传明文。
- 完成或跳过写入标记；设置页可重新打开向导。

## 5. GLM Key 与配置优先级

1. 用户通过 `/models/glm-key` 保存的 DPAPI 凭证（`modelId=glm`）。
2. 开发环境 `.env` 的 `GLM_API_KEY`。
3. 未配置：模型中心标记未配置，相关功能明确提示。

`setGlmKey` 先构造临时 GLM provider 发起最小真实请求；验证通过才保存并替换 manager adapter。失败不覆盖旧 Key；`clearGlmKey` 删除用户凭证并回退到环境 Key。知乎直答仍是独立辅助链路；知乎搜索来自本机 `zhihu-cli`，没有独立 Key 要求。

## 6. 报告与知识库边界

- 报告存在 research task 内；工作台删除报告 = 删除研究任务，需用户确认。
- 删除研究任务不删除已沉淀的 KB 资产；KB 有独立软删除/恢复语义。
- “存入知识库”调用 `/research/tasks/:id/deposit`，由 KB service 生成/更新资产，重复调用按 taskId 幂等。
- 导出 Markdown 只使用报告自身字段和来源，不注入网页 HTML。

## 7. 桌宠联动

- `content.js` 监听工作台 `lks-workspace-task-status`；完成时通过 proactive manager 发完成气泡。
- 工作台关闭后，桌宠恢复自身状态；不维护第二套任务状态。
- 运行中的完整状态同步仍是基础实现；最终报告如实标注限制。

## 8. 安全边界

- 不新增 localStorage/前端 Key 存储。
- 不读取 Cookie、Authorization、浏览器凭证。
- 不绕过知乎登录/付费限制。
- 工作台只使用 background 白名单路径；所有响应经 Agent Core 统一错误结构。
- 日志不打印 Key、请求头或完整正文。
