# 阶段四十六：定位与创新点

每个创新点都给出**实现位置**与**可验证证据**，避免“宣称式创新”。

## 1. 桌面角色作为交互入口（非页面挂件）

- 实现：`js/content.js`（宿主 `#liu-kanshan-pet`）、`js/animation-controller.js`、`js/emotion-controller.js`、`js/idle-actions.js`、`js/drag.js`
- 说明：角色可自由拖动、十类情绪与九种姿态联动、待机动作按场景与冷却触发、主动提醒只在页面内呈现（不打扰系统通知）。
- 证据：`stage14` 9/9、`stage19` 8/8、`stage17` 10/10（拖动）、`functional` 28/28。

## 2. 可追溯的研究结论（证据链而不是“摘要拼接”）

- 实现：`agent-core/research/executor.js`、`agent-core/research/evidence-verify.js`、`agent-core/research/report-references.js`、`agent-core/exploration/{evidence,quality,viewpoints,relations}.js`
- 说明：每条引用必须与来源正文逐字匹配才 `verified`；摘要型来源（知乎直答摘要、仅摘要页）明确标记不可逐字引用；观点与证据双向绑定，关系带来源与置信度；质量分拆成完整度/证据可靠度/主题覆盖。
- 证据：`test-evidence-verify` 17/17、`test-citation-verification` 12/12、真实任务引用 `verified` 与 `unsupported_content_type` 分类（见阶段四十五 P1 报告）。

## 3. 自适应跨源探索（知乎 + Web 按缺口路由）

- 实现：`agent-core/exploration/sources.js`（`sourcePreferenceForGap`、`planSourceRound`）、`agent-core/web/search.js`（Bing 主 + DDG 备 + 查询整形 + 字典页识别重试）
- 说明：按知识缺口偏好选择来源；Web 搜索在本网络不可用时自动回退并记录失败，不伪装成功；每轮记录停止原因（无新查询/无新增来源/预算用尽）。
- 证据：`test-adaptive-source-routing` 19/19、`test-stage45p1-sources` 6/6、真实任务 `sourceStats`（8 次检索里 1 次 Web、失败 0）。

## 4. Agent 任务生命周期可靠性（DAG + 中断恢复）

- 实现：`agent-core/agent/runtime.js`、`agent-core/agent/dag.js`、`agent-core/agent/task-store.js`、`agent-core/agent/verifier.js`
- 说明：步骤依赖、就绪/阻塞、循环检测、暂停/继续/取消/重试；进程重启后运行中任务标 `interrupted` 不重放、不重复写入；写工具后做读回校验。
- 证据：`test-agent-dag` 9/9、`test-agent-lifecycle` 4/4、`test-half-open-lifecycle` 10/10、真实刷新与服务重启实验（阶段四十五）。

## 5. 首启即用与可选服务分层

- 实现：`js/first-run.js`、`js/model-center.js`、`agent-core/zhihu/assistant.js`、`agent-core/security/local-auth.js`
- 说明：首次只要求配置 GLM-4-Flash；知乎直答是模型中心里的可选服务（可配置/测试/停用，未配置不影响聊天）；扩展与本地核心用 TOFU 信任 + 本机 Token + DPAPI 凭证。
- 证据：`stage45p1-real-firstrun` 5/5（含 Service Worker 重启）、`test-zhihu-assistant` 7/7、`test-cors-extension-trust` 7/7、`test-token-acl` 2 通过 1 跳过。

## 6. 本地优先的数据可信与可迁移

- 实现：`agent-core/security/credential-store.js`（DPAPI）、`agent-core/data-migration.js`、`scripts/build-source-package.js`、`agent-core/test/test-data-dir.js`
- 说明：Key 不落明文、业务数据统一在 `LKS_DATA_DIR`/`%LOCALAPPDATA%\LiuKanshan`、安装包与源码包都不含 `.env`/`.data`、卸载保留用户数据。
- 证据：源码包 forbidden 扫描 0 命中；安装包 919 文件与 staging 逐文件 SHA 一致；升级后 6/6 数据标记文件完好。
