# 阶段四十三 · 测试报告（STAGE43_TEST_REPORT）

状态口径：PASS / MOCK PASS / LOCAL FIXTURE PASS / PARTIAL / FAIL / NOT TESTED / BLOCKED。

## 一、UI 专项（浏览器 + Mock Agent Core）
| 用例 | 结果 | 证据 |
| --- | --- | --- |
| 报告列表渲染全部报告 | PASS | `tests/browser/stage43.js` |
| 点击第一份：展开/高亮/激活态 | PASS | 同上 |
| 点击最后一份：容器滚动 + 正文定位 | PASS | `scrollTop` 增加、距顶 < 80px |
| 快速连点：不被旧响应覆盖 | PASS | 详情与激活态均为最后目标 |
| 点击中间报告：详情/激活态一致 | PASS | 同上 |
| 冲突观点常显、次要折叠、证据状态 | PASS | `.lks-ws-relations-conflict`、`details.lks-ws-viewpoint-more`、`.lks-ws-evidence-status` |
| 展开折叠区：前提/范围/来源 | PASS | 展开后含“前提/范围”与 ≥1 来源链接 |

- 截图：`tests/browser/shots/43-report-focus.png`、`43-viewpoint-layering.png`
- 结果文件：`tests/browser/results-stage43.json`
- 汇总：**PASS=7 FAIL=0**

## 二、UI 回归（Mock）
| 套件 | 结果 |
| --- | --- |
| `stage37.js`（工作台六 tab/报告/观点/知识库/设置/小窗口） | **8/8 PASS**（断言按新契约调整：观点 2→3、展开折叠区后断言次要关系） |
| `stage35.js`（知识空间） | **8/8 PASS** |
| `stage38.js`（Agent 卡/取消/刷新） | **3/3 PASS** |
| `stage38-lifecycle.js`（真实 Agent Core） | **1/1 PASS** |

## 三、单元/集成（Node）
| 套件 | 结果 |
| --- | --- |
| `test-conflict-detection.js` | 17/17 PASS |
| `test-relation-provenance.js` | 12/12 PASS |
| `test-exploration.js` + `test-arguments.js` + 上述两项 | 72/72 PASS |
| 全量后端 `npm test` | **1346/1346 PASS**（`tests/backend-stage43.log`） |

## 四、基准（LOCAL FIXTURE）
`node scripts/stage41-benchmark.mjs --label=post`：
- 来源分类 20/20 = 1.00；typed coverage 0.90；一手 P/R = 1/1
- 引用校验 20/20 = 1.00
- 关系分类 **15/15 = 1.00**（pre 为 9/15）
- 生产快照：68 任务、一手 24/414、引用 verified 76/193、自适应正向 0/51（历史只读，未变）

## 五、真实模型（REAL API，单次低成本）
`node scripts/p1-7-c-p16-provider-probe.mjs`：
- 直连 `finish_reason` 可用；知识分析 `finish_reason_available=true`、`retry_count=1`（`json_format` 首次重试）、`attempts=2`、`viewpoints=0`、`elapsedMs≈11135`
- 未记录 Key/请求头/正文
- 结论：模型链路与诊断仍可用；模型首次返回非 JSON 时按设计重试一次。**PASS（链路）/ PARTIAL（本次仅 2 次尝试样本）**

## 六、未测试项
- 报告真实请求失败提示（Mock 不会失败）：**NOT TESTED**
- 真实研究对象：搜索相关性、一手来源比例、引用可验证率、自适应正向增益（本轮未创建真实研究任务）：**NOT TESTED**
- 真实第二台电脑/其他账户环境：**NOT TESTED**（沿用阶段四十二）
- 移动端真机、窗口滚动替代方案：**NOT TESTED**

## 七、历史与工作区
- 历史任务：68 个，聚合 `ecc41916e59cddcd5def3bced89a7d02`（未变）
- 知识库：`a62038dea2f42fb95c1d7445512e98cb`，v1 / 11 资产 / 2 关系（未变）
- 分支 `main`、HEAD `0e8f8db`；工作区变更 56→66（新增 7 份 Stage 43 文档、`stage43.js`、结果/日志）
- 无 Git 写操作