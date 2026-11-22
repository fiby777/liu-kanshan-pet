/**
 * 统一版本信息。
 *
 * version.json 是软件/后端/扩展/安装器/数据结构的唯一来源；
 * 构建脚本负责在打包前校验，运行时 /version 返回同一份信息。
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const VERSION_FILE = fileURLToPath(new URL("../version.json", import.meta.url));
const ROOT = path.dirname(VERSION_FILE);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function readExtensionVersion() {
  for (const candidate of [path.join(ROOT, "extension", "manifest.json"), path.join(ROOT, "manifest.json")]) {
    try {
      const manifest = readJson(candidate);
      if (typeof manifest.version === "string") return manifest.version;
    } catch {
      // 继续尝试下一个位置；缺失由一致性检查报错。
    }
  }
  return "";
}

export function getVersionInfo() {
  const version = readJson(VERSION_FILE);
  return {
    softwareVersion: String(version.softwareVersion || ""),
    agentCoreVersion: String(version.agentCoreVersion || ""),
    extensionVersion: String(version.extensionVersion || ""),
    installerVersion: String(version.installerVersion || ""),
    dataSchemaVersion: Number(version.dataSchemaVersion || 0),
    extensionManifestVersion: readExtensionVersion(),
    agentPackageVersion: (() => {
      try {
        return String(readJson(path.join(ROOT, "agent-core", "package.json")).version || "");
      } catch {
        return "";
      }
    })(),
  };
}

export function assertVersionConsistency() {
  const info = getVersionInfo();
  const expected = info.softwareVersion;
  const mismatches = [];
  if (!expected) mismatches.push("version.json 缺少 softwareVersion");
  for (const key of ["agentCoreVersion", "extensionVersion", "installerVersion"]) {
    if (info[key] !== expected) mismatches.push(`${key}=${info[key] || "missing"}`);
  }
  if (info.extensionManifestVersion && info.extensionManifestVersion !== expected) {
    mismatches.push(`manifest.version=${info.extensionManifestVersion}`);
  }
  if (info.agentPackageVersion && info.agentPackageVersion !== expected) {
    mismatches.push(`agent-core/package.json=${info.agentPackageVersion}`);
  }
  if (!Number.isInteger(info.dataSchemaVersion) || info.dataSchemaVersion < 1) {
    mismatches.push("dataSchemaVersion 非法");
  }
  if (mismatches.length) {
    const error = new Error(`版本信息不一致：${mismatches.join("; ")}`);
    error.code = "VERSION_MISMATCH";
    throw error;
  }
  return info;
}

export const VERSION_PATH = VERSION_FILE;
