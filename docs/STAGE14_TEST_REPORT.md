# 阶段十四测试报告：桌宠动作与 AI 情绪联动

> 版本：0.13.0
> 测试日期：2026-11-14
> 范围：阶段十四六系统（情绪识别、情绪状态管理、动作决策、动画调度、AI 联动、本地事件联动）
> 重要说明：本报告严格区分**单元/Mock 测试**、**本地浏览器测试**与**真实模型调用**。Mock 通过不代表真实 API 通过。

---

## 1. 交付结论

阶段十四主链路已实现并接入现有桌宠：

- 后端新增统一情绪配置、情绪引擎、可选 `emotion/action` 解析与响应校验；
- 前端新增动画控制器、情绪控制器、`emotionSettings` 持久化与“动作”设置页；
- 聊天、今日任务、番茄钟、知识纸条、情绪签到、智能阅读已接入本地事件或 AI 建议；
- 原有九种姿态、模型三级降级、阶段九至十三功能保持不变。

最终自动化结果：

| 项目 | 结果 |
| --- | --- |
| 后端 `npm test` | **313/313 PASS** |
| `tests/browser/stage14.js` | **9/9 PASS** |
| `tests/browser/functional.js` | **28/28 PASS** |
| `tests/browser/stage13-semantic.js` | **6/6 PASS** |
| `tests/browser/stage13.js` | **6/6 PASS** |
| `tests/browser/stage12.js` | **8/8 PASS** |
| `tests/browser/stage11.js` | **10/10 PASS** |
| `tests/browser/stage10.js` | **9/9 PASS** |
| `tests/browser/stage9.js` | **16/16 PASS** |
| `tests/browser/edge-cases.js` | **7/7 PASS** |
| 真实 GLM `/chat` 含 emotion/action | **PASS**（见 §6） |

---

## 2. 实现摘要

### 2.1 后端

| 文件 | 内容 |
| --- | --- |
| `agent-core/emotion-config.js` | 八类情绪、优先级、情绪→姿态/动画映射、十种动画白名单、九姿态反查 |
| `agent-core/emotion-engine.js` | 强度/时长 clamp、非法值回退、模型值→`pet_state`→意图→neutral 的回退链、focus/rest 保护 |
| `agent-core/providers/parse.js` | 可选解析 `emotion` / `action`；旧格式不产生 `undefined` 字段 |
| `agent-core/response.js` | 始终输出经过白名单校验的 `emotion` / `action`，旧字段保持 |
| `agent-core/fallback.js` | 主/备模型建议透传；本地预设自动 neutral |
| `agent-core/persona.js`、`prompt-builder.js` | 输出合同与系统提示加入有限情绪建议说明 |
| `agent-core/test/test-emotion-engine.js` | 13 项单元测试 |

### 2.2 前端

| 文件 | 内容 |
| --- | --- |
| `js/animation-controller.js` | base/current/queue、动画锁、优先级、冷却、恢复、统计 |
| `js/emotion-controller.js` | 情绪状态机、AI 建议、本地事件、用户设置、失败回退 |
| `js/pet-storage.js` | `emotionSettings` 归一化与读写 |
| `js/content.js` | 第 7 个“动作”标签、设置 UI、聊天/任务/番茄钟/纸条/阅读/情绪签到接入、CSS 动画类 |
| `css/pet.css` | 设置页、八种动作动画与 reduced-motion |
| `manifest.json` | 0.13.0；按顺序加载动画/情绪控制器 |
| `tests/browser/stage14.js` | 9 项端到端测试 |

---

## 3. 测试 A：情绪识别

| 场景 | 方式 | 结果 | 说明 |
| --- | --- | --- | --- |
| 普通闲聊 → neutral/thinking | 规则/模型 + 浏览器 Mock | PASS | 非法/缺失情绪回退 `pet_state` 或 neutral |
| 完成任务 → happy | 浏览器 | PASS | 任务勾选后 `happy_wave` + wave，3.2 秒后恢复 |
| 学习辅导 → focused/thinking | 规则映射 | PARTIAL | 规则映射和 Mock 验证存在；未逐条跑真实模型八场景 |
| 用户困惑 → concerned | 规则映射 | PARTIAL | `worried_hold` 映射、阅读错误路径已验证；未做真实模型困惑语料回归 |
| 用户主动休息/勿扰 → resting | 浏览器 | PASS | 勿扰保持 rest，普通 AI/本地事件不覆盖 |
| 普通提问被误判负面 | 边界规则 | PASS | 未发现规则强推断；模型侧仅做单条真实 happy 验证 |
| 临时情绪持久化风险 | 代码审计 | PASS | 情绪只存在内存，不写长期记忆 |

