# Stage 40 · P1.6-E-C 实施报告：来源身份双轨制正式实施

> 基线：HEAD `773e6f2`（阶段40 P1.6-B）+ 工作区 P1.6-C / D-B 未提交改动。
> 本阶段只新增身份轨道，未改动历史 `source.id`、`evidenceId`、`canonicalEvidenceId`、KB 节点 key。
> 状态口径：PASS / FAIL / PARTIAL / NOT TESTED / BLOCKED。

---

## 1. 基线记录（第 0 批）

见 `docs/STAGE40_P1_6_E_C_BASELINE.md`。

| 项 | 基线值 |
| --- | --- |
| HEAD | `773e6f2 阶段40 P1.6-B中文相关性闸门与搜索准入修复` |
| 工作区 | M 42 / ?? 21（P1.6-C、D-B 遗留，未提交） |
| 全后端 | 936/936 PASS |
| 浏览器 | stage37 8/8、stage35 8/8、functional 28/28 |
| 历史任务 | 67 个，任务聚合 SHA256 前 32 位 `64b4b6009a7f1116316137ee18337e14` |
| 历史来源 | 411 条（哈希型 194 / URL 型 84 / 空 133） |
| 历史证据 | 169 条（140 个去重 evidenceId） |
| 跨任务 evidenceId | 18 条（最多 5 个任务共享） |
| KB | `state.json` SHA256 前 32 位 `a62038dea2f42fb95c1d7445512e98cb`，version 1、11 资产、2 关系 |

实施前发现并记录一处事实修正：133 条“空 id”来源**全部带 url**，因此身份轨可全部解析，不会出现大面积 `missing_url`。

---

## 2. 新增文件

| 文件 | 作用 |
| --- | --- |
| `agent-core/research/source-identity.js` | 身份核心模块：URL 规范化、identityKey、canonicalSourceId、`resolveSourceIdentity`、`identityFieldsOf`、`canonicalSourceIdsOfSources`、`sourceIdentityMetadata` |
| `agent-core/test/test-source-identity.js` | A 组 30 条单元测试（规范化、身份生成、回退、不可变性） |
| `agent-core/test/test-source-identity-schema.js` | B 组 6 条持久化白名单测试 |
| `agent-core/test/test-source-identity-evidence.js` | D 组 6 条证据层旁挂兼容测试 |
| `agent-core/test/test-source-identity-kb.js` | E 组 5 条 KB 旁路兼容测试 |
| `agent-core/scripts/p1-6-e-c-historical.mjs` | 历史任务只读核验（不写回，输出 `tests/p1-6-e-c-historical.json`） |
| `agent-core/scripts/p1-6-e-c-real.mjs` | 新任务真实生成验证（输出 `tests/p1-6-e-c-real.json`） |
| `docs/STAGE40_P1_6_E_C_BASELINE.md` | 第 0 批基线记录 |
| `docs/STAGE40_P1_6_E_C_IMPLEMENTATION_REPORT.md` | 本文件 |
| `docs/STAGE40_P1_6_E_C_TEST_REPORT.md` | 测试报告 |

---

## 3. 修改文件与作用

| 文件 | 改动 |
| --- | --- |
| `agent-core/research/executor.js` | `addSources` 写入身份字段；已有来源升级时补写；深链采纳后写 `deepLinkUrl` 并按内容页重算身份 |
| `agent-core/research/schema.js` | `normalizeSourceItem` 增加 `deepLinkUrl`、`canonicalSourceId`、`canonicalSourceIdStatus`、`identityVersion`、`identityFlags` 白名单与校验 |
| `agent-core/research/evidence-verify.js` | evidence 记录旁挂 `canonicalSourceIds`、`sourceIdentityVersion`（不参与任何哈希与校验结论） |
| `agent-core/knowledge/research-report.js` | 报告 evidence 条目保留 `canonicalSourceIds`、`sourceIdentityVersion`；报告层保留 `evidenceIdVersion` |
| `agent-core/kb/service.js` | source 节点 metadata 增加 `canonicalSourceId` 等辅助字段；evidence 节点 metadata 增加 `canonicalSourceIds`；节点 key、schema 版本、资产数量不变 |
| `js/knowledge-workspace.js` | 来源评估行展示“来源 xxxxxxxx”“深链 …”，缺失时显示“来源身份未记录” |
| `css/knowledge-workspace.css` | 来源行由 `flex` 改为 `grid`，保证身份/深链多行可读 |
| `agent-core/package.json` | 注册 4 个新测试文件 |
| `tests/browser/mock-agent-core.js` | Mock 来源补身份字段与第二条来源，便于 UI 断言 |
| `tests/browser/stage37.js` | 新增身份/深链断言与截图 `37-workspace-source-identity.png` |
| `agent-core/test/test-deep-link.js` | 追加 E5–E8：深链采纳后身份轨与历史轨分离 |

