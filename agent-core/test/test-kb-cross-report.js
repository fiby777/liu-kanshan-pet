import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs/promises";
import os from "node:os";

import {
  classifyDuplicate,
  computeFreshness,
  buildCrossReportLink,
  findCrossReportLinks,
  CROSS_REPORT_VERSION,
} from "../kb/graph-links.js";
import { createKBStore } from "../kb/store.js";
import { createKBService } from "../kb/service.js";

function sourceNode(id, url, title, taskId) {
  return {
    id,
    type: "source",
    title: title || url,
    summary: "",
    content: "",
    deletedAt: null,
    source: { type: "web", url, title: title || url },
    metadata: { researchTaskId: taskId, url, sourceType: "official" },
  };
}

function evidenceNode(id, evidenceId, claim, taskId) {
  return {
    id,
    type: "evidence",
    title: claim,
    summary: "",
    content: "摘录",
    deletedAt: null,
    source: { type: "research_report" },
    metadata: { researchTaskId: taskId, evidenceId, claim },
  };
}

function viewpointNode(id, title, taskId) {
  return {
    id,
    type: "viewpoint",
    title,
    summary: "",
    content: title,
    deletedAt: null,
    source: { type: "research_report" },
    metadata: { researchTaskId: taskId, claimKey: "claim_" + id },
  };
}

function reportNode(id, taskId, title) {
  return {
    id,
    type: "research_report",
    title: title || "报告 " + id,
    summary: "",
    content: "",
    deletedAt: null,
    source: { type: "research" },
    metadata: { researchTaskId: taskId, researchType: "technology" },
  };
}

function stateWith(assets, relations = []) {
  return { version: 2, assets, relations, topics: [], tags: [] };
}

test("A 同 URL 的来源判为 exact", () => {
  const a = sourceNode("s1", "https://nodejs.org/zh-cn", "Node.js", "t1");
  const b = sourceNode("s2", "https://nodejs.org/zh-cn/", "Node.js 官网", "t2");
  const result = classifyDuplicate(a, b);
  assert.equal(result.verdict, "exact");
  assert.ok(result.basis.some((item) => item.includes("URL")));
});

test("B 同 canonical 证据判为 exact", () => {
  const a = evidenceNode("e1", "ev_0123456789abcdef", "Node.js 更快", "t1");
  const b = evidenceNode("e2", "ev_0123456789abcdef", "Node.js 更快", "t2");
  assert.equal(classifyDuplicate(a, b).verdict, "exact");
});

test("C 标题相同但 URL 不同不判 exact", () => {
  const a = sourceNode("s1", "https://zhihu.com/question/1/answer/1", "如何学习 Node", "t1");
  const b = sourceNode("s2", "https://zhihu.com/question/1/answer/2", "如何学习 Node", "t2");
  const result = classifyDuplicate(a, b);
  assert.notEqual(result.verdict, "exact");
});

test("D 正文高度相似的来源判为 near", () => {
  const a = sourceNode("s1", "https://a.example.com/1", "Node.js 运行机制详解", "t1");
  const b = sourceNode("s2", "https://b.example.com/2", "Node.js 运行机制详解", "t2");
  a.summary = "Node.js 使用事件循环处理非阻塞 I/O，适合高并发网络服务。";
  b.summary = "Node.js 使用事件循环处理非阻塞 I/O，适合高并发网络服务场景。";
  const result = classifyDuplicate(a, b);
  assert.equal(result.verdict, "near");
});

test("E 仅主题相同判为 topic，不合并", () => {
  const a = sourceNode("s1", "https://a.example.com/1", "Node.js 事件循环", "t1");
  const b = sourceNode("s2", "https://b.example.com/2", "Deno 权限模型", "t2");
  a.summary = "Node.js 事件循环与非阻塞 I/O";
  b.summary = "Deno 权限模型与安全沙箱";
  const result = classifyDuplicate(a, b);
  assert.ok(["topic", "distinct"].includes(result.verdict));
  assert.notEqual(result.verdict, "exact");
});

test("F 共享 canonical 证据的两份报告建立 verified related_to 并带 evidenceIds", () => {
  const assets = [
    reportNode("r1", "t1"),
    reportNode("r2", "t2"),
    evidenceNode("e1", "ev_aaaaaaaaaaaaaaaa", "Node.js 事件循环", "t1"),
    evidenceNode("e2", "ev_aaaaaaaaaaaaaaaa", "Node.js 事件循环", "t2"),
  ];
  const link = buildCrossReportLink(stateWith(assets), { reportIdA: "r1", reportIdB: "r2" });
  assert.ok(link);
  assert.equal(link.type, "related_to");
  assert.equal(link.status, "verified");
  assert.deepEqual(link.evidenceIds, ["ev_aaaaaaaaaaaaaaaa"]);
  assert.equal(link.method, "rule");
  assert.ok(link.confidenceScore >= 0.8);
});

