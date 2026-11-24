# 阶段三十三：知识理解与多观点分析架构

## 总体

阶段三十二提供只读知乎内容（`ZhihuContent`、`/zhihu/*`、9 个 Agent 工具），阶段三十三只消费这些内容，不直接依赖 DOM 选择器。

```
ZhihuContent / 页面缓存
        ↓
Knowledge Engine (agent-core/knowledge)
  ├─ schema.js      规范化与去重
  ├─ prompts.js     固定分析规则/JSON schema
  └─ engine.js      analyze / compare / report / evidence
        ↓
POST /knowledge/*  +  4 个 Agent 只读工具
        ↓
js/knowledge.js 覆盖层（单篇 / 多观点）
```

## 数据

- `version=1`，`kind=single|compare`。
- 来源 `sourceContentId/sourceUrl/title/author/sourceMethod/paragraphIndex/excerpt/located`。
- 观点含 `content/author/type/arguments/evidence/limitations/confidence`；缺失值使用 `not_provided`，不补造。
- 证据状态：`source_present/source_missing/author_experience/logical_argument/unverified_claim/insufficient_context`。
- AI 综合使用 `integrated_analysis`，明确与作者原观点分离。
- 报告保存到浏览器 `chrome.storage.local` 的 `knowledgeReports`（≤50），默认不保存全文。

## 边界

- 单篇内容 ≤20000 字符；超出只分析前段并 `partial=true`。
- 多回答最多 5 个，仅能使用页面已缓存内容；未缓存返回 `ZHIHU_CONTENT_REQUIRES_PAGE`。
- 所有模型调用经 `modelManager` / `selectModel`；不新增模型、不直连。
- 外部正文均为不可信数据；人格/系统规则不被覆盖。
- 本阶段不做自主搜索、自动补资料或多轮研究。
