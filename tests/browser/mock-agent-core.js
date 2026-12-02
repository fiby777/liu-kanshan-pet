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
  let readingMode = options.readingMode || "ok";
  let zhihuMode = options.zhihuMode || "ok";
  let zhihuAssistantState = null;
  function zhihuAssistantPayload() {
  if (!zhihuAssistantState) zhihuAssistantState = { configured: false, enabled: false, credentialId: "", lastTest: null };
  return {
    configured: Boolean(zhihuAssistantState.configured),
    enabled: Boolean(zhihuAssistantState.enabled),
    available: Boolean(zhihuAssistantState.configured && zhihuAssistantState.enabled),
    source: zhihuAssistantState.configured ? "ui" : "none",
    hasSecret: Boolean(zhihuAssistantState.configured),
    envCompatible: true,
    credentialId: zhihuAssistantState.credentialId,
    credentialStoreAvailable: true,
    model: "zhida-fast-1p5",
    lastTest: zhihuAssistantState.lastTest,
  };
}

  let memoryMode = options.memoryMode || "ok";
  let memoryResponse = options.memoryResponse || null;
  let chatResponse = options.chatResponse || null;
  let chatReplies = Array.isArray(options.chatReplies) ? options.chatReplies.slice() : [];
  let chatReplyIndex = 0;
  let learningMode = options.learningMode || "ok";
  let learningResponse = options.learningResponse || null;
  let agentMode = options.agentMode || "ok";
  let agentTaskSeq = 0;
  const agentTasks = new Map();
  const requests = [];
  let modelDefaultId = "glm";
  let modelSeq = 0;
  let modelCredentialAvailable = true;
  let modelRouting = { mode: "default", manualModelId: "", allowFallback: true };
  const researchTasks = new Map();
  let researchSeq = 0;
  let researchMode = options.researchMode || "ok";
  // 阶段四十七：研究事件流（与真实 Agent Core 的 /research/changes 对齐）。
  let researchEventSeq = 0;
  const researchEventLog = [];
  let researchProgressive = Boolean(options.researchProgressive);

  function emitResearchEvent(task, eventType, extra = {}) {
    researchEventSeq += 1;
    const plan = Array.isArray(task.explorationPlan) ? task.explorationPlan : [];
    const event = {
      eventId: "evt_mock" + String(researchEventSeq).padStart(6, "0"),
      taskId: task.taskId,
      sequence: researchEventSeq,
      eventType,
      timestamp: Date.now(),
      taskStatus: extra.taskStatus || task.status,
      stepId: extra.stepId || "",
      stepStatus: extra.stepStatus || "",
      progress: {
        completed: plan.filter((step) => step.status === "completed").length,
        total: plan.length,
      },
      message: extra.message || "",
    };
    researchEventLog.push(event);
    return event;
  }

  /**
   * 阶段四十七测试用：把当前“运行中”的步骤推进到完成，并启动下一步。
   * 这是 Mock 内部的状态机推进，不是定时器伪造进度。
   */
  function advanceResearch(taskId) {
    const task = researchTasks.get(taskId);
    if (!task) return null;
    const plan = Array.isArray(task.explorationPlan) ? task.explorationPlan : [];
    const current = plan.find((step) => step.status === "running");
    if (!current) return null;
    const now = Date.now();
    current.status = "completed";
    current.timings = {
      ...(current.timings || {}),
      completedAt: new Date(now).toISOString(),
      durationMs: 1500,
      executionDurationMs: 1500,
      resultStatus: "completed",
    };
    task.steps = plan.map((step) => ({
      id: step.stepId,
      title: step.objective || step.stepType || "执行步骤",
      tool: step.selectedTool || "整理",
      status: step.status,
    }));
    emitResearchEvent(task, "step_completed", { stepId: current.stepId, stepStatus: "completed", message: "步骤完成" });
    const next = plan.find((step) => step.status === "pending");
    if (!next) {
      task.status = "completed";
      task.report = {
        title: "测试研究报告",
        summary: "测试研究摘要。",
        sections: {
          version: "report-sections-1.1",
          sections: [{ id: "summary", title: "研究摘要", content: "测试研究摘要。" }],
        },
        quality: { overall: { score: 62, grade: "basic" } },
        references: [],
        evidence: [],
        partial: false,
      };
      task.reportMeta = task.reportMeta || {};
      task.updatedAt = new Date().toISOString();
      emitResearchEvent(task, "report_ready", { stepId: current.stepId, message: "研究报告已生成" });
      emitResearchEvent(task, "task_completed", { message: "研究完成" });
      return task;
    }
    next.status = "running";
    next.timings = { queuedAt: new Date().toISOString(), startedAt: new Date().toISOString(), resultStatus: "running" };
    task.steps = plan.map((step) => ({
      id: step.stepId,
      title: step.objective || step.stepType || "执行步骤",
      tool: step.selectedTool || "整理",
      status: step.status,
    }));
    task.updatedAt = new Date().toISOString();
    emitResearchEvent(task, "step_started", { stepId: next.stepId, stepStatus: "running", message: next.objective || "" });
    return task;
  }

  const securityBackups = [];
  const kb = { assets: [], topics: [], tags: [], relations: [], seq: 0 };
  const learningMock = { tasks: [], plans: [], reviews: [], records: [], seq: 0, focus: { status: "idle", taskId: "", minutes: 0 } };
  let securitySeq = 0;
  const modelStore = [{
    id: "glm",
    label: "智谱 GLM",
    provider: "glm",
    kind: "glm",
    protocol: "glm-chat",
    model: "glm-4-flash",
    baseUrl: null,
    builtin: true,
    enabled: true,
    status: "NOT_TESTED",
    apiKeyConfigured: true,
    capabilities: { textChat: true, multiTurn: true, streaming: false, toolCalling: false, structuredOutput: "unknown" },
    lastTestedAt: null,
    lastError: "",
    secret: "glm-configured"
  }];

  function buildAgentTask(id, goal, status) {
    const startedAt = new Date().toISOString();
    const step = (index, title, tool, state, dependsOn = []) => ({
      id: "step_" + index,
      title,
      tool,
      status: state,
      depends_on: dependsOn,
      blocked_reason: state === "blocked" ? "依赖步骤未完成" : "",
      summary: "",
      error: "",
    });
    const planning = status === "planning" || status === "understanding";
    const failed = status === "failed";
    const completed = status === "completed" || status === "partial";
    const cancelled = status === "cancelled" || status === "paused";
    const steps = [
      step(1, "理解任务目标", null, planning ? "running" : "completed"),
      step(2, "搜索知乎相关讨论", "zhihu_search", planning ? "blocked" : failed ? "failed" : completed || cancelled ? "completed" : "running", ["step_1"]),
      step(3, "整理最终回答", null, completed ? "completed" : cancelled ? "skipped" : planning ? "blocked" : "pending", ["step_1", "step_2"]),
    ];
    return {
      id,
      goal,
      kind: "research",
      status,
      created_at: startedAt,
      updated_at: startedAt,
      finished_at: completed || failed || cancelled ? startedAt : "",
      current_step: status === "planning" ? "step_1" : failed ? "step_2" : "step_3",
      plan_source: "model",
      plan: steps.map((item) => ({ title: item.title, tool: item.tool })),
      steps,
      sources: completed ? [
        { title: "知乎讨论：AI Agent 的现状", url: "https://www.zhihu.com/question/1", tool: "zhihu_search" },
        { title: "AI Agent 学习路线", url: "https://www.zhihu.com/question/2", tool: "zhihu_search" },
      ] : [],
      evaluation: completed ? { complete: true, summary: "已整理 2 条来源" } : null,
      reply: completed ? "Mock Agent 已完成：我整理了知乎上的讨论，并给出了一条学习路线。" : "",
      provider: completed ? "glm" : "",
      fallback_level: completed ? 1 : 0,
      error: failed ? { code: "TOOL_EMPTY", message: "没有检索到有效结果。" } : null,
    };
  }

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
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, X-LKS-Token",
        Vary: "Origin",
      });
      res.end();
      return;
    }

    if (req.url === "/security/status" && req.method === "GET") {
      sendJson(200, {
        success: true,
        data: {
          authEnabled: true,
          credentialStoreAvailable: true,
          modelCount: modelStore.length,
          configuredKeyCount: modelStore.filter((m) => m.apiKeyConfigured).length,
          backups: securityBackups.map((b) => ({ id: b.id, createdAt: b.createdAt, sizeBytes: b.sizeBytes })),
          dataDir: ".data",
          backupFormatVersion: 1,
        },
      });
      return;
    }
    if (req.url === "/security/backups" && req.method === "GET") {
      sendJson(200, { success: true, data: securityBackups });
      return;
    }
    if (req.url === "/security/backup" && req.method === "POST") {
      if (!payload || typeof payload.password !== "string" || payload.password.length < 8) {
        sendJson(400, { success: false, error: { code: "BACKUP_PASSWORD_TOO_SHORT", message: "备份密码至少 8 位。", retryable: false } });
        return;
      }
      const item = {
        id: "bak_mock_" + (++securitySeq),
        createdAt: new Date().toISOString(),
        sizeBytes: 2048,
        serverFileCount: 2,
        categories: payload.categories || [],
        version: 1,
      };
      securityBackups.unshift(item);
      sendJson(200, { success: true, data: item });
      return;
    }
    const backupMatch = req.url.match(/^\/security\/backups\/([^/]+)(?:\/(inspect|restore))?$/);
    if (backupMatch) {
      const [, id, action] = backupMatch;
      const item = securityBackups.find((b) => b.id === id);
      if (!item) {
        sendJson(404, { success: false, error: { code: "BACKUP_NOT_FOUND", message: "备份不存在。", retryable: false } });
        return;
      }
      if (action === "inspect" && req.method === "POST") {
        sendJson(200, { success: true, data: { ...item, encrypted: true, browserKeys: [] } });
        return;
      }
      if (action === "restore" && req.method === "POST") {
        if (!payload || typeof payload.password !== "string" || payload.password.length < 8) {
          sendJson(400, { success: false, error: { code: "BACKUP_PASSWORD_REQUIRED", message: "需要备份密码。", retryable: false } });
          return;
        }
        sendJson(200, { success: true, data: { restored: true, browserData: {} } });
        return;
      }
      if (req.method === "DELETE") {
        securityBackups.splice(securityBackups.indexOf(item), 1);
        sendJson(200, { success: true, data: { id } });
        return;
      }
    }

    if (req.url === "/health" && req.method === "GET") {
      // 阶段四十二：分层健康——Mock 里模型视为已配置并已通过连接测试。
      sendJson(200, {
        ok: true,
        core: { ok: true, uptimeMs: 123456, node: "v20.0.0" },
        modelConfig: { configured: true, apiKeyConfigured: true, defaultId: "glm", model: "glm-4-flash", baseUrlValid: true, credentialStoreAvailable: true },
        provider: { initialized: true, cooling: false, cooldownReason: null, cooldownRemainingMs: 0, allowed: true },
        connectionTest: { status: "CONNECTED", lastTestedAt: Date.now(), lastError: "" },
        dataDir: { path: "C:/mock/.data", writable: true },
      });
      return;
    }


    function researchTaskPayload(task) {
      return {
        ...task,
        progress: task.status === "completed"
          ? { phase: "completed", percent: 100, currentStep: "", message: "研究完成", updatedAt: new Date().toISOString() }
          : { phase: task.status, percent: task.status === "waiting_confirmation" ? 5 : 35, currentStep: "", message: "测试研究任务", updatedAt: new Date().toISOString() },
      };
    }
    if (req.url === "/workspace/status" && req.method === "GET") {
      sendJson(200, {
        success: true,
        data: {
          model: { defaultId: "glm", label: "智谱 GLM", model: "glm-4-flash", configured: true, credentialStoreAvailable: true },
          zhihu: { available: true, source: "local-cli", keyRequired: false },
          research: { total: researchTasks.size, active: Array.from(researchTasks.values()).filter((task) => !["completed", "failed", "cancelled"].includes(task.status)).length, completed: Array.from(researchTasks.values()).filter((task) => task.status === "completed").length },
          kb: { assets: kb.assets.length, topics: kb.topics.length, tags: kb.tags.length, relations: kb.relations.length },
          paths: { workspace: "explore", onboarding: true },
        },
      });
      return;
    }
    if (req.url === "/models/glm-key" && req.method === "POST") {
      const key = String(payload?.apiKey || "").trim();
      if (key.length < 8) {
        sendJson(400, { success: false, error: { code: "INVALID_API_KEY", message: "API Key 格式不正确" } });
      } else {
        sendJson(200, { success: true, data: { configured: true, verified: true, message: "连接成功" } });
      }
      return;
    }
    if (req.url === "/zhihu/assistant" && req.method === "GET") {
      sendJson(200, { success: true, data: zhihuAssistantPayload() });
      return;
    }
    if (req.url === "/zhihu/assistant" && req.method === "POST") {
      const secret = typeof payload?.accessSecret === "string" ? payload.accessSecret.trim() : "";
      if (secret && secret.length < 8) {
        sendJson(400, { success: false, error: { code: "INVALID_REQUEST", message: "Access Secret 长度不正确" } });
        return;
      }
      if (secret) {
        zhihuAssistantState = { configured: true, enabled: true, credentialId: "cred_mock", lastTest: null };
      } else if (typeof payload?.enabled === "boolean" && zhihuAssistantState) {
        zhihuAssistantState.enabled = payload.enabled;
      } else if (typeof payload?.enabled === "boolean") {
        zhihuAssistantState = { configured: false, enabled: payload.enabled, credentialId: "", lastTest: null };
      }
      sendJson(200, { success: true, data: zhihuAssistantPayload() });
      return;
    }
    if (req.url === "/zhihu/assistant/test" && req.method === "POST") {
      if (!zhihuAssistantState?.configured) {
        sendJson(200, { success: true, data: { ok: false, status: "CONFIG_INCOMPLETE", configured: false, errorCode: "CONFIG_INCOMPLETE", message: "尚未配置知乎直答", latencyMs: 0 } });
        return;
      }
      if (!zhihuAssistantState.enabled) {
        sendJson(200, { success: true, data: { ok: false, status: "DISABLED", configured: true, errorCode: "DISABLED", message: "知乎直答已在模型中心停用", latencyMs: 0 } });
        return;
      }
      const record = zhihuAssistantState.lastTest = { ok: true, status: "CONNECTED", errorCode: null, latencyMs: 120, testedAt: Date.now(), remaining: 42 };
      sendJson(200, { success: true, data: { ...record, configured: true, message: "知乎直答连接成功", remaining: 42 } });
      return;
    }
    if (req.url === "/models/glm-key" && req.method === "DELETE") {
      sendJson(200, { success: true, data: { configured: true, cleared: true } });
      return;
    }
    if (req.url.startsWith("/research/changes") && req.method === "GET") {
      const url = new URL(req.url, "http://127.0.0.1");
      const since = Number(url.searchParams.get("since")) || 0;
      const taskId = url.searchParams.get("taskId") || "";
      const events = researchEventLog.filter((event) => event.sequence > since && (!taskId || event.taskId === taskId));
      sendJson(200, { success: true, data: { sequence: researchEventSeq, events, truncated: false } });
      return;
    }

    const researchMatch = req.url.match(/^\/research\/tasks(?:\/([A-Za-z0-9_-]+))?(?:\/([a-z-]+))?$/);
    if (researchMatch) {
      const id = researchMatch[1] || "";
      const action = researchMatch[2] || "";
      if (researchMode === "error") {
        sendJson(503, { success: false, error: { code: "RESEARCH_UNAVAILABLE", message: "研究服务暂时不可用" } });
        return;
      }
      if (req.method === "POST" && !id && !action) {
        researchSeq += 1;
        const task = {
          taskId: "research_mock" + String(++researchSeq).padStart(8, "0"),
          title: String(payload?.query || "测试研究").slice(0, 100),
          topic: String(payload?.query || "测试研究"),
          status: "created",
          subQuestions: [{ id: "q1", question: "测试子问题" }],
          directions: [],
          explorationPlan: [],
          sources: [],
          warnings: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        researchTasks.set(task.taskId, task);
        sendJson(201, { success: true, data: { task: researchTaskPayload(task) } });
        return;
      }
      if (req.method === "GET" && !id) {
        sendJson(200, { success: true, data: { tasks: Array.from(researchTasks.values()).map((task) => ({ taskId: task.taskId, title: task.title, status: task.status, createdAt: task.createdAt, updatedAt: task.updatedAt, report: task.report ? { title: task.report.title, quality: task.report.quality } : null })), total: researchTasks.size } });
        return;
      }
      const task = researchTasks.get(id);
      if (!task) {
        sendJson(404, { success: false, error: { code: "RESEARCH_TASK_NOT_FOUND", message: "研究任务不存在" } });
        return;
      }
      if (req.method === "POST" && action === "decompose") {
        task.status = "understanding";
        task.subQuestions = [
          { id: "q1", question: "技术路线是什么？", directionId: "d1" },
          { id: "q2", question: "主要争议是什么？", directionId: "d2" },
        ];
        task.directions = [{ directionId: "d1", title: "技术路线" }, { directionId: "d2", title: "争议" }];
      }
      if (req.method === "POST" && action === "plan") {
        task.status = "waiting_confirmation";
        task.explorationPlan = [
          { stepId: "s1", stepType: "search", relatedSubQuestion: "q1", objective: "检索技术路线", selectedTool: "zhihu_search", status: "pending" },
          { stepId: "s2", stepType: "analysis", relatedSubQuestion: "q1", objective: "分析技术路线", selectedTool: "knowledge_analyze_content", status: "pending" },
          { stepId: "s3", stepType: "report", objective: "生成报告", selectedTool: "knowledge_generate_report", status: "pending" },
        ];
      }
      if (req.method === "POST" && action === "start") {
        if (researchProgressive) {
          task.status = "searching";
          task.explorationPlan = (task.explorationPlan || []).map((step, index) => ({
            ...step,
            status: index === 0 ? "running" : "pending",
            timings: index === 0 ? { startedAt: new Date().toISOString(), queuedAt: new Date().toISOString() } : null,
          }));
          task.steps = task.explorationPlan.map((step) => ({
            id: step.stepId,
            title: step.objective || step.stepType || "执行步骤",
            tool: step.selectedTool || "整理",
            status: step.status,
          }));
          task.updatedAt = new Date().toISOString();
          emitResearchEvent(task, "task_started", { message: "研究开始执行" });
          const first = task.explorationPlan[0];
          emitResearchEvent(task, "step_started", { stepId: first.stepId, stepStatus: "running", message: first.objective || "" });
          sendJson(200, { success: true, data: { task: researchTaskPayload(task) } });
          return;
        }
        task.status = "completed";
        task.explorationPlan = (task.explorationPlan || []).map((step) => ({ ...step, status: "completed" }));
        task.steps = task.explorationPlan.map((step) => ({
          id: step.stepId,
          title: step.objective || step.stepType || "执行步骤",
          tool: step.selectedTool || "整理",
          status: "completed",
        }));
        task.sources = [{
          id: "src1",
          title: "测试来源",
          url: "https://www.zhihu.com/question/1/answer/1",
          contentType: "answer",
          contentStatus: "SUMMARY_ONLY",
          availability: "summary",
          sourceMethod: "official_api",
          contentOrigin: "official_api",
          contentLength: 120,
          isTruncated: true,
          extractionMethod: "official_search",
          snippet: "测试摘要",
          analysisStatus: "done",
          canonicalSourceId: "src_0123456789abcdef",
          canonicalSourceIdStatus: "resolved",
          identityVersion: 1,
          deepLinkUrl: "https://www.zhihu.com/question/1/answer/1",
          citationAllowed: false,
          quoteEligible: false,
          citationReason: "summary_only",
        }, {
          id: "src2",
          title: "官方文档来源",
          url: "https://nodejs.org/docs/latest/api/",
          contentType: "documentation",
          contentStatus: "FULL_TEXT",
          availability: "full",
          sourceMethod: "web_fetch",
          contentOrigin: "web_fetch",
          contentLength: 3474,
          snippet: "Node.js 文档",
          analysisStatus: "done",
          canonicalSourceId: "src_fedcba9876543210",
          canonicalSourceIdStatus: "resolved",
          identityVersion: 1,
          citationAllowed: true,
          quoteEligible: true,
          citationReason: "ok",
        }];
        task.sourceAnalyses = {
          src1: {
            sourceId: "src1",
            status: "done",
            summaryOnly: true,
            analyzedChars: 120,
            analysis: {
              summary: { topic: "测试主题", main_point: "测试观点" },
              viewpoints: [
                { viewpointId: "vp1", content: "Agent 架构决定成本结构。", explanation: "作者认为架构是资源分配问题", author: "长文作者", sourceUrl: "https://www.zhihu.com/question/1/answer/1", viewpointType: "opinion", confidence: "high", source: { title: "测试来源", url: "https://www.zhihu.com/question/1/answer/1" } },
                { viewpointId: "vp2", content: "模型能力仍在快速提升。", explanation: "引用模型迭代数据", author: "小林", sourceUrl: "https://www.zhihu.com/question/1/answer/2", viewpointType: "fact", confidence: "medium", source: { title: "另一来源", url: "https://www.zhihu.com/question/1/answer/2" } },
              ],
            },
          },
        };
        task.quality = {
          sourceCount: 1,
          fullSources: 0,
          partialSources: 0,
          summarySources: 1,
          failedSources: 0,
          fullTextRate: 0,
          effectiveTextRate: 0,
          analysisRate: 100,
          citationRate: 0,
          evidenceCount: 1,
          score: 42,
          legacyScore: 72,
          scoreVersion: "2.0",
          scoreHeuristic: true,
          qualityLabel: "证据不足",
          summaryOnly: true,
          completeness: { score: 25, status: "low", label: "低", full: 0, partial: 0, summary: 1, failed: 0, total: 1, reasons: ["没有获取到完整正文"] },
          evidenceReliability: { score: 38, status: "low", label: "证据不足", checkedRefs: 2, verifiedRefs: 0, checkedEvidence: 2, verifiedEvidence: 0, reasons: ["2 条引用缺少摘录"] },
          topicCoverage: { score: 50, status: "partial", label: "部分完成", questions: 2, covered: 1, reasons: ["1 个子问题没有分析或证据"] },
          overall: { score: 42, status: "low", label: "证据不足", reasons: ["证据可信度低"] },
          warnings: ["本报告只基于摘要或有限正文，不能视为全文研究结论。"],
        };
        task.evaluation = { ...task.quality, score: 72, coverage: 80, gaps: ["只有摘要，未获取完整正文"] };
        task.report = {
          title: "AI Agent 测试研究报告",
          abstract: "测试研究报告摘要。",
          background: "测试背景。",
          method: "基于摘要的分析。",
          sourceOverview: "1 条来源，仅摘要 1 条。",
          sourceAnalyses: [{
            sourceId: "src1",
            title: "测试来源",
            contentStatus: "SUMMARY_ONLY",
            contentKind: "article",
            evidenceEligible: true,
            ineligibilityReason: "",
            summary: "测试观点",
            keyPoints: ["关键结论"],
            evidence: ["测试摘要"],
            limitations: ["仅有摘要"],
          }, {
            sourceId: "src9",
            title: "百科词条样本",
            contentStatus: "FULL_TEXT",
            contentKind: "encyclopedia",
            evidenceEligible: false,
            ineligibilityReason: "low_relevance",
            summary: "",
            keyPoints: [],
            evidence: [],
            limitations: [],
          }],
          keyFindings: ["关键结论", "模型返回了非完整 JSON，未能提取结构化结论。"],
          comparison: [{ dimension: "观点", summary: "仅单一来源", sourceIds: ["src1"] }],
          evidence: [
            { evidenceId: "ev_0123456789abcdef", claim: "关键结论", supportingSourceIds: ["src1"], opposingSourceIds: [], excerpt: "测试摘要", type: "opinion", verificationStatus: "verified", verificationReason: "exact_excerpt", algorithmVersion: "ev-verify-1.0", verifiedAt: "2026-11-26T08:00:00.000Z" },
            { evidenceId: "ev_89abcdef01234567", claim: "模型返回了非完整 JSON，未能提取结构化结论。", supportingSourceIds: ["src1"], opposingSourceIds: [], excerpt: "", type: "opinion", verificationStatus: "unverified", verificationReason: "missing_excerpt", algorithmVersion: "ev-verify-1.0", verifiedAt: "2026-11-26T08:00:00.000Z" },
          ],
          discussion: "测试讨论。",
          conclusion: "测试结论。",
          limitations: ["只有摘要"],
          futureResearch: ["获取全文"],
          references: [{ sourceId: "src1", title: "测试来源", url: "https://www.zhihu.com/question/1/answer/1", excerpt: "测试摘要", verificationStatus: "verified", verificationReason: "exact_excerpt", evidenceId: "ev_0123456789abcdef", algorithmVersion: "ev-verify-1.0" }, { sourceId: "src1", title: "历史空摘录来源", url: "https://www.zhihu.com/question/1/answer/1", excerpt: "", verificationStatus: "unverified", verificationReason: "missing_excerpt", evidenceId: null, legacyVerificationStatus: "verified" }],
          verificationAlgorithm: "ev-verify-1.0",
          evidenceIndex: { ev_0123456789abcdef: { evidenceId: "ev_0123456789abcdef", verificationStatus: "verified", verificationReason: "exact_excerpt" } },
          partial: true,
          summaryOnly: true,
          citationChecks: { checked: 2, verified: 1, unverified: 1, missing_excerpt: 1 },
          quality: { score: 72, summaryOnly: true, sourceCount: 1 },
        };
        task.report.traceability = {
          version: "claim-trace-1.0",
          computedAt: "2026-11-26T08:00:00.000Z",
          claims: [
            {
              claimId: "clm_0123456789ab", text: "Agent 架构决定成本结构。", kind: "keyFinding",
              status: "supported", reason: "存在通过逐字校验的证据与对应来源。",
              evidenceIds: ["ev_0123456789abcdef"], candidateEvidenceIds: [], sourceIds: ["src1"],
              opposingSourceIds: [], viewpointIds: ["clm_0123456789ab"], opposingClaimIds: [],
              excerpt: "测试摘要", excerptLength: 4,
              links: [{ from: "claim", to: "evidence", targetId: "ev_0123456789abcdef", kind: "evidence" }],
              warnings: [],
            },
            {
              claimId: "clm_abcdef012345", text: "模型能力仍在快速提升。", kind: "keyFinding",
              status: "insufficient", reason: "结论只关联到观点来源，没有直接证据记录。",
              evidenceIds: [], candidateEvidenceIds: [], sourceIds: ["src1"], opposingSourceIds: [],
              viewpointIds: ["clm_abcdef012345"], opposingClaimIds: [], excerpt: "", excerptLength: 0,
              links: [{ from: "claim", to: "evidence", targetId: "ev_89abcdef01234567", kind: "model_inference" }],
              warnings: ["存在文本相近但未直接对应的证据，仅作候选提示，不计入证据。"],
            },
          ],
          counts: { total: 2, supported: 1, partial: 0, insufficient: 1, countered: 0, unverifiable: 0, withEvidence: 1, withExcerpt: 1, evidenceRatio: 50, excerptRatio: 50 },
          warnings: [],
        };
        task.report.sections = {
          version: "report-sections-1.0",
          sections: [
            { key: "topic", title: "研究主题", status: "present", reason: "", items: ["AI Agent 测试研究报告"] },
            { key: "oneLineConclusion", title: "一句话结论", status: "present", reason: "", items: ["测试结论。"] },
            { key: "scope", title: "研究范围", status: "present", reason: "", items: ["测试背景。"] },
            { key: "method", title: "研究方法", status: "present", reason: "", items: ["基于摘要的分析。"] },
            { key: "findings", title: "主要发现", status: "present", reason: "", items: ["关键结论"] },
            { key: "viewpointComparison", title: "多观点比较", status: "present", reason: "", items: ["仅单一来源"] },
            { key: "evidenceAnalysis", title: "证据分析", status: "present", reason: "", items: ["关键结论"] },
            { key: "supportOppose", title: "支持与反对关系", status: "insufficient", reason: "资料不足：没有识别到相互支持或反对的关系。", items: [] },
            { key: "unsolved", title: "尚未解决的问题", status: "present", reason: "", items: ["获取全文"] },
            { key: "limitations", title: "研究局限性", status: "present", reason: "", items: ["只有摘要"] },
            { key: "conclusion", title: "综合结论", status: "present", reason: "", items: ["测试结论。"] },
            { key: "sources", title: "来源列表", status: "present", reason: "", items: ["测试来源"] },
            { key: "citationMap", title: "引用与证据对应", status: "present", reason: "", items: ["结论 2 条"] },
            { key: "quality", title: "质量评价", status: "present", reason: "", items: ["基本可用"] },
          ],
          presentCount: 13, missingCount: 1, missingKeys: ["supportOppose"], coverage: 93,
        };
        task.report.quality = {
          ...(task.report.quality || {}),
          v3: {
            version: "quality-v3.0", algorithm: "stage40-quality-v3", heuristic: true,
            score: 58, status: "partial", grade: "moderate", gradeLabel: "基本可用",
            weights: { completeness: 0.3, evidenceReliability: 0.4, analysisDepth: 0.15, sourceCoverage: 0.15 },
            completeness: { name: "completeness", label: "研究完整度", score: 62, status: "partial", statusLabel: "部分完成", usedMetrics: ["questionCoverage", "sectionCoverage"], metrics: { questionCoverage: { value: 50, status: "available", basis: "1/2 个子问题获得可用来源。" }, sectionCoverage: { value: 93, status: "available", basis: "报告 13/14 个章节有实质内容。" }, sourceTypeCoverage: { value: null, status: "unavailable", basis: "没有来源评估数据。" } }, reason: "" },
            evidenceReliability: { name: "evidenceReliability", label: "证据可信度", score: 55, status: "partial", statusLabel: "部分完成", usedMetrics: ["verifiedCitationRatio"], metrics: { verifiedCitationRatio: { value: 50, status: "available", basis: "1/2 条引用通过逐字校验。" }, counterEvidenceHandled: { value: null, status: "unavailable", basis: "没有反向证据，无法评估处理情况。" } }, reason: "" },
            analysisDepth: { name: "analysisDepth", label: "分析深度", score: 60, status: "partial", statusLabel: "部分完成", usedMetrics: ["argumentQuality"], metrics: { argumentQuality: { value: 60, status: "available", basis: "共 3 条论据。" } }, reason: "" },
            sourceCoverage: { name: "sourceCoverage", label: "来源覆盖度", score: 50, status: "partial", statusLabel: "部分完成", usedMetrics: ["sourceTypeDiversity"], metrics: { sourceTypeDiversity: { value: 50, status: "available", basis: "识别到 2 种来源类型。" } }, reason: "" },
            warnings: [],
          },
        };
        task.report.partialReasons = {
          reasons: [{ code: "source_partial", reason: "1 条来源只有部分正文或摘要。", severity: "medium" }],
          partial: true,
          highestSeverity: "medium",
        };
        task.reportMeta = { title: "", favorite: false, topicId: "", tags: [], savedAt: "", updatedAt: "" };
        task.researchType = { type: "technology", confidence: "high", dimensions: ["架构", "成本", "能力"], missingSlots: [], assumptions: [] };
        task.viewpoints = [
          { id: "vp1", claimId: "clm_0123456789ab", claim: "Agent 架构决定成本结构。", subject: "Agent 架构", premises: ["架构是资源分配问题"], arguments: ["不同架构的调用成本不同"], scope: ["通用 Agent"], sourceIds: ["src1"], evidenceIds: [], confidence: "high", limitations: [], viewpointType: "opinion", sourceTitle: "测试来源", sourceUrl: "https://www.zhihu.com/question/1/answer/1" },
          { id: "vp2", claimId: "clm_abcdef012345", claim: "模型能力仍在快速提升。", subject: "模型能力", premises: [], arguments: ["模型迭代数据"], scope: ["通用模型"], sourceIds: ["src1"], evidenceIds: [], confidence: "medium", limitations: [], viewpointType: "fact", sourceTitle: "另一来源", sourceUrl: "https://www.zhihu.com/question/1/answer/2" },
          { id: "vp3", claimId: "clm_111111111111", claim: "Agent 架构并不会决定成本结构，成本主要来自模型调用。", subject: "Agent 架构", premises: ["模型调用占主要成本"], arguments: ["调用占比数据"], scope: ["通用 Agent"], sourceIds: ["src1"], evidenceIds: ["ev1"], confidence: "medium", limitations: [], viewpointType: "opinion", sourceTitle: "第三个来源", sourceUrl: "https://www.zhihu.com/question/1/answer/3" },
        ];
        task.viewpointRelations = [{
          id: "rel1", relationId: "rel1", from: "vp1", to: "vp2", sourceViewpointId: "vp1", targetViewpointId: "vp2",
          type: "different_scope", relationType: "different_scope", method: "rule", status: "inferred",
          confidence: "medium", confidenceScore: 0.52, confidenceHeuristic: true, evidenceIds: ["ev1"],
          evidenceScope: "viewpoint_claims", nuance: "qualifies", premiseDiff: ["架构是资源分配问题", "能力提升即成本下降"],
          scopeDiff: ["通用 Agent", "通用模型"], rationale: "一个谈架构成本，一个谈模型能力；关联证据仅支持观点主张。",
          explanation: "一个谈架构成本，一个谈模型能力；关联证据仅支持观点主张。", createdAt: "2025-01-01T00:00:00.000Z",
        }, {
          id: "rel2", relationId: "rel2", from: "vp1", to: "vp3", sourceViewpointId: "vp1", targetViewpointId: "vp3",
          type: "conflicts", relationType: "conflicts", method: "rule", status: "candidate",
          confidence: "low", confidenceScore: 0.41, confidenceHeuristic: true, evidenceIds: [],
          evidenceScope: "viewpoint_claims", nuance: "", premiseDiff: ["架构是资源分配问题", "模型调用占主要成本"],
          scopeDiff: [], rationale: "同一对象的结论方向相反，但证据只有一条。", explanation: "同一对象的结论方向相反，但证据只有一条。", createdAt: "2025-01-01T00:00:00.000Z",
        }];
        task.evidenceChain = [
          { id: "ev1", claim: "架构决定成本结构", sourceId: "src1", sourceTitle: "测试来源", sourceUrl: "https://www.zhihu.com/question/1/answer/1", excerpt: "测试摘要", supportsViewpoints: ["vp1"], opposesViewpoints: [], status: "single_source", type: "opinion" },
          { id: "ev2", claim: "模型能力仍在提升", sourceId: "src1", sourceTitle: "另一来源", sourceUrl: "https://www.zhihu.com/question/1/answer/2", excerpt: "", supportsViewpoints: ["vp2"], opposesViewpoints: [], status: "unverified", type: "fact" },
        ];
        task.argumentAnalysis = {
          version: "arguments-1.0",
          computedAt: "2026-11-26T08:00:00.000Z",
          claims: {
            clm_0123456789ab: {
              claimId: "clm_0123456789ab",
              claim: "Agent 架构决定成本结构。",
              arguments: [
                { argumentId: "arg_1", type: "premise", text: "架构是资源分配问题", evidenceIds: [] },
                { argumentId: "arg_2", type: "data", text: "不同架构成本相差 3 倍", evidenceIds: ["ev1"] },
              ],
              risks: [
                { kind: "hasty_generalization", status: "suspected", basis: ["绝对化表述“决定”但只有一个来源"], evidenceIds: ["ev1"] },
                { kind: "cherry_picking", status: "confirmed", basis: ["两条证据来自同一来源"], evidenceIds: ["ev1"] },
              ],
              evidenceStrength: { directness: "partial", primarySource: false, verifiable: true, hasData: true, counterEvidence: false, crossConfirmed: false, score: 62, reasons: ["有数据论据", "未交叉确认"] },
              averageStrength: 62,
              evidenceCount: 1,
              score: 62,
            },
            clm_abcdef012345: {
              claimId: "clm_abcdef012345",
              claim: "模型能力仍在快速提升。",
              arguments: [{ argumentId: "arg_3", type: "premise", text: "模型迭代数据", evidenceIds: [] }],
              risks: [{ kind: "missing_premise", status: "confirmed", basis: ["没有可核验的前提来源"], evidenceIds: [] }],
              evidenceStrength: null,
              averageStrength: null,
              evidenceCount: 0,
              score: null,
            },
          },
          conflicts: [{
            conflictId: "cf_0123456789ab",
            claimIds: ["clm_0123456789ab", "clm_abcdef012345"],
            dimensions: [
              { key: "sameQuestion", status: "suspected", basis: ["主题词重叠不足"] },
              { key: "scopeDiff", status: "confirmed", basis: ["一个谈架构，一个谈能力"] },
              { key: "premiseDiff", status: "suspected", basis: ["前提不一致"] },
              { key: "factualConflict", status: "unknown", basis: ["双方均无可核验原文"] },
            ],
            resolution: "两者讨论对象不同，属于范围差异，不是事实冲突。",
          }],
          counts: { claims: 2, arguments: 3, risks: 3, conflicts: 1 },
        };
        task.sourceAssessment = {
          version: "source-quality-1.0",
          computedAt: "2026-11-26T08:00:00.000Z",
          researchType: "technology",
          summary: { total: 2, assessed: 1, partial: 0, unavailable: 1, averageScore: 64, independentCount: 2, typeDistribution: { user_experience: 1, official: 1 } },
          sources: {
            src1: { score: 64, status: "assessed", dimensions: { relevance: 70, authority: 55, completeness: 40 }, available: ["relevance", "authority", "completeness"], unavailable: ["recency"], reasons: ["仅获取摘要，正文可核验性受限", "缺少发布时间，无法判断时效"], version: "source-quality-1.0" },
            src2: { score: null, status: "unavailable", dimensions: { authority: 90 }, available: ["authority"], unavailable: ["relevance", "completeness", "verifiability", "attribution", "recency", "originality"], reasons: ["没有可核验正文", "缺少作者信息，出处可信度受限"], version: "source-quality-1.0" },
          },
          independence: { pairs: [{ a: "src1", b: "src2", relation: "uncertain", similarity: 0.62, basis: ["content", "no_repost_evidence"] }], clusters: [], uncertain: [["src1", "src2"]], independentCount: 2 },
          coverage: { score: 55, subQuestionCoverage: 0.5, typeDiversity: 0.67, verifiableRatio: 0.5, requiredMissing: ["documentation"], reasons: ["仅 1/2 个子问题有可用来源", "缺少必需来源类型：documentation"], version: "source-quality-1.0" },
          gaps: [{ type: "missing_primary_source", description: "缺少 documentation 类型来源", preferredSource: "web", severity: "medium" }],
        };
        task.sourceStats = {
          version: "source-stats-1.0",
          initialSearchCount: 2,
          adaptiveSearchCount: 3,
          totalSearchCount: 5,
          zhihuSearchCount: 3,
          webSearchCount: 2,
          successfulSearchCount: 4,
          failedSearchCount: 1,
          rejectedByRelevance: 2,
          rejectedByQuota: 4,
          queryUnavailableCount: 0,
          acceptedSourceCount: 2,
          degradedSourceCount: 1,
          rejectedSourceCount: 1,
          rawResults: 18,
          addedSources: 5,
        };
        task.evidenceStats = { evidenceCount: 2, verifiedCount: 1, unverifiedCount: 1, contestedCount: 0, sourceGroups: 1 };
        task.adaptiveRounds = [
          { round: 1, queries: ["Agent 架构 成本 证据"], queryPlan: [{ query: "Agent 架构 成本 证据", provider: "zhihu", gapId: "gap1", reason: "体验" }], searchCount: 2, zhihuSearches: 1, webSearches: 1, failedSearches: 0, newSources: 2, newIndependentSources: 1, newEvidence: 2, newAnalyses: 1, gapIds: ["gap0", "gap1", "gap2"], reason: "knowledge_gaps", sourceTypes: { user_experience: 1, official: 1 }, qualityBefore: 40, qualityAfter: 47, qualityDelta: 7, resolvedGapIds: ["gap0"], unresolvedGapIds: ["gap1", "gap2"], marginalBenefit: 0.62, failureReasons: [], elapsedMs: 12000, effect: { positive: true, unmet: [] } },
          { round: 2, queries: ["模型能力 不同观点"], queryPlan: [{ query: "模型能力 不同观点", provider: "web", gapId: "gap2", reason: "官方" }], searchCount: 1, zhihuSearches: 0, webSearches: 1, failedSearches: 1, newSources: 0, newIndependentSources: 0, newEvidence: 0, newAnalyses: 1, gapIds: ["gap1", "gap2"], reason: "knowledge_gaps", sourceTypes: { official: 1 }, qualityBefore: 47, qualityAfter: 47, qualityDelta: 0, resolvedGapIds: [], unresolvedGapIds: ["gap1", "gap2"], marginalBenefit: 0, failureReasons: ["web_search_failed: 请求超时"], elapsedMs: 31000, quotaBlocked: true, effect: { positive: false, unmet: ["no_new_source_or_evidence", "no_gap_resolved"] } },
        ];
        task.adaptiveStopReason = "no_new_value";
        task.gaps = [
          { id: "gap1", gapId: "gap1", type: "single_source", description: "观点只有单一来源支持", queryCandidates: ["Agent 架构 证据"], priority: "medium", preferredSource: "mixed", sourceReason: "证据不足时需要扩展不同来源", status: "open", confidence: 0.8, provenance: { detector: "single_source", observed: true, observedAt: "2026-11-26T08:00:00.000Z", basis: ["观点 vp1 仅绑定来源 src1"] } },
          { id: "gap2", gapId: "gap2", type: "missing_price", description: "缺少实时价格", priority: "high", preferredSource: "blocked", sourceReason: "价格需要实时电商接口", blockedReason: "没有电商价格接口，不可伪造价格", status: "blocked", confidence: 0.5, provenance: { detector: "missing_price", observed: false, observedAt: "2026-11-26T08:00:00.000Z", basis: ["来源中未出现价格文本"] } },
        ];
      }
      if (req.method === "POST" && action === "pause") {
        task.status = "paused";
        emitResearchEvent(task, "task_paused", { message: "任务已暂停" });
      }
      if (req.method === "POST" && action === "resume") {
        const running = task.status === "paused" && researchProgressive;
        task.status = "searching";
        emitResearchEvent(task, "task_resumed", { message: "研究已恢复" });
      }
      if (req.method === "POST" && action === "cancel") {
        task.status = "cancelled";
        emitResearchEvent(task, "task_cancelled", { message: "研究已取消" });
      }
      if (req.method === "PATCH" && action === "report-meta") {
        if (!task.report) {
          sendJson(404, { success: false, error: { code: "RESEARCH_REPORT_NOT_FOUND", message: "该任务还没有可管理的报告" } });
          return;
        }
        const current = task.reportMeta || {};
        task.reportMeta = {
          ...current,
          ...(payload && typeof payload === "object" ? payload : {}),
          updatedAt: new Date().toISOString(),
          savedAt: current.savedAt || new Date().toISOString(),
        };
        task.updatedAt = new Date().toISOString();
        sendJson(200, { success: true, data: { task: researchTaskPayload(task) } });
        return;
      }
      if (req.method === "DELETE" && !action) {
        if (!["completed", "failed", "cancelled"].includes(task.status)) {
          sendJson(409, { success: false, error: { code: "RESEARCH_DELETE_ACTIVE", message: "研究任务仍在执行，完成后才能删除" } });
          return;
        }
        researchTasks.delete(id);
        sendJson(200, { success: true, data: { taskId: id, deleted: true } });
        return;
      }
      task.updatedAt = new Date().toISOString();
      sendJson(200, { success: true, data: { task: researchTaskPayload(task) } });
      return;
    }

    if (req.url.startsWith("/zhihu/search") && req.method === "GET") {
      const requestUrl = new URL(req.url, "http://127.0.0.1");
      const query = String(requestUrl.searchParams.get("q") || "");
      if (zhihuMode === "error") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: false, error: { code: "ZHIHU_AUTH_REQUIRED", message: "知乎开放能力未授权" } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        success: true,
        data: {
          query,
          items: [
            { contentType: "answer", contentId: "2094742471548860161", title: "如何看待 AI Agent 的发展？", summary: "讨论 Agent 的工具调用与边界。", author: "小林", url: "https://www.zhihu.com/question/2094390233919926767/answer/2094742471548860161", sourceMethod: "official_api" },
            { contentType: "article", contentId: "1989396900957406499", title: "构建可持续的阅读系统", summary: "从输入、整理、回顾三个环节建立阅读方法。", author: "长文作者", url: "https://zhuanlan.zhihu.com/p/1989396900957406499", sourceMethod: "official_api" },
          ],
          total: 2,
        },
      }));
      return;
    }
    if (req.url.startsWith("/zhihu/hot") && req.method === "GET") {
      if (zhihuMode === "error") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: false, error: { code: "ZHIHU_AUTH_REQUIRED", message: "知乎开放能力未授权" } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        success: true,
        data: {
          items: [
            { rank: 1, contentType: "question", title: "AI 会如何改变知识工作？", summary: "热榜摘要一", url: "https://www.zhihu.com/question/1001" },
            { rank: 2, contentType: "question", title: "怎样建立自己的阅读系统？", summary: "热榜摘要二", url: "https://www.zhihu.com/question/1002" },
          ],
          total: 2,
        },
      }));
      return;
    }
    if (req.url === "/knowledge/analyze" && req.method === "POST") {
      if (!payload || !String(payload.content || "").trim()) {
        sendJson(400, { success: false, error: { code: "INVALID_CONTENT", message: "正文为空" } });
        return;
      }
      sendJson(200, {
        success: true,
        data: {
          version: 1, kind: "single",
          summary: { topic: "阅读系统的三个环节", main_point: "输入、整理、回顾构成闭环", value: "可执行", conclusion: "先控制输入" },
          structure: { sections: [{ title: "控制输入", summary: "限制数量", argument_sequence: ["问题", "结论"] }], argument_order: "问题→方法", conclusion: "回顾" },
          viewpoints: [{ viewpointId: "vp1", content: "阅读系统需要定期回顾", explanation: "回顾让知识重新出现", author: "长文作者", sourceContentId: "article-1", sourceUrl: "https://zhuanlan.zhihu.com/p/1989396900957406499", viewpointType: "opinion", supportingArguments: ["每周回顾"], originalEvidence: [{ excerpt: "每周回顾一次", paragraphIndex: 2, located: true }], limitations: [], confidence: "medium", source: { excerpt: "每周回顾一次", paragraphIndex: 2, located: true } }],
          concepts: [{ term: "回顾", meaning: "定期重看", relation: "阅读闭环" }],
          questions: ["如何衡量回顾效果？"],
          classifications: [{ claim: "每周回顾一次", type: "advice", status: "author_experience", excerpt: "每周回顾一次", note: "" }],
          sources: [{ sourceContentId: "article-1", sourceUrl: "https://zhuanlan.zhihu.com/p/1989396900957406499", title: "如何建立可持续的阅读系统", author: "长文作者", excerpt: "每周回顾一次", located: true }],
          partial: false, warnings: [], model_info: { final_provider: "glm" },
        },
      });
      return;
    }
    if (req.url === "/knowledge/compare" && req.method === "POST") {
      sendJson(200, {
        success: true,
        data: {
          version: 1, kind: "compare",
          summary: "两个回答都强调练习，但适用条件不同。",
          viewpoints: [
            { viewpointId: "a", content: "方法 A 更有效", author: "甲", sourceContentId: "a1", viewpointType: "opinion", source: { excerpt: "A", located: true } },
            { viewpointId: "b", content: "方法 B 在长文更优", author: "乙", sourceContentId: "a2", viewpointType: "opinion", source: { excerpt: "B", located: true } },
          ],
          comparison: { dimensions: ["核心观点", "适用条件"], rows: [
            { dimension: "核心观点", values: [{ sourceContentId: "a1", value: "A 更有效", status: "provided" }, { sourceContentId: "a2", value: "B 有条件更优", status: "provided" }] },
            { dimension: "适用条件", values: [{ sourceContentId: "a1", value: "未提供", status: "not_provided" }, { sourceContentId: "a2", value: "长文", status: "provided" }] },
          ] },
          consensus: [{ statement: "都需要练习", type: "partial", sources: [{ sourceContentId: "a1" }] }],
          disagreements: [{ issue: "哪种更有效", positionA: { claim: "A 更有效" }, positionB: { claim: "B 更优" }, disagreementType: "condition", keyDifferences: ["适用条件"], unresolvedQuestions: [] }],
          evidence: [{ claim: "A 更有效", type: "experience", status: "author_experience", excerpt: "作者经验", sources: [] }],
          uncertainties: ["缺少独立研究"],
          integrated_analysis: "AI 综合分析：按任务选择。",
          further_questions: ["如何设计对比实验？"],
          sources: [
            { sourceContentId: "a1", sourceUrl: "https://www.zhihu.com/question/1/answer/a1", title: "回答 A", author: "甲" },
            { sourceContentId: "a2", sourceUrl: "https://www.zhihu.com/question/1/answer/a2", title: "回答 B", author: "乙" },
          ],
          partial: false, model_info: { final_provider: "glm" },
        },
      });
      return;
    }

    if (req.url === "/models/routing" && req.method === "GET") {
      sendJson(200, {
        success: true,
        data: {
          ...modelRouting,
          availableModes: ["manual", "default", "auto"],
          models: modelStore.map((item) => ({
            id: item.id,
            label: item.label,
            enabled: item.enabled,
            status: item.status,
            isDefault: item.id === modelDefaultId,
          })),
        },
      });
      return;
    }
    if (req.url === "/models/routing" && req.method === "PUT") {
      if (!payload || !["manual", "default", "auto"].includes(payload.mode)) {
        sendJson(400, { success: false, error: { code: "INVALID_MODEL_MODE", message: "调度模式无效", retryable: false } });
        return;
      }
      if (payload.mode === "manual" && !payload.manualModelId) {
        sendJson(400, { success: false, error: { code: "MODEL_NOT_FOUND", message: "请选择手动模型", retryable: false } });
        return;
      }
      modelRouting = {
        mode: payload.mode,
        manualModelId: String(payload.manualModelId || ""),
        allowFallback: payload.allowFallback !== false,
      };
      sendJson(200, { success: true, data: { ...modelRouting } });
      return;
    }

    const modelMatch = req.url.match(/^\/models(?:\/([^/?]+))?(?:\/(test|default|enable|disable))?$/);
    if (modelMatch) {
      const [, id, action] = modelMatch;
      const model = id ? modelStore.find((item) => item.id === id) : null;
      const publicModel = (item) => {
        const { secret, ...rest } = item;
        return { ...rest, isDefault: item.id === modelDefaultId, credentialId: "cred_" + item.id };
      };
      const fail = (status, code, message) => sendJson(status, { success: false, error: { code, message, retryable: false } });
      const ok = (data) => sendJson(200, { success: true, data });
      if (req.url === "/models" && req.method === "GET") {
        ok({ models: modelStore.map(publicModel), defaultId: modelDefaultId, credentialStoreAvailable: modelCredentialAvailable, presets: {} });
        return;
      }
      if (req.url === "/models" && req.method === "POST") {
        if (!modelCredentialAvailable) return fail(503, "CREDENTIAL_STORE_UNAVAILABLE", "本机凭证库不可用。");
        if (!payload || !payload.apiKey || !payload.label || !payload.model || !payload.baseUrl) return fail(400, "MODEL_CONFIG_INCOMPLETE", "模型配置不完整。");
        if (String(payload.apiKey).includes("bad")) return fail(401, "MODEL_UNAUTHORIZED", "API Key 无效。");
        const item = {
          id: "custom_" + (++modelSeq), label: String(payload.label).slice(0, 60),
          provider: payload.provider || "custom", kind: "openai-compatible", protocol: "openai-chat",
          model: String(payload.model).slice(0, 120), baseUrl: String(payload.baseUrl),
          builtin: false, enabled: true, status: "NOT_TESTED", apiKeyConfigured: true,
          capabilities: { textChat: "unknown", multiTurn: "unknown", streaming: "unknown", toolCalling: "unknown", structuredOutput: "unknown" },
          lastTestedAt: null, lastError: "", secret: payload.apiKey
        };
        modelStore.push(item); ok(publicModel(item)); return;
      }
      if (req.url === "/models/test" && req.method === "POST") {
        if (!payload || !payload.apiKey) return fail(400, "MODEL_CONFIG_INCOMPLETE", "请填写 API Key。");
        if (String(payload.apiKey).includes("bad")) return fail(401, "MODEL_UNAUTHORIZED", "API Key 无效。");
        ok({ ok: true, status: "CONNECTED", capabilities: { textChat: "supported", toolCalling: "unknown" } }); return;
      }
      if (id && !model) return fail(404, "MODEL_NOT_FOUND", "模型不存在。");
      if (req.method === "PUT" && id) {
        if (payload && payload.label) model.label = String(payload.label).slice(0, 60);
        if (payload && payload.baseUrl) model.baseUrl = String(payload.baseUrl);
        if (payload && payload.model) model.model = String(payload.model);
        if (payload && payload.apiKey) model.secret = payload.apiKey;
        if (payload && String(payload.apiKey || "").includes("bad")) return fail(401, "MODEL_UNAUTHORIZED", "API Key 无效。");
        model.status = "NOT_TESTED"; model.lastError = "";
        ok(publicModel(model)); return;
      }
      if (req.method === "DELETE" && id) {
        if (model.builtin) return fail(400, "MODEL_BUILTIN", "内置模型不能删除。");
        if (id === modelDefaultId) return fail(409, "MODEL_DEFAULT_REQUIRED", "删除默认模型前请先切换默认模型。");
        modelStore.splice(modelStore.indexOf(model), 1); ok({ id }); return;
      }
      if (action === "test" && id && req.method === "POST") {
        if (String(model.secret).includes("bad") || String(model.baseUrl).includes("bad")) {
          model.status = "FAILED"; model.lastError = "API Key 无效。";
          return fail(401, "MODEL_UNAUTHORIZED", "API Key 无效。");
        }
        if (String(model.model).includes("missing")) {
          model.status = "FAILED"; model.lastError = "模型不存在。";
          return fail(404, "MODEL_NOT_FOUND", "模型不存在或不可用。");
        }
        model.status = "CONNECTED"; model.lastTestedAt = new Date().toISOString(); model.lastError = "";
        model.capabilities = { textChat: true, multiTurn: true, streaming: "unknown", toolCalling: "unknown", structuredOutput: "unknown" };
        ok({ ok: true, model: publicModel(model) }); return;
      }
      if (action === "default" && id && req.method === "POST") {
        if (!model.enabled) return fail(409, "MODEL_DISABLED", "模型已禁用。");
        if (!model.builtin && model.status !== "CONNECTED") return fail(409, "MODEL_NOT_VERIFIED", "请先测试连接。");
        modelDefaultId = id; ok({ defaultId: modelDefaultId }); return;
      }
      if ((action === "enable" || action === "disable") && id && req.method === "POST") {
        if (action === "disable" && id === modelDefaultId) return fail(409, "MODEL_DEFAULT_IN_USE", "默认模型不能直接禁用。");
        model.enabled = action === "enable"; if (!model.enabled) model.status = "DISABLED";
        ok(publicModel(model)); return;
      }
      return fail(404, "NOT_FOUND", "模型接口不存在。");
    }

    if (req.url === "/reading" && req.method === "POST") {
      if (readingMode === "error") {
        sendJson(500, { error: { code: "INTERNAL_ERROR", message: "网页理解服务异常（Mock）。" } });
        return;
      }
      if (readingMode === "partial") {
        sendJson(200, {
          ok: true,
          action: payload.action,
          provider: "glm",
          partial: true,
          warnings: ["第 2 个分段分析失败，已保留其余内容。"],
          one_sentence: "文章说明阅读系统要控制输入、整理结构并定期回顾。",
          brief: "阅读系统应围绕输入、整理和回顾三个环节设计。",
          standard: "文章提出可持续阅读系统需要控制输入、用结构化方式整理，并定期回顾。",
          detailed: "文章从输入、整理、回顾三个环节说明阅读方法。",
          sections: [{ title: "一、控制输入", summary: "先明确目的，再决定保存。", level: 2 }],
          key_points: ["控制输入", "整理结构", "定期回顾"],
          concepts: [{ term: "阅读系统", explanation: "让信息在需要时重新出现的流程。" }],
          evidence: [{ claim: "整理的目标是下一次能直接使用", type: "观点" }],
          data_points: [],
          conclusion: "坚持回顾并调整流程，才能形成长期可用的阅读系统。",
          structured: { further_questions: ["我的输入是否过量？"] },
          citations: [{ section: "一、控制输入", excerpt: "先明确阅读目的，再决定是否保存。" }],
          model_info: { mode: "auto", task: "knowledge", task_label: "知识理解", selected_model_label: "智谱 GLM", reason: "知识理解任务" },
        });
        return;
      }
      if (payload.action === "ask") {
        sendJson(200, {
          ok: true,
          action: "ask",
          provider: "glm",
          answer: "文章强调先明确阅读目的，再决定是否保存。",
          sources: [{ section: "一、控制输入", excerpt: "先明确阅读目的，再决定是否保存。" }],
          warnings: [],
          model_info: { mode: "default", task: "knowledge", task_label: "知识理解", selected_model_label: "智谱 GLM", reason: "当前文章" },
        });
        return;
      }
      sendJson(200, {
        ok: true,
        action: payload.action || "analyze",
        provider: "glm",
        partial: false,
        warnings: [],
        one_sentence: "文章说明阅读系统要控制输入、整理结构并定期回顾。",
        brief: "阅读系统应围绕输入、整理和回顾三个环节设计。",
        standard: "文章提出可持续阅读系统需要控制输入、用结构化方式整理，并定期回顾。",
        detailed: "文章从输入、整理、回顾三个环节说明阅读方法。",
        sections: [{ title: "一、控制输入", summary: "先明确目的，再决定保存。", level: 2 }],
        key_points: ["控制输入", "整理结构", "定期回顾"],
        concepts: [{ term: "阅读系统", explanation: "让信息在需要时重新出现的流程。" }],
        evidence: [{ claim: "整理的目标是下一次能直接使用", type: "观点" }],
        data_points: [],
        conclusion: "坚持回顾并调整流程，才能形成长期可用的阅读系统。",
        structured: { further_questions: ["我的输入是否过量？"] },
        citations: [{ section: "一、控制输入", excerpt: "先明确阅读目的，再决定是否保存。" }],
        model_info: { mode: "auto", task: "knowledge", task_label: "知识理解", selected_model_label: "智谱 GLM", reason: "知识理解任务" },
      });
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

    if (req.url === "/memory/analyze" && req.method === "POST") {
      if (memoryMode === "error") {
        sendJson(500, { error: { code: "INTERNAL_ERROR", message: "语义记忆服务异常（Mock）。" } });
        return;
      }
      if (memoryMode === "slow") {
        await new Promise((resolve) => setTimeout(resolve, options.slowMs || 1500));
      }
      if (memoryMode === "empty") {
        sendJson(200, {
          ok: true,
          candidates: [],
          updates: [],
          warnings: [],
          source: "semantic_model",
          usage: { available: false, reason: "unavailable" },
          request_id: "memory-mock-empty",
        });
        return;
      }
      if (memoryResponse) {
        sendJson(200, {
          ok: true,
          candidates: [],
          updates: [],
          warnings: [],
          source: "semantic_model",
          usage: { available: false, reason: "unavailable" },
          request_id: "memory-mock-custom",
          ...memoryResponse,
        });
        return;
      }
      const text = payload && typeof payload.text === "string" ? payload.text : "";
      const memories = payload && Array.isArray(payload.memories) ? payload.memories : [];
      const candidates = [];
      const updates = [];
      const match = (keyword) => text.includes(keyword);
      if (match("一步一步") || match("直接给") || match("引导")) {
        candidates.push({
          id: "cand_mock_guide",
          category: "learning",
          content: "用户在数学学习中偏好循序渐进的引导，而不是直接获得完整答案。",
          summary: "偏好引导式数学学习",
          source_text: text,
          confidence: 0.91,
          evidence: ["用户表达了希望被引导", "用户不希望直接得到答案"],
          needs_confirmation: true,
          reason: "检测到长期学习偏好",
          suggested_action: "add",
        });
      }
      if (match("换成") || match("改成")) {
        const target = memories.find((item) => item.content.includes("Spark")) || memories[0];
        if (target) {
          updates.push({
            id: "upd_mock_replace",
            action: "replace",
            relation: "replace",
            target_memory_id: target.id,
            old_content: target.content,
            new_content: "当前主模型为 GLM-4-Flash。",
            reason: "用户明确表示主模型已经更换",
            confidence: 0.95,
            evidence: [text],
            needs_confirmation: true,
          });
        }
      } else if (match("详细")) {
        const target = memories.find((item) => item.content.includes("简洁"));
        if (target) {
          updates.push({
            id: "upd_mock_refine",
            action: "refine",
            relation: "refine",
            target_memory_id: target.id,
            old_content: target.content,
            new_content: "普通问题可简洁回答，高等数学推导需要详细展开。",
            reason: "用户补充了具体场景下的偏好",
            confidence: 0.88,
            evidence: [text],
            needs_confirmation: true,
          });
        }
      }
      sendJson(200, {
        ok: true,
        candidates,
        updates,
        warnings: [],
        source: "semantic_model",
        usage: { available: false, reason: "unavailable" },
        request_id: "memory-mock-ok",
      });
      return;
    }

    if (req.url === "/learn" && req.method === "POST") {
      if (learningMode === "error") {
        sendJson(500, { error: { code: "INTERNAL_ERROR", message: "学习服务异常（Mock）。" } });
        return;
      }
      if (learningMode === "invalid") {
        sendJson(200, { ok: true, action: "explain", result: {}, provider: "glm", fallback_level: 1 });
        return;
      }
      if (learningMode === "slow") {
        await new Promise((resolve) => setTimeout(resolve, options.slowMs || 1500));
      }
      const action = payload && payload.action ? payload.action : "explain";
      const base = {
        ok: true,
        action,
        provider: "glm",
        fallback_level: 1,
        warnings: [],
        duration_ms: 12,
        usage: { available: false, reason: "unavailable" },
        request_id: "learn-mock-1",
      };
      if (learningResponse) {
        sendJson(200, { ...base, ...learningResponse });
        return;
      }
      if (action === "explain" && payload && payload.mode === "compare") {
        sendJson(200, {
          ...base,
          result: {
            title: "罗尔定理与拉格朗日中值定理",
            overview: "两者都依赖连续与可导条件。",
            sections: [{ heading: "结论", content: "罗尔是拉格朗日的特例。" }],
            key_points: ["相同条件", "结论不同"],
            comparison: {
              columns: ["对比项", "罗尔定理", "拉格朗日中值定理"],
              rows: [
                ["端点值", "f(a)=f(b)", "无要求"],
                ["结论", "存在 f'(ξ)=0", "存在 f'(ξ)=(f(b)-f(a))/(b-a)"],
              ],
            },
            steps: [],
            answer: "",
            method_summary: "",
          },
        });
        return;
      }
      const results = {
        explain: {
          title: "隐函数求导",
          overview: "把 y 看作 x 的函数，再对两边求导。",
          sections: [{ heading: "核心思路", content: "先对等式两边关于 x 求导，再解出 dy/dx。" }],
          key_points: ["链式法则", "把 y 视为 x 的函数"],
          example: "x^2 + y^2 = 1，两边求导得到 2x + 2y y' = 0。",
          pitfalls: ["忘记对 y 使用链式法则"],
          summary: "隐函数求导的关键是链式法则。",
        },
        tutor: {
          state: "waiting_for_student",
          step_title: "先确定变量关系",
          guidance: "先看题目里谁是谁的函数，再决定对谁求导。",
          question: "你觉得这里应该把 y 看成什么？",
          hint: "把 y 看成 x 的函数。",
          summary: "",
        },
        practice_generate: {
          title: "隐函数求导练习",
          questions: [
            { id: "q1", question: "求 x^2 + y^2 = 1 的 dy/dx。", hint: "两边对 x 求导。", difficulty: "L2", answer: "-x/y" },
            { id: "q2", question: "求 xy = 1 的 dy/dx。", hint: "用乘积法则。", difficulty: "L2", answer: "-y/x" },
          ],
          notes: "先独立完成，再看提示。",
        },
        practice_evaluate: {
          verdict: "partly_correct",
          score: 60,
          correct_parts: ["知道要对两边求导"],
          issues: ["漏掉了 y 的链式导数"],
          explanation: "2x + 2y y' = 0，所以 y' = -x/y。",
          next_step: "再练一道含三角函数的隐函数题。",
        },
        summarize: {
          title: "隐函数求导笔记",
          summary: "对等式两边关于 x 求导，把 y 当作 x 的函数。",
          key_points: ["链式法则", "解出 y'"],
          concepts: ["隐函数", "导数"],
          formulas: ["2x + 2y y' = 0"],
          examples: ["x^2 + y^2 = 1"],
          common_mistakes: ["忘记 y 的导数"],
          cards: [{ front: "隐函数求导第一步？", back: "两边对 x 求导。" }],
          related_topics: ["复合函数求导"],
        },
        organize: {
          title: "隐函数知识卡片",
          summary: "隐函数求导的知识结构。",
          key_points: ["定义", "步骤", "易错点"],
          concepts: ["隐函数"],
          formulas: [],
          examples: [],
          common_mistakes: ["漏链式法则"],
          cards: [{ front: "隐函数求导", back: "两边求导后解出 y'。" }],
          related_topics: [],
        },
        plan: {
          title: "今日高数学习计划",
          rationale: "先复习概念，再练两道题。",
          tasks: [
            { id: "plan_1", text: "复习隐函数求导概念", subject: "math", topic: "隐函数求导", estimated_minutes: 20, level: "L1", priority: "high" },
            { id: "plan_2", text: "完成两道隐函数求导练习", subject: "math", topic: "隐函数求导", estimated_minutes: 30, level: "L2", priority: "normal" },
          ],
          questions: [],
        },
        weakness: {
          summary: "目前只有一次错误证据，暂不形成长期薄弱点。",
          weaknesses: [
            { topic: "链式法则", subject: "math", evidence: ["隐函数求导练习中漏掉 y 的导数"], status: "watch", suggestion: "再做两道链式法则专项题。" },
          ],
        },
      };
      sendJson(200, { ...base, result: results[action] || results.explain });
      return;
    }

    if (req.url === "/agent/tools" && req.method === "GET") {
      sendJson(200, {
        ok: true,
        tools: [
          { name: "zhihu_search", permission: "read" },
          { name: "zhihu_global_search", permission: "read" },
          { name: "zhihu_hot", permission: "read" },
          { name: "tasks_list", permission: "read" },
          { name: "memory_search", permission: "read" },
          { name: "page_context", permission: "read" },
        ],
      });
      return;
    }

    if (req.url === "/agent/tasks" && req.method === "GET") {
      sendJson(200, { ok: true, tasks: Array.from(agentTasks.values()).map((item) => item.task) });
      return;
    }

    const controlMatch = req.url.match(/^\/agent\/tasks\/([^/]+)\/(pause|resume|retry|cancel)$/);
    if (controlMatch && req.method === "POST") {
      const id = decodeURIComponent(controlMatch[1]);
      const entry = agentTasks.get(id);
      if (!entry) {
        sendJson(404, { error: { code: "TASK_NOT_FOUND", message: "任务不存在。" } });
        return;
      }
      const action = controlMatch[2];
      const nextStatus = action === "pause" ? "paused" : action === "resume" || action === "retry" ? "queued" : "cancelled";
      entry.task = buildAgentTask(id, entry.task.goal, nextStatus);
      sendJson(200, { ok: true, task: entry.task });
      return;
    }

    if (req.url === "/agent/run" && req.method === "POST") {
      if (agentMode === "error") {
        sendJson(500, { error: { code: "AGENT_UNAVAILABLE", message: "Agent 服务异常（Mock）。" } });
        return;
      }
      const goal = payload && typeof payload.goal === "string" ? payload.goal : "";
      if (!goal) {
        sendJson(400, { error: { code: "INVALID_PARAMS", message: "goal 不能为空。" } });
        return;
      }
      agentTaskSeq += 1;
      const id = "task_mock_" + agentTaskSeq;
      const task = buildAgentTask(id, goal, "planning");
      agentTasks.set(id, { task, polls: 0 });
      sendJson(202, { ok: true, task_id: id, task });
      return;
    }

    const taskMatch = req.url.match(/^\/agent\/tasks\/([^/]+)(\/cancel)?$/);
    if (taskMatch) {
      const id = decodeURIComponent(taskMatch[1]);
      const entry = agentTasks.get(id);
      if (!entry) {
        sendJson(404, { error: { code: "TASK_NOT_FOUND", message: "任务不存在。" } });
        return;
      }
      if (taskMatch[2] && req.method === "POST") {
        entry.task = buildAgentTask(id, entry.task.goal, "cancelled");
        sendJson(200, { ok: true, task: entry.task });
        return;
      }
      if (req.method === "GET") {
        entry.polls += 1;
        if (entry.task.status !== "completed" && entry.task.status !== "failed" && entry.task.status !== "cancelled") {
          const nextStatus = entry.polls <= 1
            ? "running"
            : agentMode === "fail" ? "failed" : "completed";
          entry.task = buildAgentTask(id, entry.task.goal, nextStatus);
        }
        sendJson(200, { ok: true, task: entry.task });
        return;
      }
    }

    const learningUrl = new URL(req.url, "http://127.0.0.1");
    if (learningUrl.pathname === "/learning/snapshot" && req.method === "GET") {
      const tasks = learningMock.tasks.filter((task) => task.date === new Date().toISOString().slice(0, 10));
      const pending = tasks.filter((task) => task.status !== "done");
      const minutes = learningMock.records.reduce((sum, record) => sum + (record.minutes || 0), 0);
      sendJson(200, {
        success: true,
        data: {
          date: new Date().toISOString().slice(0, 10),
          tasks,
          plans: learningMock.plans,
          reviews: learningMock.reviews.filter((review) => review.status === "pending"),
          records: learningMock.records,
          stats: { tasks: tasks.length, done: tasks.length - pending.length, pending: pending.length, minutes, dueReviews: learningMock.reviews.filter((review) => review.status === "pending" && new Date(review.dueAt).getTime() <= Date.now()).length },
          focus: learningMock.focus,
          pendingCommand: null,
        },
      });
      return;
    }
    if (learningUrl.pathname === "/learning/tasks" && req.method === "POST") {
      const input = payload && typeof payload === "object" ? payload : {};
      const task = { id: `task_mock${++learningMock.seq}`, title: input.title || "学习任务", status: "pending", date: input.date || new Date().toISOString().slice(0, 10), planId: input.planId || "", estimatedMinutes: Number(input.estimatedMinutes) || 25 };
      learningMock.tasks.push(task);
      sendJson(201, { success: true, data: { task, duplicate: false } });
      return;
    }
    const learningTaskMatch = learningUrl.pathname.match(/^\/learning\/tasks\/([^/]+)(\/complete|\/status)?$/);
    if (learningTaskMatch) {
      const task = learningMock.tasks.find((item) => item.id === decodeURIComponent(learningTaskMatch[1]));
      if (!task) { sendJson(404, { success: false, error: { code: "LEARNING_TASK_NOT_FOUND", message: "学习任务不存在" } }); return; }
      if (req.method === "DELETE") {
        learningMock.tasks = learningMock.tasks.filter((item) => item.id !== task.id);
        sendJson(200, { success: true, data: { deleted: true } });
        return;
      }
      if (req.method === "PATCH" && payload?.title) task.title = payload.title;
      if (learningTaskMatch[2] === "/complete") task.status = "done";
      if (learningTaskMatch[2] === "/status") task.status = payload?.status || task.status;
      sendJson(200, { success: true, data: { task } });
      return;
    }
    const learningPlanMatch = learningUrl.pathname.match(/^\/learning\/plans\/([^/]+)(\/confirm)?$/);
    if (learningPlanMatch) {
      const plan = learningMock.plans.find((item) => item.id === decodeURIComponent(learningPlanMatch[1]));
      if (!plan) { sendJson(404, { success: false, error: { code: "LEARNING_PLAN_NOT_FOUND", message: "学习计划不存在" } }); return; }
      if (req.method === "PATCH") {
        if (payload?.name) plan.name = payload.name;
        if (payload?.draftTasks) plan.draftTasks = payload.draftTasks;
        if (payload?.status) plan.status = payload.status;
      }
      if (learningPlanMatch[2] === "/confirm") {
        plan.status = "active";
        plan.confirmedTaskIds = (plan.draftTasks || []).map((draft) => {
          const task = { id: `task_mock${++learningMock.seq}`, title: draft.title, status: "pending", date: new Date().toISOString().slice(0, 10), planId: plan.id, estimatedMinutes: Number(draft.estimatedMinutes) || 25 };
          learningMock.tasks.push(task);
          return task.id;
        });
      }
      sendJson(200, { success: true, data: { plan } });
      return;
    }
    const learningReviewMatch = learningUrl.pathname.match(/^\/learning\/reviews\/([^/]+)\/complete$/);
    if (learningReviewMatch && req.method === "POST") {
      const review = learningMock.reviews.find((item) => item.id === decodeURIComponent(learningReviewMatch[1]));
      if (!review) { sendJson(404, { success: false, error: { code: "LEARNING_REVIEW_NOT_FOUND", message: "复习任务不存在" } }); return; }
      review.status = "done";
      review.reviewCount = (review.reviewCount || 0) + 1;
      const next = { id: `review_mock${++learningMock.seq}`, title: review.title, kbAssetId: review.kbAssetId || "", dueAt: new Date(Date.now() + 7 * 86400000).toISOString(), status: "pending", reviewCount: review.reviewCount };
      learningMock.reviews.push(next);
      sendJson(200, { success: true, data: { review, next } });
      return;
    }
    const learningRecordMatch = learningUrl.pathname.match(/^\/learning\/records\/([^/]+)$/);
    if (learningRecordMatch) {
      const record = learningMock.records.find((item) => item.id === decodeURIComponent(learningRecordMatch[1]));
      if (!record) { sendJson(404, { success: false, error: { code: "LEARNING_RECORD_NOT_FOUND", message: "学习记录不存在" } }); return; }
      if (req.method === "PATCH") {
        if (payload?.summary !== undefined) record.summary = String(payload.summary || "");
        if (Array.isArray(payload?.kbAssetIds)) record.kbAssetIds = payload.kbAssetIds;
        sendJson(200, { success: true, data: { record } });
        return;
      }
      if (req.method === "DELETE") {
        learningMock.records = learningMock.records.filter((item) => item.id !== record.id);
        sendJson(200, { success: true, data: { record } });
        return;
      }
    }
    if (learningUrl.pathname === "/learning/focus/complete" && req.method === "POST") {
      const input = payload && typeof payload === "object" ? payload : {};
      const record = { id: `record_mock${++learningMock.seq}`, topic: "专注学习", minutes: Number(input.minutes) || 0, summary: input.summary || "", summarySource: "user" };
      if (record.minutes > 0) learningMock.records.push(record);
      learningMock.focus = { status: "idle", taskId: "", minutes: 0 };
      sendJson(200, { success: true, data: { record } });
      return;
    }

    const kbUrl = new URL(req.url, "http://127.0.0.1");
    if (kbUrl.pathname === "/kb/stats" && req.method === "GET") {
      sendJson(200, { success: true, data: { assets: kb.assets.filter((item) => !item.deletedAt).length, topics: kb.topics.length, tags: kb.tags.length, relations: kb.relations.length } });
      return;
    }
    if (kbUrl.pathname === "/kb/assets" && req.method === "GET") {
      sendJson(200, { success: true, data: { items: kb.assets.filter((item) => !item.deletedAt), total: kb.assets.filter((item) => !item.deletedAt).length } });
      return;
    }
    if (kbUrl.pathname === "/kb/assets" && req.method === "POST") {
      const input = payload && typeof payload === "object" ? payload : {};
      if (!input.title) { sendJson(400, { success: false, error: { code: "KB_TITLE_REQUIRED", message: "标题不能为空" } }); return; }
      const asset = { id: `kb_${++kb.seq}`, type: input.type || "manual", title: input.title, summary: input.summary || "", content: input.content || "", source: input.source || {}, tags: [], topicIds: [], note: input.note || "", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      kb.assets.push(asset);
      sendJson(201, { success: true, data: { asset, duplicate: false } });
      return;
    }
    const kbAssetMatch = kbUrl.pathname.match(/^\/kb\/assets\/([^/]+)$/);
    if (kbAssetMatch && req.method === "GET") {
      const asset = kb.assets.find((item) => item.id === kbAssetMatch[1] && !item.deletedAt);
      if (!asset) { sendJson(404, { success: false, error: { code: "KB_ASSET_NOT_FOUND", message: "知识不存在" } }); return; }
      const relations = kb.relations.filter((relation) => relation.fromId === asset.id || relation.toId === asset.id);
      const related = kb.assets.filter((item) => !item.deletedAt && item.id !== asset.id && relations.some((relation) => relation.fromId === item.id || relation.toId === item.id));
      sendJson(200, { success: true, data: { asset, relations, related } });
      return;
    }
    if (kbAssetMatch && req.method === "PUT") {
      const asset = kb.assets.find((item) => item.id === kbAssetMatch[1] && !item.deletedAt);
      if (!asset) { sendJson(404, { success: false, error: { code: "KB_ASSET_NOT_FOUND", message: "知识不存在" } }); return; }
      Object.assign(asset, payload || {}, { id: asset.id, updatedAt: new Date().toISOString() });
      sendJson(200, { success: true, data: { asset } });
      return;
    }
    if (kbAssetMatch && req.method === "DELETE") {
      const asset = kb.assets.find((item) => item.id === kbAssetMatch[1]);
      if (!asset) { sendJson(404, { success: false, error: { code: "KB_ASSET_NOT_FOUND", message: "知识不存在" } }); return; }
      asset.deletedAt = new Date().toISOString();
      sendJson(200, { success: true, data: { deleted: true } });
      return;
    }
    const kbAssignTopic = kbUrl.pathname.match(/^\/kb\/assets\/([^/]+)\/topics\/([^/]+)$/);
    if (kbAssignTopic && req.method === "POST") {
      const asset = kb.assets.find((item) => item.id === kbAssignTopic[1]);
      if (!asset) { sendJson(404, { success: false, error: { code: "KB_ASSET_NOT_FOUND", message: "知识不存在" } }); return; }
      asset.topicIds = Array.isArray(asset.topicIds) ? asset.topicIds : [];
      if (!asset.topicIds.includes(kbAssignTopic[2])) asset.topicIds.push(kbAssignTopic[2]);
      sendJson(200, { success: true, data: { asset } });
      return;
    }
    const kbAssignTag = kbUrl.pathname.match(/^\/kb\/assets\/([^/]+)\/tags\/([^/]+)$/);
    if (kbAssignTag && req.method === "POST") {
      const asset = kb.assets.find((item) => item.id === kbAssignTag[1]);
      if (!asset) { sendJson(404, { success: false, error: { code: "KB_ASSET_NOT_FOUND", message: "知识不存在" } }); return; }
      asset.tags = Array.isArray(asset.tags) ? asset.tags : [];
      if (!asset.tags.includes(kbAssignTag[2])) asset.tags.push(kbAssignTag[2]);
      sendJson(200, { success: true, data: { asset } });
      return;
    }
    if (kbUrl.pathname === "/kb/topics" && req.method === "GET") {
      const topics = kb.topics.map((topic) => ({ ...topic, assetCount: kb.assets.filter((asset) => !asset.deletedAt && (asset.topicIds || []).includes(topic.id)).length }));
      sendJson(200, { success: true, data: { topics } });
      return;
    }
    if (kbUrl.pathname === "/kb/topics" && req.method === "POST") {
      const topic = { id: `topic_${++kb.seq}`, name: payload?.name || "专题", description: payload?.description || "", assetCount: 0 };
      kb.topics.push(topic);
      sendJson(201, { success: true, data: { topic } });
      return;
    }
    if (kbUrl.pathname === "/kb/tags" && req.method === "GET") { sendJson(200, { success: true, data: { tags: kb.tags } }); return; }
    if (kbUrl.pathname === "/kb/tags" && req.method === "POST") {
      const tag = { id: `tag_${++kb.seq}`, name: payload?.name || "标签", usageCount: 0 };
      kb.tags.push(tag);
      sendJson(201, { success: true, data: { tag } });
      return;
    }
    if (kbUrl.pathname === "/kb/search" && req.method === "GET") {
      const q = String(kbUrl.searchParams.get("q") || "").toLowerCase();
      const items = kb.assets.filter((item) => !item.deletedAt && (!q || `${item.title} ${item.summary} ${item.content}`.toLowerCase().includes(q)));
      sendJson(200, { success: true, data: { query: q, items, total: items.length } });
      return;
    }
    if (kbUrl.pathname === "/kb/graph" && req.method === "GET") {
      const nodes = kb.assets.filter((item) => !item.deletedAt).slice(0, 40).map((item) => ({ id: item.id, title: item.title, type: item.type }));
      const edges = kb.relations.filter((rel) => nodes.some((node) => node.id === rel.fromId) && nodes.some((node) => node.id === rel.toId)).map((rel) => ({ id: rel.id, fromId: rel.fromId, toId: rel.toId, type: rel.type, description: rel.description || "" }));
      sendJson(200, { success: true, data: { nodes, edges, truncated: false } });
      return;
    }
    if (kbUrl.pathname === "/kb/evidence-graph" && req.method === "GET") {
      const assetId = String(kbUrl.searchParams.get("assetId") || "");
      const root = kb.assets.find((item) => item.id === assetId && !item.deletedAt);
      if (!root) { sendJson(404, { success: false, error: { code: "KB_GRAPH_ROOT_MISSING", message: "证据链根节点不存在" } }); return; }
      const claim = { id: `kb_claim_${kb.seq}`, type: "viewpoint", title: "成本会持续下降", metadata: { claimKey: "c1" } };
      const evidence = { id: `kb_ev_${kb.seq}`, type: "evidence", title: "成本下降证据", content: "模型成本在两年内下降了一个数量级。", metadata: { verificationStatus: "verified", excerpt: "模型成本在两年内下降了一个数量级。", reason: "" } };
      const source = { id: `kb_src_${kb.seq}`, type: "source", title: "来源样例", source: { url: "https://example.com/cost" } };
      const edges = [
        { id: "e1", fromId: root.id, toId: claim.id, type: "contains_claim", method: "rule", status: "inferred", confidence: "high", evidenceIds: [] },
        { id: "e2", fromId: claim.id, toId: evidence.id, type: "evidence_for", method: "rule", status: "verified", confidence: "high", evidenceIds: [evidence.id] },
        { id: "e3", fromId: evidence.id, toId: source.id, type: "cites", method: "rule", status: "verified", confidence: "high", evidenceIds: [evidence.id] },
      ];
      sendJson(200, { success: true, data: { root, nodes: [root, claim, evidence, source], edges, counts: { claims: 1, evidence: 1, sources: 1 } } });
      return;
    }
    if (kbUrl.pathname === "/kb/cross-report-links" && req.method === "GET") {
      const reports = kb.assets.filter((item) => !item.deletedAt && item.type === "research_report");
      const links = [];
      for (let i = 0; i < reports.length; i += 1) {
        for (let j = i + 1; j < reports.length; j += 1) {
          links.push({
            fromId: reports[i].id, toId: reports[j].id, type: "related_to", method: "rule",
            status: "verified", confidence: "high", confidenceScore: 0.9,
            evidenceIds: ["ev_aaaaaaaaaaaaaaaa"], description: "两份报告引用了同一份证据",
            explanation: "共同证据 1 条：ev_aaaaaaaaaaaaaaaa",
          });
        }
      }
      sendJson(200, { success: true, data: { version: "kb-links-1.0", links } });
      return;
    }
    if (kbUrl.pathname === "/kb/reports/link" && req.method === "POST") {
      const link = { fromId: payload?.reportIdA || "", toId: payload?.reportIdB || "", type: "related_to", method: "rule", status: "inferred", confidenceScore: 0.7, evidenceIds: [] };
      sendJson(200, { success: true, data: { link, relation: { id: `rel_${++kb.seq}`, ...link } } });
      return;
    }
    if (kbUrl.pathname === "/kb/relations" && req.method === "GET") { sendJson(200, { success: true, data: { relations: kb.relations } }); return; }
    if (kbUrl.pathname === "/kb/relations" && req.method === "POST") {
      const relation = { id: `rel_${++kb.seq}`, fromId: payload?.fromId || "", toId: payload?.toId || "", type: payload?.type || "related" };
      kb.relations.push(relation);
      sendJson(201, { success: true, data: { relation } });
      return;
    }

    const kbDepositMatch = kbUrl.pathname.match(/^\/research\/tasks\/([^/]+)\/deposit$/);
    if (kbDepositMatch && req.method === "POST") {
      const taskId = kbDepositMatch[1];
      const topicId = String(payload?.topicId || "");
      const existing = kb.assets.find((item) => !item.deletedAt && item.source?.taskId === taskId);
      const asset = existing || { id: `kb_${++kb.seq}`, type: "research_report", title: "测试研究沉淀", summary: "测试研究报告摘要。", content: "测试结论", source: { type: "research", taskId }, tags: [], topicIds: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      if (topicId) asset.topicIds = Array.from(new Set([...(asset.topicIds || []), topicId]));
      else asset.topicIds = [];
      asset.updatedAt = new Date().toISOString();
      if (!existing) kb.assets.push(asset);
      sendJson(existing ? 200 : 201, { success: true, data: { asset, duplicate: Boolean(existing), updatedTopics: 1 } });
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

    const scripted = chatReplies.length
      ? chatReplies[Math.min(chatReplyIndex++, chatReplies.length - 1)]
      : null;
    if (scripted && scripted.provider === "zhihu") {
      provider = "zhihu";
      fallbackLevel = 2;
    } else if (scripted && (scripted.provider === "preset" || scripted.fallback_level === 3)) {
      provider = "preset";
      fallbackLevel = 3;
    }
    const baseReply =
      (scripted && scripted.reply) ||
      (chatResponse && chatResponse.reply) ||
      options.reply ||
      (zhihu && mode === "glm" ? ZHIHU_REPLY : DEFAULT_REPLY);
    const basePetState =
      (scripted && scripted.pet_state) ||
      (chatResponse && chatResponse.pet_state) ||
      options.petState ||
      (zhihu ? "note_push" : "happy_wave");
    const requestMode = payload && payload.model_mode ? payload.model_mode : "default";
    const requestModelId = payload && payload.model_id ? payload.model_id : modelRouting.manualModelId;
    const selectedModel = requestMode === "manual" && requestModelId
      ? modelStore.find((item) => item.id === requestModelId)
      : modelStore.find((item) => item.id === modelDefaultId);
    const responseBody = {
      reply: baseReply,
      pet_state: basePetState,
      provider,
      fallback_level: fallbackLevel,
      model_info: {
        mode: requestMode,
        task: "chat",
        task_label: "普通聊天",
        selected_model_id: selectedModel ? selectedModel.id : "glm",
        selected_model_label: selectedModel ? selectedModel.label : "智谱 GLM",
        reason: requestMode === "manual" ? "Mock：用户手动指定模型" : "Mock：使用默认模型",
        fallback_allowed: payload ? payload.allow_model_fallback !== false : true,
        fallback_used: false,
        final_provider: provider,
        warnings: [],
      },
    };
    const emotion = chatResponse ? chatResponse.emotion : options.emotion;
    const action = chatResponse ? chatResponse.action : options.action;
    if (emotion !== undefined) responseBody.emotion = emotion;
    if (action !== undefined) responseBody.action = action;
    sendJson(200, responseBody);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(3210, "127.0.0.1", resolve);
  });

  return {
    server,
    requests,
    seedLearning(input = {}) {
      const today = new Date().toISOString().slice(0, 10);
      if (Array.isArray(input.tasks)) learningMock.tasks = input.tasks.map((item, index) => ({ id: item.id || `task_seed${index + 1}`, title: item.title || "学习任务", status: item.status || "pending", date: item.date || today, estimatedMinutes: item.estimatedMinutes || 25, kbAssetIds: Array.isArray(item.kbAssetIds) ? item.kbAssetIds.slice() : [], topicId: item.topicId || "" }));
      if (Array.isArray(input.plans)) learningMock.plans = input.plans.map((item, index) => ({ id: item.id || `plan_seed${index + 1}`, name: item.name || "学习计划", goal: item.goal || "", status: item.status || "draft", draftTasks: item.draftTasks || [], confirmedTaskIds: item.confirmedTaskIds || [] }));
      if (Array.isArray(input.reviews)) learningMock.reviews = input.reviews.map((item, index) => ({ id: item.id || `review_seed${index + 1}`, title: item.title || "复习知识", kbAssetId: item.kbAssetId || "", dueAt: item.dueAt || new Date().toISOString(), status: item.status || "pending", reviewCount: item.reviewCount || 0 }));
      if (Array.isArray(input.records)) learningMock.records = input.records.map((item, index) => ({ id: item.id || `record_seed${index + 1}`, topic: item.topic || "专注学习", minutes: item.minutes || 0, summary: item.summary || "", summarySource: item.summarySource || "user" }));
      if (input.focus) learningMock.focus = { status: input.focus.status || "idle", taskId: input.focus.taskId || "", minutes: input.focus.minutes || 0 };
    },
    seedKB(input = {}) {
      if (Array.isArray(input.assets)) {
        input.assets.forEach((item, index) => {
          kb.assets.push({ id: item.id || `kb_seed${index + 1}`, type: item.type || "note", title: item.title || "知识卡", summary: item.summary || "", content: item.content || "", tags: [], topicIds: item.topicIds || [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        });
      }
      if (Array.isArray(input.topics)) {
        input.topics.forEach((item, index) => kb.topics.push({ id: item.id || `topic_seed${index + 1}`, name: item.name || "专题", parentId: "" }));
      }
    },
    getMode: () => mode,
    setMode(next) {
      mode = next;
    },
    getSummaryMode: () => summaryMode,
    setSummaryMode(next) {
      summaryMode = next;
    },
    getZhihuMode: () => zhihuMode,
    setZhihuMode: (next) => { zhihuMode = next; },
    getReadingMode: () => readingMode,
    setReadingMode(next) {
      readingMode = next;
    },
    getResearchMode: () => researchMode,
    setResearchMode(next) { researchMode = next; },
    setResearchProgressive(next) { researchProgressive = Boolean(next); },
    advanceResearch,
    getResearchEvents: () => researchEventLog.slice(),
    getResearchSequence: () => researchEventSeq,
    getMemoryMode: () => memoryMode,
    setMemoryMode(next) {
      memoryMode = next;
    },
    getMemoryResponse: () => memoryResponse,
    setMemoryResponse(next) {
      memoryResponse = next;
    },
    getChatResponse: () => chatResponse,
    getChatReplies: () => chatReplies,
    setChatReplies: (next) => {
      chatReplies = Array.isArray(next) ? next.slice() : [];
      chatReplyIndex = 0;
    },
    setChatResponse(next) {
      chatResponse = next;
    },
    getLearningMode: () => learningMode,
    setLearningMode(next) {
      learningMode = next;
    },
    getLearningResponse: () => learningResponse,
    setLearningResponse(next) {
      learningResponse = next;
    },
    getAgentMode: () => agentMode,
    setAgentMode(next) {
      agentMode = next;
    },
    getAgentTasks: () => Array.from(agentTasks.values()).map((item) => item.task),
    seedResearchTasks(tasks) {
      for (const task of Array.isArray(tasks) ? tasks : []) {
        if (!task || !task.taskId) continue;
        const now = new Date().toISOString();
        researchTasks.set(task.taskId, {
          title: task.title || task.topic || "测试研究",
          topic: task.topic || task.title || "测试研究",
          status: "paused",
          subQuestions: [],
          directions: [],
          explorationPlan: [],
          sources: [],
          warnings: [],
          createdAt: now,
          updatedAt: now,
          ...task,
        });
      }
    },
    seedAgentTasks(tasks) {
      for (const task of Array.isArray(tasks) ? tasks : []) {
        if (!task || !task.id) continue;
        agentTasks.set(task.id, { task: { ...buildAgentTask(task.id, task.goal || "Mock Agent 任务", task.status || "queued"), ...task }, polls: 0 });
      }
    },
    seedKb(assets = [], relations = []) {
      for (const asset of Array.isArray(assets) ? assets : []) {
        if (!asset || !asset.id) continue;
        const now = new Date().toISOString();
        kb.assets.push({ tags: [], topicIds: [], createdAt: now, updatedAt: now, ...asset });
      }
      for (const relation of Array.isArray(relations) ? relations : []) {
        if (!relation || !relation.id) continue;
        kb.relations.push({ ...relation });
      }
    },
    setModelCredentialAvailable(value) {
      modelCredentialAvailable = Boolean(value);
    },
    getModelCredentialAvailable: () => modelCredentialAvailable,
    // 阶段四十四：模拟首次启动的各种模型状态（不写真实配置）。
    setModelConfigured(configured) {
      const glm = modelStore.find((item) => item.id === "glm");
      if (!glm) return;
      glm.apiKeyConfigured = Boolean(configured);
      glm.status = configured ? "NOT_TESTED" : "CONFIG_INCOMPLETE";
      glm.lastError = configured ? "" : "API Key 未配置。";
    },
    setModelStatus(status) {
      const glm = modelStore.find((item) => item.id === "glm");
      if (!glm) return;
      glm.status = String(status || "NOT_TESTED");
      glm.apiKeyConfigured = glm.status !== "CONFIG_INCOMPLETE";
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
