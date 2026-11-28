/**
 * P1.6-E-C 第二批：来源身份字段的 schema 白名单与持久化测试。
 * 目标：新字段保存后可回读；非法值不进入；历史数据缺失时安全默认。
 */
import test from "node:test";
import assert from "node:assert/strict";

import { normalizeResearchTask } from "../research/schema.js";

function makeTask(sources) {
  const task = normalizeResearchTask({
    schemaVersion: 1,
    taskId: "research_identity0001",
    title: "来源身份测试",
    originalQuery: "测试来源身份",
    subQuestions: [{ id: "q1", question: "测试问题", sources: [] }],
    researchType: { type: "topic", label: "话题" },
    status: "created",
    createdAt: "2026-11-28T00:00:00.000Z",
    updatedAt: "2026-11-28T00:00:00.000Z",
  });
  task.sources = sources;
  return task;
}

test("B1 新身份字段可保存并回读", () => {
  const task = normalizeResearchTask(makeTask([{
    id: "https://example.com/a",
    url: "https://example.com/a",
    title: "示例",
    sourceProvider: "web",
    canonicalSourceId: "src_0123456789abcdef",
    canonicalSourceIdStatus: "resolved",
    identityVersion: 1,
    identityFlags: ["http_scheme", "tracking_params_removed"],
    deepLinkUrl: "https://example.com/a/deep",
  }]));
  const source = task.sources[0];
  assert.equal(source.canonicalSourceId, "src_0123456789abcdef");
  assert.equal(source.canonicalSourceIdStatus, "resolved");
  assert.equal(source.identityVersion, 1);
  assert.deepEqual(source.identityFlags, ["http_scheme", "tracking_params_removed"]);
  assert.equal(source.deepLinkUrl, "https://example.com/a/deep");
});

test("B2 非法 canonicalSourceId 被丢弃而不是模糊接受", () => {
  for (const bad of ["src_XYZ", "src_0123456789abcde", "src_0123456789abcdef00", "0123456789abcdef", "src_zzzzzzzzzzzzzzzz"]) {
    const task = normalizeResearchTask(makeTask([{
      id: "s1",
      url: "https://example.com/a",
      canonicalSourceId: bad,
    }]));
    assert.equal(task.sources[0].canonicalSourceId, "", bad);
  }
});

test("B3 非法状态与未知 flag 被过滤", () => {
  const task = normalizeResearchTask(makeTask([{
    id: "s1",
    url: "https://example.com/a",
    canonicalSourceIdStatus: "definitely_resolved",
    identityFlags: ["http_scheme", "made_up_flag"],
    identityVersion: 7,
  }]));
  assert.equal(task.sources[0].canonicalSourceIdStatus, "");
  assert.deepEqual(task.sources[0].identityFlags, ["http_scheme"]);
  assert.equal(task.sources[0].identityVersion, 7);
});

test("B4 历史来源缺失新字段时安全默认，不影响旧字段", () => {
  const task = normalizeResearchTask(makeTask([{
    id: "https://old.example.com/x",
    url: "https://old.example.com/x",
    originalUrl: "https://old.example.com/x",
    finalUrl: "https://old.example.com/x",
    contentStatus: "FULL_TEXT",
  }]));
  const source = task.sources[0];
  assert.equal(source.id, "https://old.example.com/x");
  assert.equal(source.deepLinkUrl, "");
  assert.equal(source.canonicalSourceId, "");
  assert.equal(source.canonicalSourceIdStatus, "");
  assert.equal(source.identityVersion, 0);
  assert.deepEqual(source.identityFlags, []);
  assert.equal(source.contentStatus, "FULL_TEXT");
});

test("B5 identityFlags 最多保留 6 项且去重后仍为数组", () => {
  const task = normalizeResearchTask(makeTask([{
    id: "s1",
    url: "https://example.com/a",
    identityFlags: ["http_scheme", "http_scheme", "tracking_params_removed", "percent_normalized", "unresolved_ambiguous", "http_scheme", "tracking_params_removed", "percent_normalized"],
  }]));
  assert.ok(Array.isArray(task.sources[0].identityFlags));
  assert.ok(task.sources[0].identityFlags.length <= 6);
  assert.deepEqual(task.sources[0].identityFlags, ["http_scheme", "tracking_params_removed", "percent_normalized", "unresolved_ambiguous"]);
});

test("B6 normalizeResearchTask 是幂等的（两次规范化结果一致）", () => {
  const once = normalizeResearchTask(makeTask([{
    id: "s1",
    url: "https://example.com/a",
    canonicalSourceId: "src_0123456789abcdef",
    canonicalSourceIdStatus: "resolved",
    identityVersion: 1,
    identityFlags: ["http_scheme"],
    deepLinkUrl: "",
  }]));
  const twice = normalizeResearchTask(JSON.parse(JSON.stringify(once)));
  assert.deepEqual(twice.sources, once.sources);
});