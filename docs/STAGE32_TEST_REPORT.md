# 阶段三十二测试报告

## 结果

- 后端全量：**431/431 PASS**（含 `test-zhihu-service` 5/5、`test-zhihu-server` 4/4、`test-agent-tools` 6/6）。
- 浏览器 `stage32`：**4/4 PASS**（入口、搜索类型/来源/原文、热榜交给聊天、未授权明确错误），截图 `tests/browser/shots/32-zhihu-search.png`。
- 知乎回归：`zhihu-fallback` 2/2、`stage9` 16/16（问题/回答/专栏/想法/视频/选区/A-B 新版容器）。
- 真实 CLI（本机）：
  - 搜索 `AI Agent` 返回 3 条，contentType=answer。
  - 热榜返回 3 条，rank 从 1 开始。
  - `question answers` 返回 2 条摘要及 ContentToken，明确 `summaryOnly`，没有伪造全文。
- 缓存：页面正文 `POST /zhihu/cache` 后可 `GET /zhihu/content`；类型不一致拒绝（`ZHIHU_TARGET_ID_MISMATCH`）。

## 未测试/限制

- 真实登录环境中的 A/B 页面本轮未重新打开验收（上一里程碑用户已确认；本轮只跑同构回归）。
- 官方搜索/热榜真实结果依赖本机 CLI 登录与额度；Mock 覆盖空/错误/超时分支。
- 无官方全文接口；全文只能来自用户主动打开的页面或选区。
- 动态加载页面、全文质量、Chrome/Edge 差异未做系统评估。

## 发布验收

- 0.32.0 release：`stage18` 6/6 PASS；`package-smoke` PASS（本地规则摘要）。
- ZIP 大小与 SHA 以 `release/SHA256.txt` 为准。
