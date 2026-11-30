import test from "node:test";
import assert from "node:assert/strict";

import { isNearDuplicateQuery, querySimilarity, planAdaptiveRound } from "../exploration/adaptive.js";
import { planSourceRound } from "../exploration/sources.js";
import { detectGaps } from "../exploration/gaps.js";

const NOW = new Date("2026-11-28T12:00:00Z").getTime();

function gap(overrides = {}) {
  return {
    id: "gap_test",
    type: "single_source",
    description: "观点只有单一来源支持",
    preferredSource: "mixed",
    queryCandidates: ["不同观点：Node js 的模块解析机制"],
    priority: "medium",
    status: "open",
    ...overrides,
  };
}

function plan(extra = {}) {
  return planAdaptiveRound({
    round: 0,
    gaps: [gap()],
    history: [],
    initialQueries: ["Node js 的模块解析机制 官方 文档"],
    researchType: { type: "technology" },
    limits: {},
    budget: { toolCalls: 3, maxToolCalls: 32 },
    elapsedMs: 0,
    maxElapsedMs: 600000,
    ...extra,
  });
}

test("去重：与初始查询完全相同 → 不再搜索", () => {
  const result = plan({ gaps: [gap({ queryCandidates: ["Node js 的模块解析机制 官方 文档"] })] });
  assert.equal(result.action, "stop");
  assert.equal(result.reason, "no_new_queries");
});

test("去重：仅空格差异 → 不再搜索", () => {
  const result = plan({ gaps: [gap({ queryCandidates: ["Node   js   的模块解析机制   官方 文档"] })] });
  assert.equal(result.action, "stop");
  assert.equal(result.reason, "no_new_queries");
});

test("去重：仅尾部后缀差异（旧实现被剥光的情况）→ 不再搜索", () => {
  // 旧实现会生成 "Node js 的模块解析机制 不同观点"，被 normalizeQuery 剥成纯主题，
  // 与初始查询近似度 1.0；这里用剥光后的形态验证仍会被拦。
  const result = plan({ gaps: [gap({ queryCandidates: ["Node js 的模块解析机制 不同观点"] })] });
  assert.equal(result.action, "stop");
  assert.equal(result.reason, "no_new_queries");
});

test("去重：语义高度相似（相似度 ≥0.75）→ 不再搜索", () => {
  const result = plan({ gaps: [gap({ queryCandidates: ["Node.js 的模块解析机制 官方说明"] })] });
  assert.ok(querySimilarity("Node.js 的模块解析机制 官方说明", "Node js 的模块解析机制 官方 文档") >= 0.75);
  assert.equal(result.action, "stop");
  assert.equal(result.reason, "no_new_queries");
});

test("去重：真正不同的子问题可以通过", () => {
  const result = plan({ gaps: [gap({ queryCandidates: ["Python 3.13 free-threading 官方说明"] })] });
  assert.equal(result.action, "search");
  assert.deepEqual(result.queries, ["Python 3.13 free-threading 官方说明"]);
});

test("去重：多条初始查询全部进入集合", () => {
  const initialQueries = [
    "Node js 的模块解析机制 官方 文档",
    "Node.js 模块解析 CommonJS 与 ESM",
    "Node.js 模块解析 工具调用",
  ];
  for (const candidate of initialQueries) {
    const result = plan({ initialQueries, gaps: [gap({ queryCandidates: [candidate] })] });
    assert.equal(result.action, "stop", `应拦下：${candidate}`);
    assert.equal(result.reason, "no_new_queries");
  }
});

test("去重：初始查询重复插入不影响结果", () => {
  const initialQueries = ["Node js 的模块解析机制", "Node js 的模块解析机制", "  Node js 的模块解析机制  "];
  const result = plan({ initialQueries });
  assert.equal(result.action, "stop");
  assert.equal(result.reason, "no_new_queries");
});

test("去重：未执行的候选查询不会被当成已使用", () => {
  // initialQueries 只应包含 searchAttempts 里真实执行过的查询；
  // 这里模拟“候选存在但从未执行”，该查询必须可以通过。
  const result = plan({ initialQueries: [], gaps: [gap({ queryCandidates: ["反方观点：Node js 的模块解析机制"] })] });
  assert.equal(result.action, "search");
  assert.deepEqual(result.queries, ["反方观点：Node js 的模块解析机制"]);
});

