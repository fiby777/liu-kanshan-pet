# 阶段三十三测试报告

## 后端

- 全量：**431/431 PASS**（36 个既有文件）。
- `test-knowledge-engine.js`：**6/6 PASS**（单篇、长文 partial、多回答比较、证据、报告、非 JSON 失败）。
- `test-knowledge-server.js`：**4/4 PASS**（analyze/compare/report/evidence、空/超长）。
- `test-agent-tools.js`：**6/6 PASS**（13 个工具白名单、别名、参数、超时、认证错误）。

实际知识模块合计：**10/10 PASS**。

## 浏览器

- `stage33.js`：**4/4 PASS**（入口、单篇观点/证据/来源、多观点比较/共识/争议、报告只存本地）。
- 截图：`tests/browser/shots/33-knowledge-single.png`、`33-knowledge-compare.png`。
- 使用 Mock Agent Core；不调用真实模型。

## 真实模型

- 真实 GLM 单篇知识分析：**PASS**（200，provider=glm）；摘要/观点/概念/证据结构可用；观点 `sourceContentId` 已补为 `source_1`。
- 真实 GLM 多回答分析：NOT TESTED。
- 真实知乎页面正文进入知识分析的端到端：仅真实短文本直接调用，未重开登录页。
- 长文 20000+ 真实内容质量：NOT TESTED。
- 全部旧浏览器测试文件未在本阶段统一重跑。

## 已知限制

- 多回答比较只能使用已缓存页面内容；没有官方全文接口。
- 比较结果依赖模型结构化输出；解析失败会报错，不保存假报告。
- 报告只保存分析结果和来源元数据，不保存完整原文。
- Agent 工具只读，不执行搜索规划或写操作。
