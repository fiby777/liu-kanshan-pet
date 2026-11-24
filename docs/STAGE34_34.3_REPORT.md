# 阶段三十四 / 34.3 完成报告：自主研究计划生成

## 1. 本批范围

本批只实现 34.3：把已经拆解的**研究方向 + 子问题**转换成可执行研究计划。

- 只生成计划，不执行搜索；
- 不调用模型；
- 不写研究结论；
- 不提前实现 34.4 的多轮工具执行。

## 2. 新增文件

- `agent-core/research/planner.js`：可解释、无副作用的计划生成器。
- `agent-core/test/test-research-plan.js`：计划结构、工具映射、持久化、HTTP 测试。
- `STAGE34_34.3_REPORT.md`：本报告。

## 3. 修改文件

- `agent-core/research/config.js`：`maxPlanSteps` 调整为 40（覆盖最多 24 子问题 + 8 方向 + 1 报告）。
- `agent-core/research/schema.js`：新增 `normalizePlanStep`、`normalizePlanMeta`；任务持久化 `explorationPlan`、`planMeta`；摘要增加 `planStepCount`、`confirmationMode`。
- `agent-core/research/service.js`：新增 `plan(id,{confirmationMode})`。
- `agent-core/server.js`：新增 `POST /research/tasks/:id/plan`。
- `agent-core/package.json`：测试脚本加入 `test/test-research-plan.js`。

## 4. 计划结构

每个步骤包含：

```text
stepId
stepType（search / analysis / report）
relatedSubQuestion
relatedSubQuestions
objective
searchQuery
selectedTool
expectedInformation
priority
status（pending）
dependencies
inputFrom
```

### 生成顺序

1. **检索步骤**
   - 每个子问题一步；
   - 工具固定为 `zhihu_search`；
   - 查询由“研究主题 + 子问题”组成，最多 200 字；
   - 无依赖。

2. **方向分析步骤**
   - 每个研究方向一步；
   - 依赖该方向下所有检索步骤；
   - 多个检索结果时使用 `knowledge_compare_answers`，单结果时使用 `knowledge_analyze_content`；
   - 不伪造来源，不提前调用工具。

3. **最终报告步骤**
   - 固定为最后一步；
   - 工具为 `knowledge_generate_report`；
   - 依赖全部方向分析步骤；
   - 目标为综合结论、观点差异、证据、信息缺口和来源。

所有步骤只使用当前真实注册的只读工具：

- `zhihu_search`
- `knowledge_analyze_content`
- `knowledge_compare_answers`
- `knowledge_generate_report`

## 5. 状态与确认

计划生成成功后，任务状态：

```text
status = waiting_confirmation
currentStage = waiting_confirmation
planMeta.confirmationMode = confirm | auto
```

- 默认 `confirm`，等待用户确认后才进入 34.4 执行。
- `auto` 只记录为计划元信息；在 34.4 执行器未实现前，不会提前搜索。
- 已有计划的任务不能再次覆盖，返回 409。
- 未完成拆解的任务生成计划返回 409。
- 非法确认模式返回 400。

## 6. HTTP 接口

```http
POST /research/tasks/:id/plan
Content-Type: application/json

{"confirmationMode":"confirm"}
```

- 成功：200，返回完整任务与 `explorationPlan`。
- 任务不存在：404。
- 非法 ID：400。
- 未拆解或已有计划：409。
- 非法确认模式：400。
- 沿用本地认证。

## 7. 测试

| 测试 | 结果 |
|---|---|
| `node --test test/test-research-plan.js` | **4/4 PASS** |
| `cd agent-core && npm test` | **453/453 PASS** |
| 真实本地创建 → 拆解 → 计划 | **200 PASS** |

真实计划结果：

- 4 个研究方向；
- 11 个子问题；
- **16 个计划步骤**：11 个检索 + 4 个方向分析 + 1 个最终报告；
- 全部步骤 `status=pending`；
- 最后一步工具：`knowledge_generate_report`；
- 任务状态：`waiting_confirmation`；
- 未执行任何搜索或模型调用。

## 8. 当前限制

- 计划由可解释规则生成，不调用模型；34.4 才执行。
- 计划暂不支持用户增删步骤/调整查询；34.6/34.8 再补交互。
- `auto` 模式只记录，不代表自动执行；避免在 34.3 越权启动搜索。
- 方向分析步骤只声明工具和依赖，实际输入来源于 34.4 的检索结果。

## 9. 结论

34.3 **PASS**。已完成计划生成与持久化，按批次暂停，未进入 34.4。
