# 阶段四十五：知识库与长期记忆数据可靠性报告

测试日期：2026-12-01
结论：**PASS（隔离写读 + 真实数据零改动）**

## 1. 数据目录审计（发现并修复 P1）

- 问题：`LKS_DATA_DIR` 只影响凭证/模型/备份；KB、学习、研究、Agent 任务仍写 `process.cwd()/.data`，隔离实例会读真实数据。
- 修复（`agent-core/server.js`）：KB / learning / research-content / research-tasks / agent tasks 全部改为 `path.resolve(resolveDataDir(), ...)`；知乎缓存同源；`/security/status.dataDir` 返回实际目录。
- 回归：`agent-core/test/test-data-dir.js` **1/1 PASS**（隔离目录写入、真实 `.data` entries/mtime 不变）。

## 2. 多实例隔离（真实进程）

脚本 `agent-core/scripts/stage45-isolation-check.mjs`，3 个隔离实例（不同端口、不同 `LKS_DATA_DIR`）：

| 断言 | 结果 |
| --- | --- |
| 各实例创建资产成功 | true ×3 |
| 只看到自己的资产 | true ×3 |
| 看不到其它实例资产 | true ×3 |
| `dataDir` 指向隔离目录 | true ×3 |
| 状态文件资产数 = 1 | true ×3 |
| 真实 `.data` entries 19 → 19、mtime 不变 | true |

输出：`tests/stage45-isolation-2026-12-01T05-53-46-250Z.json`。

## 3. 真实知识库未被破坏

- 真实 KB：`a62038dea2f42fb95c1d7445512e98cb`，v1，**11 条记录（4 活跃 + 7 条 2026-11-20/21 历史软删除）/ 2 关系**；`state.json` 的 `updatedAt` 仍为 `2026-11-21T15:46:48.116Z`，验收期间未改动；
- 研究任务 **68** 条，最新 mtime `2026-11-28T05:57:05.107Z` 未变；
- 未清空、未删除、未重建任何历史数据。

## 4. 数据完整性测试

| 场景 | 状态 | 证据 |
| --- | --- | --- |
| 研究报告保存 → 知识条目 | PASS | `stage35` 8/8；KB 单测 182 项（含保存/去重/关系/图谱） |
| 重复保存检测 | PASS | `test-kb-service` 等：同来源同摘录去重 |
| 来源/证据/任务关系 | PASS | `test-kb-evidence-graph` 28/28 |
| 写入失败不破坏旧数据 | PASS | 原子写 + `.bak`；损坏隔离 |
| 关系引用不存在 | PASS | 校验 + 报告层显示缺失 |
| 删除操作 | PASS | 软删除；两步确认（前端） |
| 服务重启恢复 | PASS | `.data` 状态文件重新加载（隔离实例与真实服务） |
| 数据迁移失败 | PASS（单测） | 惰性迁移 + `.bak`；手工回滚 NOT TESTED |
| 长期记忆写入/删除 | PASS | `stage13` 6/6 + 语义更新 6/6（历史） |
| 多用户隔离 | PASS | 见 §2 |

## 5. 写入性能

隔离实例 KB 保存 3 次：**4 ms / 12 ms / 8 ms**。

## 6. 结论

数据可靠性达标：隔离正确、真实数据零改动、原子写与损坏隔离有效。大图谱（数千节点）加载与 `.bak` 手工回滚未测。
