# 阶段四十六：功能与证据矩阵

状态口径：PASS（真实环境验证）/ PARTIAL（部分路径或自动化验证）/ NOT TESTED / BLOCKED。
“证据”列只引用仓库内可复核的文件与用例，不引用记忆或口头结论。

| # | 功能 | 用户可见行为 | 实现位置 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| 1 | 桌面角色与拖动 | 可拖动、位置记忆、越界回弹 | `js/drag.js`、`js/content.js` | `stage17` 10/10、`stage19` 8/8 | PASS |
| 2 | 情绪与姿态 | 十类情绪、九种姿态、动画结束回到真实基础态 | `agent-core/emotion-engine.js`、`js/animation-controller.js` | `stage14` 9/9、`functional` 28/28 | PASS |
| 3 | 聊天（含 Markdown） | 多轮对话、代码块/列表渲染、来源标签 | `js/content.js`、`js/chat-format.js` | `stage17-chat` 8/8、真实 GLM 多轮 7/7 | PASS |
| 4 | 今日任务 | 增删改、勾选、双击编辑、持久化 | `js/content.js`、`js/pet-storage.js` | `functional` 28/28 | PASS |
| 5 | 番茄钟 | 专注/休息、与任务联动 | `js/content.js` | `functional`、`stage16` 11/11 | PASS |
| 6 | 知识纸条 | 随手记、保存、删除 | `js/content.js` | `functional` | PASS |
| 7 | 学习助手 | 讲解/练习/评估/计划/错题本 | `agent-core/learning/*`、`js/learning.js` | `stage15` 6/6、`stage36-learning` 5/5 | PASS |
| 8 | 长期记忆 | 记忆候选、用户确认、注入对话 | `js/memory.js`、`agent-core/memory*.js` | `stage13` 6/6、`stage13-semantic` 6/6 | PASS |
| 9 | 页面辅助（知乎） | 问答/答案/专栏/想法/视频/选区提取 → 摘要/阅读 | `js/zhihu-content.js`、`js/reading.js` | `stage9` 16/16、`stage11` 10/10 | PASS |
| 10 | 通用网页阅读 | 任意页面注入阅读与提问 | `js/web-content.js`、`/reading` | `stage28` 相关用例 | PASS |
| 11 | Agent 模式 | 规划 → 工具调用 → 结果，DAG 依赖、暂停/取消/重试 | `agent-core/agent/*`、`js/knowledge-workspace.js` | `stage38` 3/3、`test-agent-dag` 9/9 | PASS |
| 12 | 知识探索工作台 | 研究创建、时间线、报告、多观点、证据链 | `js/knowledge-workspace.js`、`agent-core/research/*` | `stage37` 8/8、`stage37-real` 1/1 | PASS |
| 13 | 研究引用校验 | 逐字命中才 verified，摘要型来源不可引用 | `agent-core/research/evidence-verify.js` | `test-evidence-verify` 17/17、真实任务引用分类 | PASS |
| 14 | 知识库 | 资产/专题/标签/关系/图谱/检索/沉淀 | `agent-core/kb/*`、`js/knowledge-space.js` | `stage35` 8/8、`test-kb-evidence-graph` 28/28 | PASS |
| 15 | 模型中心 | 多模型配置、DPAPI、默认模型、测试连接 | `agent-core/model-center.js`、`js/model-center.js` | `test-model-center` 7/7、真实保存/测试 | PASS |
| 16 | 知乎直答（可选） | 模型中心配置/测试/停用，未配置不影响聊天 | `agent-core/zhihu/assistant.js`、`js/model-center.js` | `test-zhihu-assistant` 7/7、真实停用后 `provider=glm` | PASS |
| 17 | 首次启动引导 | 只要求 GLM Key，保存即真实连通测试 | `js/first-run.js`、`/models/glm-key` | `stage45p1-real-firstrun` 5/5、`stage44` 11/11 | PASS |
| 18 | 本地安全 | Token、TOFU 扩展信任、CORS 白名单、ACL | `agent-core/security/*`、`server.js` | `test-cors-extension-trust` 7/7、`test-token-acl`、真实 401/403/204 | PASS |
| 19 | 数据隔离与迁移 | `LKS_DATA_DIR` 统一承载；安装/卸载保留数据 | `agent-core/data-migration.js`、`server.js` | `test-data-dir` 1/1、升级 6/6 数据完好 | PASS |
| 20 | 安装包 | 静默安装、版本文件、内置 Node 运行 | `packaging/*`、`release/0.41.0` | 安装 919 文件 SHA 全等、`/version` 0.41.0 | PASS |
| 21 | 扩展包（MV3） | Edge 加载、桌宠注入、真实聊天 | `release/LiuKanshan-Extension-0.41.0.zip` | `stage46-installed-extension` 5/5 | PASS |
| 22 | Chrome 兼容 | Chrome 加载与全流程 | — | 本机未安装 Chrome | BLOCKED |
| 23 | 真实知乎正文 | 需要登录/风控的正文抓取 | `agent-core/zhihu/*` | 历史 40362 BLOCKED | PARTIAL |
| 24 | 视频录制 | 演示视频成品 | — | 按任务书不生成，仅指南与脚本 | NOT TESTED（由提交者录制） |
