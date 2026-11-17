"use strict";

const fs = require("node:fs");
const path = require("node:path");

const BASE = process.env.AGENT_CORE_URL || "http://127.0.0.1:3210";
const LENGTHS = [5, 8, 15, 30];
const topics = [
  "我们继续聊聊桌宠的界面设计。",
  "电路分析里戴维南定理怎么理解？",
  "英语阅读怎么提高速度？",
  "高等数学里极限的定义是什么？",
];

async function chat(conversationId, content) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(`${BASE}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scene: "chat",
        conversation_id: conversationId,
        messages: [{ role: "user", content }],
      }),
      signal: controller.signal,
    });
    const payload = await response.json();
    return { http: response.status, ok: response.ok, payload };
  } finally {
    clearTimeout(timer);
  }
}

async function runLength(length) {
  const conversationId = `conv_real_len${length}_${Date.now()}`;
  const startedAt = Date.now();
  let last = null;
  for (let turn = 1; turn <= length; turn += 1) {
    const text =
      turn === 1
        ? "请记住：我最薄弱的是辅助函数构造，正在学习微分中值定理。"
        : turn === length
          ? "我最开始说我哪方面薄弱？只回答薄弱内容。"
          : topics[(turn - 2) % topics.length];
    last = await chat(conversationId, text);
    if (!last.ok) {
      return { length, ok: false, turn, http: last.http, error: last.payload, elapsed_ms: Date.now() - startedAt };
    }
  }
  const reply = String(last?.payload?.reply || "");
  return {
    length,
    ok: /辅助函数|辅助/.test(reply),
    reply,
    provider: last?.payload?.provider || null,
    summary_version: last?.payload?.context_info?.summary_version ?? null,
    dropped: last?.payload?.context_info?.dropped_messages ?? null,
    used: last?.payload?.context_info?.messages_used ?? null,
    elapsed_ms: Date.now() - startedAt,
  };
}

async function main() {
  const results = [];
  for (const length of LENGTHS) {
    const result = await runLength(length);
    results.push(result);
    console.log(
      `${length} rounds: ${result.ok ? "PASS" : "FAIL"} provider=${result.provider} summary_v=${result.summary_version} dropped=${result.dropped} used=${result.used} reply=${String(result.reply || "").slice(0, 80)}`,
    );
  }
  const output = path.join(__dirname, "..", "..", "tests", "results-stage24-real-lengths.json");
  fs.writeFileSync(output, JSON.stringify({ stage: 24, kind: "real-glm-lengths", results, passed: results.every((item) => item.ok) }, null, 2));
  console.log(`saved: ${output}`);
  process.exit(results.every((item) => item.ok) ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
