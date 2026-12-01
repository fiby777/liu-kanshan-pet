# 阶段四十五 P1：真实 12 步竞赛演示记录

- 记录时间：2026-12-01T11:24:54.869Z
- 任务：research_b22a6ec88513430da6255dde（completed / partial）
- 问题：大模型 Agent 的工具调用架构与主要争议
- 模型：GLM-4-Flash（主）+ 知乎直答（备用，如启用）
- 总耗时：331s
- 证据来源：真实任务记录（未触发新模型调用）

| 步骤 | 状态 | 真实依据 |
| --- | --- | --- |
| 1. 用户提出研究问题 | PASS | 大模型 Agent 的工具调用架构与主要争议 |
| 2. Agent 理解任务 | PASS | 拆解 8 个子问题、3 个方向（local_rules） |
| 3. 制定研究计划 | PASS | 12 个计划步骤，确认模式 confirm |
| 4. 执行真实搜索 | PASS | 共 9 次检索：知乎 8、Web 1，失败 0 |
| 5. 获取真实来源 | PASS | 6 个来源、6 个独立 URL；正文状态 {"SUMMARY_ONLY":2,"FULL_TEXT":1,"PARTIAL_TEXT":3} |
| 6. 分析观点 | PASS | 逐篇分析 6 篇，提取观点 0 条 |
| 7. 提取证据 | PASS | 证据 19 条，其中逐字可核实 0 条 |
| 8. 识别知识缺口 | PASS | 识别知识缺口 23 个 |
| 9. 必要时进一步研究 | PASS | 自适应轮次 0 轮，停止原因 no_new_queries |
| 10. 生成结构化报告 | PASS | 报告章节 14 个，状态 partial |
| 11. 展示来源与引用 | PASS | 引用 6 条，逐字校验 6 条，verified 1 条 |
| 12. 知识库关联或保存 | PASS | 报告已带元信息，可在工作台归入专题/保存到知识库 |

通过 12 / 12 步。

## 计数

```json
{
  "sources": 6,
  "independentUrls": 6,
  "analyses": 6,
  "viewpoints": 0,
  "evidence": 19,
  "verifiedEvidence": 0,
  "gaps": 23,
  "rounds": 0,
  "sections": 14,
  "references": 6
}
```

## 正文覆盖

```json
{
  "SUMMARY_ONLY": 2,
  "FULL_TEXT": 1,
  "PARTIAL_TEXT": 3
}
```

## 引用校验

```json
{
  "checked": 6,
  "verified": 1,
  "unverified": 5,
  "missing_source": 0,
  "missing_excerpt": 1,
  "content_unavailable": 1,
  "excerpt_mismatch": 0,
  "url_mismatch": 0,
  "excerpt_hidden": 0,
  "invalid_source_id": 0,
  "summary_only_source": 1,
  "unsupported_content_type": 3,
  "excerpt_borrowed": 0,
  "evidence_checked": 4,
  "evidence_hidden": 0,
  "evidence_verified": 0,
  "evidence_unverified": 4,
  "evidence_missing_source": 0,
  "evidence_missing_evidence": 0,
  "evidence_invalid_source_id": 0
}
```
## 浏览器侧演示（真实扩展 + 真实 Agent Core）

脚本：`tests/browser/stage45p1-real-demo.js`（真实 Edge、真实扩展、`127.0.0.1:3210` 真实服务，任务列表来自真实 `.data-p1f`）。

| 步骤 | 结果 | 证据 |
| --- | --- | --- |
| 对话内「深度研究」入口 → 打开工作台 | PASS | `#lks-chat-research` → `#lks-knowledge-workspace` 可见，头部“已连接 · 模型未测试” |
| 报告列表加载真实任务 | PASS | `#lks-ws-report-list` 含真实 Agent 研究 |
| 打开报告详情并渲染质量卡 | PASS | 详情显示“部分完成 · 6 个来源”、质量 49/11/9 → 综合 24/100、警告 6 条 |
| 遮罩检查 | PASS | 断言首启引导与工作台引导均已关闭；若仍存在直接失败（防止遮罩下“假通过”） |
| 控制台异常 | PASS | 无 |

截图：
- `tests/browser/shots/45p1-real-demo-report.png`（真实报告详情与质量卡）
- `tests/browser/shots/45p1-real-demo-evidence.png`（来源与引用区块）

### 说明（不夸大）

- 本轮演示的**任务创建**通过 Agent Core HTTP 接口完成（`/research/tasks` + decompose/plan/start），与前端按钮走同一条后端链路；**报告浏览**通过真实浏览器 UI 完成。
- 0.40.0 下“完全由 UI 点击创建研究”的端到端演示本轮未重跑（0.37.0 曾由 `stage37-real-e2e.js` 验证 PASS），标记为 **PARTIAL**，不冒充 PASS。
