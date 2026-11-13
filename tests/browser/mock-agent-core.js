/* 阶段七浏览器测试用 Mock Agent Core：固定端口 3210，不调用真实模型。 */
"use strict";

const http = require("node:http");

const DEFAULT_REPLY = "这是测试环境里的 Mock 模型回复。";
const ZHIHU_REPLY = [
  "核心观点：习惯的养成关键在于降低开始的阻力。",
  "关键知识点：",
  "- 先做五分钟，比等待动力更可靠",
  "- 把大目标拆成小步骤",
  "逻辑分析：文章先提出观点，再给出可执行的小步骤作为论据。",
  "学习提示：读完后用自己的话复述一遍核心观点。",
].join("\n");

function readBody(req) {
  return new Promise((resolve) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => resolve(body));
  });
}

/**
 * @param {{ mode?: "glm"|"zhihu"|"preset"|"error500"|"invalid"|"slow", reply?: string, petState?: string }} options
 */
async function startMockAgentCore(options = {}) {
  let mode = options.mode || "glm";
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const body = await readBody(req);
    let payload = null;
    try {
      payload = body ? JSON.parse(body) : null;
    } catch (error) {
      payload = null;
    }

    requests.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: payload,
    });

    const sendJson = (status, value) => {
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": req.headers.origin || "",
        Vary: "Origin",
      });
      res.end(JSON.stringify(value));
    };

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": req.headers.origin || "",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        Vary: "Origin",
      });
      res.end();
      return;
    }

    if (req.url === "/health" && req.method === "GET") {
      sendJson(200, { ok: true });
      return;
    }

    if (req.url !== "/chat" || req.method !== "POST") {
      sendJson(404, { error: { code: "INVALID_REQUEST", message: "接口不存在" } });
      return;
    }

    if (mode === "error500") {
      sendJson(500, { error: { code: "INTERNAL_ERROR", message: "AI 服务暂时异常（Mock）。" } });
      return;
    }

    if (mode === "invalid") {
      sendJson(200, { reply: "", pet_state: "unknown_state", provider: "glm", fallback_level: 1 });
      return;
    }

    if (mode === "slow") {
      await new Promise((resolve) => setTimeout(resolve, options.slowMs || 1500));
    }

    const scene = payload && typeof payload.scene === "string" ? payload.scene : "chat";
    const zhihu = scene === "zhihu";
    let provider = "glm";
    let fallbackLevel = 1;
    if (mode === "zhihu") {
      provider = "zhihu";
      fallbackLevel = 2;
    } else if (mode === "preset") {
      provider = "preset";
      fallbackLevel = 3;
    }

    sendJson(200, {
      reply:
        options.reply ||
        (zhihu && mode === "glm" ? ZHIHU_REPLY : DEFAULT_REPLY),
      pet_state: options.petState || (zhihu ? "note_push" : "happy_wave"),
      provider,
      fallback_level: fallbackLevel,
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(3210, "127.0.0.1", resolve);
  });

  return {
    server,
    requests,
    getMode: () => mode,
    setMode(next) {
      mode = next;
    },
    close() {
      return new Promise((resolve) => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close(resolve);
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections();
        }
      });
    },
  };
}

module.exports = {
  startMockAgentCore,
  DEFAULT_REPLY,
  ZHIHU_REPLY,
};
