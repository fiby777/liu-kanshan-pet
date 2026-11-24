# 阶段二十五审计报告：提醒与前端状态同步

审计时间：2026-11-17  
项目：`C:\Users\郑铄林\Desktop\liu-kanshan-pet`  
范围：阶段十六主动交互提醒、同类前端状态更新、现有回归基线。

---

## 1. 当前前端架构

- Manifest V3 扩展，原生 HTML/CSS/JavaScript，无框架。
- 页面内容脚本：`js/content.js`，负责桌宠 UI、任务、番茄钟、纸条、情绪签到、聊天、阅读、学习、记忆、模型中心、主动交互。
- 主动交互模块：`js/proactive.js`，提供 `createManager`、`mountSettings`、`mountBubble`。
- 持久化：`js/pet-storage.js` 封装 `chrome.storage.local`，包括 `proactiveSettings`、`proactiveState`。
- Background：`background.js` 负责与本地 Agent Core 通信；提醒功能**不经过** Background，也不经过 Agent Core。
- Agent Core：`127.0.0.1:3210`，负责聊天、摘要、学习、模型中心等；不保存提醒。

## 2. 当前数据存储架构

提醒数据保存在 `proactiveState.reminders`：

```js
{
  id: "rem_<ts>_<random>",
  text: "提醒内容",
  at: 1700000000000,
  type: "study" | "task",
  createdAt: 1700000000000,
  firedAt: 0
}
```

- 状态最多保留 20 条提醒。
- 页面打开时 `init()` 读取 `proactiveState`。
- `checkScheduled()` 每 60 秒检查 `at <= now && !firedAt`，触发一次性提醒并写 `firedAt`。
- 提醒只在页面打开时检查，不使用 Service Worker alarms 或系统通知。
- 没有独立提醒后端 API，也没有多用户/云端存储。

## 3. 阶段十六提醒调用流程（实际）

```text
用户填写内容/时间/类型
        │
        ▼
#lks-proactive-reminder-add click
        │
        ▼
mountSettings 内联 click 监听
        │
        ├─ 校验时间/内容
        │
        ▼
manager.addReminder({text, at, type})
        │
        ├─ 同步修改 state.reminders
        ├─ saveStateSoon()  （240ms 合并保存）
        ├─ onStateChange(snapshot())
        └─ 返回普通对象 {ok, reminder, snapshot}
        │
        ▼
UI 调用了 .then(...)  ← 这里抛 TypeError
        │
        ▼
rebuild() 没有执行 → 列表不更新
```

删除路径相同：

```text
删除按钮 click
  → manager.removeReminder(id)（同步返回普通对象）
  → .then(rebuild) 抛 TypeError
  → 列表不更新
```

刷新页面后，`init()` 重新读取已经由 `saveStateSoon()` 写入的 `proactiveState`，所以数据“突然出现/消失”。

## 4. 添加提醒问题根因

**已确认。**

- `js/proactive.js:784` 的 `addReminder` 是同步函数，返回普通对象。
- `js/proactive.js:1254-1262` 对它调用 `.then(...)`：

```js
manager
  .addReminder({ text: value, at, type: reminderType.value })
  .then((result) => { ... rebuild(); });
```

普通对象没有 `.then`，点击时立即产生：

```text
TypeError: manager.addReminder(...) is undefined / .then is not a function
```

因此：
- 内存中的 `state.reminders` 已添加；
- `saveStateSoon()` 仍会在 240ms 后保存；
- 但 `rebuild()` 永远不会执行；
- 设置页仍显示旧 DOM，用户看不到新提醒。

不是 Agent Core 保存慢，也不是前端缓存未失效；是 UI 把同步结果当成 Promise 使用。

## 5. 删除提醒问题根因

**已确认。**

- `js/proactive.js:805` 的 `removeReminder` 也是同步函数。
- `js/proactive.js:1237`：

```js
del.addEventListener("click", () =>
  manager.removeReminder(reminder.id).then(rebuild)
);
```

同样抛 `TypeError`，删除后的列表不重建。

## 6. 其他类似问题审计

