# Stage 40 · P1.6-E-C 测试报告：来源身份双轨制

> 口径：PASS / FAIL / PARTIAL / NOT TESTED / BLOCKED。Mock 与真实网络/真实模型分开记录。
> 命令均在 `agent-core/` 或仓库根目录执行，日志落在 `tests/`。

---

## 1. 汇总

| 序号 | 测试组 | 用例数 | 结果 | 日志 |
| --- | --- | --- | --- | --- |
| 1 | A 身份核心模块 | 30 | PASS | `node --test test/test-source-identity.js` |
| 2 | B schema 白名单 | 6 | PASS | `test/test-source-identity-schema.js` |
| 3 | C 深链身份 | 4（文件共 34） | PASS | `test/test-deep-link.js` |
| 4 | D 证据旁挂 | 6 | PASS | `test/test-source-identity-evidence.js` |
| 5 | E KB 旁路 | 5 | PASS | `test/test-source-identity-kb.js` |
| 6 | F 全后端 | 987 | PASS | `tests/backend-p16e-c2.log` |
| 7 | F 浏览器 stage37 | 8 | PASS | `tests/browser/result-stage37-p16e-c.log` |
| 8 | F 浏览器 stage35 | 8 | PASS | `tests/browser/result-stage35-p16e-c.log` |
| 9 | F 浏览器 functional | 28 | PASS | `tests/browser/result-functional-p16e-c.log` |
| 10 | F Stage 38 DAG lifecycle | 1 | PASS | `tests/browser/result-stage38-lifecycle-p16e-c.log` |
| 11 | G 历史数据只读核验 | 67 任务 / 411 来源 / 169 证据 | PASS | `tests/p1-6-e-c-historical.json` |
| 12 | G 新任务真实生成 | 1 | PASS（verified 0 属预期） | `tests/p1-6-e-c-real.json` |
| 13 | G 线上 KB 未变 | 1 | PASS | SHA256 `a62038de…` |

---

## 2. A 组：身份核心模块（30/30）

覆盖：尾斜杠归一、主机大小写、默认端口、非默认端口保留、fragment 移除、跟踪参数剥离、业务参数保留、参数排序、www 与裸域不合并、HTTP 与 HTTPS 不合并、百分号编码规范化、punycode、无效 URL、缺失 URL、非 HTTP 协议、幂等、入参不可变、不同路径不合并、根路径、ID 格式（`src_` + 16 hex）、优先 `finalUrl`、保留 legacy id、空 id 可解析、无 URL 返回 `missing_url`、`forceUnresolved`、返回字段名、跟踪参数名单、去重限量、异常不抛。

---

## 3. B 组：Schema 白名单（6/6）

| 用例 | 断言 |
| --- | --- |
| B1 | 保存后回读，`canonicalSourceId` / `deepLinkUrl` / `identityFlags` 完整保留 |
| B2 | 非法 `canonicalSourceId`（不符合 `src_[0-9a-f]{16}`）被丢弃为空 |
| B3 | 非法状态与未知 flag 被过滤，合法 flag 保留 |
| B4 | 历史来源缺字段时安全默认为空 / 0，不报错 |
| B5 | flags 去重且不超过 6 条 |
| B6 | 二次规范化结果一致（幂等） |

---

## 4. C 组：深链身份（4 条新增，文件 34/34）

| 用例 | 断言 |
| --- | --- |
| E5 | 采纳深链后 `source.id` 仍为首页；`deepLinkUrl` 为深链；canonical 基于深链 |
| E6 | 无合格深链时 `deepLinkUrl` 为空，身份基于入口页 |
| E7 | 只有被采纳的深链获得身份，被拒候选无身份 |
| E8 | 首页与深链身份不同，互不覆盖 |

原有 E1–E4（深链改写来源、无深链保持摘要、重定向 finalUrl、重复 URL 去重）继续 PASS。

---

## 5. D 组：证据层旁挂（6/6）

| 用例 | 断言 |
| --- | --- |
| D1 | 证据可 verified，`evidenceId` 只由 sourceIds + 摘录决定 |
| D2 | 来源新增 `canonicalSourceId` 不改变 `evidenceId` 与校验结论 |
| D3 | evidence 条目写入 `canonicalSourceIds` 与 `sourceIdentityVersion` |
| D4 | 同一来源的不同摘录仍是两条独立证据 |
| D5 | 无可解析 URL 的来源不产生身份，校验不受影响 |
| D6 | 改写摘录仍按原标准降级隐藏，不因身份字段提升 |

---

## 6. E 组：KB 旁路（5/5）

