# STAGE37 实施方案：知识探索工作台

版本：0.37.0  
原则：复用现有研究/知乎/知识分析/KB/学习/模型/安全模块；只新增工作台外壳、首次向导与三个后端能力。

## 1. 新增文件

| 文件 | 职责 |
| --- | --- |
| `js/knowledge-workspace.js` | 全屏工作台、五个区域、真实 API、任务轮询、首次向导、GLM Key UI、报告导出 |
| `css/knowledge-workspace.css` | 工作台布局、导航、卡片、时间线、报告、向导、小屏 |
| `tests/browser/stage37.js` | 工作台/向导/发现/研究/报告/KB/设置专项 |
| `STAGE37_*.md` | 审计、方案、架构、测试、实现报告 |

## 2. 修改文件

| 文件 | 修改 |
| --- | --- |
| `manifest.json` | 加载工作台 JS/CSS；版本 0.37.0 |
| `js/content.js` | 探索页“打开知识工作台”、mount/close、完成任务通知 |
| `background.js` | workspace-status / models-glm-key / research-delete 消息 |
| `js/agent-api.js` | `getWorkspaceStatus/saveGlmKey/deleteGlmKey/deleteResearch`；research create `maxSources` |
| `agent-core/server.js` | `/workspace/status`、`DELETE /research/tasks/:id`、`POST/DELETE /models/glm-key` |
| `agent-core/model-center.js` | GLM 用户 Key 加载、验证、替换、清除 |
| `agent-core/credential-store.js` | 按 modelId 查找凭证 |
| `agent-core/research/service.js` | `remove(id)`，执行中拒绝，完成后原子删除 |
| `tests/browser/mock-agent-core.js` | 工作台状态、GLM Key 失败/成功、研究删除、任务 steps |
| `tests/browser/stage18.js` | 0.37.0、32 个内容脚本 |
| `scripts/build-release.js` | 发布文档列表加入 STAGE37 文档 |

## 3. 后端接口

- `GET /workspace/status`：默认模型/配置状态、知乎可用性与 keyRequired、研究 total/active/completed、KB stats、向导标记路径。
- `DELETE /research/tasks/:id`：仅 completed/failed/cancelled 可删除；created/执行中返回 `RESEARCH_DELETE_ACTIVE` 409；只删任务，不删 KB 资产。
- `POST /models/glm-key`：长度/DPAPI/真实 GLM 验证通过后保存；失败不覆盖；返回脱敏状态。
- `DELETE /models/glm-key`：删除用户 GLM Key，回退到环境 Key。
- 配置优先级：用户 DPAPI 凭证 > `.env` > 未配置；知乎 CLI 不需要独立 Key。

## 4. 工作台结构

- 顶部：刘看山·知识探索、Agent Core 状态、关闭。
- 导航：工作台 / 发现 / 报告 / 知识库 / 设置。
- 工作台：研究问题输入、示例、创建→拆解→计划→启动真实调用、当前任务时间线、暂停/取消、最近研究。
- 发现：知乎搜索/热榜、结果卡/详情、保存 KB、以标题发起研究。
- 报告：真实 report 列表与 13 节详情、引用、继续研究、存入 KB、Markdown、删除。
- 知识库：真实统计、最近资产，打开现有知识空间/知识理解。
- 设置：模型/知乎/研究/KB 状态，GLM Key 保存/删除，模型中心/安全中心/重导向导。
- 首次向导：欢迎→GLM Key（可跳过、验证失败不覆盖）→知乎能力（无需 Key）→完成→进入工作台；`lks_workspace_onboarded_v1` 只记录完成状态。

## 5. 数据与安全

- 不迁移现有数据；研究任务仍由 `research` 服务管理，KB 仍由 `/kb` 管理。
- 报告删除只删除研究任务，不级联删除 KB；KB 仍可独立保留沉淀资产。
- Key 只在前端输入框中短暂出现；不回显完整值；前端只接收 `configured` 布尔。

## 6. 测试方案

1. `stage37`：入口/五导航、关闭重开、向导跳过/错误 Key/成功 Key、研究真实 mock 时间线、发现/详情、报告引用/删除入口、KB/设置、360 宽。
2. 后端：`/workspace/status` 200、短 Key 400、真实错误 Key 400 且默认模型仍 configured、研究创建→取消→删除 200、执行中删除 409。
3. 回归：491 后端、functional、stage9–36、edge-cases、stage18。
4. 真实限制：GLM 有效 Key 的保存/替换需要用户真实 Key，标 NOT TESTED；知乎 CLI 真实可用性另行标记。

## 7. 交付顺序

后端 → 工作台 → 向导/Key → 桌宠入口 → stage37 → 后端/真实冒烟 → 全回归 → 版本/发布 → 最终报告。