| 模块 | 结论 | 说明 |
|---|---|---|
| 今日任务 | 暂未发现同类缺陷 | `addTask/toggleTask/removeTask/updateTaskText` 修改后立即 `renderTasks()`；持久化失败只警告，属于“失败反馈不足”，不是列表不刷新。 |
| 番茄钟 | 暂未发现 | 状态变化由 `renderPomodoro` 回调驱动；未见同步返回值误用 `.then`。 |
| 知识纸条 | 暂未发现 | 保存后更新本地数组并重渲染。 |
| 情绪签到 | 暂未发现 | 提交后立即渲染；重复提交由按钮状态约束。 |
| 聊天 | 暂未发现 | 用户消息与 AI 回复均走异步请求并显式追加/重渲染。 |
| 长期记忆 | 暂未发现同类刷新缺陷 | 增删改后立即 `renderMemoryCenter()`；但 `saveMemories(...).catch` 不等待，失败时可能先显示成功，属于“持久化失败提示不足”，非本阶段提醒问题。 |
| 模型管理 | 暂未发现 | 操作后调用 `loadModels` 重新读取；有 busy/禁用与错误提示。 |
| 主动交互提醒 | **已确认缺陷** | 添加/删除使用同步返回值 `.then`；另有 `rebuild()` 后父级 `proactiveSettingsView` 仍指向旧控制器的问题，可能导致后续 `onStateChange` 更新不到新 DOM。 |
| 提醒编辑 | 不存在 | 当前产品没有提醒编辑入口，标记 NOT APPLICABLE，不新增功能。 |
| 提醒暂停/恢复 | 不存在 | 当前只有待触发/已触发（`firedAt`），没有暂停状态，标记 NOT APPLICABLE。 |

全局 `grep` 结果：生产代码中只有 `js/proactive.js` 的提醒添加/删除把同步 manager 方法当作 Promise；其他 `.then` 调用对象均为真实异步函数（`updateSettings/resetSettings`、聊天、存储写入链等）。

## 7. 涉及文件与函数

### 直接修复

- `js/proactive.js`
  - `createManager` 内 `addReminder`、`removeReminder`
  - 新增即时持久化辅助函数（保存失败可回滚）
  - `mountSettings` 内提醒列表渲染、添加按钮监听、删除按钮监听
- `tests/browser/stage16.js`：原提醒测试改为等待异步返回，仍覆盖触发/去重/删除。
- 新增 `tests/browser/stage25.js`：添加/删除立即更新、刷新持久、连续操作、快速点击、失败回滚。

### 可能同步修改

- `tests/browser/mock-agent-core.js`：仅在需要模拟存储失败时增加测试钩子；生产提醒不经过 Agent Core。
- `README.md` / `AI_ARCHITECTURE.md`：补充阶段二十五修复说明（最终文档阶段处理）。

### 不修改

- Agent Core、模型链、Provider、上下文系统、任务/番茄钟/聊天等正常功能。
- 不修改 `proactiveState` 数据结构，不做迁移，不清空现有提醒。

## 8. 最小化修复方案

1. **管理器层**：把 `addReminder/removeReminder` 改为 `async`。
2. **真实持久化**：新增 `persistStateNow()`，立即 `await storage.saveProactiveState(state)`。
   - 成功返回 `{ok:true, reminder/persisted}`。
   - 失败回滚内存数组、恢复旧状态、返回 `{ok:false, reason:"storage_failed"}`，并 `onStateChange`。
   - 不改变已有数据结构和已有提醒。
3. **UI 层**：
   - 添加/删除监听改为 `async`，直接 `await` 结果，不再对同步值调用 `.then`。
   - 成功后只重渲染提醒列表（`renderReminderItems()`），避免整页 `rebuild()` 以及旧控制器引用问题。
   - 删除按唯一 `id`，不按下标。
   - 请求期间禁用对应按钮，防止快速重复提交；结束后恢复。
   - 成功/失败分别显示明确提示；失败保留原提醒。
4. **测试**：
   - UI 添加后不刷新即可见；
   - 删除后不刷新即可消失；
   - 刷新后与 `chrome.storage.local` 一致；
   - 连续添加/删除、添加后立即删除、快速点击不重复；
   - 模拟存储失败时 `ok:false`、不虚假成功、状态回滚。
5. **回归**：stage16、stage25、全浏览器、后端测试。

## 9. 可能影响

- 现有 `stage16` 测试直接调用 manager 并 `await` 外层 async IIFE；async 方法仍会被 Promise 采纳，兼容。
- 页面内其他调用方未使用 `addReminder/removeReminder` 返回值，仅 UI 两处。
- 提醒仍只在页面打开时触发；不引入后台定时器、系统通知或网络请求。
- 不改变 `proactiveState` 结构；现有提醒不需要迁移。

## 10. 风险与回滚

- 风险低：仅 `js/proactive.js` 两个方法及局部渲染。
- 若持久化失败回滚，保留修复前的提醒数组；不会删除其他主动交互状态。
- 回滚方式：还原 `js/proactive.js` 和新增测试；用户数据无需回滚（结构未变）。

---

## 审计结论

添加/删除提醒不刷新是**已确认的前端 Promise 误用**，不是 Agent Core 或数据保存失败。核心修复是让管理器返回可等待结果、UI 直接等待并局部重渲染，同时用即时持久化与失败回滚保证“显示成功”与真实保存一致。
