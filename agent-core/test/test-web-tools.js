import assert from "node:assert/strict";
import test from "node:test";

import { fetchPublicPage, htmlToText, isPrivateAddress, WebError } from "../web/fetch.js";

test("私网与本机地址识别", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "172.16.0.1", "169.254.169.254", "::1", "fc00::1", "fe80::1"]) {
    assert.equal(isPrivateAddress(ip), true, ip + " should be private");
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "2001:4860:4860::8888"]) {
    assert.equal(isPrivateAddress(ip), false, ip + " should be public");
  }
});

test("SSRF 防护拒绝非 http、localhost 与云元数据地址", async () => {
  for (const url of ["file:///etc/passwd", "http://127.0.0.1:3210/health", "http://169.254.169.254/latest/meta-data", "http://localhost:8080/"]) {
    await assert.rejects(() => fetchPublicPage(url), (error) => error instanceof WebError);
  }
});

test("HTML 清理保留文本并移除脚本样式", () => {
  const text = htmlToText("<html><style>.x{}</style><script>alert(1)</script><h1>标题</h1><p>正文 &amp; 内容</p></html>");
  assert.match(text, /标题/);
  assert.match(text, /正文 & 内容/);
  assert.doesNotMatch(text, /alert\(1\)|\.x\{/);
});
