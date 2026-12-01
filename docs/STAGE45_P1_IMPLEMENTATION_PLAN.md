# 阶段四十五 P1 实施计划（最小改动）

- 依据：`docs/STAGE45_P1_AUDIT_REPORT.md`
- 约束：不重写已通过模块；不改模型链；不引新搜索服务/新依赖；不动历史数据；不构建新安装包；不执行 Git 写操作

## 0. 研究来源与全文（最高优先级）

| 步骤 | 文件 | 改动 | 验证 |
| --- | --- | --- | --- |
| A1 | `agent-core/web/search.js` | Bing 直连 `cn.bing.com`；`normalizeSearchQuery()` 去引号/中文标点、最多 3 词、保持词序 | `test-stage45p1-sources.js` |
| A2 | 同上 | `looksLikeDictionary()` 识别“首字词典页”；`bingRetryQueries()` 用更短查询重试一次；失败保留原结果 | 同上 + 真实网络探测 |
| A3 | `agent-core/research/executor.js` | Web 已尝试且无 Web 来源时不再预留 Web 槽位，知乎可用满 `sourceLimit` | `test-adaptive-source-routing`、真实任务 |
| A4 | `agent-core/research/report-sections.js` | 独立来源 < 4（默认）记 `source_insufficient`（medium） | `test-stage45p1-sources`、`test-report-integrity` |
| A5 | `agent-core/exploration/quality.js` | 无全文来源时 warnings 明确写“全文/部分/仅摘要”分档 | `test-quality-v2` |
| A6 | 真实任务 | 三类主题各 1 个，记录来源数/正文状态/引用匹配/耗时 | 新真实数据写入 `tests/stage45p1-research-acceptance.json` |

不做的：不伪造全文、不把摘要当全文、不为凑数量引入无关页面、不无限重试（每查询最多 1 次字典重试 + 既有自适应预算）。

## 1. 真实浏览器首启（真实 Key）

- 复用 `js/first-run.js` 与 `agent-core/scripts/stage44-first-run-check.mjs` 的真实后端链路；
- 浏览器侧用真实 Agent Core（无 Mock）+ 真实 GLM Key 走：引导 → 连接测试 → 保存 → 聊天 → 刷新 → 重开；
- Key 不写入报告/截图；结束时清除测试 Key，恢复原状态（原状态记录在报告中）。

## 2. Service Worker 重启

- 用 `chrome://serviceworker-internals` 等价手段：CDP `ServiceWorker.stopWorker` 或扩展页 `chrome.runtime.reload()` 后重新打开；
- 验证：配置仍有效、聊天记录保留、不重复请求、不回到首启向导。

## 3. Chrome 兼容

- 先探测环境是否可安装；可装则装稳定版并加载 0.40.0 扩展开发版，跑首启/聊天/研究/刷新/知乎提取/工作台；
- 不可装则 BLOCKED，记录后续在独立 Windows 机器的验证步骤；不改系统安全策略。

## 4. 安全收口

| 项 | 文件 | 改动 |
| --- | --- | --- |
| CORS | `agent-core/server.js`、`agent-core/security/local-auth.js` | 显式白名单：合法扩展 Origin（Chrome/Edge）+ 本地开发最小来源；未授权 Origin 拒绝；OPTIONS 正确；禁止 `*` |
| Token ACL | `agent-core/security/local-auth.js`（或 token 写入处） | 创建即设 ACL：当前用户读写、SYSTEM 完全控制、Administrators 完全控制；失败抛错不降级；不打印 Token |
| 回归 | 测试 | `test-prompt-injection`、CORS 用例、ACL 用例、`/chat`、KB 读写 |

## 5. 真实 12 步演示

- 沿用既有演示脚本（`tests/browser/stage45-demo.js` 的 12 步结构），改为真实 Agent Core 单镜执行；
- 记录每步真实状态、来源数、耗时；失败不剪辑、不修改日志；
- 输出 `docs/STAGE45_P1_REAL_DEMO_REPORT.md`。

## 6. 打包复验

- 只读检查 `packaging/installer.iss`（`AppVersion` 默认 0.39.0）、构建脚本参数、输出目录、数据保留；
- 给出正式构建命令与安装/升级/卸载测试方案；不构建新包、不改 0.40 产物。

## 7. 回归与数据完整性

- 后端全量（`npm test`）、浏览器 stage35/37/38/44/45、functional/edge；
- 测试前记录数据摘要（任务数、KB 条数与 mtime、`.env` 修改时间）与哈希；测试后对比；
- 所有新增测试真实执行，不修改断言迁就实现。

## 8. 文档

1. `STAGE45_P1_AUDIT_REPORT.md`（已完成）
2. `STAGE45_P1_IMPLEMENTATION_PLAN.md`（本文件）
3. `STAGE45_P1_RESEARCH_QUALITY_REPORT.md`
4. `STAGE45_P1_BROWSER_ACCEPTANCE_REPORT.md`
5. `STAGE45_P1_SECURITY_REPORT.md`
6. `STAGE45_P1_REAL_DEMO_REPORT.md`
7. `STAGE45_P1_DATA_INTEGRITY_REPORT.md`
8. `STAGE45_P1_PACKAGING_RECHECK.md`
9. `STAGE45_P1_FINAL_ACCEPTANCE_REPORT.md`
10. `STAGE45_STAGE46_FINAL_READINESS.md`
