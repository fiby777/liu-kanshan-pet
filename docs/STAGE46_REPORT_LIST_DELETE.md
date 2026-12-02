# 阶段四十六续：研究报告的列表操作（行内删除 + 直达正文）

- 日期：2026-12-02
- 需求：报告太多时，必须点进详情才能删除，操作成本高。改为列表每行直接删除。

## 1. 交互设计

- 每条报告行右侧常驻“删除”按钮。
- 点击删除按钮**不会打开详情**（事件已 `stopPropagation`）。
- 仍使用原有二次确认文案：“删除报告任务不会删除已存入知识库的资产。确认删除？”
- 删除成功后：列表立即减少一行、详情自动收起；若删到空则显示空态“还没有生成报告。完成一次研究后，报告会出现在这里。”
- 删除中的按钮置灰，避免重复点击。

## 2. 实现

| 文件 | 变更 |
| --- | --- |
| `js/knowledge-workspace.js` | `renderReports()` 行改为 `div.lks-ws-report-row[role=button]` + `div.lks-ws-report-body` + `button.lks-ws-report-delete`；复用既有 `deleteTask()`（含确认、失败提示、清空 `state.reportTask`、收起详情、刷新列表）；行支持 Enter/空格打开 |
| `css/knowledge-workspace.css` | 追加 `#lks-knowledge-workspace .lks-ws-report-row`（横向布局）、`.lks-ws-report-body`、`.lks-ws-report-delete`（含 hover/disabled/`:focus-visible`） |

为什么行不再是 `<button>`：HTML 不允许按钮嵌套按钮，改为带 `role=button` 的容器，键盘可达性保持。

## 3. 验证

- `tests/browser/stage37.js` 新增用例“报告列表每行可直接删除，不必打开详情”：
  1. 每行都存在 `.lks-ws-report-delete`；
  2. 删除按钮数量与行数一致；
  3. 点击后行数减 1；
  4. 删除后详情保持收起（证明没有冒泡打开）；
  5. 截图 `tests/browser/shots/37-workspace-report-row-delete.png`、`37-workspace-report-deleted.png`。
- `stage37` 全量 **9/9 PASS**（原 8 项 + 新增 1 项）。
- 真实核心与真实数据：删除走的是既有 `/research/tasks/:id` DELETE（后端要求终态、活跃任务返回 409），本次未改动该契约。

## 4. 测试经验

内容脚本运行在隔离世界，在页面里改写 `window.confirm` 对内容脚本无效，会导致真实原生确认框挂起测试。
浏览器用例必须用 CDP：`Page.javascriptDialogOpening` → `Page.handleJavaScriptDialog({accept:true})`。

## 5. 追加：工作台「查看研究报告」直达正文（0.41.2）

**问题**：在工作台点“查看研究报告”后，只会切到报告页并把详情渲染在列表下方。报告已有几十条，
详情被推到很下面，用户必须自己往下滚很久才能看到报告正文。

**修复**：`openTask()` 在切换标签、渲染详情后调用既有 `focusReportDetail()`：

1. 先把 `state.activeReportId` 设为当前任务，列表重渲染时该行高亮（跳转后知道看的是哪一条）；
2. 给详情容器写入 `data-report-id`；
3. 等两帧确认详情已挂载且有高度，再把 `.lks-ws-main` 的滚动位置移到详情顶部（预留 12px），
   并短暂加高亮边框 1.6s，提示“这就是刚打开的报告”。

没有用固定延时，也没有改动报告渲染结构；行点击路径原本就走同一个函数，行为保持一致。

**验证**：`tests/browser/stage37.js` 新增用例“工作台「查看研究报告」直接定位到报告正文”，断言
详情展开、`scrollTop > 0`、详情顶部距可视区顶部 < 60px、列表高亮行与详情 `reportId` 一致；
`stage37` 全量 **10/10 PASS**，截图 `tests/browser/shots/37-workspace-report-jump.png`。