结论：**PARTIAL**。核心路径和边界通过，但“八类情绪 × 真实模型”的系统性识别准确率没有做人工标注测试，不能宣称情绪识别准确率已达标。

---

## 4. 测试 B：状态管理与动作决策

| 用例 | 结果 | 说明 |
| --- | --- | --- |
| 瞬时动作结束恢复基础态 | PASS | `stage14` AI happy、任务完成、纸条关闭均验证 |
| 基础态 priority 保护 | PASS | 番茄钟 focus(70) 不被 AI happy(50) 覆盖 |
| 手动姿态锁定 | PASS | 手动 rest 后 AI 对话不切换 |
| 勿扰模式 | PASS | 保持 rest，普通事件被拦截 |
| 关闭情绪联动 | PASS | 不响应 AI 建议，保留手动姿态能力 |
| 关闭动画 | PASS | 仍切换姿态，`lks-anim-*` 不出现 |
| 相同姿态/切换冷却 | PASS | 冷却与同轮 chat→AI 例外均有实现 |
| 队列上限与低优先级丢弃 | PARTIAL | 代码上限 3 条；浏览器未构造 4 条并发事件 |
| 动画锁与打断 | PARTIAL | 高优先级打断、恢复已实现；未穷举全部优先级组合 |

---

## 5. 测试 C：动画与九姿态

| 用例 | 结果 | 说明 |
| --- | --- | --- |
| 九姿态显示 | PASS | `functional` 姿态测试 9 种全部通过 |
| 图片素材加载 | PASS | 九张素材存在，加载失败有降级 |
| 呼吸/眨眼/reduced-motion | PASS | 原阶段二测试保持通过 |
| wave/note 动画类 | PASS | `lks-anim-wave`、`lks-anim-note` 实测出现并清理 |
| peek/think/focus/hold/droop/sleep | PARTIAL | CSS 与映射已实现；未逐个截图验证视觉效果 |
| 动画结束清理 | PASS | 类名在结束/覆盖/设置变更时清理 |
| 页面隐藏/性能 | PARTIAL | 沿用原 `prefers-reduced-motion`；未做 DevTools 性能采样 |

---

## 6. 测试 D：本地功能联动

| 事件 | 结果 | 说明 |
| --- | --- | --- |
| 新建任务 → curious | PASS | 事件接入 |
| 完成任务 → happy | PASS | `stage14` 验证播放与恢复 |
| 删除任务 → neutral | PASS | 事件接入 |
| 番茄钟开始 → focus | PASS | 基础态 70，AI happy 不覆盖 |
| 番茄钟暂停/重置 → 恢复 | PASS | `functional` 整分钟端到端通过 |
| 专注结束 → happy | PASS | 3400ms 瞬时；重置可立即恢复 |
| 休息开始/结束 | PASS | rest/恢复；模块级测试通过 |
| 知识纸条 → note_push | PASS | `stage14` 与 `functional` 均通过 |
| 关闭纸条 → 恢复面板基础态 | PASS | 实测恢复 observing |
| 阅读开始/分析/完成 | PASS | 开始 observing，分析 thinking，完成 note_push |
| 阅读失败 → concerned | PASS | worried_hold 2.8 秒，释放 reading 基础态 |
| 情绪签到 | PASS | 四选项姿态与持久化保持 |

---

## 7. 测试 E：AI 联动与降级

