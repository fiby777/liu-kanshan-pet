/**
 * 阶段四十六性能回归：鉴权中间件不得在每个请求上调用 PowerShell 校验 ACL。
 *
 * 背景：阶段四十五 P1 为了“旧 token 文件自愈”，把 ensureTokenAcl 放进了 ensureToken，
 * 而 middleware 每个请求都会调用 ensureToken —— 结果每个带鉴权的接口都要启动一次
 * PowerShell（本机约 1.3s），所有 /models、/kb、/research 请求被测出 2.1–2.4s，
 * 聊天因为排队/请求超时预算被吃光而表现为“总是超时”，按钮点击也明显卡顿。
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createLocalAuth } from "../security/local-auth.js";
import { aclReadStats, resetAclReadStats } from "../security/windows-acl.js";

const silentLogger = { info() {}, warn() {}, error() {} };
const IS_WINDOWS = process.platform === "win32";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "lks-auth-cache-"));
}

function fakeRequest(token) {
  return { path: "/models", method: "GET", headers: token ? { "x-lks-token": token } : {} };
}

function fakeResponse() {
  const res = {
    statusCode: 200,
    payload: null,
    status(code) { res.statusCode = code; return res; },
    json(body) { res.payload = body; return res; },
  };
  return res;
}

test("中间件处理多个请求只校验一次 ACL", { skip: !IS_WINDOWS && "仅 Windows 需要启动 PowerShell 校验" }, async () => {
  const dir = tempDir();
  resetAclReadStats();
  const auth = createLocalAuth({ dataDir: dir, logger: silentLogger });
  const token = auth.ensureToken();
  const afterStartup = aclReadStats().reads;
  assert.ok(afterStartup >= 1, "启动时应至少校验一次 ACL");

  for (let i = 0; i < 5; i += 1) {
    let proceed = false;
    auth.middleware(fakeRequest(token), fakeResponse(), () => { proceed = true; });
    assert.equal(proceed, true);
  }
  auth.middleware(fakeRequest(), fakeResponse(), () => {});
  auth.middleware(fakeRequest("lks_wrong"), fakeResponse(), () => {});

  assert.equal(aclReadStats().reads, afterStartup, "请求处理阶段不应再启动 PowerShell 校验 ACL");
});

test("重启后使用已存在的 token 仍会做一次 ACL 校验", { skip: !IS_WINDOWS && "仅 Windows 需要启动 PowerShell 校验" }, () => {
  const dir = tempDir();
  const first = createLocalAuth({ dataDir: dir, logger: silentLogger });
  const token = first.ensureToken();

  resetAclReadStats();
  const second = createLocalAuth({ dataDir: dir, logger: silentLogger });
  assert.equal(second.ensureToken(), token);
  assert.equal(aclReadStats().reads, 1, "进程启动时应校验一次 ACL（旧文件自愈）");
});