---

## 4. canonicalSourceId 生成规则

```
identityKey      = 规范化后的 URL 字符串（见第 5 节）
canonicalSourceId = "src_" + sha256(identityKey).slice(0, 16)
```

- 输入优先级：`finalUrl` → `url`（`source.originalUrl` 不参与，避免把入口地址当内容身份）。
- 只接受 `http` / `https`。
- 生成失败时返回状态，不伪造 ID：
  - `missing_url`：没有可用 URL；
  - `invalid_url`：URL 无法解析；
  - `unsupported_scheme`：非 http/https；
  - `unresolved`：明确要求不解析（`forceUnresolved`）。
- 函数无副作用：不修改入参、不写文件、不访问网络；同一输入多次调用结果一致（A 组测试覆盖）。
- `identityVersion = 1`，后续算法升级只递增版本号，不重算历史。

---

## 5. URL 规范化规则（`identityKey`）

| 序号 | 规则 | 说明 |
| --- | --- | --- |
| R1 | 仅 http/https | 其他协议返回 `unsupported_scheme` |
| R2 | 协议与主机小写 | 路径大小写保留（区分资源） |
| R3 | **不剥离 `www.`** | `www.example.com` 与 `example.com` 默认不合并 |
| R4 | 保留非默认端口 | `:8443` 保留；`:80`/`:443` 归一 |
| R5 | 百分号编码规范化 | unreserved 解码，其余十六进制大写 |
| R6 | 移除 fragment | `#section` 不参与身份 |
| R7 | 只剥离已知跟踪参数 | `utm_*`、`spm`、`from`、`ref`、`share`、`fbclid`、`gclid`、`yclid`、`msclkid`、`_ga`、`mc_cid`、`mc_eid` |
| R8 | 保留业务查询参数 | 未知参数一律保留 |
| R9 | 保留参数排序 | 同名/同序参数按 key 排序，保证等价 URL 得到同一身份 |
| R10 | 路径尾斜杠归一 | `/docs/api` 与 `/docs/api/` 同一身份；根路径统一为 `/` |

HTTP 与 HTTPS、www 与裸域**默认视为不同身份**，只有在服务器真实重定向后由 `finalUrl` 自然统一（不推断、不猜测）。

---

## 6. 深链采纳后的身份变化（双轨分离）

| 字段 | 含义 | 深链采纳后 |
| --- | --- | --- |
| `source.id` | 历史身份轨 | **保持不变**（仍为入口/首页 id） |
| `source.originalUrl` | 原始入口地址 | 首页 URL |
| `source.url` | 现有业务语义：实际采纳地址 | 深链 URL |
| `source.finalUrl` | 最终获取地址 | 深链最终 URL |
| `source.deepLinkUrl` | 本次发现并采纳的深链 | 深链 URL |
| `source.canonicalSourceId` | 新身份轨 | **按深链内容页重算** |
| `source.homepage` | 首页快照 | 保持 `SUMMARY_ONLY` 语义 |
| `source.redirectChain` | 重定向链 | 原样保留 |

约束落实：
- 同一首页的多个候选深链互不共享身份（只给被采纳的那条生成）；
- 未采纳候选仍保留在 `discovery.rejected`，不产生身份；
- 不改变深链采纳上限（每首页 1–2 次抓取）与来源配额。

---

## 7. evidence 层兼容方式

- `evidenceId` / `canonicalEvidenceId` 算法**未改动**，`canonicalSourceId` 不进入任何哈希输入（由 D2 测试逐字验证）。
- evidence 记录只新增旁挂字段：
  - `canonicalSourceIds`：该证据绑定来源的 canonicalSourceId 列表（去重、≤8）；
  - `sourceIdentityVersion`：来源身份版本，无身份时为 0。
- 同一来源的不同摘录继续是两条独立证据（D4）。
- 缺少或非法 canonicalSourceId 不影响旧证据校验（D5）。
- 身份字段不会提升可信度：改写摘录仍按原标准降级并隐藏（D6）。

---

## 8. KB 兼容方式

