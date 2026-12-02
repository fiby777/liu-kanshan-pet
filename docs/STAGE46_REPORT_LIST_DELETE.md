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

## 6. 追加：三个报告入口统一（0.41.3）

0.41.2 只修了工作台“查看研究报告”按钮。用户随后指出「最近研究」列表里点报告也要跳转，说明入口
不止一个。0.41.3 把入口统一到一个函数 `openTask()`，三处行为完全一致：

| 入口 | 有报告 | 无报告（暂停/中断/失败） |
| --- | --- | --- |
| 工作台「查看研究报告」按钮 | 报告页 + 定位正文 + 高亮行 | 工作台执行记录 + 继续/取消 |
| 报告列表行 | 同上 | （列表本身只显示有报告的任务） |
| 最近研究行 | 同上 | 回到工作台执行记录，不再停在“还没有报告” |

实现要点：
- `openTask()` 先判断 `report || hasReport`；无报告直接 `state.focusTask = task` + `switchTab("home")`
  + `renderActiveTask()` 并滚回顶部，用既有时间线展示“等待计划/步骤 + 继续研究/取消研究”。
- 有报告时先 `getResearch` 拉完整任务再渲染，避免摘要任务先闪一下“该任务还没有报告”。
- 滚动定位复用 `focusReportDetail()`（等两帧、确认高度、滚动到顶部 12px、1.6s 高亮）。

测试：`tests/browser/stage37.js` 新增两条用例——
1. “最近研究点击报告行也直达报告正文”：断言跳到报告页、`scrollTop > 0`、详情贴顶、列表高亮同一 `reportId`；
2. “最近研究点击无报告的任务回到执行记录”：Mock 注入 `paused` 任务（新增 `seedResearchTasks`），
   断言停留在工作台、详情保持收起、卡片显示任务名与“已暂停”、有“继续研究”按钮。

`stage37` 现 **12/12 PASS**；截图 `37-workspace-recent-jump.png`、`37-workspace-recent-timeline.png`。

## 7. 追加：真机跳转失败的真正原因（0.41.4）

0.41.2 / 0.41.3 都说“已修复”，但用户真机点「查看研究报告」和「最近研究」仍停在报告列表顶部。
复盘后确认：**当时的测试是假通过**。

### 为什么 Mock 测试会假通过
Mock 里只有 1 份报告，列表很短，报告正文本来就在首屏附近；断言只看“详情是否展开”和
`detail.top < 60px`，即使完全不滚动也可能成立。真机有 55 份报告，正文被推到 3600px 之后，
才暴露出滚动根本没发生。

### 真机根因（两处，缺一不可）
1. **序号比较用了 undefined**：`state.reportRequestSeq` 只在点击报告行时才自增，初始是
   `undefined`。`openTask()` 传入 `state.reportRequestSeq || 0`（=0），而
   `focusReportDetail()` 内部判断 `if (seq !== state.reportRequestSeq) return false;`
   → `0 !== undefined` 成立，**函数第一步就放弃**，滚动永远不执行。
2. **滚动与列表刷新抢跑**：`switchTab("reports")` 会异步 `loadTasks()`，刷新时先清空列表再重建；
   长度瞬间变短会把 `scrollTop` 夹回 0。原来用 smooth 滚动，正好被这次重建打断。

### 修复
- `state` 增加 `reportRequestSeq: 0`；三处比较统一改成
  `Number(seq) !== Number(state.reportRequestSeq || 0)`，不再受 `undefined` 影响。
- `openTask()` 先 `switchTab("reports", { skipLoad: true })` 再 `await loadTasks()`，
  等列表重建完成才渲染详情、才定位。
- `focusReportDetail()` 改用**即时滚动**（`main.scrollTop = top`）并在每次滚动后重新测量，
  偏差 > 24px 就重试，最多 10 次，专门兜住“重建把位置夹回”的竞态。
- 工作台的「查看研究报告」按钮补了 `id="lks-ws-open-report"`，便于确定性测试。

### 真实环境回归（新增，不是 Mock）
`tests/browser/stage46p2-report-jump.js`：真实 Agent Core + 真实 55 份报告 + 发布包扩展，
**11/11 PASS**：

| 用例 | 结果 |
| --- | --- |
| 最近研究先有任务可点 | PASS |
| 查看研究报告 → 切到报告页 / 详情展开 | PASS |
| 查看研究报告 → 正文滚到顶部（`detailTop=12`，`scrollTop=3610`） | PASS |
| 查看研究报告 → 列表高亮同一条报告 | PASS |
| 最近研究 → 切到报告页 / 正文滚到顶部 | PASS |
| 最近研究 → 列表高亮同一条报告 | PASS |
| 无报告任务（中断）→ 回到工作台执行记录 | PASS |
| 无报告任务 → 卡片出现「从中断处继续」 | PASS |
| 无控制台错误 | PASS |

截图：`tests/browser/shots/46p2-real-open-report.png`（正文贴顶、无引导遮罩）、
`46p2-real-recent-jump.png`、`46p2-real-no-report-task.png`。
