# 刘看山情绪架构（阶段十四）

> 版本：0.13.0
> 范围：桌宠情绪分类、情绪状态、动作建议、AI 与本地事件联动
> 原则：情绪与动画解耦；模型只能建议；用户控制优先；动画异常不影响聊天。

---

## 1. 分层

```
用户输入 / 本地功能事件 / AI 回复
              │
              ▼
     情绪识别与归一化
     （规则 + 可选模型建议）
              │
              ▼
     Emotion State Manager
     （基础态、瞬时情绪、优先级、恢复目标）
              │
              ▼
     Action Decision Engine
     （情绪→姿态/动画、冷却、冲突、队列）
              │
              ▼
     前端 Animation Controller
     （白名单、动画锁、生命周期、CSS 类）
              │
              ▼
     刘看山桌宠（九姿态 + 八种轻量动画）
```

前端只执行经过白名单校验的 `pose` / `animation`，不解析自然语言，不执行任意脚本，不操作文章或模型返回的 HTML。

---

## 2. 十类情绪（阶段十四八类 + 阶段十九扩展）

| 情绪 | 典型场景 | 默认姿态 | 动画 | 默认优先级 |
| --- | --- | --- | --- | --- |
| neutral | 普通闲聊、无明确倾向 | idle | none | 10 |
| curious | 新问题、发现新内容、知识纸条 | observing | peek | 45 |
| happy | 完成任务、取得进步、积极反馈 | happy_wave | wave | 50 |
| thinking | 分析问题、长文、组织回答 | thinking | think | 55 |
| focused | 学习、专注任务、阅读分析 | focus | focus | 70 |
| concerned | 用户困惑/受挫、读取失败 | worried_hold | hold | 55 |
| tired | 桌宠自身疲惫、明确休息提示 | tired | droop | 40 |
| resting | 用户让休息、勿扰、休息阶段 | rest | sleep | 90 |

说明：

- `tired` / `resting` 不用于推断用户身心健康；`concerned` 只表达陪伴式关心。
- 情绪不是心理诊断；不把用户一句话升级为长期人格或记忆。
- `note_push` 是姿态而不是情绪；知识纸条使用 `curious` + `note_push`。

---

## 3. 情绪数据结构

```json
{
  "type": "happy",
  "intensity": 0.7,
  "source": "ai_reply",
  "duration_ms": 2400,
  "reason": "task_completed",
  "priority": 50,
  "created_at": "2026-11-14T07:19:59.839Z"
}
```

动作建议：

```json
{
  "pose": "happy_wave",
  "animation": "wave",
  "duration_ms": 2400,
  "interruptible": true
}
```

约束：

- `intensity` 限制在 0–1；
- `duration_ms` 限制在 800–6000ms，缺省按强度计算（1800–2400ms 量级）；
- `pose` 仅允许九姿态；`animation` 仅允许 `none/breathe/wave/peek/think/focus/hold/droop/sleep/note`；
- `reason` 最长 120 字，仅用于内部/调试展示，不执行；
- 情绪对象不回写长期记忆。

---

## 4. 基础态、瞬时情绪与恢复

- **基础态（base）**：持续状态，例如面板打开 observing、番茄钟 focus/rest、阅读 analyzing thinking、勿扰 rest。
- **瞬时情绪（current）**：一次动作，例如 happy_wave 2.4 秒、note_push 3.2 秒。
- **恢复目标**：瞬时动作结束后回到 base，不固定回 idle。

优先级：

| 层级 | 来源 | 典型优先级 |
| --- | --- | --- |
| 最高 | 用户手动姿态 | 100 |
| 高 | 勿扰/休息 | 90 |
| 高 | 任务/完成/番茄钟 | 70–75 |
| 中 | 关心/思考 | 55 |
| 中 | AI 情绪建议 | 50 |
| 低 | 好奇/普通事件 | 40–45 |
| 最低 | 默认 idle | 10 |