- Schema 仍为 v2，`version` 未变（E4）。
- source / evidence / task 节点 key 算法未改（E1 断言 key 仍为 `kb_<hash>`）。
- 新产生的 source 节点 metadata 增加 `canonicalSourceId`、`canonicalSourceIdStatus`、`sourceIdentityVersion`、可选 `sourceIdentityFlags` / `deepLinkUrl`。
- evidence 节点 metadata 增加 `canonicalSourceIds`。
- 不同 taskId 的同一 URL 仍是两个节点，不合并（E3）。
- 线上 KB 文件 SHA256 保持 `a62038de…`，11 个资产、2 条关系、version 1 未变。

---

## 9. 历史任务惰性兼容

只读脚本 `agent-core/scripts/p1-6-e-c-historical.mjs` 对 67 个历史任务的内存计算：

| 指标 | 结果 |
| --- | --- |
| 任务数 | 67 |
| 来源数 | 411 |
| 证据数 | 169 |
| 身份状态 | `resolved` 411（100%），`missing_url`/`invalid_url`/`unsupported_scheme`/`unresolved` 均为 0 |
| 历史 evidenceId 格式 | `ev_<64hex>` 21、位置序号 3、裸数字 4、URL 型 3（共 31 条历史轨道，保留不重算） |
| 当前 canonical 格式一致性 | 138 条，**mismatch 0** |
| 写回文件数 | **0** |
| 任务文件 SHA256 | 全部不变 |
| 跨任务同身份 | 84 个 canonicalSourceId 出现在多个任务中（可用于“同一来源”说明） |

历史读取不触发保存、不触发迁移、不调用模型。

---

## 10. 测试结果

| 组 | 内容 | 结果 |
| --- | --- | --- |
| A | 身份模块 30 条（规范化、回退、幂等、不可变） | **30/30 PASS** |
| B | schema 白名单 6 条（保存/回读/非法丢弃/历史默认） | **6/6 PASS** |
| C | 深链身份 4 条（E5–E8，`test-deep-link.js` 共 34 条） | **34/34 PASS** |
| D | 证据旁挂 6 条 | **6/6 PASS** |
| E | KB 旁路 5 条 | **5/5 PASS** |
| F | 全后端 | **987/987 PASS**（769 主 + 7 knowledge + 4 knowledge-server + 182 KB + 25 learning/agent） |
| F | 浏览器 | stage37 **8/8**、stage35 **8/8**、functional **28/28**、stage38-lifecycle **PASS**（真实服务） |
| G | 真实新任务 | `research_5e77acc3e6574c6ca7018678`（145s，completed） |

真实新任务细节：
- 3 条来源全部 `resolved`，`source.id` 全部保留；
- 2 条深链被采纳：`https://nodejs.org/zh-cn` → `https://nodejs.org/docs/latest/api/`、`https://node.org.cn/` → `https://node.org.cn/docs/latest/api/`，`originalUrl` / `finalUrl` / `deepLinkUrl` 均正确；
- evidence 4 条，全部为 canonical 格式，全部带 `canonicalSourceIds`；`verified` 0（知乎摘要改写，P0-1 正确降级，未因身份放宽）。

---

## 11. 性能影响

- 身份计算为纯字符串处理 + 一次 sha256，单条来源 < 1ms；67 个任务、411 条来源的只读全量核验耗时 < 200ms。
- 不新增网络请求、不新增抓取、不增加搜索槽位。
- KB 写入只多十余个 metadata 字段，节点数量与关系数量不变。

---

## 12. 已知问题

1. 历史 31 条非 canonical 格式 evidenceId（`ev_<64hex>`、位置序号、裸数字、URL 型）保持原样，不参与一致性比对，也不迁移。
2. 深链采纳后 `source.id` 仍是入口地址，画面上“来源地址”与“身份”可能看起来不是同一页；这是双轨设计的有意取舍，UI 已同时展示 `深链` 与 `来源 xxxxxxxx`。
3. 跨任务“同一来源”目前只有数据能力（84 个共享身份），UI 未提供按身份聚合视图。
4. `unresolved` 状态仅在显式 `forceUnresolved` 时出现，真实数据未产生该状态。

---

## 13. 未测试项目

| 项 | 状态 |
| --- | --- |
| 跨任务“同一来源”UI 聚合 | NOT TESTED（功能未实现） |
| 真实浏览器中逐条点击深链/身份标签 | PARTIAL（仅截图与文本断言） |
| 上万级来源的身份计算性能 | NOT TESTED |
| 国际化域名（punycode）真实站点 | PARTIAL（仅单元测试覆盖） |
| 多语言首页 + 深链组合的真实站点（除 Node.js） | NOT TESTED |
| 真实模型下身份字段对报告正文的影响 | NOT TESTED（报告正文不消费身份字段） |