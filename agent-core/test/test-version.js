import test from "node:test";
import assert from "node:assert/strict";
import { assertVersionConsistency, getVersionInfo } from "../version.js";
import { DATA_SCHEMA_VERSION } from "../migrations/registry.js";

test("统一版本信息一致", () => {
  const info = assertVersionConsistency();
  assert.match(info.softwareVersion, /^\d+\.\d+\.\d+$/);
  assert.equal(info.agentCoreVersion, info.softwareVersion);
  assert.equal(info.extensionVersion, info.softwareVersion);
  assert.equal(info.installerVersion, info.softwareVersion);
  assert.equal(info.extensionManifestVersion, info.softwareVersion);
  assert.equal(info.dataSchemaVersion, DATA_SCHEMA_VERSION);
});

test("版本读取不依赖当前工作目录", () => {
  const info = getVersionInfo();
  assert.ok(info.softwareVersion);
  assert.ok(info.agentPackageVersion);
});
