import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createKBStore } from "../kb/store.js";
import { createKBService } from "../kb/service.js";
import { KB_SCHEMA_VERSION, migrateState, normalizeState } from "../kb/schema.js";
import { unifyReportEvidence, EVIDENCE_ALGORITHM_VERSION } from "../research/evidence-verify.js";

async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lks-kb-graph-"));
  const store = createKBStore({ dir, logger: { warn() {} } });
  await store.init();
  return { dir, store, service: createKBService({ store, logger: { warn() {} } }) };
}

function taskFixture(overrides = {}) {
  return {
    taskId: "research_graph1234567890",
    status: "completed",
    topic: "AI Agent",
    title: "AI Agent 证据链研究",
    researchType: { type: "technology" },
    sources: [
      {
        id: "src_zhihu_1",
        title: "知乎讨论：Agent 成本",
        url: "https://www.zhihu.com/question/1/answer/2",
        snippet: "社区讨论摘要",
        sourceProvider: "zhihu",
        sourceType: "user_experience",
        sourceTypeLabel: "用户经验",
        contentType: "answer",
        contentStatus: "PARTIAL_TEXT",
        contentOrigin: "official_api",
        contentRef: "abc123",
      },
      {
        id: "src_web_1",
        title: "官方文档：Agent 规格",
        url: "https://platform.openai.com/docs/agents",
        snippet: "官方文档摘要",
        sourceProvider: "web",
        sourceType: "official",
        sourceTypeLabel: "官方",
        contentStatus: "PARTIAL_TEXT",
        contentOrigin: "web_fetch",
        contentRef: "def456",
      },
    ],
    viewpoints: [
      { id: "vp_a", claim: "Agent 成本会持续下降", sourceIds: ["src_zhihu_1"], confidence: "high" },
      { id: "vp_b", claim: "Agent 成本优势被高估", sourceIds: ["src_web_1"], confidence: "medium" },
    ],
    viewpointRelations: [{ from: "vp_a", to: "vp_b", type: "conflicts", rationale: "样本范围不同", confidence: "medium" }],
    report: {
      abstract: "研究报告摘要",
      conclusion: "研究结论",
      references: [],
      evidence: [
        {
          evidenceId: "ev_1",
          claim: "Agent 成本会持续下降",
          excerpt: "推理成本每年下降约一个数量级",
          supportingSourceIds: ["src_zhihu_1"],
          opposingSourceIds: [],
          type: "opinion",
          verificationStatus: "verified",
        },
        {
          evidenceId: "ev_2",
          claim: "Agent 成本优势被高估",
          excerpt: "",
          supportingSourceIds: ["src_web_1"],
          opposingSourceIds: ["src_zhihu_1"],
          type: "opinion",
          verificationStatus: "unverified",
        },
        {
          evidenceId: "ev_3",
          claim: "来源未知的证据",
          excerpt: "某段无法溯源的摘录",
          supportingSourceIds: [],
          opposingSourceIds: [],
          type: "fact",
          verificationStatus: "unverified",
        },
      ],
    },
    ...overrides,
  };
}

