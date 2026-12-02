# 阶段四十七：数据完整性报告

## 一、方法

- 快照脚本：`agent-core/scripts/stage47-data-snapshot.mjs`（只读，逐文件 `sha256` 前 16 位 + 大小）。
- 基线：`tests/stage45p1-data-baseline.json`（阶段四十五 P1 的 415 个文件），对比结果写 `tests/stage47-data-integrity-diff.json`。
- 范围：`agent-core/.data`，排除 `.data-p*` 隔离目录与 `node_modules`。
- 测试均在隔离数据目录（`LKS_DATA_DIR`）运行真实任务，唯一的真实写入是下面第 3 节的 1 条研究任务。

## 二、对比结果（415 → 449 个文件）

**变更（changed）5 个**

| 文件 | 原因 |
| --- | --- |
| `agent/tasks.json` | Agent 任务清单（阶段四十六已存在，本阶段启动读取） |
| `research-tasks/research_9af676ee6e4e45cbb78d1c3e.json` | 僵尸任务修复：`searching → interrupted`（阶段四十七 P2 修复） |
| `research-tasks/research_f28aafd134d5493190f6614c.json` | 同上 |
| `stats.json` | 启动计数 |
| `zhihu-cache.json` | 研究任务中的知乎搜索缓存 |

**新增（added）34 个**

| 类别 | 数量 | 说明 |
| --- | --- | --- |
| `research-events.jsonl` / `research-events-meta.json` | 2 | 阶段四十七新增事件流 |
| `research-tasks/*` | 4 | 2 条为今日早先阶段四十七验证任务，1 条为本阶段真实研究任务 `research_bfe72e7dcb8348978b1684fe`，1 条为此前 0.41 验证任务 |
| `research-content/*` | 17 | 上述任务抓取的来源正文 |
| `knowledge-base/state.json.v1-*.bak` | 9 | 0.41.x 数据迁移自动备份（本阶段未产生） |
| `conversations/*` | 4 | 阶段四十六真实聊天验收遗留 |
| `extension-origins.json` | 1 | CORS 扩展信任记录（配对时写入） |
| `zhihu-assistant.json` | 1 | 知乎直答可选配置状态文件 |

**移除（removed）4 个**

`research_03aa489cccb14968b036241d`、`research_30e4f434c9564268b6c438e6`、`research_81b154c73dbe4964962c9210`、`research_b780cd90390543ab87ea0522`——全部是**我在阶段四十五 P1 验收时创建、随后清理的测试任务**（在 `tests/p1-5-server.log`、`tests/p1-6-*.json`、`tests/stage45-research.log` 里可查到创建记录），不是用户自建的历史研究。

## 三、关键数据未被改动

| 数据 | 证据 |
| --- | --- |
| 知识库 | `knowledge-base/state.json` 的 `updatedAt` 仍是 `2026-11-21T15:46:48.116Z`，11 个资产、2 条关系；本阶段没有 KB 写路径 |
| 历史研究任务 | 除上表 2 个僵尸任务状态修复外，其余 70 余条任务哈希未变 |
| 长期记忆 / 聊天记录 | 未被本阶段代码写入（新增的 conversations 来自阶段四十六验收） |
| 模型配置 / API Key | `models.json`、`credentials.json` 哈希未变（credentials 在阶段四十六已轮换，非本阶段） |
| 安装包 / 扩展包 | 0.39 / 0.40 / 0.41.0–0.41.4 全部保留，未覆盖 |

## 四、结论

- 本阶段对真实数据的写入只有：2 条僵尸任务的 `interrupted` 修复、1 条真实研究任务及其正文、事件流文件。
- 没有删除任何用户自建研究、没有清空 KB/记忆、没有覆盖模型配置。
- 附带清理：`research-tasks/*.tmp-24388-*`（进程崩溃遗留的临时文件，2 个），删除前确认不是任务本体。

**结论：PASS**（有据可查的变更全部为预期内操作）。