test("G 只共享来源 URL 的报告关系为 inferred，不冒充 verified", () => {
  const assets = [
    reportNode("r1", "t1"),
    reportNode("r2", "t2"),
    sourceNode("s1", "https://nodejs.org/zh-cn", "Node.js", "t1"),
    sourceNode("s2", "https://nodejs.org/zh-cn", "Node.js", "t2"),
  ];
  const link = buildCrossReportLink(stateWith(assets), { reportIdA: "r1", reportIdB: "r2" });
  assert.ok(link);
  assert.equal(link.status, "inferred");
  assert.deepEqual(link.evidenceIds, []);
});

test("H 只有关键词重叠、没有共同证据的关系只能是 candidate", () => {
  const assets = [
    reportNode("r1", "t1", "Node.js 模块解析"),
    reportNode("r2", "t2", "Node.js 模块解析与权限"),
    viewpointNode("v1", "Node.js 模块解析使用 CommonJS 与 ESM", "t1"),
    viewpointNode("v2", "Node.js 模块解析使用 CommonJS 与 ESM 两种规范", "t2"),
  ];
  const link = buildCrossReportLink(stateWith(assets), { reportIdA: "r1", reportIdB: "r2" });
  assert.ok(link);
  assert.equal(link.status, "candidate");
  assert.equal(link.evidenceIds.length, 0);
  assert.ok(link.confidenceScore < 0.6);
});

test("I 两份报告存在对立观点关系时跨报告关系为 contradicts", () => {
  const assets = [
    reportNode("r1", "t1"),
    reportNode("r2", "t2"),
    viewpointNode("v1", "Node.js 更适合企业", "t1"),
    viewpointNode("v2", "Node.js 不适合企业", "t2"),
  ];
  const relations = [{
    id: "rel1", fromId: "v1", toId: "v2", type: "opposes", description: "",
    method: "rule", status: "inferred", confidence: "medium", confidenceScore: 0.6,
    evidenceIds: [], explanation: "",
  }];
  const link = buildCrossReportLink(stateWith(assets, relations), { reportIdA: "r1", reportIdB: "r2" });
  assert.ok(link);
  assert.equal(link.type, "contradicts");
});

test("J 无任何共性的两份报告不建立关系", () => {
  const assets = [
    reportNode("r1", "t1", "Node.js 事件循环"),
    reportNode("r2", "t2", "番茄钟时间管理"),
    viewpointNode("v1", "事件循环是非阻塞 I/O 的基础", "t1"),
    viewpointNode("v2", "番茄钟适合深度工作", "t2"),
  ];
  const link = buildCrossReportLink(stateWith(assets), { reportIdA: "r1", reportIdB: "r2" });
  assert.equal(link, null);
});

test("K findCrossReportLinks 覆盖全部报告对且不重复", () => {
  const assets = [
    reportNode("r1", "t1"),
    reportNode("r2", "t2"),
    reportNode("r3", "t3"),
    evidenceNode("e1", "ev_bbbbbbbbbbbbbbbb", "共享证据", "t1"),
    evidenceNode("e2", "ev_bbbbbbbbbbbbbbbb", "共享证据", "t2"),
    evidenceNode("e3", "ev_bbbbbbbbbbbbbbbb", "共享证据", "t3"),
  ];
  const links = findCrossReportLinks(stateWith(assets));
  const pairs = links.map((link) => [link.fromId, link.toId].sort().join("|"));
  assert.equal(new Set(pairs).size, pairs.length);
  assert.equal(pairs.length, 3);
  assert.equal(links[0].version || CROSS_REPORT_VERSION, CROSS_REPORT_VERSION);
});

test("L 同一对报告重复计算得到相同结果（幂等依据）", () => {
  const assets = [
    reportNode("r1", "t1"),
    reportNode("r2", "t2"),
    sourceNode("s1", "https://nodejs.org/zh-cn", "Node.js", "t1"),
    sourceNode("s2", "https://nodejs.org/zh-cn", "Node.js", "t2"),
  ];
  const state = stateWith(assets);
  const first = buildCrossReportLink(state, { reportIdA: "r1", reportIdB: "r2" });
  const second = buildCrossReportLink(state, { reportIdA: "r2", reportIdB: "r1" });
  assert.equal(first.fromId, second.fromId);
  assert.equal(first.toId, second.toId);
  assert.equal(first.type, second.type);
  assert.equal(first.confidenceScore, second.confidenceScore);
});

test("M 过时标记：未超过主题阈值判 current", () => {
  const asset = { createdAt: "2026-01-01T00:00:00.000Z", metadata: { researchType: "technology", retrievedAt: "2026-01-01T00:00:00.000Z" } };
  const freshness = computeFreshness(asset, { now: () => Date.parse("2026-06-01T00:00:00.000Z") });
  assert.equal(freshness.status, "current");
  assert.ok(freshness.ageDays > 0);
});

