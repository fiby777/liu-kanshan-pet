import test from "node:test";
import assert from "node:assert/strict";

import {
  SOURCE_CLASSIFICATION_VERSION,
  classifySource,
  classifySourceType,
} from "../exploration/sources.js";

// Stage 41 来源分类 v2：域名规则优先，contentKind 兜底，并保留判定依据。

test("S1 域名规则命中时证据为 domain", () => {
  const result = classifySource({ url: "https://docs.python.org/3/library/asyncio.html" });
  assert.equal(result.sourceType, "documentation");
  assert.equal(result.sourceTypeEvidence, "domain");
  assert.equal(result.version, SOURCE_CLASSIFICATION_VERSION);
});

test("S2 新增文档域名：docs.rs 不再落到 unknown", () => {
  assert.equal(classifySourceType({ url: "https://docs.rs/serde/latest/serde/" }), "documentation");
  assert.equal(classifySourceType({ url: "https://pkg.go.dev/net/http" }), "documentation");
  assert.equal(classifySourceType({ url: "https://man7.org/linux/man-pages/man1/ls.1.html" }), "documentation");
});

test("S3 既有官方域名保持不变（learn.microsoft.com 仍为 official）", () => {
  assert.equal(classifySourceType({ url: "https://learn.microsoft.com/en-us/azure/" }), "official");
  assert.equal(classifySourceType({ url: "https://developer.mozilla.org/en-US/docs/Web/API" }), "official");
  assert.equal(classifySourceType({ url: "https://developers.google.com/ai" }), "official");
});

test("S4 域名未命中但 contentKind=official_doc 时兜底为 documentation", () => {
  const result = classifySource({ url: "https://www.some-vendor.com/about/product/manual", contentKind: "official_doc" });
  assert.equal(result.sourceType, "documentation");
  assert.equal(result.sourceTypeEvidence, "content_kind");
});

test("S5 contentKind=forum_answer 兜底为 community", () => {
  const result = classifySource({ url: "https://bbs.example.org/t/1", contentKind: "forum_answer" });
  assert.equal(result.sourceType, "community");
  assert.equal(result.sourceTypeEvidence, "content_kind");
});

test("S6 首页与商业页不会被兜底成一手来源", () => {
  const homepage = classifySource({ url: "https://www.todesk.com/", contentKind: "homepage" });
  assert.equal(homepage.sourceType, "unknown");
  assert.equal(homepage.sourceTypeEvidence, "none");

  const shopping = classifySource({ url: "https://item.jd.com/100012043978.html", contentKind: "homepage" });
  assert.equal(shopping.sourceType, "commercial");
  assert.equal(shopping.sourceTypeEvidence, "domain");
});

test("S7 知乎 provider 兜底为 community，判定依据为 provider", () => {
  const result = classifySource({ url: "https://example.org/mirror/zhihu", provider: "zhihu" });
  assert.equal(result.sourceType, "community");
  assert.equal(result.sourceTypeEvidence, "provider");
});

test("S8 无法判断时保持 unknown，不根据标题猜测", () => {
  const result = classifySource({ url: "https://example.org/post", title: "官方权威发布" });
  assert.equal(result.sourceType, "unknown");
  assert.equal(result.sourceTypeEvidence, "none");
});

test("S9 classifySourceType 与 classifySource 的类型结论一致", () => {
  const samples = [
    { url: "https://nodejs.org/api/fs.html" },
    { url: "https://arxiv.org/abs/2401.00001" },
    { url: "https://www.zhihu.com/question/1/answer/2", contentType: "answer" },
    { url: "https://example.org/post" },
  ];
  for (const sample of samples) {
    assert.equal(classifySource(sample).sourceType, classifySourceType(sample));
  }
});

test("S10 分类版本固定，便于审计历史报告", () => {
  assert.equal(SOURCE_CLASSIFICATION_VERSION, "source-classification-2.0");
});