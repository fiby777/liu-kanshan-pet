# 阶段四十五：最终测试报告（竞赛级质量、性能、安全与全流程验收）

测试日期：2026-12-01（Asia/Shanghai）
结论：**PARTIAL**——核心链路真实可用且不造假；研究深度、Chrome、真实浏览器首启仍需阶段四十六补齐。
阶段四十六准备度：**READY WITH CONDITIONS**（见 `STAGE45_STAGE46_READINESS_REPORT.md`）。

## 1. 测试环境

| 项 | 值 |
| --- | --- |
| Windows | 10.0.26200.9974 |
| Node.js | v24.22.1 |
| Edge | 158.0.4370.45（headless，加载真实扩展） |
| Chrome | **未安装 → NOT TESTED** |
| Agent Core | 0.40.0，`127.0.0.1:3210` |
| 扩展 | 0.40.0，Manifest V3，32 content scripts |
| 模型 | GLM-4-Flash（真实）；知乎直答为辅助/降级 |
| 知识库 | `a62038dea2f42fb95c1d7445512e98cb`，v1，11 条记录（4 活跃 + 7 历史软删除）/ 2 关系，`updatedAt` 2026-11-21 未变 |
| 研究任务 | 68 条（验收新增 3 条真实任务） |

## 2. 总览

| 分类 | 结果 | 真实/Mock |
| --- | --- | --- |
| 后端单元/HTTP | **1352 PASS / 0 FAIL**（780 主 + 5 + 5 + 326 + 7 + 4 + 182 + 43） | 真实服务，隔离数据 |
| 首次配置（浏览器） | `stage44` **11/11** | Mock Agent Core |
| 首次配置（后端真实） | 隔离脚本 PASS（保存→CONNECTED→/chat glm） | 真实 GLM |
| 普通聊天 | **7/7**，avg 2770 ms | 真实 GLM |
| Agent 研究 | 3/3 任务真实完成，均 partial | 真实 GLM + 真实搜索 |
| 证据/引用 | 2/2、2/2、0/2 verified | 真实任务数据只读汇总 |
| DAG/取消/刷新/重启 | `stage38` 3/3；lifecycle 刷新 PASS；重启 interrupted | Mock + 真实 |
| 知识库/隔离 | 3 实例隔离 PASS；真实 KB 零改动 | 真实进程 |
| 浏览器回归 | `functional` 28/28、`edge-cases` 7/7、`stage37` 8/8、`stage35` 8/8 | Mock |
| 演示排练 | `stage45-demo` 6/6，连续 3 次 | Mock |
| 性能 | 启动 465 ms、面板 4 ms、工作台 143 ms、聊天 2.8 s、研究 189–755 s | 混合（表内标注） |
| 安全 | 注入 5/5；Key/Token/打包扫描 PASS；CORS/ACL PARTIAL | 真实 + 代码审计 |
| 打包体系 | 审计完成，0.40 产物未动 | 只读 |

## 3. 分类明细

### 3.1 首次启动与模型配置
- 未配置 → 直接引导（无需进工作台）：PASS（Mock）。
- 保存 → 真实连接测试 → 主界面：PASS（真实后端脚本）。
- 老用户不重复弹窗：PASS（状态键）。
- 跳过后可继续：PASS。
- 真实浏览器 + 真实 Key 全链：**NOT TESTED**。
- SW 重启保留：PARTIAL。

### 3.2 普通聊天
- 真实 7/7；多轮上下文、记忆注入、长输入、模型信息均 PASS。
- 未误启 DAG、未触发搜索：PASS。
- GLM 超时 → 知乎直答降级：真实现象，13–14 s。
- 429/额度不足：NOT TESTED。

### 3.3 Agent 研究
- 基础/多观点/深度三任务全部真实执行：completed + partial。
- 耗时 542 / 755 / 189 s；来源各 2；观点 4/8/3；关系 6/28/3；缺口 9/12/7；质量 65/74/54。
- 真实 URL/标题/类型/获取状态保留，无编造引用。
- **P1：来源数量不足**，研究深度不足以支撑“多来源交叉验证”话术。

