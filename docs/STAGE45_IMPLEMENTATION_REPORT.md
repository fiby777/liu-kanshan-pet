# 阶段四十五：实施报告

日期：2026-12-01
版本：0.40.0（未升版本，未重建正式包）
结论：本阶段以验收为主，代码改动集中在 1 个 P1 修复、2 个回归测试、3 个验收脚本与 2 个浏览器测试。

## 1. 修复

### P1：`LKS_DATA_DIR` 未覆盖业务数据

- 文件：`agent-core/server.js`
- 变更：KB、学习、研究正文、研究任务、Agent 任务的数据目录由 `process.cwd()/.data` 改为 `path.resolve(resolveDataDir(), ...)`；知乎缓存文件名改到同一目录；`/security/status.dataDir` 返回真实目录。
- 原因：隔离实例仍读写真实 `.data`，多用户/测试隔离失效，存在误伤真实数据风险。
- 验证：`test-data-dir.js` 1/1；3 实例隔离脚本全绿；真实 `.data` 零改动。

## 2. 新增测试

| 文件 | 内容 | 结果 |
| --- | --- | --- |
| `agent-core/test/test-data-dir.js` | 隔离数据目录读写、真实目录不变 | 1/1 PASS |
| `agent-core/test/test-prompt-injection.js` | 不可信数据声明、工具白名单、伪工具拒绝、SSRF、参数越权 | 5/5 PASS |
| `tests/browser/stage45-demo.js` | 演示流程 6 步 | 6/6 ×3 |
| `tests/browser/perf45.js` | 桌宠/面板/工作台/内存/DOM | PASS |

`agent-core/package.json` 的 `scripts.test` 已加入上述两个后端测试。

## 3. 验收脚本（不进入产品运行时）

| 文件 | 用途 |
| --- | --- |
| `agent-core/scripts/stage45-isolation-check.mjs` | 3 实例数据隔离 |
| `agent-core/scripts/stage45-research-acceptance.mjs` | 真实研究创建与轮询（首版有 bug，仅作记录，不用于结论） |
| `agent-core/scripts/stage45-research-summary.mjs` | 已生成任务的只读汇总 |
| `tests/stage45-chat-real.mjs` | 真实聊天 7 用例 |

## 4. 文档

新增 17 份 `docs/STAGE45_*.md`：预审计、测试计划、首启、聊天、研究、证据质量、DAG、知识数据、模型可靠性、浏览器兼容、性能、安全、演示排练、打包准备、测试报告、实施报告、阶段四十六准备度。

## 5. 未改动

- 未换模型、未改路由、未改 Provider；
- 未重建安装包/扩展包，未覆盖 0.40；
- 未执行任何 Git 写操作；
- 未删除/重建历史研究、KB、记忆数据。

## 6. 剩余工作（阶段四十六）

真实浏览器 + 真实 Key 首启、Chrome 环境、来源数量提升、演示单镜录制、安装包版本与重打包。
