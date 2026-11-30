import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Stage 41 评估基准集的完整性检查：样本数量、标注字段、枚举合法性、ID 唯一。
// 实际指标由 scripts/stage41-benchmark.mjs 生成；这里只保证基准集本身可复核。

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, "fixtures", "stage41");

async function load(name) {
  return JSON.parse(await readFile(path.join(dir, name), "utf8"));
}

const SOURCE_TYPES = ["primary", "documentation", "personal", "official", "academic", "community", "user_experience", "news", "commercial", "unknown"];
const AUTHORITIES = ["primary", "secondary", "community", "unknown"];
const CITATION_REASONS = ["exact_excerpt", "excerpt_mismatch", "missing_excerpt", "content_unavailable", "source_missing", "missing_evidence"];
const RELATION_TYPES = ["conflicts", "different_scope", "different_premises", "supplements", "unrelated"];

test("F1 来源标注集 20 条，字段与枚举合法", async () => {
  const fx = await load("sources.json");
  assert.equal(fx.samples.length, 20);
  const ids = new Set();
  for (const sample of fx.samples) {
    assert.ok(sample.id && !ids.has(sample.id), "ID 必须唯一：" + sample.id);
    ids.add(sample.id);
    assert.ok(/^https?:\/\//.test(sample.url), "URL 必须合法：" + sample.id);
    assert.ok(SOURCE_TYPES.includes(sample.labels.sourceType), "sourceType 非法：" + sample.id);
    assert.ok(AUTHORITIES.includes(sample.labels.authority), "authority 非法：" + sample.id);
    assert.equal(typeof sample.labels.eligible, "boolean");
  }
});

test("F2 来源标注集覆盖一手与非一手（至少有 documentation/academic/primary 与 community/commercial）", async () => {
  const fx = await load("sources.json");
  const types = new Set(fx.samples.map((sample) => sample.labels.sourceType));
  for (const type of ["documentation", "academic", "primary", "community", "commercial"]) {
    assert.equal(types.has(type), true, "缺少类别：" + type);
  }
});

test("F3 引用标注集 20 条，期望理由在枚举内且覆盖六类", async () => {
  const fx = await load("citations.json");
  assert.equal(fx.samples.length, 20);
  const reasons = new Set();
  for (const sample of fx.samples) {
    assert.ok(Array.isArray(sample.sourceIds));
    assert.ok(CITATION_REASONS.includes(sample.expected.verificationReason), "理由非法：" + sample.id);
    reasons.add(sample.expected.verificationReason);
  }
  for (const reason of CITATION_REASONS) {
    assert.equal(reasons.has(reason), true, "缺少引用失败类别：" + reason);
  }
});

test("F4 关系标注集 15 条，期望类型在枚举内且覆盖五类", async () => {
  const fx = await load("relations.json");
  assert.equal(fx.samples.length, 15);
  const types = new Set();
  for (const sample of fx.samples) {
    assert.ok(sample.left?.id && sample.right?.id, "观点 ID 缺失：" + sample.id);
    assert.ok(sample.left?.claim && sample.right?.claim, "观点文本缺失：" + sample.id);
    assert.ok(RELATION_TYPES.includes(sample.expected.type), "关系类型非法：" + sample.id);
    types.add(sample.expected.type);
  }
  for (const type of RELATION_TYPES) {
    assert.equal(types.has(type), true, "缺少关系类别：" + type);
  }
});

test("F5 基准集声明合成属性，避免被当作真实抓取质量", async () => {
  const sources = await load("sources.json");
  const citations = await load("citations.json");
  assert.match(sources.description, /人工/);
  assert.match(citations.description, /人工/);
});