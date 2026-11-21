import test from "node:test";
import assert from "node:assert/strict";
import { createKnowledgeEngine } from "../knowledge/engine.js";

const single = {
  summary: { topic: "学习方法", main_point: "主动回忆比重复阅读有效", value: "可执行", conclusion: "应增加练习" },
  structure: { sections: [{ title: "问题", summary: "重复阅读低效", argument_sequence: ["经验", "结论"] }], argument_order: "问题→理由→结论", conclusion: "练习优先" },
  viewpoints: [{ content: "主动回忆更有效", explanation: "需要提取", viewpoint_type: "opinion", supporting_arguments: ["作者经验"], excerpt: "主动回忆", paragraph_index: 0, confidence: "medium" }],
  concepts: [{ term: "主动回忆", meaning: "先回忆再查答案", relation: "学习方法" }],
  questions: ["如何测量效果？"],
  classifications: [{ claim: "主动回忆更有效", type: "opinion", status: "author_experience", excerpt: "作者经验", note: "个人经验" }],
  sources: [{ excerpt: "主动回忆", paragraph_index: 0 }],
};
const multi = {
  summary: "两种方法各有适用条件",
  viewpoints: [
    { content: "方法 A 更好", explanation: "作者经验", author: "甲", source_content_id: "a1", viewpoint_type: "opinion", supporting_arguments: [], excerpt: "A 更好", paragraph_index: 0, confidence: "medium" },
    { content: "方法 B 有条件更优", explanation: "适用条件不同", author: "乙", source_content_id: "a2", viewpoint_type: "opinion", supporting_arguments: [], excerpt: "B 在长文更优", paragraph_index: 0, confidence: "low" },
  ],
  comparison: { dimensions: ["核心观点", "局限性"], rows: [
    { dimension: "核心观点", values: [{ source_content_id: "a1", value: "A 更好" }, { source_content_id: "a2", value: "B 有条件更优" }] },
    { dimension: "局限性", values: [{ source_content_id: "a1", value: "未提供" }, { source_content_id: "a2", value: "不适合短文" }] },
  ] },
  consensus: [{ statement: "都需要练习", type: "partial", sources: [{ source_content_id: "a1", excerpt: "练习" }], note: "部分共识" }],
  disagreements: [{ issue: "哪种方法更好", positionA: { claim: "A", sources: [] }, positionB: { claim: "B", sources: [] }, disagreementType: "condition", keyDifferences: ["适用条件"], unresolvedQuestions: ["任务类型影响？"] }],
  evidence: [{ claim: "A 更好", type: "experience", status: "author_experience", excerpt: "作者经验", sources: [] }],
  uncertainties: ["缺少独立研究"],
  integrated_analysis: "AI 综合：按任务选择。",
  further_questions: ["如何设计实验？"],
};
const evidence = {
  evidence: [
    { claim: "数据支持 A", type: "fact", status: "source_present", excerpt: "数据", sources: [] },
    { claim: "作者猜测 B", type: "speculation", status: "unverified_claim", excerpt: "可能", sources: [] },
  ],
  uncertainties: ["未独立核验"],
};

function fakeManager() {
  const calls = [];
  return {
    calls,
    async complete({ messages }) {
      calls.push(messages);
      const text = messages.map((item) => item.content).join("\n");
      let data = multi;
      if (text.includes("横向比较") || text.includes("比较以下")) data = multi;
      else if (text.includes("单篇") || text.includes("标题：")) data = single;
      if (text.includes("证据状态") || text.includes("陈述分类")) data = evidence;
      return { text: JSON.stringify(data), provider: "fake" };
    },
  };
}

function engine() {
  const manager = fakeManager();
  return {
    manager,
    engine: createKnowledgeEngine({
      modelManager: manager,
      modelCenter: { listModels: () => [{ id: "glm", label: "GLM", protocol: "glm-chat", enabled: true, status: "CONNECTED", capabilities: { textChat: true } }], getDefaultId: () => "glm" },
      routingStore: { get: () => ({ mode: "default", manualModelId: "", allowFallback: true }) },
      now: () => 1,
    }),
  };
}

test("单篇分析输出结构化观点、结构、概念与来源", async () => {
  const { engine: e } = engine();
  const result = await e.analyzeContent({ contentId: "c1", title: "学习方法", content: "主动回忆更有效。作者认为重复阅读低效。" });
  assert.equal(result.kind, "single");
  assert.equal(result.summary.topic, "学习方法");
  assert.equal(result.viewpoints.length, 1);
  assert.equal(result.structures?.length ?? result.structure.sections.length, 1);
  assert.equal(result.sources[0].sourceContentId, "c1");
});

test("长内容截断明确标记 partial 与警告", async () => {
  const { engine: e } = engine();
  const result = await e.analyzeContent({ contentId: "c2", title: "长文", content: "内容".repeat(12000) });
  assert.equal(result.partial, true);
  assert.ok(result.warnings.some((item) => item.includes("20000")));
});

