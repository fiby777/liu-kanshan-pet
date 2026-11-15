# 阶段十三专项修改计划：语义记忆提取与旧记忆更新候选

> 版本：0.12.0 → 0.12.1
> 前置：[STAGE13_SEMANTIC_AUDIT_REPORT.md](STAGE13_SEMANTIC_AUDIT_REPORT.md)
> 范围：仅修复"记忆提取无模型语义理解"和"用户改口无更新候选"两个问题；不进入阶段十四。

## 0. 设计原则

1. 增量升级：保留现有规则提取、记忆 schema、检索、确认 UI 与存储键。
2. 模型只提案：模型输出只进入候选区；正式记忆只能由用户确认后、由前端本地业务逻辑写入。
3. 不新增 Key：语义调用统一走 `agent-core/providers/glm.js#complete`，复用 `.env` 的 GLM Key、队列、超时。
4. 不拖慢聊天：语义分析在聊天回复完成后异步执行，不阻塞 `/chat`；GLM 队列并发 1。
5. 失败降级：模型失败/超时/JSON 非法时，保留本地规则候选，标记 `local_rule` 或 `fallback`。
6. 成本控制：规则初筛 + 消息指纹幂等 + 仅在可能有长期价值时调用；单条消息最多 1 次语义调用。
7. 旧功能零退化：旧 DOM ID、按钮文本、存储键、`/chat` 契约、阶段九至十三测试全部保留。

## 1. 总体链路

```
用户消息
  → 现有规则初筛（是否值得语义分析）
  → 前端 memory-semantic client
  → background 转发 /memory/analyze
  → Agent Core memory-semantic（GLM complete）
  → memory-update 校验关系
  → 返回 candidates + updates
  → 前端候选/更新卡
  → 用户确认
  → 前端本地写入 memories（含 history）
  → 下一次 /chat 注入相关记忆
```

## 2. 模型输入

`POST /memory/analyze`

```json
{
  "text": "用户当前消息",
  "recent_messages": [
    {"role": "user", "content": "..."},
    {"role": "assistant", "content": "..."}
  ],
  "memories": [
    {"id": "mem_x", "category": "learning", "content": "...", "summary": "..."}
  ],
  "request_id": "..."
}
```

限制：
- text ≤ 1000 字；
- recent_messages ≤ 6 条，每条 ≤ 500 字；
- memories ≤ 10 条，每条 ≤ 220 字；
- 只接收 id/category/content/summary，忽略其他字段；
- 请求体 ≤ 32KB（复用全局 64KB 也可，但单独校验）。

## 3. 模型输出（严格 JSON）

```json
{
  "candidates": [
    {
      "category": "learning",
      "memory_type": "long_term",
      "content": "用户偏好循序渐进的数学讲解，不希望直接获得完整答案。",
      "semantic_summary": "用户希望保留独立思考空间。",
      "source_text": "用户原话",
      "confidence": 0.91,
      "evidence": ["..."],
      "needs_confirmation": true,
      "relation": "add",
      "target_memory_id": null,
      "old_content": null,
      "new_content": null,
      "reason": "..."
    }
  ]
}
```

关系白名单：
- `add`：新增；
- `replace`：明确替换旧记忆；
- `refine` / `supplement`：细化/补充；
- `conflict`：与旧记忆冲突但意图不明确；
- `temporary`：仅当前任务，不进入长期记忆；
- `none`：没有记忆价值。

本地规则：
- category 映射：`user_preference→preference`、`learning_preference→learning`、`project_memory→project`、`interaction_preference→interaction`、`temporary→task`。
- `memory_type=temporary` 或 `relation=temporary` → 丢弃，不生成候选。
- `confidence` 夹在 0–1；低于 0.55 仍保留但标 `needs_confirmation=true`。
- `replace/refine/conflict` 必须有合法 `target_memory_id` 且存在于传入 memories；否则降级为 `add` 或丢弃。
- 没有 `content` / 内容太短 / 敏感 → 丢弃。
- 更新候选必须有 `old_content`（来自目标记忆，不信任模型）与 `new_content`（模型建议）。
- 模型不能返回任意 memory id 之外的目标；本地必须校验。

## 4. 更新候选数据结构

```json
{
  "id": "upd_x",
  "action": "replace",
  "relation": "replace",
  "target_memory_id": "mem_x",
  "category": "project",
  "old_content": "当前主模型是 Spark。",
  "new_content": "当前主模型是 GLM-4-Flash。",
  "reason": "用户明确表示已经更换主模型。",
  "confidence": 0.95,
  "evidence": ["我已经换成 GLM-4-Flash 了"],
  "source_text": "我已经换成 GLM-4-Flash 了",
  "source": "semantic_model",
  "needs_confirmation": true,
  "created_at": "...",
  "status": "pending",
  "fingerprint": "..."
}
```

