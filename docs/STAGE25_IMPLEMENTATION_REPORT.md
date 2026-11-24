# 阶段二十五实施报告：提醒即时同步与交互可靠性

版本：0.25.0  
日期：2026-11-17  
范围：阶段十六定时提醒的添加/删除即时更新，以及同类前端状态同步审计。

## 1. 根本原因

`js/proactive.js` 中 `addReminder(input)` 与 `removeReminder(id)` 原本是同步函数，返回普通对象：

```js
{ ok: true, reminder, snapshot }
```

设置页却把返回值当成 Promise：

```js
manager.addReminder(...).then(...)
manager.removeReminder(id).then(rebuild)
```

普通对象没有 `.then`，因此：

1. 管理器内部已经修改 `state.reminders` 并触发 `saveStateSoon()`，数据最终写入 `chrome.storage.local`；
2. 界面监听在 `.then` 处抛出 `TypeError`，`rebuild()` 没有执行；
3. 页面仍显示旧列表；刷新后 `init()` 重新读取存储，才显示新增/删除结果。

这不是后端保存失败、浏览器缓存或请求延迟，而是前端把同步返回值误当异步 Promise，属于同步/异步契约不一致。

## 2. 修改文件

| 文件 | 修改 |
| --- | --- |
| `js/proactive.js` | `addReminder` / `removeReminder` 改 async；新增 `persistStateNow()`；新增 `renderReminderItems()`、`setSettingsStatus()`、`deleteReminderItem()`；添加/删除监听改为 await；失败回滚、按钮禁用与状态提示 |
| `agent-core/test/test-proactive-reminder.js` | 新增 5 项管理器级测试：成功落盘、保存失败回滚、删除成功、删除失败保留、删除不存在 |
| `agent-core/package.json` | 将提醒单元测试加入 `npm test` |
| `tests/browser/stage25.js` | 新增 5 项浏览器测试：添加即时显示/持久化、连续添加与双击、删除即时消失、添加后删除再添加、输入校验；生成 `25-reminder-list.png` |
| `README.md`、`AI_ARCHITECTURE.md`、`docs/ARCHITECTURE.md`、`docs/INSTALL.md` | 版本与阶段二十五说明 |
| `manifest.json`、`agent-core/package.json`、`agent-core/package-lock.json` | 版本 0.25.0 |
| `scripts/build-release.js`、`tests/browser/stage18.js` | 版本断言与阶段二十五文档打包 |

没有修改提醒数据结构、Agent Core、模型链、Provider、上下文系统或其他业务模块。

## 3. 数据流（修复后）

```text
用户填写内容/时间/类型
  → 点击添加
  → 输入校验
  → 禁用按钮，显示“保存中…”
  → await manager.addReminder(...)
      → 更新 state.reminders（单一内存状态）
      → await persistStateNow()
          → chrome.storage.local.set({proactiveState})
      → 成功 {ok:true,persisted:true,reminder,snapshot}
      → 失败：恢复 previous reminders，返回 {ok:false,reason:"storage_failed"}
  → 成功：清空输入，显示“提醒已添加。”，renderReminderItems()
  → 失败：显示失败原因，保留原列表，不显示虚假成功
  → 恢复按钮
```

删除同样按唯一 `id`：

```text
点击某个提醒的删除
  → 禁用按钮，显示“删除中…”
  → await manager.removeReminder(id)
      → 按 id 过滤；不存在返回 not_found
      → await persistStateNow()
      → 失败恢复原数组并返回 storage_failed
  → 成功：renderReminderItems() 立即移除该行
  → 失败：保留该行并显示原因
  → 恢复按钮
```

## 4. 错误与并发处理

- **存储失败**：不修改最终内存列表；失败回滚，界面显示“保存失败/存储不可用”，不会把失败伪装成功。
- **重复提交**：添加/删除按钮在请求期间 disabled；连续快速点击不会产生重复提醒。
- **删除对象不存在**：返回 `not_found`，界面提示且不改变其他提醒。
- **局部重绘**：只调用 `renderReminderItems()` 更新列表，不整页 `rebuild()`，避免旧视图引用和无关区域闪烁。
- **单一数据源**：界面读取同一份 `state.reminders`；成功写入后才重绘，刷新后从存储读回一致数据。

## 5. 同类审计

| 模块 | 结论 |
| --- | --- |
| 今日任务 | 未发现同步返回值误用 `.then`；保存失败目前仅控制台警告，列为后续改进项 |
| 番茄钟 | 状态由计时器/按钮同步更新，未发现同型问题 |
| 知识纸条 | 增删后同步更新，未发现同型问题 |
| 情绪签到 | 提交后同步更新，未发现同型问题 |
| 聊天 | 异步请求显式 `await`，未发现同型问题 |
| 长期记忆 | 增改删后重建列表；存储失败反馈不足，但非列表不刷新 |
| 模型中心 | 异步 action 已 await 并刷新列表，未发现同型问题 |

提醒编辑、暂停/恢复在现有产品中不存在，标记 `NOT APPLICABLE`，没有新增功能。

## 6. 已知限制

- 提醒仍只在页面打开时由 60 秒检查触发，不使用 Service Worker alarms 或系统通知；关闭页面不会提醒。
- 浏览器 DevTools/扩展环境仍可读取 `chrome.storage.local`；本阶段不改变存储威胁模型。
- 管理器单元测试通过注入存储模拟失败；未在真实磁盘损坏/配额耗尽场景下制造故障。
- 任务/记忆的存储失败提示仍较弱；本阶段只记录，不扩大范围重写。

## 7. 验证摘要

- 后端：391/391 PASS（28 个测试文件）。
- `test-proactive-reminder.js`：5/5 PASS。
- `stage25`：5/5 PASS（添加即时显示、连续/双击、删除即时消失、添加后删除再添加、输入校验）。
- `stage16`：11/11 PASS。
- 全浏览器回归：见 `STAGE25_TEST_REPORT.md`。