test("多回答比较生成比较表、共识、争议和证据", async () => {
  const { engine: e } = engine();
  const result = await e.compareContents([
    { contentId: "a1", title: "A", author: "甲", content: "方法 A 更好。作者经验。" },
    { contentId: "a2", title: "B", author: "乙", content: "方法 B 在长文更优。适用条件不同。" },
  ], { question: "哪种方法更好" });
  assert.equal(result.kind, "compare");
  assert.equal(result.comparison.rows.length, 2);
  assert.equal(result.comparison.rows[1].values[0].status, "not_provided");
  assert.equal(result.consensus[0].type, "partial");
  assert.equal(result.disagreements[0].disagreementType, "condition");
  assert.equal(result.sources.length, 2);
});

test("证据分析区分已引用与未验证推测", async () => {
  const { engine: e } = engine();
  const result = await e.analyzeEvidence([{ contentId: "s1", content: "有数据显示 A；作者推测 B。" }]);
  assert.equal(result.evidence[0].status, "source_present");
  assert.equal(result.evidence[1].status, "unverified_claim");
  assert.ok(result.uncertainties.length);
});

test("报告生成保留 AI 综合分析并列出后续问题", async () => {
  const { engine: e } = engine();
  const result = await e.generateReport([{ contentId: "a1", content: "方法 A 更好。" }, { contentId: "a2", content: "方法 B 有条件更优。" }], { title: "方法比较" });
  assert.equal(result.kind, "report");
  assert.match(result.integrated_analysis, /AI 综合/);
  assert.ok(result.further_questions.length);
});

test("模型返回非 JSON 时降级为纯文本且不伪造结构化观点", async () => {
  const manager = { async complete() { return { text: "这不是 JSON，但保留了纯文本分析。", provider: "fake" }; } };
  const e = createKnowledgeEngine({
    modelManager: manager,
    modelCenter: { listModels: () => [{ id: "glm", enabled: true, status: "CONNECTED" }], getDefaultId: () => "glm" },
    routingStore: { get: () => ({ mode: "default" }) },
  });
  const result = await e.analyzeContent({ content: "有效正文内容至少十个字符。" });
  assert.equal(result.summary.main_point, "这不是 JSON，但保留了纯文本分析。");
  assert.equal(result.partial, true);
  assert.equal(result.viewpoints.length, 0);
  assert.match(result.warnings.join(" "), /非 JSON/);
});

test("正式研究报告包含 13 节结构、引用和来源状态", async () => {
  const manager = {
    async complete() {
      return { text: JSON.stringify({
        title: "AI Agent 研究报告",
        abstract: "摘要",
        background: "背景",
        method: "方法",
        source_overview: "2 条来源，1 全文 1 摘要",
        source_analyses: [{ source_id: "s1", title: "来源一", content_status: "FULL_TEXT", summary: "分析", key_points: ["要点"], evidence: ["证据"], limitations: [] }],
        key_findings: ["发现一"],
        comparison: [{ dimension: "观点", summary: "部分一致", source_ids: ["s1", "s2"] }],
        evidence: [{ evidence_id: "ev1", claim: "证据一", supporting_source_ids: ["s1"], opposing_source_ids: ["s2"], excerpt: "正文", type: "fact", verification_status: "unverified" }],
        discussion: "讨论",
        conclusion: "结论",
        limitations: ["样本有限"],
        future_research: ["扩大样本"],
        references: [{ source_id: "s1", title: "来源一", url: "https://zhuanlan.zhihu.com/p/1", excerpt: "正文" }],
      }), provider: "fake" };
    },
  };
  const e = createKnowledgeEngine({
    modelManager: manager,
    modelCenter: { listModels: () => [{ id: "glm", label: "GLM", protocol: "glm-chat", enabled: true, status: "CONNECTED", capabilities: { textChat: true } }], getDefaultId: () => "glm" },
    routingStore: { get: () => ({ mode: "default", manualModelId: "", allowFallback: true }) },
    now: () => 1,
  });
  const report = await e.generateResearchReport({
    topic: "AI Agent",
    sources: [
      { id: "s1", title: "来源一", url: "https://zhuanlan.zhihu.com/p/1", contentStatus: "FULL_TEXT", contentLength: 1000 },
      { id: "s2", title: "来源二", url: "https://zhuanlan.zhihu.com/p/2", contentStatus: "SUMMARY_ONLY", contentLength: 100 },
    ],
    analyses: { s1: { summary: "分析", analyzedChars: 1000, summaryOnly: false } },
    quality: { fullSources: 1, summarySources: 1 },
    partial: true,
  });
  assert.equal(report.keyFindings.length, 1);
  assert.equal(report.sourceAnalyses.length, 1);
  assert.equal(report.references[0].sourceId, "s1");
  assert.equal(report.fullTextCount, 1);
  assert.equal(report.summaryOnlyCount, 1);
  assert.equal(report.partial, true);
});
