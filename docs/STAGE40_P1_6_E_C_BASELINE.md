# Stage 40 P1.6-E-C：实施前基线记录

- 日期：2026-11-28
- 阶段：P1.6-E-C 来源身份双轨制正式实施
- 性质：改动前快照。**本文件写入时未修改任何产品代码、历史任务或知识库。**

---

## 1. Git 工作区状态

| 项 | 值 |
| --- | --- |
| HEAD | `773e6f2`（阶段40 P1.6-B 中文相关性闸门与搜索准入修复） |
| 已修改文件（M） | 42 |
| 未跟踪文件（??） | 21 |
| 是否存在未提交改动 | 是（P1.6-C / P1.6-D-B 遗留） |

**处理原则**：不执行 `git reset` / `checkout` / `clean` / 强制覆盖 / 自动提交；E-C 只在其上增量修改。

遗留改动清单（源码部分，`git status --porcelain` 归类）：

- `agent-core/agent/tools.js`
- `agent-core/knowledge/research-report.js`
- `agent-core/package.json`
- `agent-core/research/evidence-verify.js`
- `agent-core/research/executor.js`
- `agent-core/research/schema.js`
- `agent-core/research/source-stats.js`
- `agent-core/test/test-research-executor.js`
- `agent-core/web/fetch.js`
- `js/knowledge-workspace.js`
- 其余 M 为浏览器测试结果/截图（`tests/browser/*`）
- `??` 为 P1.6-C/D-B/E-A/E-B 的新增文件（深链模块、测试、脚本、文档）

## 2. 测试基线（改动前）

| 套件 | 结果 | 日志 |
| --- | --- | --- |
| 全后端 | **936 / 936 PASS** | `tests/backend-p16d-b3.log` |
| stage37 | 8 / 8 PASS | `tests/browser/result-stage37-p16d-b.log` |
| stage35 | 8 / 8 PASS | `tests/browser/result-stage35-p16d-b.log` |
| functional | 28 / 28 PASS | `tests/browser/result-functional-p16d-b.log` |

## 3. 历史数据基线（只读聚合）

| 指标 | 值 | 校验方式 |
| --- | --- | --- |
| 任务数 | 67 | `ls agent-core/.data/research-tasks/*.json` |
| 来源总数 | 411 | 逐任务 `sources[]` 累加 |
| `source.id` 哈希型 | 194 | 64 位十六进制 |
| `source.id` URL 型 | 84 | 以 `http` 开头 |
| `source.id` 空值 | 133（4 个早期任务） | 空字符串 |
| 空 id 且**有 url** | **133（全部）** | 逐条检查 |
| 去重后 `source.id` | 95 | Set |
| evidence 条数 | 169 | `report.evidence[]` |
| 去重后 `evidenceId` | 140 | Set |
| 跨任务复用的 `evidenceId` | **18**（最多 5 个任务共享） | 按 taskId 聚合 |
| 任务文件聚合 SHA256(前32) | `64b4b6009a7f1116316137ee18337e14` | 按文件名排序后逐个 update |
| KB `state.json` SHA256(前32) | `a62038dea2f42fb95c1d7445512e98cb` | 文件字节 |

### 3.1 对 E-A/E-B 的一处事实修正

E-B 设计审计 §5 表 C 行写作“早期空 id 来源中**部分也无 url**”。本轮精确统计：**133 条空 id 来源全部带 `url`**。

- 影响：`canonicalSourceId` 对这 133 条**可以**在只读路径上计算出来，不会全部落入 `missing_url`。
- 处理：保留 `missing_url` 分支（仍有无 URL 的假设场景），但基线以“133 条可计算”为准。

## 4. 不能破坏的基线（E-C 全程校验）

1. 67 个任务文件字节不变（SHA256 聚合不变）。
2. 411 条 `source.id` 不变。
3. 169 条 `evidenceId` 不变（140 个去重值）。
4. 18 条跨任务复用关系不变。
5. `canonicalEvidenceId` 生成算法不变（`evidence-verify.js:84-91`）。
6. KB `state.json` 字节不变（v1、11 资产、relations 2、source/evidence 节点 0）。
7. 模型路由（GLM 主 / 知乎直答辅）、Context Manager、Stage 38 DAG 不变。
8. 不重建 0.40 发布包、不进入阶段 41、不自动提交 Git。

## 5. 实施顺序（本次执行）

1. 基线记录（本文件）。
2. 来源身份核心模块 `agent-core/research/source-identity.js` + 独立单元测试。
3. Schema 白名单扩展。
4. 深链采纳接入。
5. 报告/证据层旁挂元数据。
6. KB metadata 旁路。
7. 历史惰性兼容（只读）。
8. 前端展示。
9. 完整兼容性测试（A–F）+ 回归。
10. 两份报告（实施 / 测试）。

## 6. 已知风险（进入实施前）

| 风险 | 等级 | 缓解 |
| --- | --- | --- |
| 新增字段被 `normalizeSourceItem` 白名单丢弃 | MEDIUM | 先改 schema，再改写入方；加“保存后回读”测试 |
| 把 canonicalSourceId 误接进哈希 | HIGH（禁止项） | 哈希函数零改动；加“改新字段后 evidenceId 不变”快照测试 |
| 深链采纳后身份未重算 | MEDIUM | 采纳分支显式重算并断言 |
| 历史任务被写回 | HIGH（禁止项） | 惰性路径纯函数；脚本只读；比对 SHA |
| 覆盖其他阶段未提交改动 | HIGH | 禁止 git 破坏性操作；仅编辑目标文件 |