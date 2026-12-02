# 阶段四十七：实施计划

原则：先审计、先测量、先复现；只改必要的模块；不改 DAG 结构、不改模型链、不降证据标准、不伪造进度、不动真实数据。

## 一、范围

| 编号 | 模块 | 目标 | 风险 |
| --- | --- | --- | --- |
| P47-1 | 研究事件流 | 后端产生单调递增的真实事件，前端增量消费 | 中：新增持久化文件 |
| P47-2 | 前端同步 | 用事件替代整任务轮询，终态自动拉报告 | 中：涉及工作台主流程 |
| P47-3 | 暂停/继续/恢复 | 检查点、幂等、快照覆盖保护、重启恢复 | 高：并发与状态机 |
| P47-4 | 步骤计时 | 每步排队/执行耗时落盘 | 低：只增字段 |
| P47-5 | 报告自动展示 | 终态后自动渲染报告正文 | 低 |
| P47-6 | 打包 | 0.42.0 三产物 + 安装验证 | 低：沿用既有脚本 |

明确不做：不重写 DAG 调度器、不引入 SSE/WebSocket 新依赖、不改 GLM/知乎/本地预设链路、不改证据核验规则、不批量重写历史任务。

## 二、按步骤的实施内容

1. **事件存储**：`research/events.js`，JSONL 追加 + 序号元数据，重启不回退。
2. **服务层**：`research/service.js` 重写暂停/继续/取消为幂等状态机，暴露 `changes()`。
3. **执行器**：`research/executor.js` 发步骤事件、写 `timings`、加 `preserveFrozenStatus()` 保护外部状态。
4. **Schema**：`research/schema.js` 增加 `timings`、`pausedAt`、`checkpoint`。
5. **HTTP**：`GET /research/changes?since=&taskId=&limit=`。
6. **桥接**：`background.js` + `js/agent-api.js` 增加 `researchChanges`。
7. **前端**：`js/knowledge-workspace.js` 事件轮询（活动 1 s / 空闲 4 s / 隐藏 15 s），局部合并事件，终态自动展示报告；暂停/继续按钮即时反馈。
8. **测试**：`agent-core/test/test-research-realtime.js`（8 例）、`tests/browser/stage47-realtime.js`（6 例）、真实脚本两份。
9. **文档与打包**：10 份文档，0.42.0 版本与产物。

## 三、验证顺序

单元/接口 → 浏览器 Mock → 真实核心真实任务 → 全量回归 → 安装验证 → 扩展验证 → 数据完整性复核。

## 四、回滚

- 代码：事件流为增量模块，`researchChanges` 不存在时前端自动退回旧轮询（`syncResearchEvents()` 内分支）。
- 数据：`research-events.jsonl` 与 `research-events-meta.json` 可整体删除，不影响任务本体；任务新增字段对旧版本是未知字段，旧版本读取会忽略。
- 发布：0.41.4 安装包与扩展包保留在 `release/`，可回退。
