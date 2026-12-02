/**
 * 刘看山桌宠 - Agent Core 页面侧 API（阶段 7）
 *
 * 唯一职责：
 * 1. 通过 chrome.runtime.sendMessage 把请求交给 Background Service Worker。
 * 2. 处理超时、取消、消息端口关闭、响应字段校验。
 * 3. 把错误归一化成稳定的 { ok:false, error:{code,message} }。
 *
 * 本模块不保存 API Key，不直接请求智谱/知乎/Agent Core。
 * 对外入口：window.LiuKanshanAgent
 */
(() => {
  "use strict";

  const REQUEST_TYPE = "lks:agent-core";
  const CANCEL_TYPE = "lks:agent-core-cancel";

  /** 页面等待时间比 Service Worker 的 35s 多 3s，保证先收到 SW 的超时结果。 */
  const PAGE_CHAT_TIMEOUT_MS = 38000;
  const PAGE_SUMMARY_TIMEOUT_MS = 160000;
  const MEMORY_ANALYZE_TIMEOUT_MS = 26000;
  const MAX_MEMORY_ANALYZE_TEXT = 1000;
  const PAGE_HEALTH_TIMEOUT_MS = 8000;
  const AGENT_START_TIMEOUT_MS = 15000;
  const AGENT_STATUS_TIMEOUT_MS = 10000;
  const MODEL_LIST_TIMEOUT_MS = 15000;
  const MODEL_TEST_TIMEOUT_MS = 27000;
  const MODEL_MUTATE_TIMEOUT_MS = 15000;
  const AGENT_MAX_GOAL_CHARS = 1200;
  const LEARNING_TIMEOUT_MS = 65000;
  const LEARNING_ACTIONS = [
    "explain",
    "tutor",
    "practice_generate",
    "practice_evaluate",
    "summarize",
    "organize",
    "plan",
    "weakness",
  ];
  const LEARNING_LEVELS = ["L1", "L2", "L3", "L4"];
  const LEARNING_SUBJECTS = ["math", "linear_algebra", "circuit", "physics", "programming", "other"];

  /** 阶段十：长文总结的正文上限，与 Agent Core SUMMARY.maxInputChars 保持一致。 */
  const MAX_SUMMARY_CHARS = 60000;
  const SUMMARY_CONTENT_TYPES = [
    "question",
    "answer",
    "article",
    "pin",
    "video",
    "generic_text",
  ];

  const PET_STATES = [
    "idle",
    "observing",
    "thinking",
    "focus",
    "happy_wave",
    "worried_hold",
    "tired",
    "rest",
    "note_push",
  ];

  const MAX_MESSAGES = 20;
  const MAX_MESSAGE_CHARS = 8000;
  const MAX_TOTAL_CHARS = 20000;
  const MAX_MEMORIES = 8;
  const MAX_MEMORY_CHARS = 220;
  const MAX_CONTEXT_SUMMARY_CHARS = 600;
  const CONVERSATION_ID_PATTERN = /^[A-Za-z0-9_-]{8,80}$/;
  const MEMORY_CATEGORIES = ["preference", "learning", "project", "interaction", "task"];

  /** 阶段八新增：可选字段白名单（与 Background / Agent Core 一致）。 */
  const INTENTS = ["chat", "study", "task", "timer", "knowledge", "emotion", "unknown"];
  const REQUEST_ID_MAX_CHARS = 64;

  let requestSequence = 0;

  function createRequestId() {
    requestSequence += 1;
    return (
      "lks-" +
      Date.now().toString(36) +
      "-" +
      requestSequence.toString(36) +
      "-" +
      Math.random().toString(36).slice(2, 8)
    );
  }

  function hasRuntime() {
    return Boolean(
      typeof chrome !== "undefined" &&
        chrome.runtime &&
        typeof chrome.runtime.sendMessage === "function"
    );
  }

  function countChars(text) {
    return Array.from(text).length;
  }

  function makeError(code, message) {
    return { ok: false, error: { code, message } };
  }

  function normalizeResult(result, fallbackMessage) {
    if (result && result.ok === true) return result;

    const error = result && result.error;
    const code =
      error && typeof error.code === "string" && error.code
        ? error.code
        : "AGENT_CORE_ERROR";
    const message =
      error && typeof error.message === "string" && error.message.trim()
        ? error.message.trim()
        : fallbackMessage;

    const normalized = { ok: false, error: { code, message } };
    if (error && Number.isInteger(error.status)) {
      normalized.error.status = error.status;
    }
    return normalized;
  }

  function cancelRequest(requestId) {
    if (!hasRuntime() || !requestId) return;
    try {
      chrome.runtime.sendMessage(
        { type: CANCEL_TYPE, requestId },
        () => {
          // 读取 lastError，避免控制台出现 unchecked runtime.lastError。
          void chrome.runtime.lastError;
        }
      );
    } catch (error) {
      /* Service Worker 可能已停止，忽略即可 */
    }
  }

  /**
   * 发送消息并等待 Service Worker 回复。
   * @param {object} message
   * @param {number} timeoutMs
   */
  function sendToBackground(message, timeoutMs) {
    return new Promise((resolve) => {
      if (!hasRuntime()) {
        resolve(
          makeError(
            "NO_EXTENSION_RUNTIME",
            "当前页面没有可用的扩展运行时，请重新加载扩展后再试。"
          )
        );
        return;
      }

      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cancelRequest(message.requestId);
        resolve(
          makeError(
            "CLIENT_TIMEOUT",
            "请求时间过长，刘看山还没有等到回复。请稍后再试，不要立刻重复发送。"
          )
        );
      }, timeoutMs);

      const finish = (result) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(result);
      };

      try {
        chrome.runtime.sendMessage(message, (response) => {
          const lastError = chrome.runtime.lastError;
          if (lastError) {
            finish(
              makeError(
                "BRIDGE_ERROR",
                "与扩展后台的连接中断了，请稍后重试或重新加载扩展。"
              )
            );
            return;
          }
          if (response === undefined) {
            finish(
              makeError(
                "BRIDGE_ERROR",
                "扩展后台没有返回结果，请稍后重试。"
              )
            );
            return;
          }
          finish(response);
        });
      } catch (error) {
        finish(
          makeError(
            "BRIDGE_ERROR",
            "无法连接扩展后台，请重新加载扩展后再试。"
          )
        );
      }
    });
  }

  function validateScene(scene) {
    if (typeof scene !== "string" || scene.trim() === "") {
      return "scene 不能为空。";
    }
    if (scene.trim().length > 64) return "scene 过长。";
    return null;
  }

  function validateMessages(messages) {
    if (!Array.isArray(messages) || messages.length === 0) {
      return "messages 必须是非空数组。";
    }
    if (messages.length > MAX_MESSAGES) {
      return `messages 不能超过 ${MAX_MESSAGES} 条。`;
    }

    let total = 0;
    for (let index = 0; index < messages.length; index += 1) {
      const item = messages[index];
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return `第 ${index + 1} 条消息必须是对象。`;
      }
      if (!["system", "user", "assistant"].includes(item.role)) {
        return `第 ${index + 1} 条消息的 role 不合法。`;
      }
      if (typeof item.content !== "string" || item.content.trim() === "") {
        return `第 ${index + 1} 条消息内容为空。`;
      }
      const chars = countChars(item.content);
      if (chars > MAX_MESSAGE_CHARS) {
        return `第 ${index + 1} 条消息超过 ${MAX_MESSAGE_CHARS} 字符。`;
      }
      total += chars;
      if (total > MAX_TOTAL_CHARS) {
        return `消息内容合计不能超过 ${MAX_TOTAL_CHARS} 字符。`;
      }
    }
    return null;
  }

  function validateChatResponse(result) {
    if (!result || result.ok !== true || !result.data) {
      return normalizeResult(result, "Agent Core 没有返回有效回复。");
    }
    const data = result.data;
    if (typeof data.reply !== "string" || data.reply.trim() === "") {
      return makeError("INVALID_RESPONSE", "模型回复为空，请重试。");
    }
    if (!PET_STATES.includes(data.pet_state)) {
      return makeError("INVALID_RESPONSE", "模型返回了未知的桌宠姿态，已忽略。");
    }
    if (typeof data.provider !== "string" || data.provider.trim() === "") {
      return makeError("INVALID_RESPONSE", "模型来源字段缺失，请重试。");
    }
    if (![1, 2, 3].includes(data.fallback_level)) {
      return makeError("INVALID_RESPONSE", "模型降级级别不合法，请重试。");
    }

    return {
      ok: true,
      data: withOptionalFields(data, {
        reply: data.reply.trim(),
        pet_state: data.pet_state,
        provider: data.provider.trim(),
        fallback_level: data.fallback_level,
      }),
    };
  }

  /**
   * 透传阶段八新增的可选字段（intent / metadata.request_id / usage）。
   * 这些都是「有则透传、无则不加」，保证旧后端仍然兼容。
   */
  function withOptionalFields(data, payload) {
    if (INTENTS.indexOf(data.intent) !== -1) {
      payload.intent = data.intent;
    }

    if (typeof data.conversation_id === "string" && CONVERSATION_ID_PATTERN.test(data.conversation_id)) {
      payload.conversation_id = data.conversation_id;
    }

    if (data.context_info && typeof data.context_info === "object" && !Array.isArray(data.context_info)) {
      const info = data.context_info;
      payload.context_info = {
        managed: info.managed === true,
        summary_version: Number.isInteger(info.summary_version) ? info.summary_version : 0,
        summary_due: info.summary_due === true,
        dropped_messages: Number.isInteger(info.dropped_messages) ? info.dropped_messages : 0,
        messages_used: Number.isInteger(info.messages_used) ? info.messages_used : 0,
        persisted: info.persisted !== false,
      };
      if (Number.isFinite(Number(info.estimated_context_tokens))) {
        payload.context_info.estimated_context_tokens = Math.max(0, Math.floor(Number(info.estimated_context_tokens)));
      }
    }

    if (data.model_info && typeof data.model_info === "object" && !Array.isArray(data.model_info)) {
      const info = data.model_info;
      const modelInfo = {};
      if (["manual", "default", "auto"].includes(info.mode)) modelInfo.mode = info.mode;
      if (typeof info.task === "string") modelInfo.task = info.task.slice(0, 40);
      if (typeof info.task_label === "string") modelInfo.task_label = info.task_label.slice(0, 40);
      if (typeof info.selected_model_id === "string") modelInfo.selected_model_id = info.selected_model_id.slice(0, 80);
      if (typeof info.selected_model_label === "string") modelInfo.selected_model_label = info.selected_model_label.slice(0, 80);
      if (typeof info.reason === "string") modelInfo.reason = info.reason.slice(0, 300);
      if (typeof info.final_provider === "string") modelInfo.final_provider = info.final_provider.slice(0, 80);
      if (typeof info.fallback_used === "boolean") modelInfo.fallback_used = info.fallback_used;
      if (typeof info.fallback_allowed === "boolean") modelInfo.fallback_allowed = info.fallback_allowed;
      if (typeof info.requested_model_id === "string") modelInfo.requested_model_id = info.requested_model_id.slice(0, 80);
      if (Array.isArray(info.warnings)) {
        modelInfo.warnings = info.warnings.filter((item) => typeof item === "string").slice(0, 4).map((item) => item.slice(0, 160));
      }
      if (Object.keys(modelInfo).length) payload.model_info = modelInfo;
    }

    const requestId =
      data.metadata && typeof data.metadata.request_id === "string"
        ? data.metadata.request_id.trim()
        : "";
    if (requestId) {
      payload.metadata = { request_id: requestId.slice(0, REQUEST_ID_MAX_CHARS) };
    }

    if (data.usage && typeof data.usage === "object" && !Array.isArray(data.usage)) {
      payload.usage =
        data.usage.available === true
          ? {
              available: true,
              prompt_tokens: safeCount(data.usage.prompt_tokens),
              completion_tokens: safeCount(data.usage.completion_tokens),
              total_tokens: safeCount(data.usage.total_tokens),
            }
          : { available: false, reason: "unavailable" };
    }

    // 阶段十四：透传结构化的情绪/动作建议，字段仍由前端控制器做白名单校验。
    if (data.emotion && typeof data.emotion === "object" && !Array.isArray(data.emotion)) {
      const emotion = {};
      if (typeof data.emotion.type === "string") emotion.type = data.emotion.type;
      if (Number.isFinite(Number(data.emotion.intensity))) {
        emotion.intensity = Number(data.emotion.intensity);
      }
      if (typeof data.emotion.reason === "string") emotion.reason = data.emotion.reason;
      if (typeof data.emotion.duration_ms !== "undefined") {
        emotion.duration_ms = Number(data.emotion.duration_ms);
      }
      payload.emotion = emotion;
    }
    if (data.action && typeof data.action === "object" && !Array.isArray(data.action)) {
      const action = {};
      if (typeof data.action.pose === "string") action.pose = data.action.pose;
      if (typeof data.action.animation === "string") action.animation = data.action.animation;
      if (Number.isFinite(Number(data.action.duration_ms))) {
        action.duration_ms = Number(data.action.duration_ms);
      }
      if (typeof data.action.interruptible === "boolean") {
        action.interruptible = data.action.interruptible;
      }
      payload.action = action;
    }

    return payload;
  }

  function safeCount(value) {
    return Number.isInteger(value) && value >= 0 ? value : 0;
  }

  function validateSummaryPayload(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return "请求参数必须是对象。";
    }
    const content = typeof payload.content === "string" ? payload.content : "";
    if (content.trim() === "") return "正文为空，无法进行长文总结。";
    if (countChars(content) > MAX_SUMMARY_CHARS) {
      return `正文超过 ${MAX_SUMMARY_CHARS} 字符，无法进行长文总结。`;
    }
    const title = typeof payload.title === "string" ? payload.title.trim() : "";
    if (countChars(title) > 200) return "标题过长。";
    if (SUMMARY_CONTENT_TYPES.indexOf(payload.content_type) === -1) {
      return "内容类型不合法。";
    }
    const sections = payload.sections;
    if (sections !== undefined) {
      if (!Array.isArray(sections) || sections.length > 40) {
        return "sections 必须是不超过 40 项的数组。";
      }
      for (let index = 0; index < sections.length; index += 1) {
        const item = sections[index];
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          return `第 ${index + 1} 个章节结构不合法。`;
        }
        if (typeof item.title !== "string" || item.title.trim() === "") {
          return `第 ${index + 1} 个章节缺少标题。`;
        }
        if (
          item.level !== undefined &&
          (!Number.isInteger(item.level) || item.level < 1 || item.level > 6)
        ) {
          return `第 ${index + 1} 个章节层级不合法。`;
        }
      }
    }
    return null;
  }

  function validateSummaryResponse(result) {
    if (!result || result.ok !== true || !result.data) {
      return normalizeResult(result, "Agent Core 没有返回长文总结。");
    }
    const data = result.data;
    const summary = data.summary;
    if (!summary || typeof summary !== "object" || Array.isArray(summary)) {
      return makeError("INVALID_RESPONSE", "长文总结结果缺失，请重试。");
    }
    if (typeof summary.full_summary !== "string" || summary.full_summary.trim() === "") {
      return makeError("INVALID_RESPONSE", "长文总结正文为空，请重试。");
    }
    if (!summary.processing || typeof summary.processing !== "object") {
      return makeError("INVALID_RESPONSE", "长文总结缺少处理状态，请重试。");
    }
    if (typeof data.provider !== "string" || data.provider.trim() === "") {
      return makeError("INVALID_RESPONSE", "模型来源字段缺失，请重试。");
    }
    if (![1, 2, 3].includes(data.fallback_level)) {
      return makeError("INVALID_RESPONSE", "模型降级级别不合法，请重试。");
    }
    return { ok: true, data };
  }

  async function checkHealth() {
    const requestId = createRequestId();
    const result = await sendToBackground(
      { type: REQUEST_TYPE, requestId, action: "health" },
      PAGE_HEALTH_TIMEOUT_MS
    );

    if (result && result.ok === true && result.data && result.data.ok === true) {
      // 阶段四十二：保留分层健康信息（核心/配置/Provider/连接测试），
      // 上层据此区分“已连接但模型未配置/冷却中”，不再只显示已连接。
      return { ok: true, data: result.data };
    }
    return normalizeResult(
      result,
      "刘看山暂时联系不上 AI 服务，请检查本地 Agent Core 是否已经启动。"
    );
  }

  /** 阶段十三：只把白名单字段发给 Background；非法条目静默丢弃。 */
  function normalizeMemoryPayload(memories) {
    if (!Array.isArray(memories)) return [];
    const output = [];
    const seen = new Set();
    for (const item of memories) {
      if (!item || typeof item !== "object") continue;
      if (!MEMORY_CATEGORIES.includes(item.category)) continue;
      const content = typeof item.content === "string" ? item.content.trim() : "";
      if (content.length < 2) continue;
      const trimmed = Array.from(content).slice(0, MAX_MEMORY_CHARS).join("");
      const key = item.category + "\u0000" + trimmed;
      if (seen.has(key)) continue;
      seen.add(key);
      output.push({ category: item.category, content: trimmed });
      if (output.length >= MAX_MEMORIES) break;
    }
    return output;
  }

  function normalizeContextSummary(value) {
    if (typeof value !== "string") return "";
    return Array.from(value.replace(/[\u0000-\u001f\u007f]/g, "").trim())
      .slice(0, MAX_CONTEXT_SUMMARY_CHARS)
      .join("");
  }

  async function chat({
    scene,
    messages,
    memories,
    contextSummary,
    conversationId,
    modelMode,
    modelId,
    allowModelFallback,
    memorySettings,
  } = {}) {
    const sceneError = validateScene(scene);
    if (sceneError) return makeError("INVALID_PARAMS", sceneError);

    const messagesError = validateMessages(messages);
    if (messagesError) return makeError("INVALID_PARAMS", messagesError);

    const payload = {
      mode: "chat",
      scene: scene.trim(),
      messages: messages.map((item) => ({
        role: item.role,
        content: item.content,
      })),
    };
    const promptMemories = normalizeMemoryPayload(memories);
    if (promptMemories.length) payload.memories = promptMemories;
    const summary = normalizeContextSummary(contextSummary);
    if (summary) payload.context_summary = summary;
    const conversation = typeof conversationId === "string" ? conversationId.trim() : "";
    if (conversation && CONVERSATION_ID_PATTERN.test(conversation)) {
      payload.conversation_id = conversation;
    }
    if (["manual", "default", "auto"].includes(modelMode)) {
      payload.model_mode = modelMode;
    }
    if (typeof modelId === "string" && modelId.trim()) {
      payload.model_id = modelId.trim().slice(0, 80);
    }
    if (typeof allowModelFallback === "boolean") {
      payload.allow_model_fallback = allowModelFallback;
    }
    if (memorySettings && typeof memorySettings === "object" && !Array.isArray(memorySettings)) {
      const settings = {};
      if (typeof memorySettings.personalize === "boolean") settings.personalize = memorySettings.personalize;
      if (["auto", "concise", "detailed", "teaching", "technical"].includes(memorySettings.personalStyle)) {
        settings.personalStyle = memorySettings.personalStyle;
      }
      if (Object.keys(settings).length) payload.memory_settings = settings;
    }

    const requestId = createRequestId();
    const result = await sendToBackground(
      {
        type: REQUEST_TYPE,
        requestId,
        action: "chat",
        payload,
      },
      PAGE_CHAT_TIMEOUT_MS
    );

    if (result && result.ok === false) {
      return normalizeResult(result, "AI 服务暂时不可用，请稍后再试。");
    }
    return validateChatResponse(result);
  }

  function validateMemoryAnalyzePayload({ text, recentMessages, memories }) {
    const value = typeof text === "string" ? text.trim() : "";
    if (!value) return "消息内容不能为空。";
    if (countChars(value) > MAX_MEMORY_ANALYZE_TEXT) return "消息内容过长，无法进行语义记忆分析。";
    if (recentMessages !== undefined && !Array.isArray(recentMessages)) {
      return "recentMessages 必须是数组。";
    }
    if (memories !== undefined && !Array.isArray(memories)) {
      return "memories 必须是数组。";
    }
    return null;
  }

  async function analyzeMemory({ text, recentMessages, memories } = {}) {
    const error = validateMemoryAnalyzePayload({ text, recentMessages, memories });
    if (error) return makeError("INVALID_PARAMS", error);
    const payload = {
      text: String(text).trim(),
      recent_messages: (Array.isArray(recentMessages) ? recentMessages : [])
        .filter((item) => item && (item.role === "user" || item.role === "assistant"))
        .slice(-6)
        .map((item) => ({
          role: item.role,
          content: String(item.content || "").slice(0, 500),
        }))
        .filter((item) => item.content.trim()),
      memories: (Array.isArray(memories) ? memories : [])
        .filter((item) => item && typeof item.id === "string" && item.id)
        .slice(0, 10)
        .map((item) => ({
          id: item.id.slice(0, 80),
          category: MEMORY_CATEGORIES.includes(item.category) ? item.category : "preference",
          content: String(item.content || "").slice(0, 220),
          summary: String(item.summary || "").slice(0, 80),
        }))
        .filter((item) => item.content.trim()),
    };
    const result = await sendToBackground(
      {
        type: REQUEST_TYPE,
        requestId: createRequestId(),
        action: "memory-analyze",
        payload,
      },
      MEMORY_ANALYZE_TIMEOUT_MS
    );
    if (result && result.ok === false) {
      return normalizeResult(result, "语义记忆服务暂时不可用。", "SEMANTIC_UNAVAILABLE");
    }
    if (!result || result.ok !== true) {
      return makeError("SEMANTIC_UNAVAILABLE", "语义记忆服务暂时不可用。");
    }
    return {
      ok: true,
      candidates: Array.isArray(result.candidates) ? result.candidates : [],
      updates: Array.isArray(result.updates) ? result.updates : [],
      warnings: Array.isArray(result.warnings) ? result.warnings : [],
      source: result.source === "semantic_model" ? "semantic_model" : "fallback",
      usage: result.usage || null,
    };
  }

  function validateLearningPayload(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return "学习请求必须是对象。";
    }
    if (!LEARNING_ACTIONS.includes(payload.action)) return "未知的学习动作。";
    const question = typeof payload.question === "string" ? payload.question.trim() : "";
    const context = typeof payload.context === "string" ? payload.context.trim() : "";
    const topic = typeof payload.topic === "string" ? payload.topic.trim() : "";
    if (!question && !context && !topic) return "请先填写学习问题或材料。";
    if (countChars(question) > 1200) return "学习问题过长。";
    if (countChars(context) > 3000) return "学习材料过长。";
    if (payload.answer !== undefined && typeof payload.answer !== "string") {
      return "答案必须是文本。";
    }
    if (payload.evidence !== undefined && !Array.isArray(payload.evidence)) {
      return "证据必须是数组。";
    }
    return null;
  }

  async function learn(payload = {}) {
    const error = validateLearningPayload(payload);
    if (error) return makeError("INVALID_PARAMS", error);
    const clean = {
      action: payload.action,
      mode: String(payload.mode || "").slice(0, 20),
      subject: LEARNING_SUBJECTS.includes(payload.subject) ? payload.subject : "other",
      level: LEARNING_LEVELS.includes(payload.level) ? payload.level : "L2",
      topic: String(payload.topic || "").trim().slice(0, 120),
      question: String(payload.question || "").trim().slice(0, 1200),
      context: String(payload.context || "").trim().slice(0, 3000),
      answer: String(payload.answer || "").trim().slice(0, 1600),
      evidence: (Array.isArray(payload.evidence) ? payload.evidence : [])
        .map((item) => String(item || "").trim().slice(0, 300))
        .filter(Boolean)
        .slice(0, 8),
      history: (Array.isArray(payload.history) ? payload.history : [])
        .filter((item) => item && (item.role === "user" || item.role === "assistant"))
        .slice(-6)
        .map((item) => ({
          role: item.role,
          content: String(item.content || "").trim().slice(0, 600),
        }))
        .filter((item) => item.content),
      existing_tasks: (Array.isArray(payload.existing_tasks) ? payload.existing_tasks : [])
        .map((item) => ({ text: String((item && item.text) || item || "").trim().slice(0, 120) }))
        .filter((item) => item.text)
        .slice(0, 20),
    };

    const result = await sendToBackground(
      {
        type: REQUEST_TYPE,
        requestId: createRequestId(),
        action: "learn",
        payload: clean,
      },
      LEARNING_TIMEOUT_MS
    );
    if (result && result.ok === false) {
      return normalizeResult(result, "学习助手暂时不可用，请稍后再试。", "LEARNING_UNAVAILABLE");
    }
    if (!result || result.ok !== true || !result.result || typeof result.result !== "object") {
      return makeError("LEARNING_UNAVAILABLE", "学习助手暂时不可用，请稍后再试。");
    }
    return {
      ok: true,
      action: result.action || clean.action,
      result: result.result,
      provider: result.provider === "zhihu" ? "zhihu" : result.provider === "local" ? "local" : "glm",
      fallback_level: Number.isInteger(result.fallback_level) ? result.fallback_level : 3,
      warnings: Array.isArray(result.warnings) ? result.warnings : [],
      duration_ms: Number.isFinite(result.duration_ms) ? result.duration_ms : null,
      usage: result.usage || null,
    };
  }

  async function reading(payload = {}) {
    if (!payload || typeof payload !== "object") return makeError("INVALID_PARAMS", "阅读请求必须是对象。");
    const content = typeof payload.content === "string" ? payload.content : "";
    if (content.trim().length < 10) return makeError("INVALID_PARAMS", "没有可分析的正文。");
    if (countChars(content) > 60000) return makeError("INVALID_PARAMS", "正文超过 60000 字符上限。");
    const action = ["analyze", "ask", "study"].includes(payload.action) ? payload.action : "analyze";
    if (action === "ask" && !String(payload.question || "").trim()) return makeError("INVALID_PARAMS", "请先输入问题。");
    const requestId = createRequestId();
    const result = await sendToBackground({
      type: REQUEST_TYPE, requestId, action: "reading",
      payload: {
        title: String(payload.title || "").slice(0, 240),
        url: String(payload.url || "").slice(0, 2000),
        site: String(payload.site || "").slice(0, 160),
        author: String(payload.author || "").slice(0, 120),
        publish_time: String(payload.publish_time || "").slice(0, 80),
        content,
        content_type: String(payload.content_type || "article").slice(0, 40),
        content_hash: String(payload.content_hash || "").slice(0, 40),
        sections: Array.isArray(payload.sections) ? payload.sections.slice(0, 60) : [],
        mode: String(payload.mode || "standard").slice(0, 30),
        action,
        question: String(payload.question || "").slice(0, 2000),
        study_kind: String(payload.study_kind || "notes").slice(0, 30),
        history: Array.isArray(payload.history) ? payload.history.slice(-6) : [],
        model_mode: String(payload.model_mode || "").slice(0, 20),
        model_id: String(payload.model_id || "").slice(0, 80),
        allow_model_fallback: payload.allow_model_fallback !== false,
      },
    }, 185000);
    if (result && result.ok === false) return normalizeResult(result, "网页分析服务暂时不可用，请稍后再试。", "READING_UNAVAILABLE");
    if (!result || result.ok !== true || !result.data || typeof result.data !== "object") {
      return makeError("READING_UNAVAILABLE", "网页分析服务返回不完整。");
    }
    return { ok: true, data: result.data };
  }

  async function summary({
    title,
    content_type,
    content,
    sections,
    is_truncated,
    requestId: requestedId,
  } = {}) {
    const payloadError = validateSummaryPayload({ title, content_type, content, sections });
    if (payloadError) return makeError("INVALID_PARAMS", payloadError);

    const requestId =
      typeof requestedId === "string" && requestedId.trim()
        ? requestedId.trim().slice(0, REQUEST_ID_MAX_CHARS)
        : createRequestId();
    const safeSections = Array.isArray(sections)
      ? sections.slice(0, 40).map((item) => ({
          title: String(item.title || "").trim().slice(0, 120),
          level: Number.isInteger(item.level) ? item.level : 1,
        }))
      : [];

    const result = await sendToBackground(
      {
        type: REQUEST_TYPE,
        requestId,
        action: "summary",
        payload: {
          title: String(title || "").trim().slice(0, 200),
          content_type,
          content,
          sections: safeSections,
          is_truncated: Boolean(is_truncated),
        },
      },
      PAGE_SUMMARY_TIMEOUT_MS
    );

    if (result && result.ok === false) {
      return normalizeResult(result, "长文总结服务暂时不可用，请稍后再试。");
    }
    return validateSummaryResponse(result);
  }

  function normalizeAgentContext(context = {}) {
    const source = context && typeof context === "object" && !Array.isArray(context) ? context : {};
    const tasks = Array.isArray(source.tasks)
      ? source.tasks.slice(-20).map((task) => ({
          id: String(task?.id || "").slice(0, 80),
          text: String(task?.text || "").slice(0, 120),
          done: Boolean(task?.done),
          subject: String(task?.subject || "").slice(0, 30),
          topic: String(task?.topic || "").slice(0, 50),
          estimated_minutes: Number(task?.estimated_minutes || 0) || 0,
        }))
      : [];
    const memories = Array.isArray(source.memories)
      ? source.memories.slice(0, 6).map((memory) => ({
          category: String(memory?.category || "preference").slice(0, 30),
          content: String(memory?.content || "").slice(0, 220),
        })).filter((memory) => memory.content)
      : [];
    const history = Array.isArray(source.history)
      ? source.history.slice(-8).map((item) => ({
          role: item?.role === "assistant" ? "assistant" : "user",
          content: String(item?.content || "").slice(0, 1200),
        })).filter((item) => item.content)
      : [];
    let page = null;
    if (source.page && typeof source.page === "object" && typeof source.page.content === "string" && source.page.content.trim()) {
      page = {
        title: String(source.page.title || "").slice(0, 180),
        url: String(source.page.url || "").slice(0, 500),
        content_type: String(source.page.content_type || source.page.contentType || "").slice(0, 30),
        content: source.page.content.trim().slice(0, 6000),
      };
    }
    return { tasks, memories, history, page };
  }

  function validateAgentTask(task) {
    if (!task || typeof task !== "object" || Array.isArray(task)) return null;
    if (typeof task.id !== "string" || !task.id) return null;
    if (typeof task.status !== "string" || !task.status) return null;
    return {
      id: task.id,
      goal: typeof task.goal === "string" ? task.goal : "",
      kind: typeof task.kind === "string" ? task.kind : "",
      status: task.status,
      created_at: task.created_at || "",
      updated_at: task.updated_at || "",
      finished_at: task.finished_at || "",
      current_step: task.current_step || "",
      plan_source: task.plan_source || "",
      plan: Array.isArray(task.plan) ? task.plan : [],
      steps: Array.isArray(task.steps) ? task.steps.map((step) => ({
        id: String(step?.id || ""),
        title: String(step?.title || ""),
        tool: step?.tool || null,
        status: String(step?.status || "pending"),
        depends_on: Array.isArray(step?.depends_on) ? step.depends_on.slice(0, 12).map(String) : [],
        blocked_reason: String(step?.blocked_reason || ""),
        summary: String(step?.summary || ""),
        error: String(step?.error || ""),
      })) : [],
      sources: Array.isArray(task.sources) ? task.sources.slice(0, 6) : [],
      evaluation: task.evaluation || null,
      reply: typeof task.reply === "string" ? task.reply : "",
      provider: typeof task.provider === "string" ? task.provider : "",
      fallback_level: Number.isInteger(task.fallback_level) ? task.fallback_level : 0,
      error: task.error && typeof task.error === "object" ? task.error : null,
    };
  }

  async function runAgent({ goal, context } = {}) {
    const text = typeof goal === "string" ? goal.trim() : "";
    if (!text) return makeError("INVALID_PARAMS", "请输入想让刘看山完成的目标。");
    if (countChars(text) > AGENT_MAX_GOAL_CHARS) {
      return makeError("INVALID_PARAMS", `目标不能超过 ${AGENT_MAX_GOAL_CHARS} 个字符。`);
    }
    const requestId = createRequestId();
    const result = await sendToBackground(
      {
        type: REQUEST_TYPE,
        requestId,
        action: "agent-run",
        payload: { mode: "agent", goal: text, context: normalizeAgentContext(context) },
      },
      AGENT_START_TIMEOUT_MS,
    );
    if (result && result.ok === false) {
      return normalizeResult(result, "Agent 任务没有启动，请稍后再试。");
    }
    const task = validateAgentTask(result?.task);
    if (!task) return makeError("INVALID_RESPONSE", "Agent Core 返回的任务结构不合法。");
    return { ok: true, task };
  }

  async function listAgentTasks() {
    const requestId = createRequestId();
    const result = await sendToBackground(
      { type: REQUEST_TYPE, requestId, action: "agent-list", payload: {} },
      AGENT_STATUS_TIMEOUT_MS,
    );
    if (result && result.ok === false) return normalizeResult(result, "读取 Agent 任务列表失败。");
    const tasks = Array.isArray(result?.tasks) ? result.tasks.map(validateAgentTask).filter(Boolean) : [];
    return { ok: true, tasks };
  }

  async function controlAgentTask(taskId, action) {
    const id = typeof taskId === "string" ? taskId.trim() : "";
    if (!id) return makeError("INVALID_PARAMS", "缺少任务 id。");
    const requestId = createRequestId();
    const result = await sendToBackground(
      { type: REQUEST_TYPE, requestId, action: `agent-${action}`, payload: { task_id: id.slice(0, 80) } },
      AGENT_STATUS_TIMEOUT_MS,
    );
    if (result && result.ok === false) return normalizeResult(result, "Agent 任务操作失败。");
    const task = validateAgentTask(result?.task);
    if (!task) return makeError("INVALID_RESPONSE", "Agent Core 返回的任务结构不合法。");
    return { ok: true, task };
  }

  async function getAgentTask(taskId) {
    const id = typeof taskId === "string" ? taskId.trim() : "";
    if (!id) return makeError("INVALID_PARAMS", "缺少任务 id。");
    const requestId = createRequestId();
    const result = await sendToBackground(
      {
        type: REQUEST_TYPE,
        requestId,
        action: "agent-task",
        payload: { task_id: id.slice(0, 80) },
      },
      AGENT_STATUS_TIMEOUT_MS,
    );
    if (result && result.ok === false) {
      return normalizeResult(result, "读取 Agent 任务状态失败。");
    }
    const task = validateAgentTask(result?.task);
    if (!task) return makeError("INVALID_RESPONSE", "Agent Core 返回的任务结构不合法。");
    return { ok: true, task };
  }

  async function cancelAgentTask(taskId) {
    const id = typeof taskId === "string" ? taskId.trim() : "";
    if (!id) return makeError("INVALID_PARAMS", "缺少任务 id。");
    const requestId = createRequestId();
    const result = await sendToBackground(
      {
        type: REQUEST_TYPE,
        requestId,
        action: "agent-cancel",
        payload: { task_id: id.slice(0, 80) },
      },
      AGENT_STATUS_TIMEOUT_MS,
    );
    if (result && result.ok === false) {
      return normalizeResult(result, "取消 Agent 任务失败。");
    }
    const task = validateAgentTask(result?.task);
    if (!task) return makeError("INVALID_RESPONSE", "Agent Core 返回的任务结构不合法。");
    return { ok: true, task };
  }

  function modelError(message = "模型服务请求失败。") {
    return makeError("MODEL_UNAVAILABLE", message);
  }

  function normalizeModelPayload(payload) {
    const body = payload && typeof payload === "object" ? { ...payload } : {};
    delete body.apiKey;
    return body;
  }

  async function modelRequest(action, payload, timeoutMs) {
    const requestId = createRequestId();
    const result = await sendToBackground(
      { type: REQUEST_TYPE, requestId, action, payload: payload || {} },
      timeoutMs,
    );
    if (!result || result.ok === false) {
      return makeError(
        result?.error?.code || "MODEL_UNAVAILABLE",
        result?.error?.message || "模型服务请求失败。",
      );
    }
    return { ok: true, data: result.data ?? null };
  }

  async function listModels() {
    return modelRequest("models-list", {}, MODEL_LIST_TIMEOUT_MS);
  }

  function validateModelFields(payload, { requireKey = false } = {}) {
    const body = payload && typeof payload === "object" ? payload : {};
    const model = typeof body.model === "string" ? body.model.trim() : "";
    const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (!label || label.length > 80) return "请填写模型显示名称（最多 80 字）。";
    if (!model || model.length > 120) return "请填写 Model ID（最多 120 字）。";
    if (!baseUrl || baseUrl.length > 500) return "请填写 Base URL（最多 500 字）。";
    if (requireKey) {
      const key = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
      if (!key || key.length > 4096) return "请填写 API Key。";
    }
    return "";
  }

  async function createModel(payload) {
    const error = validateModelFields(payload, { requireKey: true });
    if (error) return makeError("INVALID_PARAMS", error);
    return modelRequest("models-create", { ...normalizeModelPayload(payload), apiKey: String(payload.apiKey).trim() }, MODEL_MUTATE_TIMEOUT_MS);
  }

  async function updateModel(payload) {
    const body = payload && typeof payload === "object" ? payload : {};
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!/^[a-z][a-z0-9_-]{2,39}$/.test(id)) return makeError("INVALID_PARAMS", "模型 ID 不合法。");
    const error = validateModelFields(body, { requireKey: false });
    if (error) return makeError("INVALID_PARAMS", error);
    const next = normalizeModelPayload(body);
    next.id = id;
    if (typeof body.apiKey === "string" && body.apiKey.trim()) next.apiKey = body.apiKey.trim();
    return modelRequest("models-update", next, MODEL_MUTATE_TIMEOUT_MS);
  }

  async function deleteModel(id, options = {}) {
    if (!/^[a-z][a-z0-9_-]{2,39}$/.test(String(id || ""))) return makeError("INVALID_PARAMS", "模型 ID 不合法。");
    return modelRequest("models-delete", { id, fallbackDefault: options.fallbackDefault || "glm" }, MODEL_MUTATE_TIMEOUT_MS);
  }

  async function testModel(id) {
    if (!/^[a-z][a-z0-9_-]{2,39}$/.test(String(id || ""))) return makeError("INVALID_PARAMS", "模型 ID 不合法。");
    return modelRequest("models-test", { id }, MODEL_TEST_TIMEOUT_MS);
  }

  async function testDraft(payload) {
    const error = validateModelFields(payload, { requireKey: true });
    if (error) return makeError("INVALID_PARAMS", error);
    return modelRequest("models-test-draft", { ...normalizeModelPayload(payload), apiKey: String(payload.apiKey).trim() }, MODEL_TEST_TIMEOUT_MS);
  }

  async function setDefaultModel(id) {
    if (!/^[a-z][a-z0-9_-]{2,39}$/.test(String(id || "")) && id !== "glm") return makeError("INVALID_PARAMS", "模型 ID 不合法。");
    return modelRequest("models-default", { id }, MODEL_MUTATE_TIMEOUT_MS);
  }

  async function setModelEnabled(id, enabled) {
    if (!/^[a-z][a-z0-9_-]{2,39}$/.test(String(id || "")) && id !== "glm") return makeError("INVALID_PARAMS", "模型 ID 不合法。");
    return modelRequest("models-enable", { id, enabled: Boolean(enabled) }, MODEL_MUTATE_TIMEOUT_MS);
  }

  async function getWorkspaceStatus() {
    return modelRequest("workspace-status", {}, MODEL_LIST_TIMEOUT_MS);
  }

  async function saveGlmKey(apiKey) {
    const key = typeof apiKey === "string" ? apiKey.trim() : "";
    if (!key || key.length < 8 || key.length > 4096) return makeError("INVALID_API_KEY", "请填写有效的 GLM API Key。");
    return modelRequest("models-glm-key", { apiKey: key }, MODEL_TEST_TIMEOUT_MS);
  }

  async function deleteGlmKey() {
    return modelRequest("models-glm-key-delete", {}, MODEL_MUTATE_TIMEOUT_MS);
  }

  async function getZhihuAssistant() {
    return modelRequest("zhihu-assistant-status", {}, MODEL_LIST_TIMEOUT_MS);
  }

  async function saveZhihuAssistant(payload) {
    const body = payload && typeof payload === "object" ? payload : {};
    const next = {};
    if (typeof body.accessSecret === "string" && body.accessSecret.trim()) next.accessSecret = body.accessSecret.trim();
    if (typeof body.enabled === "boolean") next.enabled = body.enabled;
    if (!next.accessSecret && next.enabled === undefined) return makeError("INVALID_PARAMS", "没有需要保存的配置。");
    return modelRequest("zhihu-assistant-save", next, MODEL_TEST_TIMEOUT_MS);
  }

  async function testZhihuAssistant() {
    return modelRequest("zhihu-assistant-test", {}, MODEL_TEST_TIMEOUT_MS);
  }

  async function getModelRouting() {
    return modelRequest("models-routing-get", {}, MODEL_LIST_TIMEOUT_MS);
  }

  const SECURITY_TIMEOUT_MS = 30000;
  const BACKUP_TIMEOUT_MS = 180000;

  async function securityRequest(action, payload, timeoutMs = SECURITY_TIMEOUT_MS) {
    const requestId = createRequestId();
    const result = await sendToBackground(
      { type: REQUEST_TYPE, requestId, action, payload: payload || {} },
      timeoutMs,
    );
    if (!result || result.ok === false) {
      return makeError(
        result?.error?.code || "SECURITY_UNAVAILABLE",
        result?.error?.message || "安全服务请求失败。",
      );
    }
    return { ok: true, data: result.data ?? null };
  }

  async function getSecurityStatus() {
    return securityRequest("security-status", {});
  }

  async function listSecurityBackups() {
    return securityRequest("security-backups", {});
  }

  async function createSecurityBackup(payload) {
    const body = payload && typeof payload === "object" ? payload : {};
    if (typeof body.password !== "string" || body.password.length < 8) {
      return makeError("INVALID_PARAMS", "备份密码至少 8 位。");
    }
    return securityRequest(
      "security-backup-create",
      {
        password: body.password,
        browserData: body.browserData && typeof body.browserData === "object" ? body.browserData : {},
        categories: Array.isArray(body.categories) ? body.categories.slice(0, 30).map(String) : [],
      },
      BACKUP_TIMEOUT_MS,
    );
  }

  async function inspectSecurityBackup(id, password) {
    if (typeof id !== "string" || !id) return makeError("INVALID_PARAMS", "备份 ID 不合法。");
    return securityRequest("security-backup-inspect", { id, password: String(password || "") });
  }

  async function restoreSecurityBackup(id, password) {
    if (typeof id !== "string" || !id) return makeError("INVALID_PARAMS", "备份 ID 不合法。");
    return securityRequest("security-backup-restore", { id, password: String(password || "") }, BACKUP_TIMEOUT_MS);
  }

  async function deleteSecurityBackup(id) {
    if (typeof id !== "string" || !id) return makeError("INVALID_PARAMS", "备份 ID 不合法。");
    return securityRequest("security-backup-delete", { id });
  }

  async function saveModelRouting(payload) {
    const body = payload && typeof payload === "object" ? payload : {};
    if (!["manual", "default", "auto"].includes(body.mode)) {
      return makeError("INVALID_PARAMS", "调度模式必须是 manual/default/auto。");
    }
    if (body.mode === "manual" && (typeof body.manualModelId !== "string" || !body.manualModelId.trim())) {
      return makeError("INVALID_PARAMS", "手动模式需要选择模型。");
    }
    return modelRequest(
      "models-routing-save",
      {
        mode: body.mode,
        ...(typeof body.manualModelId === "string" ? { manualModelId: body.manualModelId.trim().slice(0, 80) } : {}),
        ...(typeof body.allowFallback === "boolean" ? { allowFallback: body.allowFallback } : {}),
      },
      MODEL_MUTATE_TIMEOUT_MS,
    );
  }

  async function zhihuSearch(payload = {}) {
    const requestId = createRequestId();
    const result = await sendToBackground({
      type: REQUEST_TYPE,
      requestId,
      action: "zhihu-search",
      payload: {
        query: String(payload.query || "").slice(0, 200),
        count: Math.max(1, Math.min(8, Number(payload.count) || 5)),
      },
    }, 40000);
    if (result && result.ok === false) return normalizeResult(result, "知乎搜索暂时不可用。", "ZHIHU_UNAVAILABLE");
    return { ok: true, data: result?.data };
  }

  async function zhihuHot(payload = {}) {
    const requestId = createRequestId();
    const result = await sendToBackground({
      type: REQUEST_TYPE,
      requestId,
      action: "zhihu-hot",
      payload: { limit: Math.max(1, Math.min(20, Number(payload.limit) || 10)) },
    }, 40000);
    if (result && result.ok === false) return normalizeResult(result, "知乎热榜暂时不可用。", "ZHIHU_UNAVAILABLE");
    return { ok: true, data: result?.data };
  }

  async function zhihuResolve(payload = {}) {
    const requestId = createRequestId();
    const result = await sendToBackground({
      type: REQUEST_TYPE,
      requestId,
      action: "zhihu-resolve",
      payload: { url: String(payload.url || "").slice(0, 2000) },
    }, 15000);
    if (result && result.ok === false) return normalizeResult(result, "无法解析知乎链接。", "ZHIHU_UNAVAILABLE");
    return { ok: true, data: result?.data };
  }

  async function zhihuContent(payload = {}) {
    const requestId = createRequestId();
    const result = await sendToBackground({
      type: REQUEST_TYPE,
      requestId,
      action: "zhihu-content",
      payload: { url: String(payload.url || "").slice(0, 2000) },
    }, 20000);
    if (result && result.ok === false) return normalizeResult(result, "知乎内容暂时不可用。", "ZHIHU_UNAVAILABLE");
    return { ok: true, data: result?.data };
  }

  async function cacheZhihuPage(payload = {}) {
    const requestId = createRequestId();
    const result = await sendToBackground({
      type: REQUEST_TYPE,
      requestId,
      action: "zhihu-cache",
      payload: {
        url: String(payload.url || "").slice(0, 2000),
        title: String(payload.title || "").slice(0, 240),
        author: String(payload.author || "").slice(0, 120),
        content: String(payload.content || "").slice(0, 200000),
        content_type: String(payload.content_type || "unknown").slice(0, 40),
        selected_text: Boolean(payload.selected_text),
        sections: Array.isArray(payload.sections) ? payload.sections.slice(0, 60) : [],
      },
    }, 20000);
    if (result && result.ok === false) return normalizeResult(result, "页面内容缓存失败。", "ZHIHU_UNAVAILABLE");
    return { ok: true, data: result?.data };
  }

  async function kbRequest(path, { method = "GET", body, timeoutMs = 20000 } = {}) {
    const route = String(path || "");
    if (!/^\/(?:kb|research\/tasks\/[a-z0-9_-]+\/deposit)[a-z0-9/_?&=.%\[\]-]*$/i.test(route)) throw new Error("知识库请求路径不合法");
    const requestId = createRequestId();
    const result = await sendToBackground({
      type: REQUEST_TYPE, requestId, action: "kb-request",
      payload: { path: route, method: String(method || "GET").toUpperCase(), body: body && typeof body === "object" ? body : undefined },
    }, timeoutMs);
    if (!result || result.ok !== true) throw new Error(result?.error?.message || "个人知识库暂时不可用");
    return result.data;
  }

  async function kbDeposit(taskId, options = {}) {
    const id = String(taskId || "").trim();
    if (!/^research_[a-z0-9]{8,40}$/i.test(id)) throw new Error("研究任务 ID 不合法");
    const body = {};
    if (Object.prototype.hasOwnProperty.call(options, "topicId")) body.topicId = String(options.topicId || "");
    return kbRequest(`/research/tasks/${id}/deposit`, { method: "POST", body });
  }

  async function learningRequest(path, { method = "GET", body, timeoutMs = 20000 } = {}) {
    const route = String(path || "");
    if (!/^\/learning[a-z0-9/_?&=.%\[\]-]*$/i.test(route)) throw new Error("学习请求路径不合法");
    const requestId = createRequestId();
    const result = await sendToBackground({
      type: REQUEST_TYPE, requestId, action: "learning-request",
      payload: { path: route, method: String(method || "GET").toUpperCase(), body: body && typeof body === "object" ? body : undefined },
    }, timeoutMs);
    if (!result || result.ok !== true) throw new Error(result?.error?.message || "学习服务暂时不可用");
    return result.data;
  }

  async function learningSnapshot() {
    return learningRequest("/learning/snapshot");
  }

  async function knowledgeAnalyze(payload = {}) {
    const requestId = createRequestId();
    const result = await sendToBackground({
      type: REQUEST_TYPE, requestId, action: "knowledge-analyze",
      payload: {
        content: String(payload.content || "").slice(0, 20000),
        content_id: String(payload.contentId || payload.content_id || "").slice(0, 120),
        title: String(payload.title || "").slice(0, 240),
        author: String(payload.author || "").slice(0, 120),
        url: String(payload.url || "").slice(0, 2000),
        content_type: String(payload.contentType || payload.content_type || "generic_text").slice(0, 40),
        sections: Array.isArray(payload.sections) ? payload.sections.slice(0, 40) : [],
        model_mode: payload.modelMode || payload.model_mode,
        model_id: payload.modelId || payload.model_id,
      },
    }, 125000);
    if (result && result.ok === false) return normalizeResult(result, "知识分析暂时不可用。", "KNOWLEDGE_UNAVAILABLE");
    return { ok: true, data: result?.data };
  }

  function knowledgeRequest(action, payload = {}, timeoutMs = 125000) {
    return (async () => {
      const requestId = createRequestId();
      const result = await sendToBackground({
        type: REQUEST_TYPE, requestId, action,
        payload: {
          urls: Array.isArray(payload.urls) ? payload.urls.slice(0, 5).map((url) => String(url).slice(0, 2000)) : [],
          sources: Array.isArray(payload.sources) ? payload.sources.slice(0, 5) : [],
          title: String(payload.title || "").slice(0, 240),
          question: String(payload.question || "").slice(0, 500),
          model_mode: payload.modelMode || payload.model_mode,
          model_id: payload.modelId || payload.model_id,
        },
      }, timeoutMs);
      if (result && result.ok === false) return normalizeResult(result, "知识分析暂时不可用。", "KNOWLEDGE_UNAVAILABLE");
      return { ok: true, data: result?.data };
    })();
  }
  const knowledgeCompare = (payload = {}) => knowledgeRequest("knowledge-compare", payload);
  const knowledgeReport = (payload = {}) => knowledgeRequest("knowledge-report", payload);
  const knowledgeEvidence = (payload = {}) => knowledgeRequest("knowledge-evidence", payload);


  function researchRequest(action, payload = {}, timeoutMs = 30000) {
    return (async () => {
      const requestId = createRequestId();
      const result = await sendToBackground({
        type: REQUEST_TYPE,
        requestId,
        action,
        payload: {
          query: String(payload.query || "").slice(0, 2000),
          taskId: String(payload.taskId || "").slice(0, 80),
          maxSources: Math.min(40, Math.max(3, Number(payload.maxSources) || 6)),
          confirmationMode: payload.confirmationMode === "auto" ? "auto" : "confirm",
          report: payload.report && typeof payload.report === "object" ? payload.report : undefined,
        },
      }, timeoutMs);
      if (result && result.ok === false) return normalizeResult(result, "研究任务暂时不可用。", "RESEARCH_UNAVAILABLE");
      return { ok: true, data: result?.data };
    })();
  }
  const createResearch = (payload = {}) => researchRequest("research-create", payload);
  const listResearch = (payload = {}) => researchRequest("research-list", payload);
  const getResearch = (payload = {}) => researchRequest("research-get", payload);
  const decomposeResearch = (payload = {}) => researchRequest("research-decompose", payload);
  const planResearch = (payload = {}) => researchRequest("research-plan", payload);
  const startResearch = (payload = {}) => researchRequest("research-start", payload);
  const pauseResearch = (payload = {}) => researchRequest("research-pause", payload);
  const resumeResearch = (payload = {}) => researchRequest("research-resume", payload);
  const cancelResearch = (payload = {}) => researchRequest("research-cancel", payload);
  const deleteResearch = (payload = {}) => researchRequest("research-delete", payload);
  // 阶段四十七：研究事件增量同步。since 是前端最后确认的 sequence。
  const researchChanges = (payload = {}) => (async () => {
    const requestId = createRequestId();
    const result = await sendToBackground({
      type: REQUEST_TYPE,
      requestId,
      action: "research-changes",
      payload: {
        since: Math.max(0, Number(payload.since) || 0),
        taskId: String(payload.taskId || "").slice(0, 80),
        limit: Math.min(1000, Math.max(1, Number(payload.limit) || 200)),
      },
    }, 8000);
    if (result && result.ok === false) return normalizeResult(result, "研究状态同步暂时不可用。", "RESEARCH_CHANGES_UNAVAILABLE");
    return { ok: true, data: result?.data };
  })();
  const updateResearchReport = (payload = {}) => researchRequest("research-report-meta", payload);

  window.LiuKanshanAgent = {
    learningRequest,
    learningSnapshot,
    kbRequest,
    kbDeposit,
    PAGE_CHAT_TIMEOUT_MS,
    PAGE_SUMMARY_TIMEOUT_MS,
    PAGE_HEALTH_TIMEOUT_MS,
    MEMORY_ANALYZE_TIMEOUT_MS,
    LEARNING_TIMEOUT_MS,
    MAX_SUMMARY_CHARS,
    checkHealth,
    chat,
    summary,
    analyzeMemory,
    learn,
    reading,
    zhihuSearch,
    zhihuHot,
    zhihuResolve,
    zhihuContent,
    cacheZhihuPage,
    knowledgeAnalyze,
    knowledgeCompare,
    knowledgeReport,
    knowledgeEvidence,
    createResearch,
    listResearch,
    getResearch,
    decomposeResearch,
    planResearch,
    startResearch,
    pauseResearch,
    resumeResearch,
    cancelResearch,
    deleteResearch,
    researchChanges,
    updateResearchReport,
    runAgent,
    listAgentTasks,
    controlAgentTask,
    getAgentTask,
    cancelAgentTask,
    listModels,
    getZhihuAssistant,
    saveZhihuAssistant,
    testZhihuAssistant,
    createModel,
    updateModel,
    deleteModel,
    testModel,
    testDraft,
    setDefaultModel,
    setModelEnabled,
    getWorkspaceStatus,
    saveGlmKey,
    deleteGlmKey,
    getModelRouting,
    saveModelRouting,
    getSecurityStatus,
    listSecurityBackups,
    createSecurityBackup,
    inspectSecurityBackup,
    restoreSecurityBackup,
    deleteSecurityBackup,
    cancel: cancelRequest,
  };
})();
