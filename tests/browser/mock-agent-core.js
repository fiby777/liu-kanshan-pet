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
  let summaryMode = options.summaryMode || "glm";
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

    if (req.url === "/summary" && req.method === "POST") {
      if (summaryMode === "error500") {
        sendJson(500, { error: { code: "INTERNAL_ERROR", message: "长文总结服务暂时异常（Mock）。" } });
        return;
      }
      if (summaryMode === "invalid") {
        sendJson(200, { summary: null, provider: "glm", fallback_level: 1 });
        return;
      }
      if (summaryMode === "slow") {
        await new Promise((resolve) => setTimeout(resolve, options.slowMs || 1500));
      }
      if (summaryMode === "offline") {
        sendJson(503, { error: { code: "INTERNAL_ERROR", message: "长文总结服务离线（Mock）。" } });
        return;
      }

      const content = payload && typeof payload.content === "string" ? payload.content : "";
      const chapters =
        payload && Array.isArray(payload.sections) && payload.sections.length
          ? payload.sections.slice(0, 3)
          : [{ title: "第一章", level: 2 }];
      const partial = summaryMode === "partial";
      const local = summaryMode === "local";
      const provider = local ? "local" : mode === "zhihu" ? "zhihu" : "glm";
      const fallbackLevel = local ? 3 : provider === "zhihu" ? 2 : 1;
      sendJson(200, {
        summary: {
          summary_id: "summary-mock-1",
          title: (payload && payload.title) || "长文测试",
          content_type: (payload && payload.content_type) || "article",
          overview: "全文围绕学习方法的改进展开，强调用主动回忆和间隔练习替代被动重读。",
          full_summary:
            "文章先说明被动重读的局限，再介绍主动回忆与间隔练习的具体做法。" +
            "随后用多个章节讨论如何安排复习节奏，并给出可执行的记录方法。",
          sections: chapters.map((chapter, index) => ({
            title: chapter.title || `第 ${index + 1} 章`,
            summary: `第 ${index + 1} 部分说明了一个关键做法。`,
            key_points: [`章节要点 ${index + 1}`, "保留原文证据"],
          })),
          key_points: ["主动回忆比重复阅读更有效", "间隔练习能减少遗忘", "记录证据有助于形成判断"],
          important_concepts: ["主动回忆", "间隔练习", "证据记录"],
          examples: ["作者用一个学习实验说明间隔练习的效果"],
          conclusion: "把阅读变成可检验的练习，才能形成长期记忆。",
          reflection_questions: ["我现在的复习方式属于被动重读吗？"],
          warnings: partial ? ["第 3 段总结失败，已保留其余内容。"] : [],
          processing: {
            strategy: "chunked_long",
            total_chunks: 3,
            completed_chunks: partial ? 2 : 3,
            failed_chunks: partial ? 1 : 0,
            coverage_status: partial ? "partial" : "complete",
            summary_status: partial ? "partial" : "success",
            calls: 4,
            estimated_tokens: Math.max(1, Math.round(content.length / 1.5)),
            token_estimate: "estimated",
            duration_ms: 12,
            failed_chunk_ids: partial ? ["chunk_003"] : [],
          },
        },
        provider,
        fallback_level: fallbackLevel,
        usage: { available: false, reason: "unavailable" },
        request_id: "summary-mock-1",
      });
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
    getSummaryMode: () => summaryMode,
    setSummaryMode(next) {
      summaryMode = next;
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
