# 阶段四十三 · UI 修复报告（STAGE43_UI_FIX_REPORT）

## 范围
- 遗留问题 A：研究报告点击后不定位正文。
- 遗留问题 B：观点卡片次要信息（补充/前提/范围/其他关系）占用过多空间。

## A. 报告点击定位
### 修改
`js/knowledge-workspace.js`
- 状态：`state.reportRequestSeq`、`state.reportHighlightTimer`。
- 列表行：`row.dataset.reportId`；点击时切换 `.is-active`。
- 点击处理器：序号自增 → `getResearch({taskId})` → 序号过期（有更新的点击）直接丢弃 → 失败时 `toastMessage("报告详情加载失败，已显示列表缓存内容，可稍后重试。", "warn")` → `await focusReportDetail(taskId, seq)`。
- `focusReportDetail(reportId, seq)`：
  - 最多 6 帧等待 `#lks-ws-report-detail` 可见、`isConnected`、有渲染高度、`dataset.reportId` 匹配；
  - 相对滚动容器 `.lks-ws-main` 计算 `getBoundingClientRect().top` 差，`scrollTo({top, behavior:"smooth"})`；
  - 添加 `.lks-ws-report-focus`，1600ms 后移除；
  - 序号变化即中止，避免旧目标抢滚动。
- `renderReportDetail()` 写 `detail.dataset.reportId`。
- 不使用固定 `setTimeout` 伪造渲染完成；以“真实帧 + 尺寸 + 目标标识”为准。

### CSS
`css/knowledge-workspace.css`：`.lks-ws-report-row.is-active`、`.lks-ws-report-focus` + `@keyframes lks-ws-report-flash`（轻量高亮，不改布局）。

### 覆盖场景（`tests/browser/stage43.js`，7/7 PASS）
1. 多份报告列表渲染；
2. 点击第一份：展开、高亮、激活态、容器可滚动；
3. 点击最后一份：`scrollTop` 增加且正文距容器顶部 < 80px；
4. 快速连点三份：最终详情与激活态为最后点击目标（无旧响应覆盖）；
5. 点击中间报告：详情与激活态一致；
6. 观点卡片：冲突常显、次要折叠、证据状态可见；
7. 展开折叠区：显示前提/范围与来源链接。
- 未覆盖：报告加载失败提示的真实触发（Mock 返回成功）→ **NOT TESTED（真实网络失败）**。
- 结果：**PASS（Mock/浏览器真实 DOM）**

## B. 观点卡片信息层级
### 修改
`js/knowledge-workspace.js` 的 `renderViewpoints()`：
- 关系拆分：`conflictRelations`（`conflicts`/`opposes`）常显，最多 2 条；`secondaryRelations`（`supplements`/`different_scope`/`different_premises` 等）折叠。
- 新增常显证据状态行 `.lks-ws-evidence-status`：`已验证 N` / `候选·推断 N` / `共 N 条关系`。
- 折叠区 `details.lks-ws-viewpoint-more`，摘要“其他关系与补充说明（N）”，内含：次要关系行（标签、状态、nuance、置信度、证据数、对方来源、“查看依据”）、`explanation`、`前提`、`范围`。
- 关系渲染抽为 `buildRelationRow()`，冲突与次要关系共用同一语义渲染（不丢标签/状态/置信度/来源）。
- 证据状态保持后端真实值：`candidate`/`inferred` 不会被显示为 `verified`。

### CSS
`.lks-ws-evidence-status`、`.lks-ws-relations-conflict`、`.lks-ws-relation-title`、`.lks-ws-viewpoint-more`；不新增颜色体系，沿用现有 chip 样式。

### 覆盖场景
- 冲突关系常显且含“冲突/对立”与状态（候选）→ **PASS**
- 次要信息默认 `open=false`，摘要含“其他关系/补充” → **PASS**
- 展开后可见“前提/范围”与来源链接 → **PASS**
- 旧数据兼容：Mock 中 `inferred` + `different_scope` 关系按原语义显示 → **PASS**
- 空字段：无关系的观点不渲染关系区 → **PASS（代码守卫）**

## 回归影响
- `tests/browser/stage37.js` 两处断言按新契约更新：
  - 观点数量 2 → 3（Mock 新增 vp3 用于验证冲突常显）；
  - “条件性分歧”等次要关系断言前先展开 `details.lks-ws-viewpoint-more`（否则按设计不可见）。
  - 两处均在测试中注释说明原因，属于契约变化而非放宽断言。
- `stage37` 8/8、`stage35` 8/8、`stage38` 3/3、`stage38-lifecycle` 1/1 全部通过。

## 结论
- 报告定位：**PASS**
- 观点卡片层级：**PASS**
- 未验证项：报告真实请求失败提示、跨滚动容器（窗口滚动）实现 → **NOT TESTED**