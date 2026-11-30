/**
 * P1.7-C P1.6：用人工标注样本验证冲突识别（只读，无网络）。
 * 输出：tests/p1-7-c-p16-conflict.json
 */
import fs from "node:fs";
import path from "node:path";

import { classifyPair, summarizeConflicts } from "../exploration/relations.js";
import { normalizeViewpointRelation } from "../exploration/schema.js";

const fixture = JSON.parse(fs.readFileSync(
  path.join(process.cwd(), "tests/fixtures/p1-7-c-p1-6/conflict-positive/samples.json"),
  "utf8",
));

const rows = [];
for (const sample of fixture.samples) {
  const a = sample.viewpointA;
  const b = sample.viewpointB;
  const relation = classifyPair(a, b);
  const predicted = relation?.type || "none";
  const expectedList = [sample.annotation.expectedRelation, ...(sample.annotation.expectedAlternatives || [])];
  const ok = expectedList.includes(predicted);
  rows.push({
    id: sample.id,
    kind: sample.kind,
    expected: expectedList.join("|"),
    predicted,
    status: relation?.status || null,
    confidence: relation?.confidence || null,
    confidenceScore: relation?.confidenceScore ?? null,
    direction: relation ? { from: relation.from, to: relation.to, reversed: relation.from !== a.id } : null,
    hasEvidenceIds: Array.isArray(relation?.evidenceIds) && relation.evidenceIds.length > 0,
    matched: ok,
    expectedStatus: sample.annotation.expectedStatus,
  });
}

const positives = fixture.samples.filter((item) => item.kind === "hard_conflict" || item.kind === "candidate_without_evidence");
const negatives = fixture.samples.filter((item) => item.kind !== "hard_conflict" && item.kind !== "candidate_without_evidence");

const isConflictType = (value) => ["conflicts", "opposes", "contradicts", "evidence_against"].includes(value);
let tp = 0; let fp = 0; let fn = 0; let tn = 0;
for (const row of rows) {
  const actual = isConflictType(row.predicted);
  const sample = fixture.samples.find((item) => item.id === row.id);
  const expected = isConflictType(sample.annotation.expectedRelation);
  if (expected && actual) tp += 1;
  else if (!expected && actual) fp += 1;
  else if (expected && !actual) fn += 1;
  else tn += 1;
}
const precision = tp + fp ? (tp / (tp + fp)) : null;
const recall = tp + fn ? (tp / (tp + fn)) : null;
const f1 = precision != null && recall != null && precision + recall > 0
  ? (2 * precision * recall) / (precision + recall) : null;

// 去重、候选/已验证区分、方向一致
const conflictRelations = [
  normalizeViewpointRelation({ from: "vp_p1_a", to: "vp_p1_b", type: "conflicts", status: "candidate" }),
  normalizeViewpointRelation({ from: "vp_p1_b", to: "vp_p1_a", type: "conflicts", status: "candidate" }),
  normalizeViewpointRelation({ from: "vp_p2_a", to: "vp_p2_b", type: "conflicts", status: "verified", evidenceIds: ["ev_1"] }),
  normalizeViewpointRelation({ from: "vp_k1_a", to: "vp_k1_b", type: "conflicts", status: "verified", evidenceIds: [] }),
];
const conflictSummary = summarizeConflicts(conflictRelations);

const summary = {
  generatedAt: new Date().toISOString(),
  fixtureVersion: fixture.version,
  sampleCount: fixture.samples.length,
  positiveCount: positives.length,
  negativeCount: negatives.length,
  smallSample: fixture.samples.length < 30,
  metrics: { tp, fp, fn, tn, precision, recall, f1 },
  typeDistribution: rows.reduce((acc, row) => {
    acc[row.predicted] = (acc[row.predicted] || 0) + 1;
    return acc;
  }, {}),
  relationTypeCounts: conflictSummary.types,
  candidateCount: conflictSummary.candidate,
  verifiedCount: conflictSummary.verified,
  dedupe: { raw: conflictRelations.length, summarized: conflictSummary.total },
  rows,
};

const output = path.join(process.cwd(), "..", "tests", "p1-7-c-p16-conflict.json");
fs.writeFileSync(output, JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));