import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createKBStore } from "../kb/store.js";
import { createKBService } from "../kb/service.js";

async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lks-kb-"));
  const store = createKBStore({ dir, logger: { warn() {} } });
  await store.init();
  return { dir, service: createKBService({ store, logger: { warn() {} } }) };
}

test("知识资产创建、来源去重与备注保护", async () => {
  const { dir, service } = await setup();
  try {
    const first = await service.createAsset({ type: "zhihu_answer", title: "Agent 架构", content: "内容", summary: "摘要", source: { url: "https://www.zhihu.com/question/1/answer/2" }, note: "我的备注" });
    assert.equal(first.duplicate, false);
    const second = await service.createAsset({ type: "zhihu_answer", title: "重复", source: { url: "https://www.zhihu.com/question/1/answer/2/?utm_source=x" }, note: "新备注" });
    assert.equal(second.duplicate, true);
    assert.equal(second.asset.note, "我的备注");
    assert.equal((await service.getState()).stats.assets, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("专题、标签合并与多条件检索", async () => {
  const { dir, service } = await setup();
  try {
    const { topic } = await service.createTopic({ name: "Agent", description: "智能体" });
    const { topic: parent } = await service.createTopic({ name: "AI", description: "人工智能" });
    await service.updateTopic(topic.id, { parentId: parent.id });
    const { tag } = await service.createTag({ name: "RAG" });
    const asset = (await service.createAsset({ type: "card", title: "RAG 卡片", content: "检索增强生成", summary: "RAG" })).asset;
    await service.assignTopic(asset.id, topic.id);
    await service.assignTag(asset.id, tag.id);
    const result = await service.search("检索", { topicId: topic.id, tagId: tag.id });
    assert.equal(result.total, 1);
    const { tag: mergeTarget } = await service.createTag({ name: "检索增强" });
    await service.mergeTags(tag.id, mergeTarget.id);
    const updated = await service.getAsset(asset.id);
    assert.ok(updated.asset.tags.includes(mergeTarget.id));
    assert.equal((await service.listTags()).length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("关系方向、图谱与软删除引用清理", async () => {
  const { dir, service } = await setup();
  try {
    const a = (await service.createAsset({ type: "note", title: "A", content: "A" })).asset;
    const b = (await service.createAsset({ type: "note", title: "B", content: "B" })).asset;
    const { relation } = await service.createRelation({ fromId: a.id, toId: b.id, type: "supports" });
    assert.equal(relation.type, "supports");
    const graph = await service.graph({ limit: 10 });
    assert.equal(graph.nodes.length, 2);
    assert.equal(graph.edges.length, 1);
    await service.deleteAsset(b.id);
    assert.equal((await service.listRelations({ assetId: a.id })).length, 0);
    assert.equal((await service.getState()).stats.deletedAssets, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("研究成果沉淀幂等并生成来源关系", async () => {
  const { dir, service } = await setup();
  try {
    const task = {
      id: "research_test12345678", status: "completed", topic: "AI Agent", title: "AI Agent 研究",
      sources: [{ title: "来源 1", url: "https://example.com/a", snippet: "摘要", sourceMethod: "official_api" }],
      report: { overview: "概述", key_points: ["结论一"], conclusion: "结论" }, analyses: {},
    };
    const first = await service.depositResearch(task);
    assert.equal(first.duplicate, false);
    const second = await service.depositResearch(task);
    assert.equal(second.duplicate, true);
    const state = await service.getState();
    assert.ok(state.stats.assets >= 2);
    assert.ok(state.state.relations.some((item) => item.type === "derived_from"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("研究报告归入专题后知识资产进入专题", async () => {
  const { dir, service } = await setup();
  try {
    const task = {
      taskId: "research_topic12345678", status: "completed", topic: "AI Agent", title: "专题研究",
      sources: [{ title: "来源 1", url: "https://example.com/topic", snippet: "摘要", sourceMethod: "official_api" }],
      report: { abstract: "摘要", conclusion: "结论", references: [] },
    };
    const created = await service.createTopic({ name: "测试专题" });
    const topicId = created.topic.topicId || created.topic.id;
    const first = await service.depositResearch(task, { topicId });
    assert.equal(first.duplicate, false);
    const second = await service.depositResearch(task, { topicId });
    assert.equal(second.duplicate, true);
    const { state } = await service.getState();
    const linked = state.assets.filter((asset) => asset.metadata?.researchTaskId === task.taskId);
    assert.ok(linked.length >= 2, "报告与卡片应存在");
    assert.ok(linked.every((asset) => asset.topicIds.includes(topicId)), "沉淀资产未进入专题");
    const listed = await service.listAssets({ topicId });
    assert.ok(listed.items.length >= 2, "专题检索不到沉淀知识");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("研究报告沉淀观点与观点关系", async () => {
  const { dir, service } = await setup();
  try {
    const task = {
      taskId: "research_viewpoint1234", status: "completed", topic: "乒乓球拍", title: "乒乓球拍观点研究",
      sources: [{ title: "来源 A", url: "https://example.com/p1" }, { title: "来源 B", url: "https://example.com/p2" }],
      report: { abstract: "摘要", conclusion: "结论", references: [] },
      viewpoints: [
        { id: "vp_a", claim: "VIS 适合弧圈", type: "viewpoint", sourceIds: ["s1"], scope: ["弧圈"], confidence: "high" },
        { id: "vp_b", claim: "VIS 不适合快攻", type: "viewpoint", sourceIds: ["s2"], scope: ["快攻"], confidence: "medium" },
      ],
      viewpointRelations: [{ id: "vpr_a", from: "vp_a", to: "vp_b", type: "conflicts", rationale: "打法范围不同" }],
    };
    const first = await service.depositResearch(task);
    assert.equal(first.duplicate, false);
    const { state } = await service.getState();
    const viewpoints = state.assets.filter((asset) => asset.type === "viewpoint");
    assert.equal(viewpoints.length, 2);
    assert.ok(state.relations.some((relation) => relation.type === "opposes"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("导出再导入保留数据且不删除现有资产", async () => {
  const { dir, service } = await setup();
  try {
    await service.createAsset({ type: "manual", title: "原资产", content: "内容" });
    const exported = await service.exportState();
    const otherDir = await mkdtemp(path.join(os.tmpdir(), "lks-kb-import-"));
    const otherStore = createKBStore({ dir: otherDir });
    await otherStore.init();
    const other = createKBService({ store: otherStore });
    await other.importState(exported);
    assert.equal((await other.getState()).stats.assets, 1);
    await other.createAsset({ type: "manual", title: "保留资产", content: "内容" });
    await other.importState(exported);
    assert.equal((await other.getState()).stats.assets, 2);
    await rm(otherDir, { recursive: true, force: true });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