| 用例 | 结果 | 说明 |
| --- | --- | --- |
| Mock 正常返回 emotion/action | PASS | `emotion:{happy,0.8}`、`action:{happy_wave,wave,2000}` 播放并恢复 |
| 非法 emotion/pose/animation | PASS | 回退当前基础态；未知动画不进入前端 |
| 超长字段/越界 intensity | PASS | 安全边界用例通过，页面不崩 |
| AI 建议丢失（旧格式） | PASS | 按 `pet_state` 推导情绪，默认 1800ms |
| 动作建议失败但聊天成功 | PASS | 聊天回复正常显示 |
| 后端三级降级 | PASS（单元/Mock） | `test-fallback`、provider 测试通过；本地预设自动 neutral |
| 真实 GLM 含 emotion/action | PASS | 见下 |

**真实调用记录（2026-11-14，`POST /chat`，`provider=glm`，`fallback_level=1`）**

- 输入：“我今天终于把这道题做出来了，好开心！”
- 回复：“恭喜你！成就感满满吧！”
- `pet_state=happy_wave`，`emotion={type:"happy",intensity:0.8,duration_ms:2400,reason:"你做出来了"}`，`action={pose:"happy_wave",animation:"wave",duration_ms:2400}`；
- 耗时约 5.2 秒，usage：881 prompt / 67 completion / 948 total。

未测：真实知乎直答返回情绪建议、真实本地预设降级下的表情动作、真实八场景一致性。以上标 **NOT TESTED**，不以 Mock 代替。

---

## 8. 测试 F：用户设置与持久化

| 用例 | 结果 |
| --- | --- |
| 开关：情绪联动/AI 建议/本地事件/动画/勿扰 | PASS |
| 频率 low/normal/high | PASS（保存与重载） |
| 手动姿态选择/取消 | PASS |
| 恢复默认 | PASS（代码路径） |
| 刷新后设置保留 | PASS |
| 关闭情绪后保留手动姿态 | PASS |
| 关闭动画仍可切姿态 | PASS |

设置保存在 `chrome.storage.local` 的 `emotionSettings`；动作统计为内存统计，刷新后重置，这是有意设计，避免长期累积无意义数据。

---

## 9. 测试 G：回归

| 套件 | 结果 |
| --- | --- |
| 后端全量 | 313/313（后续连续对话修复新增 11 项） |
| stage9 | 16/16 |
| stage10 | 9/9 |
| stage11 | 10/10 |
| stage12 | 8/8 |
| stage13 | 6/6 |
| stage13-semantic | 6/6 |
| functional | 28/28 |
| edge-cases | 7/7 |

回归中修复了两类兼容问题：

1. provider 返回无条件加入 `emotion:undefined/action:undefined`，触发 4 个 `deepStrictEqual` 失败；改为条件字段。
2. `agent-api.js` / `background.js` 的可选字段白名单未透传 `emotion/action`；已补齐。
3. 原有功能测试对“聊天/纸条结束后回到 idle”的预期，与阶段十四“恢复当前真实基础态（面板打开时为 observing）”冲突；按阶段十四要求更新为 observing，并验证九姿态与聊天本身不受影响。

---

## 10. 测试 H：真实性与未测项

**真实执行**

- `agent-core/npm test`（Mock Provider）
- Edge headless 浏览器测试（Mock Agent Core）
- 真实 GLM `/chat` 一条（含情绪/动作字段）

**未执行 / 不能宣称**

- 真实知乎直答情绪建议：NOT TESTED
- 真实模型在八类情绪、学习辅导、困惑、挫败等场景的系统性识别：NOT TESTED
- 真实用户长时间使用下的动画频率、CPU/GPU 占用：NOT TESTED
- 四类以上并发事件队列压力：NOT TESTED
- 真实素材在 8 个新增 CSS 动画下的逐帧视觉验收：PARTIAL（仅 wave/note 截图）

---

## 11. 已知问题

1. 情绪分类以“模型建议 + 规则回退”为主，没有独立情绪分类模型；模型不给 `emotion` 时按 `pet_state` 推导，粒度有限。
2. 情绪状态不持久化，刷新后回到面板基础态；这是为避免把临时情绪误存为长期状态。
3. 动作仍是九张静态图 + CSS 动画，不是逐帧序列；`wave/peek/think/focus/hold/droop/sleep/note` 为轻量视觉提示。
4. 手动姿态会持续锁定，直到用户改回“跟随当前状态”；这是“用户控制优先”的有意取舍。
5. 冷却/队列可能丢弃低优先级动作；统计只在当前页面生命周期内有效。
6. 阅读完成以 `note_push` 展示知识卡片（情感标记 happy），没有单独播放 happy_wave。
7. 真实知乎直答降级链中的情绪字段仍未经真实调用验证。