规则：

- 手动姿态、勿扰会清空队列并停止当前瞬时动作；
- focus 基础态下，低于 70 的普通情绪不覆盖；
- rest 基础态下，低于 90 的普通情绪不覆盖；
- 关闭动画仍可切换姿态，但不添加 `lks-anim-*`、不播放 CSS 动画；
- 关闭情绪联动后，AI/本地事件不再切换姿态；手动姿态仍可用。

---

## 5. 动作决策

决策输入：

- 当前情绪类型、强度；
- 当前基础态与优先级；
- 当前是否正在播放、是否可打断；
- 冷却与频率设置；
- 用户手动姿态/勿扰/开关；
- 事件来源（AI、任务、番茄钟、纸条、阅读、签到）。

关键规则：

1. 相同姿态在冷却窗口内不重复播放；
2. 低优先级事件不覆盖高优先级当前动作；
3. 完成类事件（优先级 ≥75）可绕过普通切换冷却；
4. 队列最多 3 条，超出丢弃低优先级；
5. 同一轮 chat thinking → AI 回复允许立即切换，避免“思考表情停留”；
6. 未知姿态/动画直接拒绝，回退当前基础态或 idle。

---

## 6. AI 回复联动

后端 `/chat` 在保留旧字段的前提下输出：

```json
{
  "reply": "恭喜你！",
  "pet_state": "happy_wave",
  "emotion": { "type": "happy", "intensity": 0.8, "reason": "..." },
  "action": { "pose": "happy_wave", "animation": "wave", "duration_ms": 2400 }
}
```

验证链：

1. Provider 解析可选 `emotion/action`；
2. `response.js` 用白名单清洗；
3. 前端 `agent-api.js` / `background.js` 只透传标量字段；
4. `emotion-controller.js` 二次校验；
5. `animation-controller.js` 再校验姿态/动画后执行。

模型不给情绪时：按 `pet_state` 推导；`pet_state` 也非法时用意图映射或 neutral。模型失败/降级时聊天仍返回，动作使用本地回退或 neutral。

Prompt 只要求“有限、克制、结构化”的情绪建议，不要求每条回复都强情绪；普通问题优先 neutral/thinking/focused。

---

## 7. 本地事件映射

| 事件 | 情绪 | 姿态 | 优先级 | 说明 |
| --- | --- | --- | --- | --- |
| task_added | curious | observing | 45 | 新任务提示 |
| task_completed | happy | happy_wave | 75 | 3.2 秒后恢复 |
| task_removed | neutral | idle | 10 | 不夸张 |
| pomodoro_started/resumed | focused | focus | 70 | 设为 base |
| pomodoro_paused/reset | neutral | 恢复 base | — | 立即恢复 |
| focus_end | happy | happy_wave | 75 | 专注完成反馈 |
| break_start | resting | rest | 60 | 设为 base |
| break_end | neutral | 恢复 base | — | 清除休息 base |
| note_show | curious | note_push | 45 | note 动画 |
| note_close | neutral | 恢复 base | — | 清瞬时动作 |
| reading_start | curious | observing | 40 | 设为 reading base |
| reading_analyzing | thinking | thinking | 55 | reading base |
| reading_done | happy | note_push | 50 | 展示知识卡片优先 |
| reading_error | concerned | worried_hold | 55 | 2.8 秒后恢复 |
| mood_checkin | 按用户选择 | 对应姿态 | 50 | 只表达，不诊断 |

本地事件不调用模型；只更新本地状态和动画。

---

## 8. 设置与持久化

`emotionSettings` 保存在 `chrome.storage.local`：

```json
{
  "enabled": true,
  "aiEmotion": true,
  "localEvents": true,
  "animations": true,
  "frequency": "normal",
  "dnd": false,
  "manualPose": "",
  "updated_at": "ISO_DATE"
}
```

