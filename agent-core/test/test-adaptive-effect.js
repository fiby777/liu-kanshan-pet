import test from "node:test";
import assert from "node:assert/strict";

import { decideAfterRound, judgePositiveEffect, STOP_REASONS } from "../exploration/adaptive.js";

// P1.5-C：自适应正向收益与配额停止原因（纯函数，不访问网络、不调用模型）。

test("六条全满足时才判定为正向收益", () => {
  const effect = judgePositiveEffect({
    searchCount: 2,
    newSources: 1,
    newIndependentSources: 1,
    newEvidence: 1,
    resolvedGapIds: ["gap_1"],
    sourceQualityDropped: false,
    duplicateOnly: false,
  });
  assert.equal(effect.positive, true);
  assert.deepEqual(effect.unmet, []);
});

test("没有执行搜索时如实标 no_search", () => {
  const effect = judgePositiveEffect({ newSources: 1, newIndependentSources: 1, newEvidence: 1, resolvedGapIds: ["g"] });
  assert.equal(effect.positive, false);
  assert.deepEqual(effect.unmet, ["no_search"]);
});

test("只有重复来源时不算增量", () => {
  const effect = judgePositiveEffect({
    searchCount: 2,
    newSources: 0,
    newIndependentSources: 0,
    newEvidence: 0,
    resolvedGapIds: ["g"],
    duplicateOnly: true,
  });
  assert.equal(effect.positive, false);
  assert.equal(effect.unmet.includes("no_new_source_or_evidence"), true);
  assert.equal(effect.unmet.includes("duplicate_only"), true);
});

test("缺口没有改善时不能声称正向", () => {
  const effect = judgePositiveEffect({
    searchCount: 1, newSources: 1, newIndependentSources: 1, newEvidence: 1, resolvedGapIds: [],
  });
  assert.equal(effect.positive, false);
  assert.equal(effect.unmet.includes("no_gap_resolved"), true);
});

test("来源质量下降时不能声称正向", () => {
  const effect = judgePositiveEffect({
    searchCount: 1, newSources: 2, newIndependentSources: 2, newEvidence: 1,
    resolvedGapIds: ["g"], sourceQualityDropped: true,
  });
  assert.equal(effect.positive, false);
  assert.equal(effect.unmet.includes("source_quality_dropped"), true);
});

test("配额阻断优先于“无新增价值”作为停止原因", () => {
  const decision = decideAfterRound({
    round: 1, newIndependentSources: 0, newEvidence: 0, quotaBlocked: true,
  });
  assert.equal(decision.stop, true);
  assert.equal(decision.reason, "source_quota_exhausted");
  assert.equal(STOP_REASONS.includes("source_quota_exhausted"), true);
});

test("没有配额阻断时仍是 no_new_value", () => {
  const decision = decideAfterRound({ round: 1, newIndependentSources: 0, newEvidence: 0, quotaBlocked: false });
  assert.equal(decision.reason, "no_new_value");
});

test("预算耗尽优先于配额阻断", () => {
  const decision = decideAfterRound({
    round: 1, newIndependentSources: 0, newEvidence: 0, quotaBlocked: true, budgetExhausted: true,
  });
  assert.equal(decision.reason, "budget_exhausted");
});