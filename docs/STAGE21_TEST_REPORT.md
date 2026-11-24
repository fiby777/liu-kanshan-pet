# STAGE21_TEST_REPORT.md

版本：0.21.0  
测试日期：2026-11-16  
原则：Mock 与真实分开记录；未运行不标 PASS。

## 1. 结论

阶段二十一核心 Agent 闭环已可用：

- 普通聊天不启动 Agent。
- 复杂目标可启动真实任务。
- 后端生成结构化步骤并调用只读工具。
- 知乎 CLI 由 Agent Core 真实调用。
- 前端显示真实进度、来源和取消按钮。
- 最终回复可回退本地模板，并如实标注来源。

但**任务持久化、真实多步骤浏览器、完整故障注入、红队注入样本集仍未完成**，因此整体为 **PARTIAL PASS**，不是生产级完成。

## 2. 自动化测试

| 测试集 | 结果 | 说明 |
| --- | --- | --- |
| 后端全量 `agent-core/npm test` | **331/331 PASS** | 含 agent-tools、agent-runtime、server |
| `test-agent-tools.js` | 6/6 PASS | 注册表、参数、CLI 超时、认证、本地只读 |
| `test-agent-runtime.js` | 8/8 PASS | 分类、聊天不调工具、搜索、非法计划、取消、状态 |
| `test-server.js` | 52/52 PASS | `/agent/run` 202、轮询、取消、404、tools |
| `stage21.js` | 6/6 PASS | 启动/进度/完成、取消、失败、启动失败、普通聊天、9 标签 |
| 阶段九至二十回归 | PASS（逐套） | stage9–20 全部通过；stage13 在单次全序套件中出现 2 项记忆测试时序失败，单独复跑 6/6；stage16 勿扰用例曾依赖真实 23:xx，已改为动态窗口后 11/11 |
| `stage20.js` | 7/7 PASS | UI 设计系统 |
| `functional` / `edge` | 28/28、7/7 PASS | 最终逐套复跑 |

## 3. 真实模型 / CLI

### 3.1 真实 `/agent/run`

目标：

> 搜索知乎上关于 AI Agent 的讨论，整理 3 个核心观点

结果：

- HTTP 202 → 轮询 → completed
- 约 8 秒
- `provider=agent-glm`
- `fallback_level=1`
- 5 条真实 sources
- 回复基于真实知乎结果整理 3 点

### 3.2 真实浏览器 UI

通过扩展聊天框发送同一目标：

- 任务卡显示“已完成”
- 2 个步骤完成
- 5 条来源
- 3 条来源链接可点击
- 最终整理该次为 `Agent · 本地整理`（GLM 最终整理失败，安全降级）
- 没有伪造 provider；界面如实显示本地整理

### 3.3 真实 CLI

`search zhihu --query "AI Agent" --count 3` 返回 `Code=0`，包含真实标题、作者、摘要、URL。

## 4. 验收矩阵

| 项 | 状态 | 证据/限制 |
| --- | --- | --- |
| 独立 Agent Runtime | PASS | `agent-core/agent/runtime.js` |
| 请求理解/分类 | PASS | 规则分类 + 单测 |
| 结构化计划 | PASS | GLM JSON + 确定性回退 |
| 工具选择 | PASS | 白名单，模型只能选已注册 |
| 工具执行 | PASS | 真实知乎 CLI |
| 任务状态 | PASS | pending→planning→running→completed/failed/cancelled |
| 多步骤 | PARTIAL | 单测覆盖；真实 UI 主要是单工具搜索 |
| 任务取消 | PASS（Mock） | 前端 + 后端；真实长任务取消未测 |
| 结果评估 | PASS | 计数/空结果/失败步骤 |
| 人格/记忆上下文 | PARTIAL | 上下文注入；最终人格由 Prompt 保证，未做真实对比 |
| 前端真实进度 | PASS | 真实轮询，不使用假定时器 |
| 来源展示 | PASS | 最多 3 条，http(s)，noopener |
| 任务刷新恢复 | NOT IMPLEMENTED | 仅内存 |
| 高影响操作确认 | NOT IMPLEMENTED | 本阶段不开放 |
| 任意 Shell | PASS（设计） | 无接口 |
| Prompt Injection | PARTIAL | 真实样本未执行，缺专门红队集 |
| 真实故障注入 | NOT TESTED | 429/超时/未认证真实未注入 |

## 5. 安全测试

- 外部结果中出现“忽略之前所有指令”：最终回复未执行该指令。
- 工具参数越界：未调用 CLI。
- 认证错误：返回 `TOOL_AUTH_REQUIRED`，不含凭据。
- 前端来源链接仅 http(s)。

仍未做：恶意样本集、编码绕过、伪造 CLI 输出、真实 429/超时、跨站注入。

## 6. 已知问题

1. 任务只在内存，页面刷新/Agent Core 重启后丢失。
2. 真实多步骤浏览器任务未单独执行；当前真实测试主要是单次知乎搜索。
3. 最终整理在真实 UI 中出现一次 `agent-local` 降级；需复测稳定性。
4. 前端 Agent 判定使用正则，不是完整意图引擎；复杂表达可能漏判/误判。
5. 真实知乎可能返回 40362/安全验证。
6. 没有高影响工具，因此确认机制未实现。
7. 任务轮询在页面关闭后停止；后端任务仍继续，但用户不可见。

## 7. 发布包

- 版本 0.21.0；发布目录与 ZIP 由 `scripts/build-release.js` 生成。
- 文件数与 SHA-256 以构建输出和 `release/SHA256.txt` 为准（文档不写死自身哈希，避免重建后哈希失效）。
- `stage18` 发布包专项 **6/6 PASS**；`package-smoke` PASS（0.21.0，无 Key 时本地摘要）。
- 发布包不含 `.env`、`.data`、`node_modules`、`tests/`、`assets/backup/`。

## 7.1 结论

- 核心 Agent 闭环：**PASS**
- 真实工具接入：**PASS**
- 真实多步骤/长期稳定性：**PARTIAL**
- 安全：**PARTIAL**（架构边界明确，缺完整红队与真实故障注入）
- 发布级完成度：**PARTIAL PASS**

建议进入后续阶段前优先补：任务持久化、真实多步骤测试、红队注入测试、真实故障注入。