test("去重：no_new_queries 带可诊断的重复信息", () => {
  const result = plan({
    initialQueries: ["Node js 的模块解析机制 官方 文档"],
    gaps: [gap({ queryCandidates: ["Node js 的模块解析机制 官方 文档"] })],
  });
  assert.equal(result.reason, "no_new_queries");
  assert.equal(result.duplicates.length, 1);
  const [duplicate] = result.duplicates;
  assert.equal(duplicate.reason, "near_duplicate_query");
  assert.match(duplicate.duplicateOf, /官方 文档/);
  assert.ok(!JSON.stringify(duplicate).includes("<html"), "诊断信息不得包含正文");
});

test("缺口查询：不同类型使用不同前缀，且都包含研究主题", () => {
  const topic = "Node.js 的模块解析机制";
  const gaps = detectGaps({
    viewpoints: [
      {
        id: "vp_1",
        claim: "Node.js 的模块解析在 ESM 下更严格",
        premises: ["Node.js 官方文档说明 ESM 解析规则"],
        sourceIds: ["s1"],
        evidenceIds: [],
        scope: "",
      },
      {
        id: "vp_2",
        claim: "Node.js 的模块解析在 CommonJS 下更宽松",
        premises: ["CommonJS 允许省略扩展名"],
        sourceIds: ["s1"],
        evidenceIds: [],
        scope: "",
      },
    ],
    relations: [
      { id: "rel_1", fromId: "vp_1", toId: "vp_2", type: "conflicts", rationale: "口径不同" },
    ],
    evidence: [
      { id: "ev_1", evidenceId: "ev_1", claim: "Node.js 的模块解析在 ESM 下更严格", sourceId: "s1", status: "insufficient" },
    ],
    researchType: { type: "technology" },
    sources: [{ id: "s1", url: "https://nodejs.org/docs/latest/api/", sourceType: "documentation", contentStatus: "FULL_TEXT" }],
    analyses: {},
    subQuestions: [],
    topic,
    now: NOW,
  });

  const byType = new Map(gaps.map((item) => [item.type, item]));
  assert.ok(byType.has("missing_counterargument"));
  // 缺口主题会经过 compact()/topicOf() 规范化（去掉点号等符号），这里按前缀与核心词断言。
  const counter = gaps.find((item) => item.type === "missing_counterargument" && item.queryCandidates.length);
  assert.ok(counter && counter.queryCandidates[0].startsWith("反方观点："), "反方观点前缀");
  if (byType.has("unresolved_conflict")) {
    assert.ok(byType.get("unresolved_conflict").queryCandidates[0].startsWith("争议焦点："), "争议焦点前缀");
  }
  const missingEvidence = gaps.find((item) => item.type === "missing_evidence" && item.queryCandidates.length);
  if (missingEvidence) {
    assert.ok(missingEvidence.queryCandidates[0].startsWith("案例数据："));
  }
  for (const item of gaps) {
    for (const query of item.queryCandidates) {
      assert.ok(query.includes("模块解析机制"), `查询应包含研究主题：${query}`);
      assert.ok(/^[^：]{2,8}：/.test(query), `查询应带前缀：${query}`);
    }
  }
});

test("planSourceRound：直接接收 initialQueries 时同样生效", () => {
  const result = planSourceRound({
    round: 0,
    gaps: [gap({ queryCandidates: ["Node js 的模块解析机制 官方 文档"] })],
    history: [],
    initialQueries: ["Node js 的模块解析机制 官方 文档"],
    researchType: { type: "technology" },
    limits: {},
  });
  assert.notEqual(result.action, "search");
});

test("isNearDuplicateQuery：阈值仍为 0.75，未放宽", () => {
  assert.equal(isNearDuplicateQuery("反方观点：Node js 的模块解析机制", ["Node js 的模块解析机制"]), true);
  assert.equal(isNearDuplicateQuery("Python 3.13 GIL 移除", ["Node js 的模块解析机制"]), false);
});