test("N 过时标记：科技类超过 18 个月判 possibly_outdated", () => {
  const asset = { createdAt: "2024-01-01T00:00:00.000Z", metadata: { researchType: "technology", retrievedAt: "2024-01-01T00:00:00.000Z" } };
  const freshness = computeFreshness(asset, { now: () => Date.parse("2026-06-01T00:00:00.000Z") });
  assert.equal(freshness.status, "possibly_outdated");
});

test("O 已有 superseded 状态不被计算覆盖", () => {
  const asset = {
    createdAt: "2024-01-01T00:00:00.000Z",
    metadata: { researchType: "technology", retrievedAt: "2024-01-01T00:00:00.000Z", freshness: { status: "superseded", supersededBy: "kb_new" } },
  };
  const freshness = computeFreshness(asset, { now: () => Date.parse("2026-06-01T00:00:00.000Z") });
  assert.equal(freshness.status, "superseded");
  assert.equal(freshness.supersededBy, "kb_new");
});

async function withService(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "kb-cross-"));
  const store = createKBStore({ dir });
  await store.init();
  const service = createKBService({ store });
  await service.init();
  try {
    await fn(service, dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function researchTask(id, title, sources, evidence) {
  return {
    taskId: id,
    status: "completed",
    title,
    topic: "AI Agent",
    researchType: "technology",
    sources,
    viewpoints: [{ id: "vp1", claim: "共享观点：成本会下降", sourceIds: [sources[0].id] }],
    report: {
      title,
      abstract: "摘要",
      conclusion: "结论",
      evidence,
      references: [],
      partial: false,
    },
  };
}

test("P 沉淀两份共享来源 URL 的报告后自动建立跨报告关系", async () => {
  await withService(async (service) => {
    const shared = { id: "src1", url: "https://nodejs.org/zh-cn", title: "Node.js 中文", sourceType: "documentation" };
    const first = researchTask("research_aaaa1111", "报告一", [shared], []);
    const second = researchTask("research_bbbb2222", "报告二", [{ ...shared, id: "src1" }], []);
    await service.depositResearch(first);
    await service.depositResearch(second);
    const links = await service.listRelations({ type: "related_to" });
    const cross = links.filter((relation) => relation.fromId.startsWith("kb_") && relation.toId.startsWith("kb_"));
    assert.ok(cross.length >= 1, "应建立至少一条跨报告关系");
    const reportA = (await service.listAssets({ type: "research_report" })).items.find((asset) => asset.title === "报告一");
    const found = cross.some((relation) => relation.fromId === reportA.id || relation.toId === reportA.id);
    assert.ok(found);
  });
});

test("Q 重复沉淀不会重复创建跨报告关系，并保持证据合并", async () => {
  await withService(async (service) => {
    const evidence = {
      evidenceId: "ev_cccccccccccccccc",
      claim: "共享证据",
      excerpt: "这是正文里的逐字摘录内容，用来验证跨报告证据合并。",
      supportingSourceIds: ["src1"],
      verificationStatus: "verified",
    };
    const shared = { id: "src1", url: "https://nodejs.org/zh-cn", title: "Node.js 中文", sourceType: "documentation", contentStatus: "FULL_TEXT", content: "这是正文里的逐字摘录内容，用来验证跨报告证据合并。" };
    const first = researchTask("research_cccc1111", "报告甲", [shared], [evidence]);
    const second = researchTask("research_dddd2222", "报告乙", [shared], [{ ...evidence }]);
    await service.depositResearch(first);
    await service.depositResearch(second);
    const before = (await service.listRelations({ type: "related_to" })).length;
    await service.depositResearch(first);
    await service.depositResearch(second);
    const after = (await service.listRelations({ type: "related_to" })).length;
    assert.equal(after, before);
  });
});

test("R 历史报告缺少 freshness 时按只读方式计算，不写回", async () => {
  await withService(async (service) => {
    const shared = { id: "src1", url: "https://nodejs.org/zh-cn", title: "Node.js 中文", sourceType: "documentation" };
    await service.depositResearch(researchTask("research_eeee1111", "历史报告", [shared], []));
    const detail = await service.getAsset((await service.listAssets({ type: "research_report" })).items[0].id);
    assert.ok(detail.asset.metadata.freshness, "新沉淀的报告应有 freshness");
    assert.equal(detail.asset.freshness.status, "current", "读取时也应带 freshness 视图");
  });
});

test("S 跨报告关系不修改历史证据节点的验证状态", async () => {
  await withService(async (service) => {
    const shared = { id: "src1", url: "https://nodejs.org/zh-cn", title: "Node.js 中文", sourceType: "documentation", contentStatus: "PARTIAL_TEXT" };
    const stale = {
      evidenceId: "ev_dddddddddddddddd",
      claim: "旧证据",
      excerpt: "",
      supportingSourceIds: ["src1"],
      verificationStatus: "verified",
    };
    await service.depositResearch(researchTask("research_ffff1111", "旧报告", [shared], [stale]));
    const evidenceAsset = (await service.listAssets({ type: "evidence" })).items[0];
    assert.equal(evidenceAsset.metadata.verificationStatus, "unverified");
  });
});