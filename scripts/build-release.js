#!/usr/bin/env node
"use strict";

/**
 * 个人版发布构建（版本从 manifest/agent-core 读取并校验一致）。
 *
 * 产物：
 *   dist/extension/                         仅扩展（package-smoke 使用）
 *   release/liu-kanshan-2.0-personal/       完整发布目录
 *   release/liu-kanshan-2.0-personal-release.zip
 *
 * 不包含：.env、.data、node_modules、tests、assets/backup、日志。
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..");
const RELEASE_NAME = "liu-kanshan-2.0-personal";
const RELEASE_DIR = path.join(ROOT, "release", RELEASE_NAME);
const DIST_EXT = path.join(ROOT, "dist", "extension");
const ZIP_PATH = path.join(ROOT, "release", `${RELEASE_NAME}-release.zip`);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function fail(message) {
  console.error(`[build-release] ${message}`);
  process.exit(1);
}

function copyFiltered(src, dest, shouldSkip) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const rel = path.relative(ROOT, from).replace(/\\/g, "/");
    if (shouldSkip(rel, entry.name, entry)) continue;
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyFiltered(from, to, shouldSkip);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to);
    }
  }
}

function copyIfExists(relPath, destRoot) {
  const src = path.join(ROOT, relPath);
  if (!fs.existsSync(src)) fail(`缺少文件：${relPath}`);
  const dest = path.join(destRoot, path.basename(relPath));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
}

function assertNoSecrets(dir) {
  const forbidden = [".env", ".data", "node_modules"];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (forbidden.includes(entry.name)) {
        fail(`发布目录包含禁止项：${path.join(current, entry.name)}`);
      }
      if (entry.isDirectory()) walk(path.join(current, entry.name));
    }
  };
  walk(dir);
}

function buildExtension(target) {
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  for (const file of ["manifest.json", "background.js", "COPYRIGHT.md"]) {
    fs.copyFileSync(path.join(ROOT, file), path.join(target, file));
  }
  for (const dir of ["css", "js", "shared"]) {
    fs.cpSync(path.join(ROOT, dir), path.join(target, dir), { recursive: true });
  }
  fs.cpSync(path.join(ROOT, "assets", "character"), path.join(target, "assets", "character"), {
    recursive: true,
  });
  // 扩展内文档：用当前根 README，而不是旧的 dist README。
  fs.copyFileSync(path.join(ROOT, "README.md"), path.join(target, "README.md"));
}

function main() {
  const manifest = readJson(path.join(ROOT, "manifest.json"));
  const backendPkg = readJson(path.join(ROOT, "agent-core", "package.json"));
  const version = readJson(path.join(ROOT, "version.json"));
  if (manifest.version !== backendPkg.version) {
    fail(`版本不一致：manifest=${manifest.version}, backend=${backendPkg.version}`);
  }
  for (const key of ["softwareVersion", "agentCoreVersion", "extensionVersion", "installerVersion"]) {
    if (version[key] !== manifest.version) {
      fail(`版本不一致：version.json.${key}=${version[key]}, manifest=${manifest.version}`);
    }
  }
  if (!Number.isInteger(version.dataSchemaVersion) || version.dataSchemaVersion < 1) {
    fail("version.json.dataSchemaVersion 非法");
  }
  if (!fs.existsSync(path.join(ROOT, "agent-core", ".env.example"))) {
    fail("缺少 agent-core/.env.example");
  }

  fs.rmSync(RELEASE_DIR, { recursive: true, force: true });
  fs.rmSync(DIST_EXT, { recursive: true, force: true });
  fs.mkdirSync(RELEASE_DIR, { recursive: true });

  // 1) 扩展：dist 与 release/extension 使用同一份文件。
  buildExtension(DIST_EXT);
  fs.cpSync(DIST_EXT, path.join(RELEASE_DIR, "extension"), { recursive: true });

  // 2) 后端：排除密钥、运行时数据、依赖、测试和日志。
  copyFiltered(
    path.join(ROOT, "agent-core"),
    path.join(RELEASE_DIR, "agent-core"),
    (rel, name, entry) => {
      if (entry.isDirectory()) {
        if (["node_modules", ".data", "test", ".git"].includes(name)) return true;
      }
      if (name === ".env" || name.endsWith(".log")) return true;
      return false;
    }
  );

  // 2b) 共享意图目录：agent-core 通过 ../shared/intent-catalog.json 读取。
  fs.cpSync(path.join(ROOT, "shared"), path.join(RELEASE_DIR, "shared"), { recursive: true });

  // 3) 文档与根说明。
  fs.cpSync(path.join(ROOT, "docs"), path.join(RELEASE_DIR, "docs"), { recursive: true });
  for (const file of ["README.md", "AI_ARCHITECTURE.md", "COPYRIGHT.md", "version.json", "STAGE18_AUDIT_REPORT.md", "STAGE19_AUDIT_REPORT.md", "STAGE19_ASSET_REQUIREMENTS.md", "STAGE19_IMPLEMENTATION_REPORT.md", "STAGE19_TEST_REPORT.md", "STAGE20_UI_AUDIT_REPORT.md", "STAGE20_DESIGN_SYSTEM.md", "STAGE20_IMPLEMENTATION_REPORT.md", "STAGE20_TEST_REPORT.md", "STAGE21_PRE_AUDIT_REPORT.md", "STAGE21_AGENT_ARCHITECTURE.md", "STAGE21_AGENT_RUNTIME.md", "STAGE21_TOOL_SYSTEM.md", "STAGE21_ZHIHU_INTEGRATION.md", "STAGE21_SECURITY_REPORT.md", "STAGE21_TEST_REPORT.md", "STAGE21_IMPLEMENTATION_REPORT.md", "STAGE21_MODEL_PROVIDER_AUDIT.md", "STAGE21_MULTI_PROVIDER_DESIGN.md", "STAGE21_MODEL_PROVIDER_IMPLEMENTATION.md", "STAGE22_PRE_AUDIT_REPORT.md", "STAGE22_PROVIDER_ARCHITECTURE.md", "STAGE22_MODEL_INTERFACE.md", "STAGE22_ADAPTER_IMPLEMENTATION.md", "STAGE22_MODEL_CAPABILITIES.md", "STAGE22_GLM_MIGRATION_REPORT.md", "STAGE22_SECURITY_REPORT.md", "STAGE22_TEST_REPORT.md", "STAGE22_IMPLEMENTATION_REPORT.md", "STAGE23_PRE_AUDIT_REPORT.md", "STAGE23_UI_DESIGN.md", "STAGE23_MODEL_MANAGEMENT_API.md", "STAGE23_CREDENTIAL_STORE_REPORT.md", "STAGE23_MODEL_CONFIGURATION_REPORT.md", "STAGE23_PROVIDER_INTEGRATION_REPORT.md", "STAGE23_SECURITY_REPORT.md", "STAGE23_TEST_REPORT.md", "STAGE23_IMPLEMENTATION_REPORT.md", "STAGE24_AUDIT_REPORT.md", "STAGE24_IMPLEMENTATION_PLAN.md", "STAGE24_ARCHITECTURE.md", "STAGE24_SUMMARY_SYSTEM.md", "STAGE24_TOKEN_BUDGET.md", "STAGE24_TEST_REPORT.md", "STAGE24_IMPLEMENTATION_REPORT.md", "STAGE25_AUDIT_REPORT.md", "STAGE25_TEST_REPORT.md", "STAGE25_IMPLEMENTATION_REPORT.md", "STAGE26_AUDIT_REPORT.md", "STAGE26_IMPLEMENTATION_PLAN.md", "STAGE26_ARCHITECTURE.md", "STAGE26_MEMORY_UPGRADE.md", "STAGE26_PERSONALIZATION.md", "STAGE26_MODEL_SCHEDULING.md", "STAGE26_TEST_REPORT.md", "STAGE26_IMPLEMENTATION_REPORT.md", "STAGE27_AUDIT_REPORT.md", "STAGE27_IMPLEMENTATION_PLAN.md", "STAGE27_ARCHITECTURE.md", "STAGE27_LEARNING_DATA.md", "STAGE27_TEST_REPORT.md", "STAGE27_IMPLEMENTATION_REPORT.md", "STAGE28_AUDIT_REPORT.md", "STAGE28_IMPLEMENTATION_PLAN.md", "STAGE28_ARCHITECTURE.md", "STAGE28_TEST_REPORT.md", "STAGE28_IMPLEMENTATION_REPORT.md", "STAGE30_ARCHITECTURE.md", "STAGE30_IMPLEMENTATION_REPORT.md", "STAGE30_TEST_REPORT.md", "STAGE31_PERSONA_SYSTEM.md", "STAGE31_TEST_REPORT.md", "STAGE31_IMPLEMENTATION_REPORT.md", "STAGE29_SECURITY_AUDIT_REPORT.md", "STAGE29_SECURITY_ARCHITECTURE.md", "STAGE29_BACKUP_RESTORE.md", "STAGE29_TEST_REPORT.md", "STAGE29_IMPLEMENTATION_REPORT.md", "STAGE32_AUDIT_REPORT.md", "STAGE32_ARCHITECTURE.md", "STAGE32_TOOL_API.md", "STAGE32_TEST_REPORT.md", "STAGE32_IMPLEMENTATION_REPORT.md", "STAGE33_ARCHITECTURE.md", "STAGE33_TEST_REPORT.md", "STAGE33_IMPLEMENTATION_REPORT.md", "STAGE34_ARCHITECTURE.md", "STAGE34_TEST_REPORT.md", "STAGE34_IMPLEMENTATION_REPORT.md", "STAGE35_AUDIT_REPORT.md", "STAGE35_IMPLEMENTATION_PLAN.md", "STAGE35_ARCHITECTURE.md", "STAGE35_TEST_REPORT.md", "STAGE35_IMPLEMENTATION_REPORT.md", "STAGE35_UI_OPTIMIZATION_REPORT.md", "STAGE36_AUDIT_REPORT.md", "STAGE36_IMPLEMENTATION_PLAN.md", "STAGE36_ARCHITECTURE.md", "STAGE36_TEST_REPORT.md", "STAGE36_IMPLEMENTATION_REPORT.md", "STAGE36_AB_REPORT.md", "STAGE37_AUDIT_REPORT.md", "STAGE37_IMPLEMENTATION_PLAN.md", "STAGE37_ARCHITECTURE.md", "STAGE37_TEST_REPORT.md", "STAGE37_IMPLEMENTATION_REPORT.md", "STAGE38_AGENT_AUDIT_REPORT.md", "STAGE38_AGENT_IMPLEMENTATION_PLAN.md", "STAGE38_AGENT_TEST_REPORT.md", "STAGE38_DAG_AUDIT.md", "STAGE38_DAG_IMPLEMENTATION_PLAN.md", "STAGE38_DAG_TEST_REPORT.md", "AGENT_PERFORMANCE_AUDIT.md", "AGENT_LIFECYCLE_FIX_REPORT.md", "AGENT_PERFORMANCE_TEST_REPORT.md", "STAGE39_AUDIT_REPORT.md", "STAGE39_IMPLEMENTATION_PLAN.md", "STAGE39_TEST_REPORT.md", "STAGE40_AUDIT_REPORT.md", "STAGE40_IMPLEMENTATION_PLAN.md", "STAGE40_ARCHITECTURE.md", "STAGE40_ALGORITHM.md", "STAGE40_TEST_REPORT.md", "STAGE40_DEMO.md", "STAGE40_IMPLEMENTATION_REPORT.md", "RELEASE_NOTES.md", "README_INSTALL.md", "VERSIONING.md", "DATA_MIGRATION.md", "UPGRADE_GUIDE.md", "ROLLBACK_GUIDE.md"]) {
    if (fs.existsSync(path.join(ROOT, file))) {
      fs.copyFileSync(path.join(ROOT, file), path.join(RELEASE_DIR, file));
    }
  }
  if (fs.existsSync(path.join(ROOT, "docs", "FINAL_TEST_REPORT.md"))) {
    fs.copyFileSync(
      path.join(ROOT, "docs", "FINAL_TEST_REPORT.md"),
      path.join(RELEASE_DIR, "docs", "FINAL_TEST_REPORT.md")
    );
  }

  assertNoSecrets(RELEASE_DIR);

  // 4) ZIP：在 release/ 下打包，解压后得到一层 liu-kanshan-2.0-personal/。
  fs.rmSync(ZIP_PATH, { force: true });
  execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      path.join(ROOT, "scripts", "zip-release.ps1"),
      "-SourceDir",
      RELEASE_DIR,
      "-Destination",
      ZIP_PATH,
    ],
    { stdio: "inherit" }
  );

  const zipHash = crypto.createHash("sha256").update(fs.readFileSync(ZIP_PATH)).digest("hex");
  fs.writeFileSync(path.join(ROOT, "release", "SHA256.txt"), `${zipHash}  ${path.basename(ZIP_PATH)}
`);

  const extFiles = fs.readdirSync(path.join(RELEASE_DIR, "extension")).sort();
  const backendFiles = fs.readdirSync(path.join(RELEASE_DIR, "agent-core")).sort();
  console.log("[build-release] OK");
  console.log(JSON.stringify({
    version: manifest.version,
    release: path.relative(ROOT, RELEASE_DIR),
    zip: path.relative(ROOT, ZIP_PATH),
    extensionEntries: extFiles,
    backendEntries: backendFiles,
    zipBytes: fs.statSync(ZIP_PATH).size,
    sha256: zipHash,
  }, null, 2));
}

main();
