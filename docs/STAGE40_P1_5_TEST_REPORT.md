# 阶段四十 P1-5：知识图谱增强测试报告

> 命名说明：本文件是 **P1-5 知识图谱增强** 的测试报告。P1.5「真实研究质量专项」的测试与真实数据见 `docs/STAGE40_P1_5_QUALITY_TEST_REPORT.md`。

版本：0.40.0-dev
日期：2026-11-27
测试类型：单元测试、HTTP 与浏览器测试、真实数据冒烟。Mock 与真实分别标注。

## 1. 汇总

| 项目 | 结果 | 说明 |
| --- | --- | --- |
| `test-kb-cross-report.js` | **19/19 PASS** | A–S，含纯函数与服务级 |
| 全后端 `npm test` | **777/777 PASS** | 573 主 + 7 knowledge + 4 knowledge-server + 168 KB + 25 learning/agent，`tests/backend-p1-5.log`，EXIT=0 |
| `stage35`（知识空间） | **8/8 PASS** | 含新增“跨报告关系展示来源方法与时效标记”，Mock |
| `stage37`（工作台） | **8/8 PASS** | Mock，未出现回归 |
| 真实数据冒烟 | **PASS** | 线上 KB 副本，`tests/p1-5-real.json` |
| 线上 HTTP | **PASS** | `GET /kb/cross-report-links` 200；`POST /kb/reports/link` 无依据 409 |

## 2. 单元测试（`agent-core/test/test-kb-cross-report.js`，19 条）

纯函数：
- A 同 URL → `exact`，`confidenceScore 0.95`
- B 同 canonical evidenceId → `exact`
- C 同标题不同 URL → 不是 `exact`（避免误合并同名内容）
- D 正文高度相似（≥0.85）→ `near`
- E 仅主题相近（0.3–0.85）→ `topic`
- F 共同证据 → `related_to` / `verified` / `evidenceIds` 为真实证据 ID
- G 仅共同来源 URL → `related_to` / `inferred` / `evidenceIds` 为空
- H 纯关键词重叠 → `candidate` 且 `confidenceScore < 0.6`
- I 跨报告存在 opposes 关系 → `contradicts`
- J 无任何共性 → `null`（不建关系）
- K 三份报告两两计算，不重复
- L 正序与反序计算 `fromId/toId` 一致
- M freshness：新近 → `current`
- N freshness：超阈值 → `possibly_outdated`，包含 `thresholdDays`
- O freshness：已有 `superseded` 保持

服务级（临时目录 `createKBStore({ dir })`）：
- P 两份共享来源 URL 的报告沉淀后自动建立跨报告关系
- Q 重复沉淀不重复建关系，证据合并
- R 新沉淀报告写 `metadata.freshness`，读取时返回 `freshness` 视图
- S 跨报告关联不修改历史证据验证状态（verified + 空摘录 → unverified）

## 3. 浏览器测试（Mock）

`tests/browser/stage35.js` 新增用例“跨报告关系展示来源方法与时效标记”：
- 预置两份研究报告（A 带 `metadata.freshness.current`，B 新建）与一条带来源信息的 `related_to` 关系
- 打开 A 详情，断言：
  - `信息较新` 时效徽章存在（走 `asset.freshness || metadata.freshness` 回退）
  - `仅跨报告（1）` 筛选项计数正确
  - 关系行显示 `规则推断`、`证据 1 条`、`依据：共同证据 1 条`
- 点击“计算跨报告关联”，断言：
  - 出现 `跨报告相关`
  - 列出另一份报告 `Agent 成本研究 B`
  - 显示 `共同证据 1 条`
- 截图：`tests/browser/shots/35-cross-report-links.png`

`tests/browser/mock-agent-core.js` 增补：
- `GET /kb/cross-report-links`（两两报告生成 `related_to/verified`，含 `confidenceScore 0.9`、共同证据）
- `POST /kb/reports/link`
- `GET /kb/assets/:id` 现在返回与该资产相关的关系与相关知识（此前恒为空数组）

## 4. 全后端

`agent-core` `npm test`：**777 pass / 0 fail**（EXIT=0），日志 `tests/backend-p1-5.log`：

- 573 主（含 `test-kb-cross-report.js` 未计入主组的 19 条，位于 KB 组）
- 7 knowledge
- 4 knowledge-server
- 168 KB（kb-service 7 + kb-server 4 + evidence-graph 28 + cross-report 19 + source-quality 27 + arguments 34 + report-trace 22 + …）
- 25 learning/agent

无既有断言被放宽或删除。

## 5. 真实数据冒烟（`agent-core/scripts/p1-5-real-check.mjs`）

方法：把线上 `agent-core/.data/knowledge-base/state.json` 复制到临时目录，在副本上调用服务；线上文件只读。

结果（`tests/p1-5-real.json`）：

- `reportCount = 2`（线上 4 个资产 = 2 研究报告 + 2 结论卡片，不是 4 份报告）
- `linksFound = 1`：
  - `related_to` / `candidate` / `confidenceScore 0.5`
  - `evidenceIds = []`
  - `explanation = "关键词重叠 0.59，共同观点 0 条；没有共同证据或来源"`
  - 说明：无共同证据时没有被升级为 verified / inferred
- `linkReports`：关系数 2 → 3，第二次调用后仍 3（`stable: true`）
- `evidenceUnchanged = true`：所有证据 `verificationStatus` 前后一致
- `freshnessUnchanged = true`：历史报告未被写入标记
- `liveFileTouched = false`：线上 knowledge-base 未被写入
- `error = null`

## 6. 线上 HTTP

- `GET /health` → `{"ok":true}`
- `GET /kb/cross-report-links?limit=5` → 200，`version kb-links-1.0`，1 条 candidate（同真实冒烟）
- `POST /kb/reports/link`（`kb_missing` 对） → 409，未写库

## 7. NOT TESTED / 限制

- **NOT TESTED**：真实知识库出现“共同证据 → `related_to/verified`”与“对立观点 → `contradicts`”的样本（线上只有 2 份报告，无共同证据）。
- **NOT TESTED**：真实 UI 点击“计算跨报告关联”（真实服务在 3210，浏览器真实页面的该按钮未点击验证；Mock 路径已验证）。
- **NOT TESTED**：`near` 级去重在真实沉淀流程中的合并效果（本阶段只判定分级，未改变沉淀合并策略）。
- 未重建 0.40 发布包。
- 未进入 P1-Z（用户未指示）。

## 8. 复现命令

```bash
cd agent-core
node --test test/test-kb-cross-report.js
npm test                       # 777/777
node scripts/p1-5-real-check.mjs
node ../tests/browser/stage35.js
node ../tests/browser/stage37.js
```