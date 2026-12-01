import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createLocalAuth } from "../security/local-auth.js";
import { readAcl, verifyAcl, restrictFileToCurrentUser } from "../security/windows-acl.js";

const silentLogger = { info() {}, warn() {}, error() {} };
const IS_WINDOWS = process.platform === "win32";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "lks-acl-"));
}

test("Token 文件创建后 ACL 只保留当前用户/SYSTEM/Administrators", { skip: !IS_WINDOWS && "仅 Windows 有 ACL" }, () => {
  const dir = tempDir();
  const auth = createLocalAuth({ dataDir: dir, logger: silentLogger });
  const token = auth.ensureToken();
  assert.match(token, /^lks_[a-f0-9]{64}$/);

  const file = path.join(dir, "api-token");
  assert.ok(fs.existsSync(file));

  const acl = readAcl(file);
  assert.equal(acl.ok, true);
  assert.ok(acl.raw.length > 0);

  const verdict = verifyAcl(file);
  assert.deepEqual(verdict.problems, [], `ACL 仍有问题：${JSON.stringify(verdict.problems)}`);
  assert.equal(verdict.ok, true);
});

test("ACL 校验能发现宽松继承权限（构造一个未收紧的文件）", { skip: !IS_WINDOWS && "仅 Windows 有 ACL" }, () => {
  const dir = tempDir();
  const loose = path.join(dir, "loose-token");
  fs.writeFileSync(loose, "lks_" + "a".repeat(64));
  const before = verifyAcl(loose);
  // 新建文件通常继承目录 ACL（含继承标记），这里允许平台差异，但必须能被识别出问题。
  assert.equal(before.ok, false);

  restrictFileToCurrentUser(loose);
  const after = verifyAcl(loose);
  assert.deepEqual(after.problems, []);
});

test("非 Windows 平台依赖 0600，不执行 icacls", { skip: IS_WINDOWS && "仅非 Windows 分支" }, () => {
  const dir = tempDir();
  const result = restrictFileToCurrentUser(path.join(dir, "token"));
  assert.equal(result.applied, false);
});
