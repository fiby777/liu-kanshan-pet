# 阶段二十六：长期记忆系统升级

## 1. 升级原则

本阶段没有新建第二套长期记忆库。数据仍由阶段十三的 `js/memory.js` 和 `js/pet-storage.js` 管理，保存在本机 `chrome.storage.local`；Agent Core 只接收当前请求需要的少量记忆并做 Prompt 清洗。

## 2. 数据模型

保留原有字段，新增字段全部为可选项，旧数据读取时自动补默认值：

| 字段 | 说明 |
| --- | --- |
| `id` | 记忆唯一 id |
| `category` | `preference` / `learning` / `project` / `interaction` / `task` |
| `content` | 原始记忆，最多 300 字 |
| `summary` | 摘要，最多 80 字 |
| `source` | `user_explicit` / `user_confirmed` / `inferred` / `manual` / `semantic_model` / `local_rule` / `fallback` |
| `confidence` | 0–1 |
| `importance` | 1–5 |
| `state` | **新增**：`current` / `historical`，默认 `current` |
| `supersedes` | **新增**：被本条替代的旧记忆 id（可选） |
| `temporary` | **新增**：是否临时信息；`task` 类别自动视为临时 |
| `created_at` / `updated_at` / `last_used_at` | 时间 |
| `expires_at` | 到期时间；到期只标记 `expired`，不删除 |
| `status` | `active` / `expired` |
| `history` | 更新历史，最多 5 条 |

### 当前状态与历史

- 项目/偏好被更新时，`supersedes` 可指向旧记忆；旧记录可以标为 `historical`。
- `historical` 记忆仅在项目场景检索，正常偏好注入不会使用。
- 不因为“更新”而静默删除旧记录；用户仍可在记忆中心看到并删除。

### 临时信息

- `category=task` 或 `temporary=true` 视为临时信息。
- 普通聊天检索时降权；任务场景才正常检索。
- 到期后 `expireMemories` 将 `status` 标为 `expired`，不再进入 Prompt。
- 用户手动确认的长期 `task` 也不会被自动提升为永久偏好。

## 3. 提取与写入

- 规则提取仍由 `extractCandidate` 完成：明确“记住/以后都”、长期项目/偏好提示、敏感信息过滤、问句和一次性问题排除。
- 语义分析 `/memory/analyze` 只返回候选/更新提案；用户确认后才写入。
- 敏感信息（密码、Key、令牌、银行卡等）不自动保存。
- 自动记忆开关关闭后，前端停止自动提取；手动添加仍可用。
- 导入记忆是**合并且不删除**：同 id 只接受更新时间不早于现有的版本；没有 id 的相同内容/类别会被跳过。

## 4. 检索

`retrieveMemories(memories, text, intent, settings, limit)`：

1. 过滤 `status!==active`、已到期、非项目场景的 `historical`。
2. 按场景/意图选择类别偏好。
3. 关键词 + `TERM_SYNONYMS`（如高数/高等数学、桌宠/宠物、编程/代码）扩展。
4. 评分：importance、类别匹配、current、临时降权、关键词命中（最多 6 个）、最近使用/创建、confidence。
5. 最多 8 条；只保留有相关性的结果，普通聊天不强行注入无关记忆。
6. 命中后由调用方 `touchMemories` 更新 `last_used_at`。

限制：这是关键词/同义词/时间/类别的本地检索，不是向量语义检索；不会把全部记忆发送给模型。

## 5. 生命周期与管理

| 能力 | 实现 |
| --- | --- |
| 新增 | 手动添加、规则/语义候选确认 |
| 更新 | 单条编辑、语义 replace/refine、保留 history |
| 去重 | 内容相似度阈值 0.72；显式导入跳过同内容同类别 |
| 过期 | `expireMemories` 标记 `expired`，不删除 |
| 删除 | 单条删除 + 批量删除（两次确认） |
| 清空 | 记忆中心“清空全部记忆”（原有能力） |
| 导出 | `buildMemoryExport`，JSON `version:2`，含 settings |
| 导入 | `importMemories`，合并且不删除现有 |
| 自动提取开关 | `memorySettings.autoCapture` |
| 调用开关 | `memorySettings.useMemories` |
| 个性化设置 | `personalize`、`personalStyle` |

导出文件包含明文记忆，用户应自行保管；项目不会自动上传到云端。

## 6. UI

记忆中心（阶段十三原有覆盖层）新增：

- 个性化开关与回答风格选择。
- 导出 / 导入 / 清理过期。
- 每条记忆复选框、批量删除（二次确认）；过期状态标记。
- 原有：手动添加、编辑、删除、候选确认、更新确认/保持旧、清空。

## 7. 已知限制

- 记忆主存储仍在前端，Agent Core 无独立记忆数据库，服务端无法脱离页面独立检索。
- 检索未使用向量；同义扩展是有限词表。
- 自动提取仍是“提案 + 确认”，不会静默写入。
- `history` 只保留 5 条，不能在 UI 中完整回滚。
- 没有自动备份目录；导出是用户主动行为。
- 记忆中心没有分页；上限 100 条。
