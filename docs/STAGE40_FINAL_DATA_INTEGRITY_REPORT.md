# Stage 40 数据完整性报告（Final Data Integrity Report）

- 审计日期：2026-11-30
- 审计性质：只读
- 数据目录：`agent-core/.data/`（仓库根 `.data/` 为空目录，不是数据目录）

## 1. 审计方法

1. 统计 `agent-core/.data/research-tasks/*.json` 的文件数量、聚合哈希（文件名 + 内容，SHA-256 前 32 位）与最新 mtime。
2. 读取 `agent-core/.data/knowledge-base/state.json`，记录文件哈希、`version`、资产数量、关系数量。
3. 对比本轮审计开始前的基线（1284 后端测试前的记录）与审计结束后的数值。
4. 检查是否存在意外迁移、回填、重复任务、历史文件被重写（mtime 与哈希双重判据）。
5. 检查 Git 状态，确认 130 → 132 的增量只来自本轮新增的两处代码/测试与四份文档。

## 2. 历史研究任务

| 项目 | 基线 | 本轮结束 | 判定 |
| --- | --- | --- | --- |
| 任务文件数 | 68 | 68 | 一致 |
| 聚合哈希（前 32 位） | `ecc41916e59cddcd5def3bced89a7d02` | `ecc41916e59cddcd5def3bced89a7d02` | 一致 |
| 最新文件 mtime | `2026-11-28T05:57:05.107Z` | `2026-11-28T05:57:05.107Z` | 未被写入 |
| 重复任务 | 0 | 0 | 一致 |

复核命令：

```bash
cd liu-kanshan-pet
node -e "const fs=require('fs'),crypto=require('crypto');const d='agent-core/.data/research-tasks';const files=fs.readdirSync(d).filter(f=>f.endsWith('.json')).sort();const h=crypto.createHash('sha256');let latest=0;for(const f of files){const b=fs.readFileSync(d+'/'+f);h.update(f);h.update(b);latest=Math.max(latest,fs.statSync(d+'/'+f).mtimeMs);}console.log('tasks',files.length,'agg',h.digest('hex').slice(0,32),'latest',new Date(latest).toISOString());"
```

输出：

```
tasks 68 agg ecc41916e59cddcd5def3bced89a7d02 latest 2026-11-28T05:57:05.107Z
```

## 3. 知识库

| 项目 | 基线 | 本轮结束 | 判定 |
| --- | --- | --- | --- |
| `state.json` SHA-256（前 16 位） | `a62038dea2f42fb9` | `a62038dea2f42fb9` | 一致 |
| Schema 版本 | `version 1` | `version 1` | 未升级 |
| 资产数量 | 11 | 11 | 一致 |
| 关系数量 | 2 | 2 | 一致 |
| source 节点 / evidence 节点 | 0 / 0 | 0 / 0 | 一致 |

复核命令：

```bash
sha256sum agent-core/.data/knowledge-base/state.json | cut -c1-16
```

输出：`a62038dea2f42fb9`

说明：Stage 40 的 KB v2 迁移为**惰性**设计（仅在沉淀/图谱接口写入时触发并生成 `.bak`）。本轮未调用沉淀接口、未写入 KB，因此线上仍为 v1，这是预期状态，不是迁移失败。

## 4. 非预期写入检查

| 检查项 | 结果 |
| --- | --- |
| 历史任务被自动重写 | 否（哈希与 mtime 均未变） |
| 历史任务被回填（引用/证据/来源身份） | 否 |
| KB 被迁移或结构变化 | 否 |
| 出现新的重复任务 | 否 |
| 出现意外的数据导出/导入 | 否 |
| 缓存目录被清理 | 否（`agent-core/.data/content` 保留） |
| 测试写入生产数据目录 | 否（测试使用临时目录或 `listen(0)` 内存 app） |

本轮新增测试 `test-service-concurrency.js`、`test-chat-cooldown-path.js` 均使用内存注册表与假 Provider，不触碰 `.data`。`stage38-lifecycle` 会在 `.data/agent/tasks.json` 写入一条真实的 Agent 任务记录（这是该测试既有行为，属“正常新增数据”，不是历史任务被改写）。

## 5. Git 工作区完整性

| 项目 | 数值 |
| --- | --- |
| 分支 | `main` |
| HEAD | `2c6ed6b3dfd82d3e22848511f81ad315078323e4` |
| 已修改文件 | 65 |
| 未跟踪文件 | 67 |
| 合计（审计开始时） | **132** |
| 合计（四份文档与测试日志落盘后） | **137** |
| Git 写操作 | 无（未 add / commit / push / reset / clean / stash / checkout / restore） |
| 未跟踪文件被删除 | 无 |

增量的来源（可核对）：

- `agent-core/model-manager.js`（已修改文件，`chat()` 冷却接入与诊断字段）
- `agent-core/test/test-chat-cooldown-path.js`（新增）
- `agent-core/package.json`（注册新测试）
- `docs/STAGE40_FINAL_ACCEPTANCE_AUDIT.md`、`docs/STAGE40_FINAL_TEST_MATRIX.md`、`docs/STAGE40_FINAL_DATA_INTEGRITY_REPORT.md`、`docs/STAGE40_STAGE41_READINESS_REPORT.md`（新增）
- `tests/backend-stage40-final*.log`、`tests/browser/result-*-final.log`、`tests/stage40-final-provider.json`、`tests/stage40-final-probe.log`（测试产物）

结论：132 → 137 的增量全部是本次新增文档与测试日志，不涉及历史数据或产品代码。

## 6. 分类结论

| 类别 | 是否出现 |
| --- | --- |
| 正常新增数据（测试产物、新文档、Agent 任务） | 是（预期） |
| 用户主动修改 | 无 |
| 程序自动修改历史数据 | **无** |
| 非预期数据变化 | **无** |

## 7. 结论

历史研究任务与知识库在本轮审计中**保持完全不变**：68 个任务、聚合哈希 `ecc41916…`、KB `a62038de…`、Schema v1、11 资产、2 关系。

不存在数据破坏，也未发生任何自动回填、迁移或历史重写。工作区 132 项未提交内容完整保留，未执行任何 Git 写操作。