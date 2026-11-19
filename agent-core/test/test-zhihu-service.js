import assert from "node:assert/strict";
import test from "node:test";

import { createZhihuService } from "../zhihu/service.js";
import { dedupeZhihuContents, normalizeZhihuContent } from "../zhihu/content.js";
import { parseZhihuUrl } from "../zhihu/url.js";

const ANSWER = "https://www.zhihu.com/question/2094390233919926767/answer/2094742471548860161";
const ARTICLE = "https://zhuanlan.zhihu.com/p/1989396900957406499";

function fakeCli(overrides = {}) {
  return {
    async searchZhihu() {
      return {
        Code: 0,
        Data: {
          Items: [
            { ContentID: "2094742471548860161", ContentType: "Answer", Title: "回答标题", ContentText: "摘要内容", Url: ANSWER, AuthorName: "作者" },
            { ContentID: "1989396900957406499", ContentType: "Article", Title: "文章标题", ContentText: "文章摘要", Url: ARTICLE },
          ],
        },
      };
    },
    async hot() {
      return { Code: 0, Data: { Items: [{ Title: "热点一", Url: "https://www.zhihu.com/question/1", Summary: "热点摘要" }] } };
    },
    async questionAnswers() {
      return { Code: 0, Data: { Items: [{ ContentToken: "2094742471548860161", Url: ANSWER, Summary: "服务端回答摘要" }], Paging: { IsEnd: true } } };
    },
    ...overrides,
  };
}

function memoryStore() {
  const items = new Map();
  return {
    async upsertMany(list) {
      for (const item of list) items.set(`${item.contentType}:${item.contentId}`, item);
    },
    async findByUrl(url) {
      return [...items.values()].find((item) => item.url === url) || null;
    },
    async list() { return [...items.values()]; },
    async clear() { items.clear(); },
  };
}

test("知乎 URL：指定回答、专栏和 19 位 ID", () => {
  const answer = parseZhihuUrl(ANSWER);
  assert.equal(answer.ok, true);
  assert.equal(answer.contentType, "answer");
  assert.equal(answer.contentId, "2094742471548860161");
  assert.equal(answer.questionId, "2094390233919926767");
  const article = parseZhihuUrl(ARTICLE);
  assert.equal(article.contentType, "article");
  assert.equal(article.contentId, "1989396900957406499");
  assert.equal(parseZhihuUrl("https://example.com/p/1").ok, false);
});

test("内容标准化与去重：同一回答页面正文优先，不合并不同回答", () => {
  const official = normalizeZhihuContent({
    contentType: "answer", contentId: "2", questionId: "1", title: "回答",
    content: "官方摘要", url: "https://www.zhihu.com/question/1/answer/2?utm_source=a", author: "作者",
  }, { sourceMethod: "official_api" });
  const page = normalizeZhihuContent({
    contentType: "answer", contentId: "2", questionId: "1", title: "回答",
    content: "页面完整正文", url: "https://www.zhihu.com/question/1/answer/2#x", sections: [{ title: "一", content: "正文" }],
  }, { sourceMethod: "page_dom" });
  const other = normalizeZhihuContent({
    contentType: "answer", contentId: "3", questionId: "1", title: "另一个回答",
    content: "完整正文", url: "https://www.zhihu.com/question/1/answer/3",
  }, { sourceMethod: "page_dom" });
  const merged = dedupeZhihuContents([official, page, other]);
  assert.equal(merged.length, 2);
  const answer = merged.find((item) => item.contentId === "2");
  assert.equal(answer.content, "页面完整正文");
  assert.deepEqual(answer.provenance.sourceMethods.sort(), ["official_api", "page_dom"]);
  assert.equal(answer.provenance.contentVerified, false);
});

test("知乎服务：搜索/热榜使用统一结构，回答摘要不伪造全文", async () => {
  const service = createZhihuService({ cli: fakeCli(), store: memoryStore(), now: () => new Date("2026-11-19T00:00:00Z") });
  const search = await service.search({ query: "AI", count: 5 });
  assert.equal(search.items.length, 2);
  assert.equal(search.items[0].contentType, "answer");
  assert.equal(search.items[0].summary, "摘要内容");
  assert.equal(search.items[1].title, "文章标题");
  const hot = await service.hot({ limit: 10 });
  assert.equal(hot.items[0].rank, 1);
  assert.equal(hot.items[0].title, "热点一");
  const question = await service.getQuestion({ url: "https://www.zhihu.com/question/2094390233919926767" });
  assert.equal(question.question.contentAvailable, false);
  assert.equal(question.answers[0].summaryOnly, true);
  assert.equal(question.answers[0].summary, "服务端回答摘要");
});

test("知乎服务：未缓存全文返回明确错误，页面缓存后可读取", async () => {
  const store = memoryStore();
  const service = createZhihuService({ cli: fakeCli(), store });
  await assert.rejects(() => service.getContent({ url: ANSWER }), (error) => {
    assert.equal(error.code, "ZHIHU_CONTENT_REQUIRES_PAGE");
    return true;
  });
  await assert.rejects(() => service.cachePage({ url: ANSWER, content: "页面正文", content_type: "article" }), (error) => {
    assert.equal(error.code, "ZHIHU_TARGET_ID_MISMATCH");
    return true;
  });
  const cached = await service.cachePage({ url: ANSWER, title: "回答", author: "作者", content: "页面正文", content_type: "answer" });
  assert.equal(cached.content, "页面正文");
  const fetched = await service.getContent({ url: ANSWER });
  assert.equal(fetched.content, "页面正文");
  assert.equal(fetched.provenance.sourceMethod, "page_dom");
});

test("知乎服务：CLI 认证错误可识别", async () => {
  const cli = fakeCli({ async searchZhihu() { const error = new Error("需要登录"); error.code = "ZHIHU_AUTH_REQUIRED"; throw error; } });
  const service = createZhihuService({ cli, store: memoryStore() });
  await assert.rejects(() => service.search({ query: "AI" }), (error) => {
    assert.equal(error.code, "ZHIHU_AUTH_REQUIRED");
    return true;
  });
});
