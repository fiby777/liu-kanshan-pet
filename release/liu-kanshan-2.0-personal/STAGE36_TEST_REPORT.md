# 阶段三十六测试报告

版本：0.36.2
测试日期：2026-11-20
测试环境：Windows、Node.js、Edge headless、Mock Agent Core；真实模型/真实 HTTP 单独标注。

## 1. 结果汇总

| 类别 | 结果 | 说明 |
| --- | --- | --- |
| 后端学习专项 | PASS 6/6 | `test-learning-service.js` |
| 后端学习 HTTP | PASS 4/4 | `test-learning-server.js` |
| Agent 工具 | PASS 8/8 | 28 工具、真实 service 调用、写权限 |
| Agent 运行时 | PASS 12/12 | 学习意图、真实写入兜底、失败不伪装成功 |
| 后端全量 | PASS 491/491 | 462 主 + 7 knowledge + 4 server + 8 KB + 10 learning |
| 学习中心 UI | PASS 3/3 | 计划草稿/确认、复习、专注记录 |
| 主 UI 专项 | PASS 8/8 | 四入口、探索、学习、更多、小屏 |
| 真实学习 HTTP | PASS | 任务/计划/复习/专注记录落盘 |
| 真实 Agent 创建任务 | PASS | `learning_tasks` 真实创建，tool success，数据可见 |
| 真实 Agent 制定计划 | PASS | draft 计划 4 任务、正式任务 0，确认前不落正式任务 |
| 浏览器全量回归 | 见第 3 节 | 包含旧功能回归 |
| 真实加密备份含学习数据 | NOT TESTED | 需单独恢复演练 |

## 2. 学习闭环专项

### 2.1 后端服务

覆盖：
- 任务创建幂等（`clientRequestId`）、标题+日期去重。
- 完成任务生成记录、专注分钟、计划自动完成。
- 计划草稿移除/确认、确认幂等；确认后才生成正式任务。
- 专注 start/pause/resume/stop 命令、ack、complete。
- 复习 1/7/14 天下一次、同资产 pending 去重。
- 状态持久化重载；KB 只存 id 关联，不复制正文。

### 2.2 HTTP

覆盖 `/learning/snapshot/tasks/plans/records/reviews/focus/commands` 正常与 404 结构；命令 ack；计划确认；错误码不伪装成功。

### 2.3 前端学习中心

- 计划：草稿任务移除、确认后生成 2 个真实任务；计划显示 active。
- 复习：完成到期项后“待复习”归零，显示“下次复习 11月27日”，不把未来项计入待复习。
- 专注：选择本地未绑定任务会先创建后端任务；结束后保存 1 分钟记录；今日专注真实分钟更新。
- 空记录 section 不再显示；旧学习助手空提示不出现。

### 2.4 真实 Agent

- 创建任务：`learning_tasks list` + `create` 两步成功，任务真实存在。
- 制定计划：`learning_plans create` 成功，`draftPlan={name:"AI Agent 学习计划",tasks:4}`，`formalTasks=0`；满足“确认前不批量建任务”。
- 学习写失败：任务 `failed`，不调用最终模型伪装成功。

## 3. 回归测试

旧功能浏览器用例（实际存在）：
- functional 28/28、stage9 16/16、stage10 9/9、stage11 10/10、stage12 8/8、stage13 6/6、stage13-semantic 6/6、stage14 9/9、stage15 7/7、stage16 11/11、stage17 10/10、stage17-chat 8/8、stage19 8/8、stage20 7/7、stage21 6/6、stage23 8/8、stage24 4/4、stage25 5/5、stage26 7/7、stage27 8/8、stage28 7/7、stage29 3/3、stage30 7/7、stage32 4/4、stage33 4/4、stage34 3/3、stage35 5/5、stage36 8/8、stage36-learning 3/3、edge-cases 7/7。
- **注意**：全量脚本曾误列不存在的 `stage31.js`/`edge.js`，导致脚本 exit=1；实际存在的测试均 PASS。阶段三十一无独立浏览器文件，由后端 Persona 测试覆盖。
- stage12 本地任务统计曾因学习中心 `/learning/snapshot` 被计入“所有请求”而误报；已改为排除 `/learning` 本地请求，8/8 PASS。

## 4. 发布验收

- `build-release.js` 生成 0.36.2 发布包；`stage18` 6/6、package-smoke PASS；ZIP 大小与 SHA-256 以 `release/SHA256.txt` 为准。
- 发布包内容/哈希见 `release/SHA256.txt`；保留真实样例任务 `research_677944fb84a64c4b9192585b` 供 UI 查看。

## 5. 未测试/限制

- 真实模型对复杂学习计划质量的评估（只验证草稿落库与数量）。
- AI 自动知识纸条（`learning_note` 目前读取真实素材，未自动生成摘要）。
- 真实加密备份包含学习数据的恢复。
- 学习中心在超大计划/大量记录下的性能。
- 真实手机触摸、Chrome 全版本兼容。
- 知乎固定 A/B 页面在真实登录环境下的提取（历史阶段受外部限制）。
