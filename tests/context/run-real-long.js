"use strict";

const fs = require("node:fs");
const path = require("node:path");

const BASE = process.env.AGENT_CORE_URL || "http://127.0.0.1:3210";
const CONVERSATION_ID = `conv_real_long_${Date.now()}`;
const TOTAL = 50;

const topics = [
  "我们继续聊聊桌宠的界面设计。",
  "电路分析里戴维南定理怎么理解？",
  "英语阅读怎么提高速度？",
  "高等数学里极限的定义是什么？",
];

function messageFor(turn) {
  if (turn === 1) return "请记住：我在学高等数学，最薄弱的是辅助函数构造。之后我会问你。";
  if (turn === TOTAL) return "我最开始说我哪方面薄弱？只回答薄弱的内容。";
  return topics[(turn - 2) % topics.length];
}

async function main() {
  const startedAt = Date.now();
  const rounds = [];
  for (let turn = 1; turn <= TOTAL; turn += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    const requestStarted = Date.now();
    try {
      const response = await fetch(`${BASE}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scene: "chat",
          conversation_id: CONVERSATION_ID,
          messages: [{ role: "user", content: messageFor(turn) }],
        }),
        signal: controller.signal,
      });
      const payload = await response.json();
      const info = payload.context_info || {};
      rounds.push({
        turn,
        http: response.status,
        ok: response.ok,
        provider: payload.provider || null,
        fallback_level: payload.fallback_level ?? null,
        reply: payload.reply || "",
        context_info: info,
        ms: Date.now() - requestStarted,
      });
      console.log(
        `round ${String(turn).padStart(2, "0")} http=${response.status} provider=${payload.provider} fallback=${payload.fallback_level} managed=${info.managed} summary_v=${info.summary_version} dropped=${info.dropped_messages} used=${info.messages_used} tokens=${info.estimated_context_tokens} ms=${Date.now() - requestStarted}`,
      );
      if (!response.ok) {
        console.error("request failed:", JSON.stringify(payload).slice(0, 500));
        break;
      }
    } catch (error) {
      rounds.push({ turn, ok: false, error: error.name === "AbortError" ? "timeout" : error.message });
      console.error(`round ${turn} failed:`, error.name === "AbortError" ? "timeout" : error.message);
      break;
    } finally {
      clearTimeout(timer);
    }
  }

  const last = rounds[rounds.length - 1] || {};
  const reply = String(last.reply || "");
  const finalOk =
    rounds.length === TOTAL &&
    rounds.every((item) => item.ok) &&
    /辅助函数|辅助/.test(reply);
  const result = {
    stage: 24,
    kind: "real-glm-long-conversation",
    conversation_id: CONVERSATION_ID,
    total_requested: TOTAL,
    completed: rounds.length,
    final_reply: reply,
    final_ok: finalOk,
    summary_versions: rounds.map((item) => item.context_info?.summary_version ?? null),
    providers: Array.from(new Set(rounds.map((item) => item.provider).filter(Boolean))),
    rounds,
    elapsed_ms: Date.now() - startedAt,
  };
  const output = path.join(__dirname, "..", "..", "tests", "results-stage24-real-long.json");
  fs.writeFileSync(output, JSON.stringify(result, null, 2));
  console.log(`\nFINAL: ${finalOk ? "PASS" : "FAIL"} completed=${rounds.length}/${TOTAL} reply=${reply.slice(0, 120)}`);
  console.log(`saved: ${output}`);
  process.exit(finalOk ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
