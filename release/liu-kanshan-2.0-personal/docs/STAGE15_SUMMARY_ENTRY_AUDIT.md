# 阶段十五回归修复：文本摘要入口审计与修复计划

## 1. 现象

阶段十五加入第 8 个“学习”标签后，桌宠面板顶部只能看到：

`对话 · 今日任务 · 番茄钟 · 知识纸条 · 情绪签到 · 学习 · 动作`

原先直接可见的「页面辅助」摘要入口不再出现在首屏，用户侧表现为“文本摘要按钮消失”。

## 2. 审计结论

### 2.1 入口仍在，不是功能被删除

- 入口在 `js/content.js` 的 `TAB_DEFINITIONS` 中仍为 `{ id: "page", label: "页面辅助" }`。
- `switchTab("page")`、`#lks-tab-page`、`#lks-view-page` 及原有摘要按钮全部存在。
- 阶段十 `/summary` 长文总结、阶段十一阅读界面、知识卡片、阅读历史代码均未删除。
- 没有重复 ID、没有事件绑定缺失、没有 JS 初始化顺序问题。

### 2.2 根因：第 8 个标签导致横向溢出，摘要入口被推到可视区外

阶段十五新增的全局样式（`css/pet.css` 第 2395–2408 行）：

```css
#liu-kanshan-pet .lks-tabs {
  overflow-x: auto;
  scrollbar-width: none;
}
#liu-kanshan-pet .lks-tab {
  flex: 0 0 auto;
  min-width: 38px;
  padding: 0 5px;
}
```

浏览器实测（320px 面板，面板打开、页面未滚动）：

- `.lks-tabs` 可视宽度：**318px**
- 8 个标签总宽度：**373px**
- `#lks-tab-page` 左边界：**1220px**，标签栏右边界：**1221px**
- 摘要入口实际被推到容器外；滚动条又被隐藏，用户无法发现可横向滚动。

阶段十五之前 7 个标签使用 `flex: 1 1 0`，刚好均分 318px；加入第 8 个后改为固定最小宽度，导致总宽超出。

## 3. 修复原则

- 不删除、不重写文本摘要功能。
- 不删除学习助手。
- 不改 `/chat`、`/summary`、模型链、数据结构。
- 不新增重复摘要模块。
- 只调整标签布局与入口文案，保持 `page` 标签原有 id、事件、视图。

## 4. 修改方案

1. 将标签栏改为两行自适应网格式换行，8 个入口全部可见，不再依赖隐藏滚动：
   - `.lks-tabs`：`flex-wrap: wrap; overflow: visible;`
   - `.lks-tab`：每行 4 个，`flex: 1 0 calc(25% - 2px); min-width: 0;`
2. 将原「页面辅助」入口文案改为「文本摘要」，保留：
   - id `lks-tab-page`
   - `aria-controls="lks-view-page"`
   - 原点击处理 `switchTab("page")`
   - 原 `#lks-view-page` 摘要界面
   - 原「帮我看看当前页面 / 总结选中文字 / 选择页面区域」按钮
3. 不修改 `js/learning.js`、`agent-core`、`manifest`、存储结构。
4. 新增浏览器回归：8 个标签全部在标签栏可视区域内；点击「文本摘要」打开原摘要界面；学习入口仍可打开。

## 5. 影响与回滚

- 影响范围：`css/pet.css`、`js/content.js` 标签文案、`tests/browser/stage15.js`。
- 标签栏由一行变两行，面板内容区高度减少约 32px；内容区本身可滚动，不影响摘要/学习操作。
- 回滚只需还原上述 CSS 和标签文案，不涉及数据迁移。

## 6. 测试计划

- 文本摘要入口可见、文案正确、点击打开 `#lks-view-page`。
- 普通/长文本摘要沿用原 `stage9`/`stage10` 测试。
- 学习入口仍可见、可打开，`stage15` 7/7。
- 阶段十四标签数 8、阶段九至十四回归、functional、edge。
- 小窗口 360×640 与 320px 面板无横向溢出。

## 7. 修复后验证

- 320px 面板实测：标签栏 `clientWidth=318`、`scrollWidth=318`，8 个标签全部在标签栏矩形内；「文本摘要」位于第二行末位。
- `stage15.js` 新增入口用例并通过：断言 8 个入口全部可见、无横向溢出、文案为「文本摘要」、点击后 `#lks-view-page` 显示且 3 个摘要操作按钮存在、随后学习入口仍可打开。结果 **7/7 PASS**。
- 普通/长文本摘要：`stage9.js` **16/16**、`stage10.js` **9/9** 通过（含 Mock 摘要、长文、离线/降级、取消/重复请求）。
- 阶段十四 **9/9**、阶段十三语义 **6/6**、阶段十三 **6/6**、阶段十二 **8/8**、阶段十一 **10/10**、functional **28/28**、edge **7/7**。
- 真实 Agent Core 0.14.0 + 真实 GLM 的浏览器冒烟：点击「文本摘要」后状态为“读取完成，AI 分析已生成”，`#lks-view-page .lks-knowledge-card` 正常显示，8 个标签全部在可视区内；截图 `tests/browser/shots/15-summary-real.png`。
- 截图：`tests/browser/shots/15-summary-entry.png`。
