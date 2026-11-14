/**
 * 语义记忆前端纯函数（阶段十三语义专项）。
 *
 * 不访问 DOM、不写 chrome.storage；只负责请求前的规则初筛、
 * 模型结果归一化、候选/更新合并，以及用户确认后的纯数据更新。
 */
(function (global) {
  "use strict";

  const CATEGORIES = ["preference", "learning", "project", "interaction", "task"];
  const UPDATE_RELATIONS = ["replace", "refine", "conflict"];
  const MAX_CANDIDATES = 5;
  const MAX_UPDATES = 20;
  const MAX_ANALYZED = 100;
  const SENSITIVE_PATTERNS = [
    /密码|口令|验证码|动态码/i,
    /身份证|护照|驾驶证|社保卡|银行卡|信用卡/i,
    /手机号|电话号码|住址|家庭地址|门牌号|收件地址/i,
    /病历|诊断|用药|处方|过敏史|精神病史/i,
    /工资|薪资|收入|存款|负债|贷款|资产/i,
    /密钥|私钥|api[\s_-]?key|access[\s_-]?token|secret/i,
    /\b\d{12,19}\b/,
  ];
  const STRONG_SIGNAL =
    /我|以后|平时|通常|一直|习惯|喜欢|偏好|希望|不喜欢|讨厌|正在|目前|现在|打算|计划|改成|换成|步骤|引导|详细|简洁|先看|再|记住|不要忘|别忘/;
  const SKIP_ONLY = /^(你好|您好|在吗|谢谢|多谢|好的|嗯|哦|再见|晚安|早安|哈哈|收到)[。！？!?\s]*$/;

  function clean(value, max) {
    return String(value == null ? "" : value)
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);
  }

  function detectSensitive(text) {
    const value = String(text || "");
    return SENSITIVE_PATTERNS.some((pattern) => pattern.test(value));
  }

  function fingerprint(text) {
    const value = clean(text, 1000);
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return `msg_${(hash >>> 0).toString(36)}_${value.length}`;
  }

  /**
   * 规则初筛：只决定是否值得花一次 GLM 调用，不是记忆判断本身。
   * 含蓄表达（“如果直接告诉我答案，我反而学不到”）会因“我”而通过。
   */
  function shouldAnalyzeText(text, options = {}) {
    if (options.autoCapture === false) return false;
    const value = clean(text, 1000);
    if (value.length < 4) return false;
    if (SKIP_ONLY.test(value)) return false;
    if (/^(不要记住|别记住|忘记这条|删掉记忆)/.test(value)) return false;
    if (detectSensitive(value)) return false;
    if (/^(这篇文章|文中|作者|书上|他说|她说|文章认为)/.test(value) && !/我/.test(value)) {
      return false;
    }
    if (/[?？]$/.test(value) && !/我|以后|希望|喜欢|偏好/.test(value)) return false;
    return STRONG_SIGNAL.test(value);
  }

  function buildAnalyzePayload({ text, recentMessages, memories }) {
    return {
      text: clean(text, 1000),
      recent_messages: (Array.isArray(recentMessages) ? recentMessages : [])
        .filter((item) => item && (item.role === "user" || item.role === "assistant"))
        .slice(-6)
        .map((item) => ({
          role: item.role,
          content: clean(item.content, 500),
        }))
        .filter((item) => item.content),
      memories: (Array.isArray(memories) ? memories : [])
        .slice(0, 10)
        .map((item) => ({
          id: String(item.id || "").slice(0, 80),
          category: CATEGORIES.includes(item.category) ? item.category : "preference",
          content: clean(item.content, 220),
          summary: clean(item.summary, 80),
        }))
        .filter((item) => item.id && item.content),
    };
  }

  function normalizeCandidate(item) {
    if (!item || typeof item !== "object") return null;
    const category = CATEGORIES.includes(item.category) ? item.category : "preference";
    const content = clean(item.content, 300);
    if (content.length < 4) return null;
    const id =
      typeof item.id === "string" && item.id
        ? item.id.slice(0, 100)
        : `cand_${fingerprint(category + content)}`;
    return {
      id,
      category,
      memory_type: "long_term",
      content,
      summary: clean(item.summary || item.semantic_summary || content, 80),
      source_text: clean(item.source_text, 300),
      confidence: clamp01(item.confidence, 0.6),
      evidence: Array.isArray(item.evidence)
        ? item.evidence.filter((entry) => typeof entry === "string").slice(0, 5)
        : [],
      needs_confirmation: true,
      relation: "add",
      target_memory_id: null,
      reason: clean(item.reason || item.semantic_summary || "语义提取", 240),
      source: "semantic_model",
      status: "pending",
      created_at: item.created_at || new Date().toISOString(),
      fingerprint:
        typeof item.fingerprint === "string" && item.fingerprint
          ? item.fingerprint.slice(0, 80)
          : fingerprint(`candidate|${category}|${content}`),
    };
  }

  function normalizeUpdate(item) {
    if (!item || typeof item !== "object") return null;
    const relation = UPDATE_RELATIONS.includes(item.relation)
      ? item.relation
      : UPDATE_RELATIONS.includes(item.action)
        ? item.action
        : "";
    if (!relation || typeof item.target_memory_id !== "string") return null;
    const newContent = clean(item.new_content, 300);
    if (newContent.length < 4) return null;
    const fingerprintValue =
      typeof item.fingerprint === "string" && item.fingerprint
        ? item.fingerprint.slice(0, 80)
        : fingerprint(`update|${relation}|${item.target_memory_id}|${newContent}`);
    return {
      id: typeof item.id === "string" && item.id ? item.id.slice(0, 100) : `upd_${fingerprintValue}`,
      action: relation,
      relation,
      target_memory_id: item.target_memory_id.slice(0, 80),
      category: CATEGORIES.includes(item.category) ? item.category : "preference",
      old_content: clean(item.old_content, 300),
      new_content: newContent,
      reason: clean(item.reason, 240),
      confidence: clamp01(item.confidence, 0.6),
      evidence: Array.isArray(item.evidence)
        ? item.evidence.filter((entry) => typeof entry === "string").slice(0, 5)
        : [],
      source_text: clean(item.source_text, 300),
      source: "semantic_model",
      needs_confirmation: true,
      created_at: item.created_at || new Date().toISOString(),
      status: "pending",
      fingerprint: fingerprintValue,
    };
  }

  function normalizeRemoteResult(result, memories = []) {
    if (!result || result.ok !== true) {
      return { ok: false, candidates: [], updates: [], warnings: [], source: "local_rule" };
    }
    const candidates = (Array.isArray(result.candidates) ? result.candidates : [])
      .map(normalizeCandidate)
      .filter(Boolean);
    const known = new Map(
      (Array.isArray(memories) ? memories : [])
        .filter((item) => item && typeof item.id === "string")
        .map((item) => [item.id, item])
    );
    const updates = (Array.isArray(result.updates) ? result.updates : [])
      .map(normalizeUpdate)
      .filter(Boolean)
      .map((item) => {
        const target = known.get(item.target_memory_id);
        if (!target) return null;
        return {
          ...item,
          category: target.category,
          old_content: target.content,
        };
      })
      .filter(Boolean);
    return {
      ok: true,
      candidates,
      updates,
      warnings: Array.isArray(result.warnings) ? result.warnings.filter((item) => typeof item === "string") : [],
      source: result.source === "semantic_model" ? "semantic_model" : "fallback",
    };
  }

  function mergeCandidates(existing, incoming, limit = MAX_CANDIDATES) {
    const output = [];
    const keys = new Set();
    for (const item of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]) {
      if (!item) continue;
      const key = item.fingerprint || fingerprint(`${item.category}|${item.content}`);
      if (keys.has(key)) continue;
      keys.add(key);
      output.push(item);
    }
    return output.slice(-limit);
  }

  function mergeUpdates(existing, incoming, limit = MAX_UPDATES) {
    const output = [];
    const keys = new Set();
    for (const item of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]) {
      if (!item) continue;
      const key = item.fingerprint || fingerprint(`${item.relation}|${item.target_memory_id}|${item.new_content}`);
      if (keys.has(key)) continue;
      keys.add(key);
      output.push(item);
    }
    return output.slice(-limit);
  }

  function applyUpdate(memories, update, now = new Date()) {
    const list = (Array.isArray(memories) ? memories : []).map((item) => ({ ...item }));
    if (!update || !update.target_memory_id) return list;
    const index = list.findIndex((item) => item.id === update.target_memory_id);
    if (index < 0) return list;
    const target = list[index];
    const newContent = clean(update.new_content, 300);
    if (newContent.length < 4) return list;
    const history = Array.isArray(target.history) ? target.history.slice(-4) : [];
    history.push({
      content: target.content,
      summary: target.summary || String(target.content || "").slice(0, 80),
      updated_at: now.toISOString(),
      reason: clean(update.reason || "用户确认更新", 240),
    });
    list[index] = {
      ...target,
      content: newContent,
      summary: clean(update.summary || newContent, 80),
      category: update.category || target.category,
      source: "user_confirmed",
      updated_at: now.toISOString(),
      history,
    };
    return list;
  }

  function updateKey(update) {
    return update.fingerprint || fingerprint(`${update.relation}|${update.target_memory_id}|${update.new_content}`);
  }

  function clamp01(value, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(1, Math.max(0, number));
  }

  global.LiuKanshanMemorySemantic = {
    CATEGORIES,
    UPDATE_RELATIONS,
    MAX_CANDIDATES,
    MAX_UPDATES,
    MAX_ANALYZED,
    detectSensitive,
    fingerprint,
    shouldAnalyzeText,
    buildAnalyzePayload,
    normalizeRemoteResult,
    normalizeCandidate,
    normalizeUpdate,
    mergeCandidates,
    mergeUpdates,
    applyUpdate,
    updateKey,
  };
})(typeof window !== "undefined" ? window : globalThis);