### 3.4 证据质量
- `ev-verify-1.0` 逐字校验；canonical evidenceId 统一引用/证据/图谱。
- 深度任务 2 条引用 `excerpt_mismatch` → 如实 0/2，报告标 `citations_unverified`。
- 评分表见 `STAGE45_EVIDENCE_QUALITY_REPORT.md`。

### 3.5 DAG
- 预算未放宽（12 步/10 工具/180 s/并发 1/重试 1）。
- 取消、刷新恢复、重启中断、队列全部 PASS。
- 单节点局部重跑 NOT TESTED。

### 3.6 知识库与记忆
- 修复 `LKS_DATA_DIR` 未覆盖业务数据的 P1。
- 3 实例隔离 PASS；真实 `.data` entries 19→19、mtime 不变。
- KB 保存 4/12/8 ms；原子写/损坏隔离/去重既有测试通过；真实 `state.json` 的 `updatedAt` 保持 2026-11-21，未被本阶段改写。
- 大图谱、`.bak` 手工回滚 NOT TESTED。

### 3.7 模型与上下文
- 主链/降级真实；冷却探测 F6 等单测 PASS。
- 上下文预算与滚动摘要既有测试通过；本阶段未压测超长会话。
- 429/欠费/冷却恢复 NOT TESTED。

### 3.8 浏览器与 Windows
- Edge 全绿；Chrome NOT TESTED。
- 中文用户名路径 PASS；含空格路径 PASS；非系统盘/权限受限目录 NOT TESTED。
- 扩展重载、重复注入、小视口 PASS。

### 3.9 性能
- 见 `STAGE45_PERFORMANCE_REPORT.md`；未测项已标 NOT TESTED，未估算冒充实测。

### 3.10 安全与隐私
- Key 仅 DPAPI、前端只读 `apiKeyConfigured`；扩展包无 `.env/.data`。
- 本地 Token + 仅 `127.0.0.1`；SSRF 防护；工具白名单无 shell。
- Prompt Injection 5/5（不可信数据、伪工具拒绝、私网拦截）。
- PARTIAL：CORS 未限扩展 ID；Windows token ACL；真实公网注入页 NOT TESTED。

### 3.11 演示
- Mock 6/6 ×3；真实各环节有证据，但完整单镜未录（NOT TESTED）。

## 4. 失败与修复记录

| 问题 | 级别 | 根因 | 处理 |
| --- | --- | --- | --- |
| `LKS_DATA_DIR` 不覆盖 KB/研究/学习/Agent 数据 | P1 | `server.js` 硬编码 `process.cwd()` | 改为 `resolveDataDir()`，新增 `test-data-dir` 1/1 |
| `stage45-demo` 首版 4 项失败 | 测试缺陷 | 用了不存在的 `#lks-send`、`api.page`、只读 Agent tab 当输入 | 按真实 DOM（`#lks-view-chat .lks-send`、`api.goto`、`#lks-ws-agent-list`）修正，6/6 |
| `perf45` 报 `api.page` undefined | 测试缺陷 | 误用 Playwright 风格 API | 重写为 `api.goto/cdp`，成功产出 `tests/stage45-perf.json` |
| 研究汇总脚本崩溃 | 测试缺陷 | `sourceAnalyses` 是对象被当数组 | 改为只读汇总脚本，不影响产品 |

产品侧本阶段未发现新的 P0。

## 5. 遗留风险

1. 研究来源少、全文率低（P1）。
2. Chrome 未测；真实浏览器 + 真实 Key 首启未录（P1）。
3. 安装包 `AppVersion` 默认 0.39.0，正式包须显式传版本并复测升级（P1）。
4. CORS 任意扩展来源、Windows token ACL（P1 安全收口）。
5. GLM 超时导致降级变慢；并发 1 时排队明显（P2）。
6. 429/额度、长稳、大图谱、权限受限目录未测（P2/NOT TESTED）。

## 6. 数据保护声明

- 未删除/清空任何历史研究、报告、知识库、记忆、聊天记录；
- 未修改历史研究结论或把失败改成功；
- 破坏性验证全部使用 `LKS_DATA_DIR` 隔离实例；
- 未重建/覆盖 0.40 安装包与扩展包；
- 未执行任何 Git 写操作。
