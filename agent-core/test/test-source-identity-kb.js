/**
 * P1.6-E-C 第五批：知识库旁路集成测试。
 * 约束：KB Schema v2 不变、节点 key 不变、旧资产不变、不跨 taskId 合并。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createKBStore } from "../kb/store.js";
import { createKBService } from "../kb/service.js";
import { canonicalSourceIdOf } from "../research/source-identity.js";

async function makeService() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lks-kb-identity-"));
  const store = createKBStore({ dir });
  await store.init();
  const service = createKBService({ store, now: () => Date.now(), kbService: null });
  return { service, dir };
}

function taskOf(taskId, url, extra = {}) {
  return {
    taskId,
    query: "身份旁挂测试",
    status: "completed",
    sources: [{
      id: extra.id || url,
      url,
      finalUrl: extra.finalUrl || url,
      title: "Node.js API 文档",
      sourceProvider: "web",
      sourceType: "official",
      contentStatus: "FULL_TEXT",
      contentRef: "ref-1",
      evidenceEligible: true,
    }],
    evidence: [{
      evidenceId: "ev_identity0001",
      claim: "Node.js 使用事件循环",
      supportingSourceIds: [extra.id || url],
      excerpt: "Node.js 使用事件循环处理并发请求。",
      verificationStatus: "verified",
      verificationReason: "exact_excerpt",
    }],
    report: {
      title: "身份旁挂报告",
      abstract: "摘要",
      conclusion: "结论",
      evidence: [{
        evidenceId: "ev_identity0001",
        claim: "Node.js 使用事件循环",
        supportingSourceIds: [extra.id || url],
        excerpt: "Node.js 使用事件循环处理并发请求。",
        verificationStatus: "verified",
      }],
      references: [],
      viewpoints: [{
        claim: "Node.js 使用事件循环",
        sourceIds: [extra.id || url],
        supportingSourceIds: [extra.id || url],
      }],
    },
  };
}

test("E1 KB source 节点写入身份辅助 metadata，且节点 key 不变", async () => {
  const { service } = await makeService();
  const url = "https://nodejs.org/docs/latest/api/";
  const result = await service.depositResearch(taskOf("research_identitykb001", url));
  assert.equal(result.duplicate, false);
  const state = await service.exportState();
  const nodes = state.assets.filter((asset) => asset.type === "source");
  assert.equal(nodes.length, 1);
  const node = nodes[0];
  assert.equal(node.metadata.canonicalSourceId, canonicalSourceIdOf(url).canonicalSourceId);
  assert.equal(node.metadata.canonicalSourceIdStatus, "resolved");
  assert.equal(node.metadata.sourceIdentityVersion, 1);
  // 节点 key 仍是 taskId + url 的哈希，不含身份字段。
  assert.match(node.id, /^kb_[0-9a-f]+$/);
});

test("E2 evidence 节点记录 canonicalSourceIds 但不参与节点 key", async () => {
  const { service } = await makeService();
  const url = "https://nodejs.org/docs/latest/api/";
  await service.depositResearch(taskOf("research_identitykb002", url));
  const state = await service.exportState();
  const evidence = state.assets.find((asset) => asset.type === "evidence");
  assert.ok(evidence);
  assert.deepEqual(evidence.metadata.canonicalSourceIds, [canonicalSourceIdOf(url).canonicalSourceId]);
  const again = await service.depositResearch(taskOf("research_identitykb002", url));
  assert.equal(again.duplicate, true);
  const state2 = await service.exportState();
  assert.equal(state2.assets.filter((asset) => asset.type === "source").length, 1);
});

test("E3 同一 URL 跨 taskId 仍保持节点隔离，不合并", async () => {
  const { service } = await makeService();
  const url = "https://nodejs.org/docs/latest/api/";
  await service.depositResearch(taskOf("research_identitykb003", url));
  await service.depositResearch(taskOf("research_identitykb004", url));
  const state = await service.exportState();
  const nodes = state.assets.filter((asset) => asset.type === "source");
  assert.equal(nodes.length, 2);
  const ids = new Set(nodes.map((node) => node.metadata.researchTaskId));
  assert.deepEqual([...ids].sort(), ["research_identitykb003", "research_identitykb004"]);
  assert.equal(new Set(nodes.map((node) => node.id)).size, 2);
});

test("E4 KB state 版本仍为 2，未触发迁移", async () => {
  const { service } = await makeService();
  await service.depositResearch(taskOf("research_identitykb005", "https://nodejs.org/docs/latest/api/"));
  const state = await service.exportState();
  assert.equal(state.version, 2);
  assert.equal(state.migratedFrom, undefined);
});

test("E5 现有资产不受影响（空库沉淀后仅新增节点）", async () => {
  const { service } = await makeService();
  const before = await service.exportState();
  assert.equal(before.assets.length, 0);
  await service.depositResearch(taskOf("research_identitykb006", "https://nodejs.org/docs/latest/api/"));
  const after = await service.exportState();
  assert.ok(after.assets.length > 0);
  assert.equal(after.version, 2);
});