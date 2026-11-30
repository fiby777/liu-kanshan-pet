import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { classifyPair } from "../exploration/relations.js";
import { normalizeViewpoint } from "../exploration/schema.js";

/**
 * P1.7-C P1.6：人工标注的冲突正/负样本（synthetic，小样本）。
 * 只验证分类能力，不代表真实研究语料覆盖率。
 */
const here = dirname(fileURLToPath(import.meta.url));
const fixturePath = join(here, "..", "tests", "fixtures", "p1-7-c-p1-6", "conflict-positive", "samples.json");
const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));

function viewpoint(raw) {
  return normalizeViewpoint({
    claim: raw.claim,
    scope: raw.scope,
    premises: raw.premises,
    sourceIds: raw.sourceIds,
    id: raw.id,
  });
}

test("正负样本齐全且人工标注字段完整", () => {
  assert.ok(fixture.samples.length >= 6, "样本不得少于 6 条");
  const positives = fixture.samples.filter((item) => item.annotation.expectedRelation === "conflicts");
  assert.ok(positives.length >= 2, "至少两条真实硬对立正样本");
  for (const sample of fixture.samples) {
    for (const key of ["sharedObject", "sharedScope", "stanceA", "stanceB", "expectedRelation"]) {
      assert.ok(sample.annotation[key], `${sample.id} 缺少标注 ${key}`);
    }
  }
});

test("每条样本的分类结果与人工标注一致", () => {
  for (const sample of fixture.samples) {
    const relation = classifyPair(viewpoint(sample.viewpointA), viewpoint(sample.viewpointB));
    assert.equal(relation.type, sample.annotation.expectedRelation, `${sample.id} 分类不符`);
    assert.notEqual(relation.status, "verified", `${sample.id} 无证据证据时不得标 verified`);
  }
});

test("无证据的硬对立保持未验证，带证据的冲突可 verified", () => {
  const sample = fixture.samples.find((item) => item.id === "K1");
  const relation = classifyPair(viewpoint(sample.viewpointA), viewpoint(sample.viewpointB));
  assert.equal(relation.type, "conflicts");
  assert.notEqual(relation.status, "verified");
  assert.equal(relation.evidenceIds?.length || 0, 0, "无证据不得凭空产生 evidenceIds");

  const evidenced = fixture.samples.find((item) => item.id === "P2");
  const withEvidence = classifyPair(viewpoint(evidenced.viewpointA), viewpoint(evidenced.viewpointB), {
    evidenceIds: ["ev_p2_a", "ev_p2_b"],
  });
  assert.equal(withEvidence.type, "conflicts");
});

test("范围不同与前提不同不会被误判为冲突", () => {
  for (const id of ["N1", "N2"]) {
    const sample = fixture.samples.find((item) => item.id === id);
    const relation = classifyPair(viewpoint(sample.viewpointA), viewpoint(sample.viewpointB));
    assert.notEqual(relation.type, "conflicts", `${id} 不应被判为冲突`);
  }
});