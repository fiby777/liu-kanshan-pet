/**
 * 阶段四十五 P1：Windows 本地敏感文件 ACL 收口。
 *
 * Node 在 Windows 上忽略 `mode: 0o600`，文件会继承目录 ACL（常见是 Users 可读）。
 * 这里在文件创建后立即调用 icacls：
 *   - 关闭继承（/inheritance:r）
 *   - 只授予当前用户、SYSTEM、Administrators 完全控制
 * 读取与验证走 PowerShell Get-Acl，并用 SID 比较（中文用户名/控制台代码页不会误判）。
 * 失败时抛错，由调用方决定是否继续；绝不静默降级为宽松权限。
 *
 * 非 Windows 平台直接返回 skipped（POSIX 依赖 0600）。
 */
import { execFileSync } from "node:child_process";

const IS_WINDOWS = process.platform === "win32";

const SYSTEM_SID = "S-1-5-18";
const ADMIN_SID = "S-1-5-32-544";
const USERS_SID = "S-1-5-32-545";
const EVERYONE_SID = "S-1-1-0";
const AUTHENTICATED_SID = "S-1-5-11";
const WRITE_RIGHTS = /(Write|Modify|FullControl|CreateFiles|AppendData|Delete)/;

function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function runPowerShell(script) {
  return execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
    { encoding: "utf8", windowsHide: true, timeout: 30_000 },
  );
}

function currentUserSid() {
  if (!IS_WINDOWS) return "";
  try {
    const out = runPowerShell("[Console]::OutputEncoding=[Text.Encoding]::UTF8; [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value");
    const match = /S-1-[0-9-]+/.exec(out);
    return match ? match[0] : "";
  } catch {
    return "";
  }
}

function runIcacls(args) {
  return execFileSync("icacls", args, { encoding: "utf8", windowsHide: true, timeout: 20_000 });
}

/**
 * 关闭继承并只授予 当前用户 / SYSTEM / Administrators 完全控制。
 * 返回 { ok, applied, details }；失败抛错（code=ACL_RESTRICT_FAILED）。
 */
function restrictFileToCurrentUser(file, options = {}) {
  if (!IS_WINDOWS) return { ok: true, applied: false, details: { reason: "POSIX_MODE_0600" } };
  const sid = options.sid || currentUserSid();
  const grants = [sid ? `*${sid}` : null, `*${SYSTEM_SID}`, `*${ADMIN_SID}`].filter(Boolean);
  try {
    const args = [file, "/inheritance:r"];
    for (const grant of grants) args.push("/grant:r", `${grant}:F`);
    runIcacls(args);
  } catch (error) {
    const failure = new Error(`Token 文件 ACL 收紧失败：${error.message}`);
    failure.code = "ACL_RESTRICT_FAILED";
    failure.file = file;
    throw failure;
  }
  const verdict = verifyAcl(file, { sid });
  if (!verdict.ok) {
    const failure = new Error(`Token 文件 ACL 校验未通过：${verdict.problems.join("；")}`);
    failure.code = "ACL_RESTRICT_FAILED";
    failure.file = file;
    failure.problems = verdict.problems;
    throw failure;
  }
  return { ok: true, applied: true, details: { sid, grants } };
}

/** 读取 ACL 条目：[{ sid, type, inherited, rights }] */
/**
 * 诊断计数：readAcl 会启动一次 PowerShell（本机实测约 1.3s）。
 * 鉴权中间件绝不能在每个请求上调用它，这里用计数器守住这条约束（回归测试会断言）。
 */
let aclReadCount = 0;
function aclReadStats() {
  return { reads: aclReadCount };
}
function resetAclReadStats() {
  aclReadCount = 0;
}

function readAcl(file) {
  aclReadCount += 1;
  if (!IS_WINDOWS) return { ok: false, platform: process.platform, reason: "NOT_WINDOWS", entries: [], raw: "" };
  const script = [
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8",
    `$acl = Get-Acl -LiteralPath ${psQuote(file)}`,
    "$acl.Access | ForEach-Object { [pscustomobject]@{ sid = $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value; type = $_.AccessControlType.ToString(); inherited = $_.IsInherited; rights = $_.FileSystemRights.ToString() } } | ConvertTo-Json -Compress",
  ].join("; ");
  try {
    const raw = runPowerShell(script).trim();
    if (!raw) return { ok: true, entries: [], raw };
    const parsed = JSON.parse(raw);
    const entries = (Array.isArray(parsed) ? parsed : [parsed]).map((entry) => ({
      sid: String(entry.sid || ""),
      type: String(entry.type || ""),
      inherited: Boolean(entry.inherited),
      rights: String(entry.rights || ""),
    }));
    return { ok: true, entries, raw };
  } catch (error) {
    return { ok: false, reason: "ACL_READ_FAILED", error: error.message, entries: [], raw: "" };
  }
}

/** 校验：无继承条目；当前用户与 SYSTEM 有显式允许；Users/Everyone/已认证用户不得有写权限 */
function verifyAcl(file, options = {}) {
  if (!IS_WINDOWS) return { ok: true, applied: false, problems: [], entries: [] };
  const sid = options.sid || currentUserSid();
  const acl = readAcl(file);
  if (!acl.ok) return { ok: false, applied: true, problems: [`无法读取 ACL（${acl.reason}）`], entries: [] };
  const allow = acl.entries.filter((entry) => entry.type.toLowerCase() === "allow");
  const problems = [];
  if (!sid) problems.push("无法确定当前用户 SID");
  else if (!allow.some((entry) => entry.sid === sid && !entry.inherited)) problems.push("缺少当前用户条目");
  if (!allow.some((entry) => entry.sid === SYSTEM_SID && !entry.inherited)) problems.push("缺少 SYSTEM 条目");
  for (const [label, value] of [
    ["Users", USERS_SID],
    ["Everyone", EVERYONE_SID],
    ["Authenticated Users", AUTHENTICATED_SID],
  ]) {
    const broad = allow.filter((entry) => entry.sid === value);
    if (broad.some((entry) => WRITE_RIGHTS.test(entry.rights))) problems.push(`存在过宽权限：${label}`);
  }
  if (acl.entries.some((entry) => entry.inherited)) problems.push("仍存在继承权限");
  return { ok: problems.length === 0, applied: true, problems, sid, entries: acl.entries };
}

export { IS_WINDOWS, SYSTEM_SID, ADMIN_SID, currentUserSid, readAcl, verifyAcl, restrictFileToCurrentUser, aclReadStats, resetAclReadStats };
