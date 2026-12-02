/**
 * 阶段四十七：实时事件流的体积与延迟测量（只读，不创建研究任务）。
 * 用法：LKS_BASE=http://127.0.0.1:3210 node scripts/stage47-events-perf.mjs
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.LKS_BASE || "http://127.0.0.1:3210";
const OUT = path.join(__dirname, "..", "..", "tests", "stage47-events-perf.json");

async function pair() {
  const res = await fetch(BASE + "/security/pair", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "chrome-extension://" + "a".repeat(32) },
    body: JSON.stringify({ clientName: "stage47-perf" }),
  });
  const body = await res.json().catch(() => ({}));
  return body?.data?.token || body?.token || "";
}

async function timed(token, url) {
  const started = process.hrtime.bigint();
  const res = await fetch(BASE + url, { headers: { "X-LKS-Token": token } });
  const text = await res.text();
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  return { ms: Math.round(ms * 10) / 10, bytes: Buffer.byteLength(text), status: res.status, text };
}

async function main() {
  const token = await pair();
  if (!token) throw new Error("无法配对");
  const result = { base: BASE, samples: [], events: {} };

  for (let i = 0; i < 5; i += 1) {
    const changes = await timed(token, "/research/changes?since=0&limit=200");
    const list = await timed(token, "/research/tasks");
    result.samples.push({ round: i + 1, changes: { ms: changes.ms, bytes: changes.bytes, status: changes.status }, list: { ms: list.ms, bytes: list.bytes } });
  }

  const all = await timed(token, "/research/changes?since=0&limit=2000");
  const parsed = JSON.parse(all.text || "{}");
  const events = parsed?.data?.events || [];
  const latest = events.slice(-30);
  result.events = {
    total: events.length,
    sequence: parsed?.data?.sequence,
    bytesForAll: all.bytes,
    bytesFor30: Buffer.byteLength(JSON.stringify(latest)),
    avgBytesPerEvent: events.length ? Math.round(Buffer.byteLength(JSON.stringify(events)) / events.length) : 0,
    types: events.reduce((acc, event) => { acc[event.eventType] = (acc[event.eventType] || 0) + 1; return acc; }, {}),
  };
  const incremental = await timed(token, `/research/changes?since=${parsed?.data?.sequence || 0}&limit=200`);
  result.events.incrementalWhenIdle = { ms: incremental.ms, bytes: incremental.bytes, status: incremental.status };

  await fs.writeFile(OUT, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error("FAILED: " + error.message);
  process.exitCode = 1;
});