| 用例 | 断言 |
| --- | --- |
| E1 | source 节点写入身份 metadata；节点 key 仍为 `kb_<hash>` |
| E2 | evidence 节点记录 `canonicalSourceIds`，重复沉淀不新建节点 |
| E3 | 同一 URL 跨 taskId 保持两节点，不合并 |
| E4 | KB state 版本仍为 2，未触发迁移 |
| E5 | 空库沉淀只新增节点，不改变既有资产 |

---

## 7. F 组：回归

- 全后端：`npm test` → **987/987 PASS**，`EXIT=0`，无跳过的用例（769 主 + 7 knowledge + 4 knowledge-server + 182 KB + 25 learning/agent），日志 `tests/backend-p16e-c2.log`。
- 浏览器（Mock，先释放 3210）：`stage37` **8/8**、`stage35` **8/8**、`functional` **28/28**。
- Stage 38 DAG lifecycle（真实 Agent Core）：`PASS`，刷新后任务未取消（`planning → waiting_tool`）。

---

## 8. G1 历史数据只读核验

脚本：`node scripts/p1-6-e-c-historical.mjs`（`agent-core/` 下执行），输出 `tests/p1-6-e-c-historical.json`。

| 指标 | 结果 |
| --- | --- |
| 历史任务 | 67 |
| 历史来源 | 411 |
| 历史证据 | 169 |
| 身份 `resolved` | 411（100%） |
| 身份 `missing_url` / `invalid_url` / `unsupported_scheme` / `unresolved` | 0 / 0 / 0 / 0 |
| 历史 evidenceId（非 canonical 格式） | `ev_<64hex>` 21、位置序号 3、裸数字 4、URL 型 3 |
| canonical 格式一致性 | 138 条，mismatch **0** |
| 写回文件数 | **0** |
| 任务文件 SHA256 变化 | **0** |
| 跨任务共享身份 | 84 个 |

结论：历史身份轨未被重算、未被写回；新身份轨只在内存中计算。

---

## 9. G2 新任务真实生成

脚本：`node scripts/p1-6-e-c-real.mjs "Node.js 的模块解析机制（CommonJS 与 ESM）官方说明" 3`
任务：`research_5e77acc3e6574c6ca7018678`（145s，`completed`，`complete`，3 条来源）

| 项 | 结果 |
| --- | --- |
| `canonicalSourceId` 生成 | 3/3（全部 `resolved`） |
| `source.id` 保留 | 3/3 |
| 深链采纳 | 2/3（nodejs.org → `/docs/latest/api/`；node.org.cn → `/docs/latest/api/`） |
| `originalUrl` / `finalUrl` / `deepLinkUrl` | 均已正确落盘 |
| evidence 条数 | 4，全部 canonical 格式且带 `canonicalSourceIds` |
| evidence `verified` | 0（知乎来源摘要改写，按原标准降级；未因身份放宽） |

来源明细：

| source.id（历史轨） | canonicalSourceId（新轨） | deepLinkUrl |
| --- | --- | --- |
| `https://nodejs.org/zh-cn` | `src_c82e90513a5d030a` | `https://nodejs.org/docs/latest/api/` |
| `https://node.org.cn/` | `src_fe2ac75ca6615ace` | `https://node.org.cn/docs/latest/api/` |
| `https://www.runoob.com/nodejs/nodejs-tutorial.html` | `src_6fe21076206673e6` | — |

交叉校验：对 `https://nodejs.org/docs/latest/api/?utm_source=x` 单独调用身份模块同样得到 `src_c82e90513a5d030a`，说明“跟踪参数被剥离、同一内容页身份稳定”在真实数据上成立。

---

## 10. G3 线上 KB 未变

| 项 | 基线 | 现状 |
| --- | --- | --- |
| `state.json` SHA256 前 32 位 | `a62038dea2f42fb95c1d7445512e98cb` | `a62038dea2f42fb95c1d7445512e98cb` |
| version | 1 | 1 |
| 资产数 | 11 | 11 |
| 关系数 | 2 | 2 |

结论：本轮未写入线上 KB，惰性迁移未被触发。

---

## 11. 未测试项目

| 项 | 状态 |
| --- | --- |
| 跨任务“同一来源”UI 聚合 | NOT TESTED（未实现） |
| 真实浏览器逐条点击身份/深链标签 | PARTIAL（截图 + 文本断言） |
| 万级来源性能 | NOT TESTED |
| 除 Node.js 外的多语言首页真实站点 | NOT TESTED |
| 真实模型消费身份字段生成报告正文 | NOT TESTED（当前设计不消费） |
| 历史 31 条非 canonical evidenceId 迁移 | NOT TESTED（设计上不迁移） |