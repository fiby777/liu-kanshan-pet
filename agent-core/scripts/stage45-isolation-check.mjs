/**
 * 阶段四十五：多用户 / 多实例隔离验证。
 *
 * 启动 3 个使用不同 LKS_DATA_DIR 的隔离实例，分别写入独立 KB 资产，
 * 断言：
 *   1. 每个实例只能看到自己写入的资产；
 *   2. 真实 agent-core/.data 的条目数与 mtime 完全不变；
 *   3. 每个实例 /security/status.dataDir 指向自己的隔离目录。
 */
import { spawn } from "node:child_process";
import { mkdtemp, rm, readFile, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { writeFile } from "node:fs/promises";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const REAL_DATA = path.join(ROOT, ".data");
const ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function waitHealth(base) {
  for (let i = 0; i < 80; i += 1) {
    try {
      const response = await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return true;
    } catch {
      // 等待启动
    }
    await sleep(250);
  }
  return false;
}

async function pair(base) {
  const response = await fetch(`${base}/security/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: "{}",
  });
  const payload = await response.json();
  return payload?.data?.token || "";
}

async function snapshot(dir) {
  try {
    const info = await stat(dir);
    return { exists: true, entries: (await readdir(dir)).length, mtimeMs: info.mtimeMs };
  } catch {
    return { exists: false, entries: 0, mtimeMs: 0 };
  }
}

async function main() {
  const before = await snapshot(REAL_DATA);
  const tempRoot = await mkdtemp(path.join(tmpdir(), "lks-isolation-"));
  const instances = [];
  const results = { startedAt: new Date().toISOString(), instances: [], realData: { before }, ok: true };

  for (let i = 0; i < 3; i += 1) {
    const port = await freePort();
    const dataDir = path.join(tempRoot, `user-${i + 1}`, "data");
    const child = spawn(process.execPath, ["server.js"], {
      cwd: ROOT,
      env: { ...process.env, LKS_DATA_DIR: dataDir, GLM_API_KEY: "", PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    instances.push({ index: i + 1, port, dataDir, child });
    instances.at(-1).stderr = () => stderr;
  }

  try {
    for (const instance of instances) {
      const base = `http://127.0.0.1:${instance.port}`;
      const healthy = await waitHealth(base);
      const token = healthy ? await pair(base) : "";
      const entry = { user: instance.index, port: instance.port, healthy, token: Boolean(token), assetId: null };
      results.instances.push(entry);
      if (!healthy || !token) {
        results.ok = false;
        continue;
      }
      const title = `隔离资产-用户${instance.index}`;
      const created = await fetch(`${base}/kb/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-lks-token": token },
        body: JSON.stringify({ type: "note", title, content: `仅属于用户 ${instance.index} 的隔离测试资产。` }),
      }).then((response) => response.json());
      entry.assetId = created?.data?.asset?.id || null;
      entry.createSuccess = Boolean(created?.success);
      const stats = await fetch(`${base}/kb/stats`, { headers: { "x-lks-token": token } }).then((response) =>
        response.json()
      );
      entry.assetCount = stats?.data?.assets ?? null;
      const status = await fetch(`${base}/security/status`, { headers: { "x-lks-token": token } }).then((response) =>
        response.json()
      );
      entry.dataDir = status?.data?.dataDir || "";
      entry.dataDirIsolated = entry.dataDir.includes(`user-${instance.index}`);
      const listed = await fetch(`${base}/kb/assets?limit=50`, { headers: { "x-lks-token": token } }).then((response) =>
        response.json()
      );
      const titles = (listed?.data?.items || listed?.data?.assets || []).map((item) => item.title);
      entry.seesOwn = titles.includes(title);
      entry.seesOthers = titles.some((value) => /隔离资产-用户/.test(value) && value !== title);
      const statePath = path.join(instance.dataDir, "knowledge-base", "state.json");
      try {
        const state = JSON.parse(await readFile(statePath, "utf8"));
        entry.stateFileAssets = (state.assets || []).length;
      } catch (error) {
        entry.stateFileAssets = `missing: ${error.code}`;
      }
      if (!entry.createSuccess || !entry.seesOwn || entry.seesOthers || !entry.dataDirIsolated) {
        results.ok = false;
      }
    }

    // 交叉检查：实例 1 不应看到实例 2/3 的资产，反之亦然（上一步 seesOthers 已覆盖）。
    const after = await snapshot(REAL_DATA);
    results.realData.after = after;
    results.realData.unchanged = after.entries === before.entries && after.mtimeMs === before.mtimeMs;
    if (!results.realData.unchanged) results.ok = false;
  } finally {
    for (const instance of instances) {
      instance.child.kill();
    }
    await rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }

  results.finishedAt = new Date().toISOString();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = path.resolve(ROOT, "..", "tests", `stage45-isolation-${stamp}.json`);
  await writeFile(out, JSON.stringify(results, null, 2), "utf8");
  console.log(JSON.stringify(results, null, 2));
  console.log(`\n[isolation] ok=${results.ok} file=${out}`);
  process.exit(results.ok ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});