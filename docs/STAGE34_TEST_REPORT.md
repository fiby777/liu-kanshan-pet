# 阶段三十四测试报告

## 结果
- 后端全量：**459/459 PASS**（449 主测试 + knowledge engine 6 + knowledge server 4）。
- 研究专项：
  - `test-research-task.js` 4/4
  - `test-research-decompose.js` 4/4
  - `test-research-plan.js` 4/4
  - `test-research-executor.js` 4/4
  - `test-research-server.js` 2/2
- 浏览器专项 `stage34.js` 2/2 PASS：创建→拆解→计划→执行→报告/质量/来源；服务错误明确提示，不伪装成功。
- 既有回归：stage9 16/16、stage11 10/10、stage15 7/7、stage20 7/7、stage21 6/6、stage23 8/8、stage26 7/7、stage27 8/8、stage28 7/7、stage30 7/7、stage32 4/4、stage33 4/4、edge 7/7。
- `stage18` **6/6 PASS**（最终 0.34 构建）；`package-smoke` PASS。

## 真实/模拟边界
- 研究执行器、HTTP 状态机、浏览器 UI 使用 Mock 工具/模型验证。
- 真实知乎 CLI 的搜索、热榜、问题摘要已在阶段三十二验证；本阶段真实研究链路未执行完整真实搜索+分析+报告。
- 真实 GLM 单篇知识分析已在阶段三十三验证；多轮研究综合未测。
- 未测试：真实登录页全文、真实长文质量、真实模型限流/超时中断后的恢复、Chrome、跨 Windows 用户。

## 已知限制
- 研究计划使用规则生成，质量和覆盖面有限。
- 补充轮最多一轮、失败分析最多 2 个，不保证发现所有信息缺口。
- 报告只基于已获取来源；部分来源只有官方摘要，结论可能不完整。
- 报告/任务不进入长期记忆；前端只保留最近任务列表。

## 0.34 补充修复验证（摘要回退）

- 真实任务 `research_8df...` 失败根因：搜索来源只有官方摘要，分析/报告工具只接受已缓存全文，导致 `TOOL_CONTENT_NOT_CACHED`；补充轮异常留下 pending。
- 修复后，来源可标记 `full` / `summary` / `unavailable`；执行器在全文不可用时使用摘要 sources 分析，报告与质量明确标记 `summaryOnly` / `partial`；重试失败恢复 `failed`，结束前不再留 pending。
- 修复后真实克隆任务 `research_fixverify2...`：20 步全部进入完成态（0 failed、0 pending），32 条摘要来源、5 份分析、报告生成，`completion=partial`，`evaluation.summaryOnly=true`。
- 后端全量 451 + 6 knowledge + 4 server = **461 PASS**；知识 JSON 解析失败降级为纯文本并标记 partial，不伪造结构化观点。
- 限制：摘要分析质量低于全文；真实多轮长任务耗时较长，可能遇到模型暂时不可用并进入补充轮。
