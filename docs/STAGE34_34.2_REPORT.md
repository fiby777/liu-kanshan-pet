# 阶段三十四 / 34.2 完成报告：复杂问题自动拆解

## 1. 范围

本批只实现 34.2：

- 把已创建的研究任务拆成多个研究方向；
- 为每个方向生成可检索、可分析的子问题；
- 去重、限深、分配优先级与初始状态；
- 持久化拆解结果；
- 提供拆解 HTTP 接口。

未实现 34.3 计划、34.4 搜索、34.5 质量评估、34.6 执行引擎、34.7 报告、34.8 UI。

## 2. 新增文件

- `agent-core/research/decomposer.js`：规则拆解器。
- `agent-core/test/test-research-decompose.js`：拆解、持久化、HTTP 测试。
- `STAGE34_34.2_REPORT.md`：本报告。

## 3. 修改文件

- `agent-core/research/config.js`：增加 `maxDirections=8`、`maxSubQuestionsPerDirection=4`。
- `agent-core/research/schema.js`：
  - 子问题增加 `directionId`、`rationale`；
  - 任务增加 `directions`、`decomposition`；
  - 任务摘要增加方向数。
- `agent-core/research/service.js`：新增 `decompose(id)`。
- `agent-core/server.js`：新增 `POST /research/tasks/:id/decompose`。
- `agent-core/package.json`：测试脚本加入拆解测试。

## 4. 拆解规则

- 从任务的 `focusAreas` 生成 1–8 个研究方向；为空时使用默认五维。
- 每个方向生成 2–3 个问题，最多 24 个；问题按规范化文本去重。
- 每个子问题包含：
  - `id`、`question`、`priority`、`importance`
  - `searchStatus=pending`、`analysisStatus=pending`
  - `informationGap="尚未检索"`
  - `directionId`、`rationale`
- 方向包含 `directionId/title/summary/priority/subQuestionIds`。
- 拆解成功后任务：
  - `status=understanding`
  - `currentStage=understanding`
  - `decomposition={source:"local_rules",version:1,createdAt}`
- 已有探索计划或资料的任务拒绝重新拆解（409），避免覆盖研究进度。

## 5. 接口

`POST /research/tasks/:id/decompose`

- 成功：200，返回完整任务。
- 任务不存在：404。
- 非法 ID：400。
- 已开始执行/已有计划资料：409。
- 沿用本地认证。

## 6. 测试

| 测试 | 结果 |
|---|---|
| `node --test test/test-research-decompose.js` | **4/4 PASS** |
| `cd agent-core && npm test` | **449/449 PASS** |
| 真实本地创建+拆解 | 200，`status=understanding`，5 个方向、14 个子问题、`informationGap=尚未检索` |

专项覆盖：

- 复杂主题多方向拆解、去重、字段完整性。
- 比较型主题不产生大量重复问题。
- 拆解结果跨实例持久化、状态切换。
- HTTP 成功、404、非法 ID 400。

## 7. 当前限制

- 当前拆解器是**规则实现**，不调用模型；语义深度受模板限制。
- 生成的问题是“可检索草稿”，34.3 才能映射为搜索步骤。
- 尚未提供用户编辑子问题、合并方向、删除方向的 UI。
- 尚未做模型深化；后续可在保留原始输入与规则结果的前提下增量增强。

## 8. 结论

34.2 **PASS**。已按批次完成并暂停，未进入 34.3。
