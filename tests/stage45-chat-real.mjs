/**
 * 阶段四十五：真实 GLM 普通聊天验收（少量调用）。
 *
 * 覆盖：问候、数学、编程、长输入、多轮上下文、长期记忆注入。
 * 只读服务，不写任何历史数据；输出 tests/stage45-chat-acceptance.json。
 */
import fs from "node:fs/promises";
import path from "node:path";

const BASE = "http://127.0.0.1:3210";
const OUT = path.resolve(process.cwd(), "tests", "stage45-chat-acceptance.json");
const ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

const pair = await fetch(`${BASE}/security/pair`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: ORIGIN },
  body: "{}",
}).then((response) => response.json());
const token = pair?.data?.token;
if (!token) throw new Error("配对失败");

async function chat(message, extra = {}) {
  const started = Date.now();
  const response = await fetch(`${BASE}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-lks-token": token },
    body: JSON.stringify({ messages: [{ role: "user", content: message }], mode: "chat", scene: "chat", ...extra }),
    signal: AbortSignal.timeout(60000),
  });
  const payload = await response.json();
  return {
    httpStatus: response.status,
    totalMs: Date.now() - started,
    reply: payload?.reply ?? payload?.data?.reply ?? "",
    source: payload?.source ?? payload?.data?.source ?? null,
    provider: payload?.provider ?? payload?.model_info?.provider ?? payload?.data?.modelInfo?.provider ?? null,
    error: payload?.error?.code ?? null,
  };
}

const results = [];
const conversationId = `stage45_chat_${Date.now()}`;

// 1. 问候
results.push({ key: "greeting", ...(await chat("你好，简单介绍一下你自己。")) });
// 2. 数学
results.push({ key: "math", ...(await chat("一个水池进水管 3 小时注满，排水管 5 小时放空，同时打开几小时注满？只给结论和算式。")) });
// 3. 编程
results.push({ key: "coding", ...(await chat("用 JavaScript 写一个判断回文字符串的函数，只给代码。")) });
// 4. 长输入（约 3k 字符）
const longText = "请用一句话总结下面文字的核心观点：" + "知识探索需要区分事实与观点，并对来源进行交叉验证。".repeat(80);
results.push({ key: "long_input", length: longText.length, ...(await chat(longText)) });
// 5-6. 多轮上下文（同一 conversation_id）
results.push({ key: "context_1", ...(await chat("记住这个数字：四十二。", { conversation_id: conversationId })) });
const c2 = await chat("刚才我让你记住的数字是多少？只回答数字。", { conversation_id: conversationId });
results.push({ key: "context_2", ...c2, keepsContext: /42|四十二/.test(c2.reply) });
// 7. 长期记忆注入（只注入，不写记忆）
const mem = await chat("我最喜欢的颜色是靛蓝，请复述。", {
  memories: [{ category: "preference", content: "用户最喜欢的颜色是靛蓝", confidence: 0.9 }],
});
results.push({ key: "memory_inject", ...mem, usesMemory: /靛蓝/.test(mem.reply) });

const summary = {
  testedAt: new Date().toISOString(),
  model: "glm-4-flash",
  total: results.length,
  ok: results.filter((item) => item.httpStatus === 200 && item.reply).length,
  providerCounts: results.reduce((acc, item) => {
    const key = item.provider || item.source || "unknown";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {}),
  contextKept: results.find((item) => item.key === "context_2")?.keepsContext ?? null,
  memoryUsed: results.find((item) => item.key === "memory_inject")?.usesMemory ?? null,
  avgMs: Math.round(results.reduce((sum, item) => sum + item.totalMs, 0) / results.length),
  maxMs: Math.max(...results.map((item) => item.totalMs)),
  results,
};

await fs.mkdir(path.dirname(OUT), { recursive: true });
await fs.writeFile(OUT, JSON.stringify(summary, null, 2), "utf8");
console.log(JSON.stringify(summary, null, 2));