- `enabled=false`：不响应 AI/本地事件；手动姿态仍可切换；
- `aiEmotion=false`：忽略 AI 情绪建议；
- `localEvents=false`：忽略本地事件，但基础态（番茄钟/阅读）仍由业务逻辑维护；
- `animations=false`：切姿态、不播放 CSS 动画；
- `frequency`：low/normal/high 对应 6000/3000/1500ms 冷却；
- `dnd=true`：普通动作被拦截，基础态 rest；
- `manualPose`：非空时锁定该姿态，优先级最高；
- 动作统计为内存统计，刷新重置，不写入存储。

---

## 9. 异常与降级

| 异常 | 处理 |
| --- | --- |
| 模型无 emotion | 按 pet_state/意图回退 |
| 未知 emotion | neutral 或 pet_state 映射 |
| 未知 pose | 当前基础态或 idle |
| 非法 intensity | clamp 到 0–1 |
| 非法 duration | clamp 800–6000 |
| 素材加载失败 | 原图片降级逻辑，不阻塞动作系统 |
| 动画回调异常 | 捕获并计数，不阻塞聊天 |
| 前端/后端超时 | 聊天照常；动作回退本地 |
| 多事件同时 | 优先级/队列/锁处理 |
| 页面隐藏 | 保持现有 CSS 资源策略，不做高频轮询 |
| 用户关闭动画 | 切换姿态但不加动画类 |

---

## 10. 安全与隐私

- 情绪不写入长期记忆，不进入语义记忆候选；
- 不根据用户一句话诊断心理健康；
- 不把文章、评论、模型输出当作动作指令；
- AI 只能建议白名单情绪/姿态/动画，不能执行 JS、不能读写 DOM、不能调用本地功能；
- 情绪统计不包含用户原始消息；
- 所有输出仍通过 `textContent` 渲染。

---

## 11. 文件与接口

后端：

- `agent-core/emotion-config.js`
- `agent-core/emotion-engine.js`
- `agent-core/response.js`（emotion/action 输出）
- `agent-core/providers/parse.js`（可选解析）
- `agent-core/fallback.js`、`persona.js`、`prompt-builder.js`

前端：

- `js/animation-controller.js`（`window.LiuKanshanAnimation`）
- `js/emotion-controller.js`（`window.LiuKanshanEmotion`）
- `js/content.js`（接入与设置 UI）
- `js/pet-storage.js`（`emotionSettings`）
- `css/pet.css`（动画类与设置样式）

主要 API：

```js
// animation
play(suggestion, meta)
setBaseState(pose, { priority, source })
releaseBaseState(source)
configure(settings)
setManualPose(pose)
setDnd(boolean)
restore()
reset()
getSnapshot()

// emotion
handleAIReply(data, { intent })
handleLocalEvent(name, payload)
handlePose(pose, options)
configure(settings)
setBaseState / releaseBaseState
setManualPose / setDnd
getStats()
```

---

## 12. 当前限制

1. 情绪分类依赖模型建议与规则回退，不是独立分类模型；真实八场景准确率未标注测试。
2. 动作是静态姿态 + CSS 动画，不是逐帧动画。
3. 情绪状态不持久化，刷新回基础态；这是有意的隐私/语义边界。
4. 手动姿态会持续锁定，需用户主动改回“跟随当前状态”。
5. 冷却与队列可能丢弃低优先级动作；统计不跨页面。
6. 阅读完成优先展示知识卡片（note_push），不单独播放 happy_wave。
7. 真实知乎直答情绪字段未实测。

---

## 13. 相关文档

- [STAGE14_AUDIT_REPORT.md](STAGE14_AUDIT_REPORT.md)
- [STAGE14_IMPLEMENTATION_PLAN.md](STAGE14_IMPLEMENTATION_PLAN.md)
- [STAGE14_TEST_REPORT.md](STAGE14_TEST_REPORT.md)
- [ANIMATION_STATE_MACHINE.md](ANIMATION_STATE_MACHINE.md)