`ADD` 不使用更新候选，直接生成普通记忆候选。

## 5. 前端行为

1. `sendMessage()` 成功后异步调用 `analyzeMemoryAfterReply()`；失败只 warn，不影响聊天。
2. 规则初筛命中时先不立即写入候选；等语义结果返回：
   - 语义成功：使用语义候选/更新；若全部为空，不添加规则候选（避免误报）。
   - 语义失败：使用规则候选，`source=local_rule`，`needs_confirmation=true`。
3. 候选卡：
   - 新增：类别、内容、原因、来源、置信度、保存/忽略。
   - 更新：显示"原有记忆 → 建议更新为"、原因、确认更新/忽略；冲突显示"保留旧记忆/改为新内容"。
4. 记忆中心：
   - 增加"待确认更新"区，显示旧/新对比；
   - 确认后更新目标记忆，保留 `history`（最多 5 条）；
   - 忽略后写 dismissed 指纹，不反复出现。
5. 幂等：
   - `memoryAnalyzed` 保存消息指纹（最多 100 条），同一消息不重复调用；
   - 候选/更新按 `fingerprint` 去重；
   - 刷新后不重复调用、不重复提示。

## 6. 存储变更

新增：
- `memoryUpdates`：更新候选数组，最多 20 条；
- `memoryAnalyzed`：消息指纹数组，最多 100 条。

扩展：
- 记忆项增加 `history`：`[{content, summary, updated_at, reason}]`，最多 5 条。
- 旧记忆无 `history` 时读取为空数组，不迁移、不清空。

## 7. 后端文件职责

- `agent-core/memory-semantic.js`
  - `buildSemanticPrompt({text,recentMessages,memories})`
  - `analyzeSemanticMemory({text,recentMessages,memories,signal,complete})`
  - `parseSemanticResult(text)` / `normalizeSemanticCandidates(raw, memories)`
  - 只做提取和模型调用，不写存储。
- `agent-core/memory-update.js`
  - `normalizeRelation`
  - `buildUpdateCandidates(candidates, memories)`
  - `applyUpdatePlan`（纯函数，测试用；生产写入仍在前端）
- `POST /memory/analyze`：校验 → 调 semantic → 返回 `{ok,candidates,updates,source,usage,warnings}`；失败返回 `{ok:false,code:"SEMANTIC_UNAVAILABLE",fallback:"local_rule"}`，HTTP 200 也可，由前端降级。

## 8. Prompt 要求

- 任务是识别"可能具有长期价值"的信息，不是总结聊天。
- 不要复制原话；生成可复用的语义陈述。
- 结合最近对话理解指代；上下文不足则降低置信度。
- 区分长期偏好与临时要求。
- 不要从假设、引用、文章观点推断用户自身。
- 不要推断身份/敏感属性。
- 与旧记忆对比，选择 add/replace/refine/conflict/temporary；不确定选 conflict 或 none。
- 只输出 JSON，不要 Markdown 围栏。

## 9. 测试计划

**后端**
- Prompt 构造与 JSON 解析；
- 分类映射/置信度/长度/敏感过滤；
- relation 合法性、target 校验、old_content 取自本地记忆；
- temporary 丢弃、conflict 保留、无 target 降级；
- 模型超时/异常/非法 JSON 的降级；
- `/memory/analyze` 入参与返回、空文本 400、超长 413。

**浏览器**
- 语义候选显示、确认写入、忽略；
- replace 显示旧/新，确认后保留 history，忽略不改；
- refine/conflict 展示与确认；
- 模型失败时规则候选 `local_rule`；
- 同一消息只调用一次 `/memory/analyze`；
- 敏感信息不发送/不生成；
- 旧记忆数据保留，刷新持久化；
- 阶段十三 6 项及阶段九至十二全量回归。

## 10. 手动验收

1. 在聊天中说："以后讲数学时，请一步步引导，不要直接给完整答案。" → 查看语义候选（learning），确认后记忆中心出现。
2. 再说："我现在改成希望先看完整答案再总结。" → 查看更新候选（conflict/replace），确认后旧内容进入 history，新内容生效。
3. 点忽略 → 正式记忆不变，刷新后不重复出现。
4. 关闭 Agent Core → 聊天仍正常，规则候选出现并标记本地规则。
5. 发送含密码的消息 → 不生成候选、不调用模型。

## 11. 验收边界

- 不实现多会话管理、导入导出、加密、向量库、Embedding 服务、云端部署。
- 不改变 GLM → 知乎直答 → 本地预设路由。
- 不进入阶段十四。