test("A. 来源节点使用真实 URL 与类型，不复制正文", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture());
    const { state } = await service.getState();
    const sources = state.assets.filter((asset) => asset.type === "source");
    assert.equal(sources.length, 2);
    const zhihu = sources.find((asset) => asset.source.url.includes("zhihu.com"));
    assert.ok(zhihu, "缺少知乎来源节点");
    assert.equal(zhihu.source.url, "https://www.zhihu.com/question/1/answer/2");
    assert.equal(zhihu.metadata.sourceType, "user_experience");
    assert.equal(zhihu.content, "", "来源节点不得写入正文");
    assert.equal(zhihu.metadata.contentRef, "abc123");
    assert.notEqual(zhihu.source.url, "");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("B. 观点节点从 viewpoints 生成并挂 contains_claim", async () => {
  const { dir, service } = await setup();
  try {
    const result = await service.depositResearch(taskFixture());
    const { state } = await service.getState();
    const claims = state.assets.filter((asset) => asset.type === "viewpoint");
    assert.equal(claims.length, 2);
    assert.deepEqual(new Set(result.viewpoints.map((item) => item.title)), new Set(["Agent 成本会持续下降", "Agent 成本优势被高估"]));
    const contains = state.relations.filter((relation) => relation.type === "contains_claim");
    assert.equal(contains.length, 2);
    for (const relation of contains) assert.equal(relation.method, "rule");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("C. 证据节点保留 P0-1 verificationStatus 与 reason", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture({
      report: {
        ...taskFixture().report,
        evidence: [{ evidenceId: "ev_9", claim: "已验证结论", excerpt: "真实验证摘录", supportingSourceIds: ["src_zhihu_1"], verificationStatus: "verified", reason: "excerpt_matched" }],
      },
    }));
    const { state } = await service.getState();
    const evidence = state.assets.find((asset) => asset.type === "evidence");
    assert.equal(evidence.metadata.verificationStatus, "verified");
    assert.equal(evidence.metadata.reason, "excerpt_matched");
    assert.equal(evidence.evidenceStatus, "verified");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("D. 空摘录不得成为 verified 证据", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture({
      report: {
        ...taskFixture().report,
        evidence: [{ evidenceId: "ev_empty", claim: "空摘录", excerpt: "", supportingSourceIds: ["src_zhihu_1"], verificationStatus: "verified" }],
      },
    }));
    const { state } = await service.getState();
    const evidence = state.assets.find((asset) => asset.type === "evidence");
    assert.notEqual(evidence.metadata.verificationStatus, "verified");
    assert.equal(evidence.metadata.excerptLength, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("E. 无来源 ID 的证据不得伪造来源关系", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture());
    const { state } = await service.getState();
    const orphan = state.assets.find((asset) => asset.type === "evidence" && (asset.metadata.legacyEvidenceId === "ev_3" || asset.metadata.evidenceId === "ev_3"));
    assert.ok(orphan);
    assert.equal((orphan.metadata.sourceNodeIds || []).length, 0);
    const cites = state.relations.filter((relation) => relation.type === "cites" && relation.fromId === orphan.id);
    assert.equal(cites.length, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("F. 关系携带 method/status/confidenceScore/evidenceIds/explanation", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture());
    const { state } = await service.getState();
    const evidenceRelations = state.relations.filter((relation) => relation.type === "evidence_for" || relation.type === "evidence_against");
    assert.ok(evidenceRelations.length >= 1);
    for (const relation of evidenceRelations) {
      assert.ok(["rule", "model", "manual", "import"].includes(relation.method));
      assert.ok(["verified", "inferred", "candidate", "unsupported"].includes(relation.status));
      assert.ok(relation.confidenceScore === null || (relation.confidenceScore >= 0 && relation.confidenceScore <= 1));
      assert.ok(Array.isArray(relation.evidenceIds));
      assert.equal(typeof relation.explanation, "string");
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("G. 规则推断关系不得自动标记 verified", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture());
    const { state } = await service.getState();
    const ruleRelations = state.relations.filter((relation) => relation.method === "rule");
    assert.ok(ruleRelations.length > 0);
    const evidenceIds = new Set(state.assets.filter((asset) => asset.type === "evidence").map((asset) => asset.id));
    for (const relation of ruleRelations) {
      if (relation.status !== "verified") continue;
      assert.ok((relation.evidenceIds || []).length > 0, "规则关系未带证据却标 verified");
      for (const id of relation.evidenceIds) assert.ok(evidenceIds.has(id), "规则关系引用了不存在的证据");
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("H. 同一任务重复沉淀不产生重复节点", async () => {
  const { dir, service } = await setup();
  try {
    const first = await service.depositResearch(taskFixture());
    const before = (await service.getState()).state;
    const counts = {
      assets: before.assets.length,
      claims: before.assets.filter((asset) => asset.type === "viewpoint").length,
      evidence: before.assets.filter((asset) => asset.type === "evidence").length,
      sources: before.assets.filter((asset) => asset.type === "source").length,
      relations: before.relations.length,
    };
    const second = await service.depositResearch(taskFixture());
    assert.equal(second.duplicate, true);
    const after = (await service.getState()).state;
    assert.equal(after.assets.filter((asset) => asset.type === "viewpoint").length, counts.claims);
    assert.equal(after.assets.filter((asset) => asset.type === "evidence").length, counts.evidence);
    assert.equal(after.assets.filter((asset) => asset.type === "source").length, counts.sources);
    assert.equal(after.relations.length, counts.relations);
    assert.equal(first.duplicate, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("I. 同一 URL 不同标题只保留一个来源节点", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture({
      sources: [
        { id: "s1", title: "标题 A", url: "https://example.com/a", sourceProvider: "web" },
        { id: "s2", title: "标题 B", url: "https://example.com/a", sourceProvider: "web" },
      ],
      report: { abstract: "摘要", conclusion: "结论", references: [], evidence: [] },
      viewpoints: [],
      viewpointRelations: [],
    }));
    const { state } = await service.getState();
    assert.equal(state.assets.filter((asset) => asset.type === "source").length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("J. 不同 URL 即使摘要相似也不合并", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture({
      sources: [
        { id: "s1", title: "相同标题", url: "https://example.com/a", snippet: "相同摘要", sourceProvider: "web" },
        { id: "s2", title: "相同标题", url: "https://example.com/b", snippet: "相同摘要", sourceProvider: "web" },
      ],
      report: { abstract: "摘要", conclusion: "结论", references: [], evidence: [] },
      viewpoints: [],
      viewpointRelations: [],
    }));
    const { state } = await service.getState();
    assert.equal(state.assets.filter((asset) => asset.type === "source").length, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("K. 已知节点再次沉淀为更新而非追加", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture());
    const state1 = (await service.getState()).state;
    const report = state1.assets.find((asset) => asset.type === "research_report");
    const updatedAt = report.updatedAt;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await service.depositResearch(taskFixture({ title: "更新后的报告标题", report: { ...taskFixture().report, abstract: "更新后的摘要" } }));
    const state2 = (await service.getState()).state;
    const report2 = state2.assets.find((asset) => asset.type === "research_report");
    assert.equal(report2.id, report.id);
    assert.equal(report2.title, "更新后的报告标题");
    assert.equal(report2.summary, "更新后的摘要");
    assert.notEqual(report2.updatedAt, updatedAt);
    assert.equal(state2.assets.filter((asset) => asset.type === "research_report").length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("L. v1 状态迁移补齐关系 provenance 且不删除资产", async () => {
  const now = Date.now;
  const legacy = {
    version: 1,
    assets: [
      { id: "kb_abcdefgh12345678", type: "research_report", title: "旧报告", summary: "旧摘要", source: { url: "" } },
      { id: "kb_abcdefgh87654321", type: "card", title: "旧卡片", summary: "旧卡片摘要", source: { url: "" } },
    ],
    topics: [], tags: [],
    relations: [{ id: "rel_abcdefgh12345678", fromId: "kb_abcdefgh12345678", toId: "kb_abcdefgh87654321", type: "derived_from", source: "user", confidence: "high" }],
  };
  const migrated = migrateState(legacy, now);
  assert.equal(migrated.version, KB_SCHEMA_VERSION);
  assert.equal(migrated.assets.length, 2);
  assert.equal(migrated.relations.length, 1);
  const relation = migrated.relations[0];
  assert.equal(relation.method, "manual");
  assert.ok(["inferred", "candidate", "verified"].includes(relation.status));
  assert.equal(relation.confidenceScore, 0.85);
  assert.ok(Array.isArray(relation.evidenceIds));
});

test("M. v1 文件读取时生成 .bak 备份并迁移", async () => {
  const { dir, store } = await setup();
  try {
    const legacy = {
      version: 1,
      assets: [{ id: "kb_abcdefgh12345678", type: "card", title: "旧卡片", summary: "摘要", source: { url: "" } }],
      topics: [], tags: [],
      relations: [],
    };
    await writeFile(store.file, JSON.stringify(legacy), "utf8");
    const fresh = createKBStore({ dir, logger: { warn() {} } });
    const state = await fresh.read();
    assert.equal(state.version, KB_SCHEMA_VERSION);
    const files = await readdir(dir);
    assert.ok(files.some((name) => name.includes(".v1-") && name.endsWith(".bak")), "缺少 v1 备份文件：" + files.join(","));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("N. 迁移后再写回仍保持 v2 且数据完整", async () => {
  const { dir, store } = await setup();
  try {
    const legacy = {
      version: 1,
      assets: [{ id: "kb_abcdefgh12345678", type: "card", title: "旧卡片", summary: "摘要", source: { url: "" } }],
      topics: [], tags: [],
      relations: [],
    };
    await writeFile(store.file, JSON.stringify(legacy), "utf8");
    const state = await store.read();
    await store.write(state);
    const raw = JSON.parse(await readFile(store.file, "utf8"));
    assert.equal(raw.version, KB_SCHEMA_VERSION);
    assert.equal(raw.assets.length, 1);
    assert.equal(raw.migratedFrom, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("O. normalizeState 对未知版本不报错且输出 v2", async () => {
  const state = normalizeState({ version: 1, assets: [], topics: [], tags: [], relations: [] }, Date.now);
  assert.equal(state.version, KB_SCHEMA_VERSION);
  assert.equal(state.assets.length, 0);
});

test("P. 图谱边包含来源方法，供 UI 展示推断方式", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture());
    const graph = await service.graph({ limit: 50 });
    assert.ok(graph.edges.length > 0);
    for (const edge of graph.edges) {
      assert.ok(["rule", "model", "manual", "import"].includes(edge.method));
      assert.ok(["verified", "inferred", "candidate", "unsupported"].includes(edge.status));
      assert.ok(Array.isArray(edge.evidenceIds));
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("Q. 证据链导航返回 报告→观点→证据→来源", async () => {
  const { dir, service } = await setup();
  try {
    const deposit = await service.depositResearch(taskFixture());
    const chain = await service.evidenceGraph({ taskId: "research_graph1234567890", depth: 3 });
    assert.equal(chain.root.id, deposit.asset.id);
    assert.ok(chain.nodes.some((node) => node.type === "viewpoint"), "缺少观点节点");
    assert.ok(chain.nodes.some((node) => node.type === "evidence"), "缺少证据节点");
    assert.ok(chain.nodes.some((node) => node.type === "source"), "缺少来源节点");
    assert.equal(chain.counts.claims, 2);
    assert.equal(chain.counts.evidence, 3);
    assert.equal(chain.counts.sources, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("R. 证据链导航可定位 verified 与 unverified 证据", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture());
    const chain = await service.evidenceGraph({ taskId: "research_graph1234567890" });
    const evidenceNodes = chain.nodes.filter((node) => node.type === "evidence");
    const verified = evidenceNodes.filter((node) => node.metadata.verificationStatus === "verified");
    const unverified = evidenceNodes.filter((node) => node.metadata.verificationStatus !== "verified");
    assert.equal(verified.length, 1);
    assert.equal(unverified.length, 2);
    assert.ok(verified[0].metadata.excerpt.length > 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("S. 缺少报告时证据链导航明确 404", async () => {
  const { dir, service } = await setup();
  try {
    await assert.rejects(() => service.evidenceGraph({ taskId: "research_missing_0001" }), (error) => error.code === "KB_GRAPH_ROOT_MISSING" && error.status === 404);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("T. 证据节点不复制正文全文，只保存摘录", async () => {
  const longExcerpt = "长摘录".repeat(900);
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture({
      report: {
        ...taskFixture().report,
        evidence: [{ evidenceId: "ev_long", claim: "长摘录证据", excerpt: longExcerpt, supportingSourceIds: ["src_zhihu_1"], verificationStatus: "verified" }],
      },
    }));
    const { state } = await service.getState();
    const evidence = state.assets.find((asset) => asset.type === "evidence");
    assert.ok(evidence.content.length <= 2000, "证据内容超过摘录上限");
    assert.ok(evidence.content.length < longExcerpt.length);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("U. 沉淀不修改任务或报告原文", async () => {
  const { dir, service } = await setup();
  try {
    const task = taskFixture();
    const snapshot = JSON.stringify(task);
    await service.depositResearch(task);
    assert.equal(JSON.stringify(task), snapshot);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("V. 删除报告后证据链不再返回已删节点", async () => {
  const { dir, service } = await setup();
  try {
    const deposit = await service.depositResearch(taskFixture());
    await service.deleteAsset(deposit.asset.id);
    await assert.rejects(() => service.evidenceGraph({ reportId: deposit.asset.id }), (error) => error.code === "KB_GRAPH_ROOT_MISSING");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("W. 关系去重不产生重复 evidence_for", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture());
    const state1 = (await service.getState()).state;
    const key = (relation) => `${relation.fromId}|${relation.toId}|${relation.type}`;
    const before = new Set(state1.relations.map(key));
    await service.depositResearch(taskFixture());
    const state2 = (await service.getState()).state;
    assert.equal(state2.relations.length, state1.relations.length);
    assert.equal(new Set(state2.relations.map(key)).size, before.size);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("X. 未完成研究不允许沉淀", async () => {
  const { dir, service } = await setup();
  try {
    await assert.rejects(() => service.depositResearch(taskFixture({ status: "analyzing" })), (error) => error.code === "KB_RESEARCH_NOT_READY");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("Y. 导出导入后证据链结构保持", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture());
    const exported = await service.exportState();
    const { dir: dir2, service: service2 } = await setup();
    try {
      await service2.importState(exported);
      const chain = await service2.evidenceGraph({ taskId: "research_graph1234567890" });
      assert.equal(chain.counts.claims, 2);
      assert.equal(chain.counts.evidence, 3);
      assert.equal(chain.counts.sources, 2);
    } finally { await rm(dir2, { recursive: true, force: true }); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test("Z. 报告层与知识库层的 evidenceId 与验证状态一致", async () => {
  const { dir, service } = await setup();
  try {
    const task = taskFixture();
    const contentStore = {
      async get(ref) {
        if (ref === "abc123") return { content: "社区讨论：推理成本每年下降约一个数量级，与样本范围有关。" };
        if (ref === "def456") return { content: "官方文档说明 Agent 规格与限额。" };
        return null;
      },
    };
    const report = {
      references: [{ sourceId: "src_zhihu_1", excerpt: "推理成本每年下降约一个数量级", url: "https://www.zhihu.com/question/1/answer/2" }],
      evidence: task.report.evidence,
    };
    await unifyReportEvidence({ report, sources: task.sources, contentStore });
    task.report = { ...task.report, ...report };
    await service.depositResearch(task);
    const { state } = await service.getState();
    const nodes = state.assets.filter((asset) => asset.type === "evidence");
    assert.equal(nodes.length, 3);
    for (const evidence of report.evidence) {
      const node = nodes.find((asset) => asset.metadata.evidenceId === evidence.evidenceId);
      assert.ok(node, `缺少 evidenceId=${evidence.evidenceId} 的节点`);
      assert.equal(node.metadata.verificationStatus, evidence.verificationStatus);
      assert.equal(node.metadata.verificationSource, "report");
      assert.equal(node.metadata.algorithmVersion, EVIDENCE_ALGORITHM_VERSION);
      assert.ok(node.metadata.verifiedAt, "应记录统一验证时间");
    }
    // 旧 id（ev_1）已被替换为稳定 id，并保留 legacyEvidenceId 供追溯。
    const legacy = nodes.find((asset) => asset.metadata.legacyEvidenceId === "ev_1");
    assert.ok(legacy, "应保留历史 evidenceId");
    assert.match(legacy.metadata.evidenceId, /^ev_[0-9a-f]{16}$/);
    assert.equal(legacy.metadata.verificationStatus, "verified");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("AA. 沉淀不复算验证：报告标 unverified 的证据不会被知识库提升", async () => {
  const { dir, service } = await setup();
  try {
    await service.depositResearch(taskFixture());
    const { state } = await service.getState();
    const nodes = state.assets.filter((asset) => asset.type === "evidence");
    const empty = nodes.find((asset) => !asset.metadata.excerpt);
    assert.equal(empty.metadata.verificationStatus, "unverified");
    assert.equal(empty.metadata.reason, "missing_excerpt");
    const downgraded = nodes.filter((asset) => asset.metadata.verificationStatus === "verified");
    assert.equal(downgraded.length, 1, "只有带摘录的已验证证据才能保留 verified");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("AB. 同一证据重复沉淀保持同一节点与同一状态", async () => {
  const { dir, service } = await setup();
  try {
    const task = taskFixture();
    const contentStore = { async get(ref) { return { content: "推理成本每年下降约一个数量级" }; } };
    const report = { references: [], evidence: task.report.evidence };
    await unifyReportEvidence({ report, sources: task.sources, contentStore });
    task.report = { ...task.report, ...report };
    await service.depositResearch(task);
    const first = (await service.getState()).state.assets.filter((asset) => asset.type === "evidence").map((asset) => [asset.metadata.evidenceId, asset.metadata.verificationStatus]);
    await service.depositResearch(taskFixture() && { ...taskFixture(), report: { ...task.report, ...report } });
    const second = (await service.getState()).state.assets.filter((asset) => asset.type === "evidence").map((asset) => [asset.metadata.evidenceId, asset.metadata.verificationStatus]);
    assert.deepEqual(second.sort(), first.sort());
  } finally { await rm(dir, { recursive: true, force: true }); }
});
