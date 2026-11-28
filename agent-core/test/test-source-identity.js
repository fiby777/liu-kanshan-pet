/**
 * P1.6-E-C 第一批：来源身份核心模块单元测试。
 * 只测纯函数；不触网、不读写任务文件。
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  SOURCE_IDENTITY_VERSION,
  IDENTITY_STATUSES,
  TRACKING_PARAM_PATTERN,
  identityKeyOf,
  canonicalSourceIdOf,
  resolveSourceIdentity,
  identityFieldsOf,
  canonicalSourceIdsOfSources,
  normalizePercentEncoding,
} from "../research/source-identity.js";

const ID_PATTERN = /^src_[0-9a-f]{16}$/;

test("A1 正常 URL 生成 resolved 身份", () => {
  const key = identityKeyOf("https://nodejs.org/docs/latest/api/");
  assert.equal(key.status, "resolved");
  assert.equal(key.key, "https://nodejs.org/docs/latest/api");
  assert.match(canonicalSourceIdOf("https://nodejs.org/docs/latest/api/").canonicalSourceId, ID_PATTERN);
});

test("A2 尾斜杠不影响身份", () => {
  assert.equal(
    canonicalSourceIdOf("https://example.com/a/").canonicalSourceId,
    canonicalSourceIdOf("https://example.com/a").canonicalSourceId,
  );
});

test("A3 域名大小写归一", () => {
  assert.equal(
    canonicalSourceIdOf("https://Example.COM/A").canonicalSourceId,
    canonicalSourceIdOf("https://example.com/A").canonicalSourceId,
  );
  // 路径大小写敏感，不能被归一
  assert.notEqual(
    canonicalSourceIdOf("https://example.com/A").canonicalSourceId,
    canonicalSourceIdOf("https://example.com/a").canonicalSourceId,
  );
});

test("A4 默认端口被规范化掉", () => {
  assert.equal(identityKeyOf("https://example.com:443/x").key, "https://example.com/x");
  assert.equal(identityKeyOf("http://example.com:80/x").key, "http://example.com/x");
});

test("A5 非默认端口必须保留（防误合并）", () => {
  const withPort = identityKeyOf("https://example.com:8443/a");
  assert.equal(withPort.key, "https://example.com:8443/a");
  assert.notEqual(
    canonicalSourceIdOf("https://example.com:8443/a").canonicalSourceId,
    canonicalSourceIdOf("https://example.com/a").canonicalSourceId,
  );
});

test("A6 Fragment 被丢弃", () => {
  assert.equal(
    canonicalSourceIdOf("https://example.com/a#install").canonicalSourceId,
    canonicalSourceIdOf("https://example.com/a").canonicalSourceId,
  );
});

test("A7 已知跟踪参数被剥离并记录 flag", () => {
  const result = identityKeyOf("https://example.com/a?utm_source=x&gclid=9&id=7");
  assert.equal(result.key, "https://example.com/a?id=7");
  assert.ok(result.flags.includes("tracking_params_removed"));
  assert.equal(
    canonicalSourceIdOf("https://example.com/a?utm_source=x").canonicalSourceId,
    canonicalSourceIdOf("https://example.com/a").canonicalSourceId,
  );
});

test("A8 业务查询参数保留", () => {
  assert.equal(identityKeyOf("https://example.com/a?page=2").key, "https://example.com/a?page=2");
  assert.notEqual(
    canonicalSourceIdOf("https://example.com/a?page=1").canonicalSourceId,
    canonicalSourceIdOf("https://example.com/a?page=2").canonicalSourceId,
  );
});

test("A9 参数顺序不影响身份", () => {
  assert.equal(
    canonicalSourceIdOf("https://example.com/a?b=2&a=1").canonicalSourceId,
    canonicalSourceIdOf("https://example.com/a?a=1&b=2").canonicalSourceId,
  );
});

test("A10 www 与裸域不合并（不擅自假设等价）", () => {
  assert.notEqual(
    canonicalSourceIdOf("https://www.example.com/a").canonicalSourceId,
    canonicalSourceIdOf("https://example.com/a").canonicalSourceId,
  );
});

test("A11 http 与 https 不合并，并记录 http_scheme", () => {
  const http = canonicalSourceIdOf("http://example.com/a");
  assert.notEqual(http.canonicalSourceId, canonicalSourceIdOf("https://example.com/a").canonicalSourceId);
  assert.ok(http.flags.includes("http_scheme"));
});

test("A12 百分号编码规范化：非保留字符解码、保留字符大写", () => {
  assert.equal(normalizePercentEncoding("/a%7Eb"), "/a~b");
  assert.equal(normalizePercentEncoding("/a%2fb"), "/a%2Fb");
  assert.equal(
    canonicalSourceIdOf("https://example.com/a%2fb").canonicalSourceId,
    canonicalSourceIdOf("https://example.com/a%2Fb").canonicalSourceId,
  );
  // 编码与否代表不同资源时不能被合并
  assert.notEqual(
    canonicalSourceIdOf("https://example.com/a%2Fb").canonicalSourceId,
    canonicalSourceIdOf("https://example.com/a/b").canonicalSourceId,
  );
});

test("A13 国际化域名转 punycode 后稳定", () => {
  const first = identityKeyOf("https://中文.example/路径");
  const second = identityKeyOf("https://中文.example/路径");
  assert.equal(first.status, "resolved");
  assert.match(first.host, /^xn--/);
  assert.equal(first.key, second.key);
});

test("A14 无效 URL 返回 invalid_url 且不生成身份", () => {
  const result = canonicalSourceIdOf("not a url");
  assert.equal(result.status, "invalid_url");
  assert.equal(result.canonicalSourceId, null);
});

test("A15 缺失 URL 返回 missing_url", () => {
  for (const value of ["", "   ", null, undefined]) {
    const result = canonicalSourceIdOf(value);
    assert.equal(result.status, "missing_url");
    assert.equal(result.canonicalSourceId, null);
  }
});

test("A16 非 http(s) 协议返回 unsupported_scheme", () => {
  for (const value of ["ftp://example.com/a", "file:///c:/a", "javascript:alert(1)"]) {
    const result = canonicalSourceIdOf(value);
    assert.equal(result.status, "unsupported_scheme");
    assert.equal(result.canonicalSourceId, null);
  }
});

test("A17 同一输入多次调用结果一致", () => {
  const url = "https://Example.com/a/?b=2&a=1&utm_medium=x#top";
  assert.deepEqual(canonicalSourceIdOf(url), canonicalSourceIdOf(url));
});

test("A18 输入对象不被修改", () => {
  const source = { id: "legacy", url: "https://example.com/a?utm_source=x", finalUrl: "" };
  const snapshot = JSON.parse(JSON.stringify(source));
  resolveSourceIdentity(source);
  identityFieldsOf(source);
  assert.deepEqual(source, snapshot);
});

test("A19 不同路径不合并", () => {
  assert.notEqual(
    canonicalSourceIdOf("https://example.com/docs/a").canonicalSourceId,
    canonicalSourceIdOf("https://example.com/docs/b").canonicalSourceId,
  );
});

test("A20 根路径与子路径不同身份", () => {
  assert.notEqual(
    canonicalSourceIdOf("https://example.com/").canonicalSourceId,
    canonicalSourceIdOf("https://example.com/a").canonicalSourceId,
  );
});

test("A21 身份格式与状态枚举", () => {
  const result = canonicalSourceIdOf("https://example.com/a");
  assert.match(result.canonicalSourceId, ID_PATTERN);
  assert.ok(IDENTITY_STATUSES.includes(result.status));
  assert.equal(result.identityVersion, SOURCE_IDENTITY_VERSION);
});

test("A22 优先使用 finalUrl（重定向后的权威地址）", () => {
  const resolved = resolveSourceIdentity({
    id: "https://nodejs.org/zh-cn",
    url: "https://nodejs.org/zh-cn",
    finalUrl: "https://nodejs.org/docs/latest/api/",
  });
  assert.equal(resolved.canonicalSourceId, canonicalSourceIdOf("https://nodejs.org/docs/latest/api/").canonicalSourceId);
  assert.equal(resolved.identityUrl, "https://nodejs.org/docs/latest/api/");
});

test("A23 保留历史 source.id 作为 legacy 身份", () => {
  const resolved = resolveSourceIdentity({ id: "a".repeat(64), url: "https://example.com/a" });
  assert.equal(resolved.sourceId, "a".repeat(64));
  assert.match(resolved.canonicalSourceId, ID_PATTERN);
});

test("A24 空 source.id 但 URL 有效时仍可解析", () => {
  const resolved = resolveSourceIdentity({ id: "", url: "https://example.com/a" });
  assert.equal(resolved.sourceId, "");
  assert.equal(resolved.canonicalSourceIdStatus, "resolved");
  assert.match(resolved.canonicalSourceId, ID_PATTERN);
});

test("A25 无 URL 的来源不生成身份，状态为 missing_url", () => {
  const resolved = resolveSourceIdentity({ id: "https://example.com/a" });
  assert.equal(resolved.canonicalSourceId, null);
  assert.equal(resolved.canonicalSourceIdStatus, "missing_url");
  assert.equal(resolved.identityUrl, "");
});

test("A26 forceUnresolved 可显式标记未解析", () => {
  const resolved = resolveSourceIdentity({ url: "https://example.com/a" }, { forceUnresolved: true });
  assert.equal(resolved.canonicalSourceIdStatus, "unresolved");
  assert.equal(resolved.canonicalSourceId, null);
});

test("A27 identityFieldsOf 输出持久化字段名", () => {
  const fields = identityFieldsOf({ url: "https://example.com/a", deepLinkUrl: "https://example.com/a/deep" });
  assert.deepEqual(Object.keys(fields).sort(), [
    "canonicalSourceId",
    "canonicalSourceIdStatus",
    "deepLinkUrl",
    "identityFlags",
    "identityVersion",
  ]);
  assert.equal(fields.deepLinkUrl, "https://example.com/a/deep");
  assert.equal(fields.identityVersion, SOURCE_IDENTITY_VERSION);
});

test("A28 跟踪参数名清单集中且可测", () => {
  for (const name of ["utm_source", "UTM_Campaign", "gclid", "spm", "msclkid"]) {
    assert.equal(TRACKING_PARAM_PATTERN.test(name), true, name);
  }
  for (const name of ["page", "id", "q", "from_page"]) {
    assert.equal(TRACKING_PARAM_PATTERN.test(name), false, name);
  }
});

test("A29 canonicalSourceIdsOfSources 去重、排序、限量", () => {
  const ids = canonicalSourceIdsOfSources([
    { url: "https://example.com/a" },
    { url: "https://example.com/a/" },
    { url: "https://example.com/b" },
    { url: "not a url" },
    { id: "no-url" },
  ]);
  assert.equal(ids.length, 2);
  assert.deepEqual(ids, [...ids].sort());
  assert.equal(canonicalSourceIdsOfSources([...Array(20)].map((_, i) => ({ url: `https://example.com/${i}` }))).length, 8);
});

test("A30 相对 URL 与异常输入不抛异常", () => {
  for (const value of ["/a/b", "//example.com/a", "https://", "https://exa mple.com/a"]) {
    assert.doesNotThrow(() => canonicalSourceIdOf(value));
  }
});