---

## 12. 验收对照

| 验收项 | 状态 |
| --- | --- |
| 阶段九至十三代码审计 | PASS |
| 统一情绪分类 | PASS |
| 情绪状态管理器 | PASS |
| 动作决策系统 | PASS |
| 前端动画调度器 | PASS |
| 九种姿态正常运行 | PASS |
| 情绪与动作映射 | PASS |
| AI 结构化情绪建议 | PASS（真实 GLM 一条） |
| 模型异常本地规则有效 | PASS（单元/Mock） |
| 今日任务触发动作 | PASS |
| 番茄钟触发动作 | PASS |
| 知识纸条触发动作 | PASS |
| 智能阅读触发动作 | PASS |
| 优先级与冷却 | PASS（并发压力 PARTIAL） |
| 动画结束恢复 | PASS |
| 无明显动画冲突 | PASS（穷举组合 PARTIAL） |
| 关闭情绪联动 | PASS |
| 关闭动画 | PASS |
| 勿扰模式 | PASS |
| 手动选择姿态 | PASS |
| 刷新设置保留 | PASS |
| 情绪异常不影响聊天 | PASS |
| 未增加不必要模型调用 | PASS（本地事件不走模型） |
| 阶段九至十三回归 | PASS |
| 测试报告完整 | PASS |
| 文档完整 | PASS |

---

## 13. 运行方式

```bash
# 后端单元/集成测试（Mock Provider）
cd agent-core
npm test

# 浏览器测试（需先停止真实 Agent Core；Mock 会占用 3210）
node tests/browser/stage14.js
node tests/browser/functional.js
node tests/browser/stage9.js
node tests/browser/stage10.js
node tests/browser/stage11.js
node tests/browser/stage12.js
node tests/browser/stage13.js
node tests/browser/stage13-semantic.js
node tests/browser/edge-cases.js
```

真实模型验证：

```bash
cd agent-core
npm start
curl -s http://127.0.0.1:3210/health
# 再用前端或 POST /chat 检查 pet_state/emotion/action
```

---

## 14. 最终状态

**PASS**：实现完成、自动化测试通过、回归通过、真实 GLM 单条联动通过。

**PARTIAL**：八类情绪真实识别准确率、全部动画视觉验收、并发队列压力、真实知乎直答情绪降级。

**NOT TESTED**：真实知乎直答情绪字段、真实长时间性能。

**FAIL**：无已知功能性失败。

阶段十四到此停止；不进入阶段十五。

---

## 15. 交付后补丁：连续对话 GLM 路由修复

阶段十四交付后发现：真实连续对话中第 2 轮起只返回本地预设。专项审计与修复见 [STAGE14_CHAT_ROUTING_AUDIT.md](STAGE14_CHAT_ROUTING_AUDIT.md)。

- 根因：前端把 assistant 回复保存为纯文本，历史原样送入模型后，模型模仿纯文本输出；`parseModelReply` 严格 JSON 解析失败，知乎直答同样失败，最终本地预设。不是模型未被调用，也不是 fallback 状态污染。
- 修复：历史 assistant 协议归一化；非 JSON 形态纯文本容错；文本与情绪/动作解耦；模型链和三级降级不变。
- 测试：后端 **313/313 PASS**；真实 GLM `/chat` 连续 **5/5**、**10/10** 均为 `provider=glm`；真实浏览器 UI 连续 **3/3** 显示 `GLM 主模型`；重跑阶段十四浏览器测试 **9/9 PASS**。
- 已知限制：以 `{`、`[` 或代码围栏开头但严重损坏的 JSON 若无法提取 `reply`，仍按失败处理，不展示坏 JSON；真实浏览器 UI 的 10 轮未单独执行（后端真实 10 轮已通过）。

阶段十四及该补丁到此停止；不进入阶段十五。
