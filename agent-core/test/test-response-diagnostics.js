import test from "node:test";
import assert from "node:assert/strict";

import {
  RESPONSE_DIAGNOSTICS_VERSION, classifyMissingFields, classifyResponseFailure, isFilteredFinish,
  isTruncatedFinish, nextRetryBudget, normalizeFinishReason, shouldRetry,
} from "../knowledge/response-diagnostics.js";

test("D1 finishReason 缺失记为 unavailable，不伪造", () => {
  assert.deepEqual(normalizeFinishReason(""), { reason: "unavailable", available: false });
  assert.deepEqual(normalizeFinishReason(null), { reason: "unavailable", available: false });
});

test("D2 finishReason 归一化为小写并保留可用性", () => {
  assert.deepEqual(normalizeFinishReason("LENGTH"), { reason: "length", available: true });
});

test("D3 截断与内容过滤分别识别", () => {
  assert.equal(isTruncatedFinish("length"), true);
  assert.equal(isTruncatedFinish("stop"), false);
  assert.equal(isFilteredFinish("content_filter"), true);
});

test("D4 空响应归类 empty_content 且可恢复", () => {
  const result = classifyResponseFailure({ text: "   ", finishReason: "stop" });
  assert.equal(result.kind, "empty_content");
  assert.equal(result.recoverable, true);
  assert.equal(result.detail.textLength, 3);
});

test("D5 JSON 形态但解析失败归类 json_format", () => {
  const result = classifyResponseFailure({ text: '{"a":1,', finishReason: "stop" });
  assert.equal(result.kind, "json_format");
  assert.equal(result.detail.startsWithJson, true);
});

test("D6 非 JSON 文本归类 provider_shape", () => {
  const result = classifyResponseFailure({ text: "这是一段说明文字", finishReason: "stop" });
  assert.equal(result.kind, "provider_shape");
});

test("D7 finishReason 截断归类 truncated", () => {
  const result = classifyResponseFailure({ text: '{"a":', finishReason: "length" });
  assert.equal(result.kind, "truncated");
});

test("D8 内容过滤不可恢复，不重试", () => {
  const result = classifyResponseFailure({ text: "x", finishReason: "content_filter" });
  assert.equal(result.recoverable, false);
  assert.equal(shouldRetry({ kind: result.kind, finishReason: "content_filter", attempted: 0 }).retry, false);
});

test("D9 detail 只记录可观察事实，不记录正文", () => {
  const result = classifyResponseFailure({ text: "敏感正文内容ABC", finishReason: "stop" });
  assert.equal(JSON.stringify(result.detail).includes("敏感正文"), false);
  assert.equal(result.detail.version, RESPONSE_DIAGNOSTICS_VERSION);
});

test("D10 缺少必需字段归类 missing_field", () => {
  const result = classifyMissingFields({ title: "" }, ["title", "summary"]);
  assert.equal(result.kind, "missing_field");
  assert.deepEqual(result.detail.missingKeys, ["title", "summary"]);
  assert.equal(classifyMissingFields({ title: "t" }, ["title"]), null);
});

test("D11 截断时降低输出预算且不低于 512，不提高", () => {
  assert.equal(nextRetryBudget(6000, { truncated: true }), 3600);
  assert.equal(nextRetryBudget(600, { truncated: true }), 512);
  assert.equal(nextRetryBudget(6000, { truncated: false }), 6000);
});

test("D12 重试上限为一次", () => {
  assert.equal(shouldRetry({ kind: "json_format", attempted: 1 }).retry, false);
  assert.equal(shouldRetry({ kind: "json_format", attempted: 0 }).retry, true);
});

test("D13 取消后不重试", () => {
  const controller = new AbortController();
  controller.abort();
  const decision = shouldRetry({ kind: "json_format", signal: controller.signal, attempted: 0 });
  assert.equal(decision.retry, false);
  assert.equal(decision.reason, "cancelled");
});

test("D14 鉴权/额度等不可恢复错误不重试", () => {
  for (const code of ["AUTH_FAILED", "QUOTA_EXCEEDED", "TIMEOUT", "MODEL_UNAVAILABLE"]) {
    const decision = shouldRetry({ kind: "json_format", errorCode: code, attempted: 0 });
    assert.equal(decision.retry, false, code);
  }
});

test("D15 可恢复类型允许一次重试", () => {
  for (const kind of ["json_format", "empty_content", "truncated", "provider_shape", "missing_field"]) {
    assert.equal(shouldRetry({ kind, attempted: 0 }).retry, true, kind);
  }
});