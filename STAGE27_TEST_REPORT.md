# 阶段二十七：测试报告

测试时间：2026-11-17  
版本：0.27.0

## 1. 后端

| 项目 | 结果 |
| --- | --- |
| `cd agent-core && npm test` | **399/399 PASS**（29 个测试文件） |
| `/learn` 调度与 `model_info` | PASS（`test-stage26.js` 8/8） |
| 学习引擎结构化/降级 | PASS（`test-learning-engine.js` 8/8） |
| Stats 并发写盘 | PASS（修复 `.tmp` 竞争；14/14） |

说明：后端测试不依赖真实 API Key 或外部网络；模型调用使用注入的 Mock。

## 2. 浏览器自动化

| 测试 | 结果 |
| --- | --- |
| `functional.js` | 28/28 PASS |
| `stage9` | 16/16 PASS |
| `stage10` | 9/9 PASS |
| `stage11` | 10/10 PASS |
| `stage12` | 8/8 PASS |
| `stage13` | 6/6 PASS |
| `stage13-semantic` | 6/6 PASS |
| `stage14` | 9/9 PASS |
| `stage15` | 7/7 PASS（学习入口六→八模式断言已更新） |
| `stage16` | 11/11 PASS |
| `stage17` | 10/10 PASS |
| `stage17-chat` | 8/8 PASS |
| `stage19` | 8/8 PASS |
| `stage20` | 7/7 PASS（学习八模式断言已更新） |
| `stage21` | 6/6 PASS |
| `stage23` | 8/8 PASS |
| `stage24` | 4/4 PASS |
| `stage25` | 5/5 PASS |
| `stage26` | 7/7 PASS |
| `stage27` | 8/8 PASS |
| `edge-cases` | 7/7 PASS |
| `stage18` 发布包验收 | **6/6 PASS**（0.27.0、23 个 content scripts、无密钥/依赖/测试目录、聊天/任务/页面读取/拖动） |
| `package-smoke` | **PASS**（`dist/extension` 注入、卡片、无控制台异常） |

`stage27` 覆盖：

1. 对比讲解表格渲染。
2. 错题添加后即时显示。
3. 刷新后错题仍在。
4. 错题标记掌握。
5. 目标/到期错题持久化。
6. 学习进度启动现有番茄钟。
7. 学习记录写入本地。
8. 新增记忆与长期记忆字段不破坏学习功能。

截图：`tests/browser/shots/27-learning-mistakes.png`。

## 3. 真实模型测试

- **真实 GLM 基础讲解 PASS**：`/learn` action=explain、mode=basic、数学，200，耗时 23.1s，`provider=glm`，`model_info.mode=default`、`selected_model_id=glm`，结构含标题。
- **真实 GLM 对比讲解 PASS**：mode=compare，200，耗时 34.8s，返回 3 列 4 行 comparison 表格，`provider=glm`。
- 真实分步解题、引导式辅导、答案检查、练习题生成：未单独执行，标记 **NOT TESTED**。
- 真实模型 429/超时/断网：未执行；此前一次 compare 请求在 45s 截止时曾返回 500，已修复为 `LEARNING_TIMEOUT` 分支，但修复后的超时路径未真实复现。
- 未配置 DeepSeek/通义/OpenAI 等第三方 Key；相关能力 **NOT TESTED**。

## 4. 失败与修复

| 问题 | 修复 |
| --- | --- |
| `stage15` 断言学习模式为 6，新增错题/复习后为 8 | 更新断言与标题，不删除测试 |
| `stage20` 同样断言 6 | 更新为 8 |
| `test-stats` 并发 flush 共用 `.tmp` 偶发 ENOENT | `stats.js` 将 `flush` 串行化；`test-stats` 14/14 |
| 学习数据 API 在页面主世界不可见 | 测试改为通过 storage 注入 + UI 验证，不依赖内部全局 |
| 错题截图只显示表单 | 截图前滚动到错题列表 |

## 5. 未测试/限制

- **NOT TESTED**：真实分步解题/辅导/批改、Service Worker 重启后学习数据、真实网络中断、真实模型 429/超时。
- **PARTIAL**：掌握度为规则统计；无独立知识点树；目标创建使用 `prompt`；无图片/OCR。
- **PARTIAL**：`/learn` 未接入阶段二十四上下文摘要和阶段二十六统一上下文预算。
- 未进行 Chrome 实机测试（Edge headless 自动化通过）；未进行长时间性能测试。

## 6. 结论

核心学习讲解、错题、复习、目标、记录、本地持久化和现有功能回归通过；上述 NOT TESTED/PARTIAL 项不应被报告为已完成真实模型能力。

## 7. 发布验收

- 版本：0.27.0。
- `stage18`：6/6 PASS（版本、23 个 content scripts、无密钥/依赖/测试目录、聊天、任务、页面读取、拖动）。
- `package-smoke`：PASS（`dist/extension` 注入、卡片、无控制台异常）。
- 发布 ZIP 大小与 SHA 以 `release/SHA256.txt` 为准。
