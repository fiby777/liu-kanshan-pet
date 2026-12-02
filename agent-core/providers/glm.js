/**
 * 智谱 GLM Provider（默认模型 glm-4-flash，免费）。
 *
 * 官方文档已核实（2026-11）：
 * - POST https://open.bigmodel.cn/api/paas/v4/chat/completions
 * - 请求头：Authorization: Bearer <API Key> + Content-Type: application/json
 * - 响应：OpenAI 兼容，choices[0].message.content
 *   例：{ id, model, choices: [{ index, message: { role, content }, finish_reason }], usage }
 * - 原生支持 system 角色，因此本 Provider 不做 system 合并（与知乎不同）。
 * - 默认开启 thinking；本 Provider 默认传 thinking: { type: "disabled" } 降低延迟。
 * - 支持 response_format: { type: "json_object" } 强制输出 JSON 对象。
 * - 错误码：1000/1001 鉴权、1211 模型不存在、1261 Prompt 超长、
 *   1301 内容审核、1302 并发/频率限流、1305 平台过载、1308 用量上限、1113 欠费。
 *
 * 队列与超时设计沿用阶段 6A 的 Spark 骨架（这部分逻辑与厂商无关）：
 * 1. 所有 GLM 请求都经过同一个 p-queue，并发 1、每 1000ms 最多启动 2 个。
 * 2. 两种完全不同的超时：
 *    - QUEUE_TIMEOUT：进队列后 12 秒还没轮到执行 → 取消排队任务，绝不让它稍后偷跑。
 *    - TIMEOUT：已经开始执行，但 API 请求超过 12 秒 → 断开这次请求。
 * 3. 队列等待计时器在任务真正开始时清除，不会误杀正在执行的任务。
 * 4. 被取消的任务即使之后 reject，也已被 catch 掉，不会产生 unhandled rejection。
 * 5. 1305（平台过载）是可重试错误：默认最多重试 2 次，仍失败才交给降级链。
 */

import PQueue from "p-queue";

import { AppError, ERROR_CODES, looksLikeQuotaMessage } from "./errors.js";
import { extractAssistantText, parseModelReply } from "./parse.js";
import { GLM, LIMITS } from "../config.js";
import { normalizeUsage } from "../response.js";

const PROVIDER = "glm";

/** 账户欠费：明确的额度类，不应短时重试。 */
const BILLING_CODES = new Set([1113]);

/** 用量上限（日/月额度）：额度类。 */
const USAGE_LIMIT_CODES = new Set([1308]);

/** 并发或频率限流：限流类，可按 Retry-After 有限等待。 */
const RATE_LIMIT_CODES = new Set([1302]);

/** Retry-After 最大接受 5 分钟，避免上游给出极端值把队列拖死。 */
const MAX_RETRY_AFTER_MS = 300_000;

/** 读取 Retry-After（秒数或 HTTP 日期），返回毫秒或 null；不猜测缺失值。 */
export function retryAfterMsOf(response) {
  const raw = response && response.headers && typeof response.headers.get === "function"
    ? response.headers.get("retry-after")
    : null;
  if (!raw) return null;
  const value = String(raw).trim();
  if (!value) return null;
  // RFC 7231 只允许整数秒；小数与负数都不是合法 delay-seconds。
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return Math.min(MAX_RETRY_AFTER_MS, Math.round(seconds * 1000));
  }
  // 只接受三种标准 HTTP-date，避免 Date.parse 把 "-5"/"1.5" 当作日期。
  const HTTP_DATE = /^(?:[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT|[A-Z][a-z]+, \d{2}-[A-Z][a-z]{2}-\d{2} \d{2}:\d{2}:\d{2} GMT|[A-Z][a-z]{2} [A-Z][a-z]{2} {1,2}\d{1,2} \d{2}:\d{2}:\d{2} \d{4})$/;
  if (!HTTP_DATE.test(value)) return null;
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, Math.min(MAX_RETRY_AFTER_MS, at - Date.now()));
}

/**
 * 把 429/额度类响应收敛成精确错误。
 * 判定只依据上游错误码与 Retry-After；仅有自然语言关键词时保留未知分类。
 */
function throttleError({ status, upstreamCode, message, retryAfterMs }) {
  const hasCode = Number.isFinite(upstreamCode);
  let upstreamKind = "unknown";
  if (RATE_LIMIT_CODES.has(upstreamCode)) upstreamKind = "rate_limit";
  else if (BILLING_CODES.has(upstreamCode)) upstreamKind = "billing";
  else if (USAGE_LIMIT_CODES.has(upstreamCode)) upstreamKind = "usage_limit";
  else if (!hasCode && retryAfterMs !== null) upstreamKind = "rate_limit";

  const details = {
    upstreamCode: hasCode ? upstreamCode : null,
    upstreamKind,
    retryAfterMs,
    retryable: upstreamKind === "rate_limit",
    quotaMessageHint: looksLikeQuotaMessage(message),
  };
  if (upstreamKind === "rate_limit") {
    return new AppError("GLM 请求被限流", ERROR_CODES.RATE_LIMITED, {
      provider: PROVIDER,
      status,
      details,
    });
  }
  if (upstreamKind === "billing" || upstreamKind === "usage_limit") {
    return new AppError("GLM 额度不足", ERROR_CODES.QUOTA_EXCEEDED, {
      provider: PROVIDER,
      status,
      details,
    });
  }
  return new AppError("GLM 返回 429，但无法区分限流与额度不足", ERROR_CODES.UNKNOWN_RATE_OR_QUOTA, {
    provider: PROVIDER,
    status,
    details,
  });
}

/** 平台过载：与账户额度无关，稍等重试往往就能成功。 */
const OVERLOAD_CODES = new Set([
  1305, // 该模型当前访问量过大
]);

/**
 * 读取上游 choices[0].finish_reason。
 * 返回 { finishReason, finishReasonAvailable }：
 * - 上游确实给出非空字符串时 available=true；
 * - 缺失/null/非字符串时 available=false 且 finishReason=null（绝不伪造 "stop"）。
 */
function extractFinishReason(json) {
  const choice = Array.isArray(json?.choices) ? json.choices[0] : null;
  const raw = choice && typeof choice === "object" ? choice.finish_reason : null;
  if (typeof raw !== "string") return { finishReason: null, finishReasonAvailable: false };
  const value = raw.trim();
  if (value === "") return { finishReason: null, finishReasonAvailable: false };
  return { finishReason: value.slice(0, 60), finishReasonAvailable: true };
}

/** 尽力把响应当成 JSON 解析；失败返回 null。 */
function tryParseJson(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * 创建一个 GLM Provider 实例。
 * 所有外部依赖都可注入：fetch、队列、超时时间，方便测试而不改全局状态。
 */
/**
 * 阶段四十二：用户通过 UI 保存的 GLM Key 运行时注入点。
 *
 * 背景：`/chat` 默认仍走 fallback.js 的默认 GLM Provider（模块级单例），
 * 它只认环境变量，导致“界面显示已保存、聊天却仍报未配置”。
 * 这里提供进程内可变 Key：Model Center 加载/保存/清除凭证时同步，
 * Provider 每次请求读取当前值，环境变量保持兜底。
 */
let runtimeApiKey = "";

export function setRuntimeGlmApiKey(value) {
  runtimeApiKey = String(value ?? "").trim();
  return runtimeApiKey.length > 0;
}

export function hasRuntimeGlmApiKey() {
  return runtimeApiKey.length > 0;
}

export function clearRuntimeGlmApiKey() {
  runtimeApiKey = "";
}

export function createGlmProvider(options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    apiKey = undefined,
    baseUrl = GLM.baseUrl,
    model = GLM.model,
    requestTimeoutMs = GLM.requestTimeoutMs,
    chatTimeoutMs = GLM.chatTimeoutMs,
    queueTimeoutMs = GLM.queueTimeoutMs,
    queueOptions = {},
    maxReplyChars = LIMITS.maxReplyChars,
    thinking = GLM.thinking,
    jsonMode = GLM.jsonMode,
    /** 平台过载（1305）时的额外尝试次数；测试里可设 0。 */
    overloadRetries = 2,
    /** 第一次重试的等待时间，之后按倍数递增。测试里可设 0。 */
    overloadRetryDelayMs = 600,
  } = options;

  if (typeof fetchImpl !== "function") {
    throw new AppError("当前运行环境没有可用的 fetch", ERROR_CODES.INTERNAL_ERROR, {
      provider: PROVIDER,
    });
  }

  // 生产配置固定：并发 1、每 1000ms 最多启动 2 个、strict 从第一个任务开始计时。
  const queue =
    options.queue ??
    new PQueue({
      concurrency: GLM.concurrency,
      intervalCap: GLM.intervalCap,
      interval: GLM.intervalMs,
      strict: true,
      ...queueOptions,
    });

  /** 当前生效 Key：显式传入优先，其次 UI 运行时 Key，最后环境变量。 */
  function currentApiKey() {
    if (typeof apiKey === "function") return String(apiKey() ?? "").trim();
    const explicit = String(apiKey ?? "").trim();
    if (explicit) return explicit;
    const runtime = runtimeApiKey.trim();
    if (runtime) return runtime;
    return String(process.env.GLM_API_KEY ?? "").trim();
  }

  function assertConfigured() {
    if (currentApiKey() === "") {
      throw new AppError(
        "智谱 GLM 未配置：缺少环境变量 GLM_API_KEY",
        ERROR_CODES.PROVIDER_NOT_CONFIGURED,
        { provider: PROVIDER },
      );
    }
  }

  /** 按配置组装请求体；stream 固定 false，Provider 不参与流式处理。 */
  function buildBody(messages, maxTokens) {
    const body = {
      model,
      messages,
      stream: false,
    };
    // 阶段八：限制输出长度，避免免费额度被一次超长回复吃掉。
    if (Number.isInteger(maxTokens) && maxTokens > 0) {
      body.max_tokens = maxTokens;
    }
    if (thinking) {
      body.thinking = { type: thinking };
    }
    if (jsonMode) {
      body.response_format = { type: "json_object" };
    }
    return body;
  }

  /**
   * 单次 API 请求。
   *
   * 两种取消来源：
   * 1. Provider 自己的请求超时（requestTimeoutMs）。
   * 2. 上层 /chat 的总时限（外部 AbortSignal，阶段八新增）。
   * 两者都映射成 TIMEOUT，区别只体现在内部日志的 message 上。
   */
  async function callApi(messages, { signal, maxTokens, timeoutMs } = {}) {
    const effectiveTimeout = Number(timeoutMs) > 0 ? Number(timeoutMs) : requestTimeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);
    const externalAborted = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        throw new AppError("GLM 请求已被上层取消", ERROR_CODES.TIMEOUT, {
          provider: PROVIDER,
        });
      }
      signal.addEventListener("abort", externalAborted, { once: true });
    }
    try {
      const response = await fetchImpl(`${baseUrl}${GLM.chatPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${currentApiKey()}`,
        },
        body: JSON.stringify(buildBody(messages, maxTokens)),
        signal: controller.signal,
      });
      const raw = await response.text();
      return { response, raw };
    } catch (cause) {
      if (controller.signal.aborted) {
        const byDeadline = Boolean(signal?.aborted);
        throw new AppError(
          byDeadline
            ? "GLM 请求超过本次聊天总时限"
            : `GLM 请求超过 ${effectiveTimeout}ms`,
          ERROR_CODES.TIMEOUT,
          { provider: PROVIDER, cause },
        );
      }
      throw new AppError("GLM 网络请求失败", ERROR_CODES.NETWORK_ERROR, {
        provider: PROVIDER,
        cause,
      });
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", externalAborted);
    }
  }

  /** 校验 HTTP 状态与响应体错误，返回 JSON；任何异常都转成统一错误。 */
  function ensureSuccess({ response, raw }) {
    const json = tryParseJson(raw);
    const upstreamCode = Number(json?.error?.code ?? json?.code);
    const upstreamMessage = json?.error?.message ?? json?.message;

    if (!response.ok) {
      if (OVERLOAD_CODES.has(upstreamCode)) {
        throw new AppError("GLM 平台过载（1305），请稍后重试", ERROR_CODES.PROVIDER_HTTP_ERROR, {
          provider: PROVIDER,
          status: response.status,
          details: {
            upstreamCode: upstreamCode,
            retryable: true,
            overload: true,
          },
        });
      }
      const throttled = RATE_LIMIT_CODES.has(upstreamCode) || BILLING_CODES.has(upstreamCode)
        || USAGE_LIMIT_CODES.has(upstreamCode) || response.status === 429
        || looksLikeQuotaMessage(upstreamMessage);
      if (throttled) {
        throw throttleError({
          status: response.status,
          upstreamCode,
          message: upstreamMessage,
          retryAfterMs: retryAfterMsOf(response),
        });
      }
      throw new AppError(`GLM 返回 HTTP ${response.status}`, ERROR_CODES.PROVIDER_HTTP_ERROR, {
        provider: PROVIDER,
        status: response.status,
        details: {
          upstreamCode: Number.isFinite(upstreamCode) ? upstreamCode : null,
          retryable: response.status >= 500,
        },
      });
    }

    if (json === null) {
      throw new AppError("GLM 响应不是合法 JSON", ERROR_CODES.INVALID_RESPONSE, {
        provider: PROVIDER,
        status: response.status,
      });
    }

    // 少数情况下错误以 HTTP 200 + { error: {...} } 返回，必须一并校验。
    if (json.error && typeof json.error === "object") {
      const code = Number(json.error.code);
      if (OVERLOAD_CODES.has(code)) {
        throw new AppError("GLM 平台过载（1305），请稍后重试", ERROR_CODES.PROVIDER_HTTP_ERROR, {
          provider: PROVIDER,
          status: response.status,
          details: { upstreamCode: code, retryable: true, overload: true },
        });
      }
      if (RATE_LIMIT_CODES.has(code) || BILLING_CODES.has(code) || USAGE_LIMIT_CODES.has(code)
        || looksLikeQuotaMessage(json.error.message)) {
        throw throttleError({
          status: response.status,
          upstreamCode: code,
          message: json.error.message,
          retryAfterMs: retryAfterMsOf(response),
        });
      }
      throw new AppError(
        `GLM 返回错误码 ${Number.isFinite(code) ? code : "unknown"}`,
        ERROR_CODES.PROVIDER_HTTP_ERROR,
        {
          provider: PROVIDER,
          status: response.status,
          details: { upstreamCode: Number.isFinite(code) ? code : null, retryable: true },
        },
      );
    }

    return json;
  }

  function isOverload(error) {
    return (
      error instanceof AppError &&
      error.code === ERROR_CODES.PROVIDER_HTTP_ERROR &&
      error.details?.overload === true
    );
  }

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      function onAbort() {
        clearTimeout(timer);
        reject(
          new AppError("GLM 重试等待期间请求被取消", ERROR_CODES.TIMEOUT, {
            provider: PROVIDER,
          }),
        );
      }
      if (signal) {
        if (signal.aborted) {
          clearTimeout(timer);
          reject(
            new AppError("GLM 重试等待期间请求被取消", ERROR_CODES.TIMEOUT, {
              provider: PROVIDER,
            }),
          );
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  }

  /**
   * 单次请求 + 平台过载（1305）自动重试。
   * 只重试过载，不重试超时/网络错误/额度错误，避免掩盖真正的问题。
   */
  async function requestWithRetry(messages, options = {}) {
    let attempt = 0;
    for (;;) {
      try {
        const { response, raw } = await callApi(messages, options);
        return ensureSuccess({ response, raw });
      } catch (error) {
        if (!isOverload(error) || attempt >= overloadRetries) {
          throw error;
        }
        await sleep(overloadRetryDelayMs * 2 ** attempt, options.signal);
        attempt += 1;
      }
    }
  }

  /**
   * 调用 GLM。
   *
   * @param {{
   *   messages: Array<{role: string, content: string}>,
   *   scene?: string,
   *   signal?: AbortSignal,
   *   maxTokens?: number,
   * }} params
   * @returns {Promise<{ reply: string, pet_state: string, provider: "glm", usage: object }>}
   */
  async function chat({ messages, scene, signal, maxTokens, raw = false, timeoutMs } = {}) {
    void scene; // Provider 不参与场景决策。
    // 聊天（非 raw）默认使用更宽松的 chatTimeoutMs（20s）。
    // 优先级：调用方显式 timeoutMs > Provider 显式配置的 requestTimeoutMs > chatTimeoutMs。
    // 研究、测试与自定义 Provider 会显式传更短的超时，不能被聊天默认值覆盖。
    const configuredTimeout = Number(requestTimeoutMs) > 0 ? Number(requestTimeoutMs) : 0;
    const providerOverridden = configuredTimeout > 0 && configuredTimeout !== GLM.requestTimeoutMs;
    const effectiveTimeoutMs = Number(timeoutMs) > 0
      ? Number(timeoutMs)
      : (raw ? undefined : (providerOverridden ? configuredTimeout : chatTimeoutMs));
    assertConfigured();

    if (!Array.isArray(messages) || messages.length === 0) {
      throw new AppError("GLM Provider 需要非空的 messages", ERROR_CODES.INVALID_REQUEST, {
        provider: PROVIDER,
      });
    }

    if (signal?.aborted) {
      throw new AppError("GLM 请求已被上层取消", ERROR_CODES.TIMEOUT, {
        provider: PROVIDER,
      });
    }

    const queueController = new AbortController();
    const externalAborted = () => queueController.abort();
    if (signal) signal.addEventListener("abort", externalAborted, { once: true });

    let started = false;
    let queueTimer = null;

    // 1) 把任务放进队列。signal 让「排队超时」能真正取消这个任务。
    const queued = queue.add(
      async () => {
        if (queueController.signal.aborted) {
          // 极小概率：取消和启动同时发生，这里再兜底一次，保证被取消的任务不执行。
          throw new AppError("GLM 排队任务已取消", ERROR_CODES.QUEUE_TIMEOUT, {
            provider: PROVIDER,
          });
        }
        started = true;
        if (queueTimer) {
          clearTimeout(queueTimer);
          queueTimer = null;
        }
        return requestWithRetry(messages, { signal, maxTokens, timeoutMs: effectiveTimeoutMs });
      },
      { signal: queueController.signal },
    );

    // 任务被取消后必然 reject；这里先接住，避免 unhandled rejection。
    queued.catch(() => {});

    // 2) 排队等待超时：只有「还没开始执行」时才取消。
    const queueTimeout = new Promise((_, reject) => {
      queueTimer = setTimeout(() => {
        if (started) return; // 已开始执行：交给请求超时处理，不能误取消。
        queueController.abort();
        reject(
          new AppError(`GLM 排队超过 ${queueTimeoutMs}ms`, ERROR_CODES.QUEUE_TIMEOUT, {
            provider: PROVIDER,
          }),
        );
      }, queueTimeoutMs);
    });

    let result;
    try {
      result = await Promise.race([queued, queueTimeout]);
    } finally {
      if (queueTimer) {
        clearTimeout(queueTimer);
        queueTimer = null;
      }
      if (signal) signal.removeEventListener("abort", externalAborted);
    }

    const json = result;
    const text = extractAssistantText(json, { provider: PROVIDER });
    const usage = normalizeUsage(json?.usage);

    // 阶段十：长文总结需要结构化 JSON，不能经过只允许 reply 的聊天协议。
    // finish_reason 属于诊断元数据：原样透传，缺失时明确标记 unavailable。
    const finish = extractFinishReason(json);
    if (raw) {
      return {
        text,
        provider: PROVIDER,
        usage,
        finishReason: finish.finishReason,
        finishReasonAvailable: finish.finishReasonAvailable,
      };
    }

    const parsed = parseModelReply(text, { provider: PROVIDER, maxReplyChars });

    // 只有上游真的返回 usage 时才带上，否则 normalizeUsage 会标记 unavailable。
    const normalized = {
      reply: parsed.reply,
      pet_state: parsed.pet_state,
      provider: PROVIDER,
      usage,
    };
    // 注意：聊天协议（chat）的返回契约保持不变，finish_reason 只在 raw/complete 出口携带，
    // 避免 /chat 响应结构变化影响前端与既有测试。
    if (parsed.emotion !== undefined) normalized.emotion = parsed.emotion;
    if (parsed.action !== undefined) normalized.action = parsed.action;
    return normalized;
  }

  return {
    name: PROVIDER,
    chat,
    /** 阶段十：返回模型原始文本（仍要求已配置、仍走同一队列与超时）。 */
    complete: async ({ messages, signal, maxTokens, timeoutMs } = {}) =>
      chat({ messages, signal, maxTokens, timeoutMs, raw: true }),
    /** 暴露队列实例只用于观察状态/测试，业务代码不应绕过它直接调用 API。 */
    queue,
    isConfigured: () => currentApiKey() !== "",
  };
}

/** 默认实例延迟创建，保证 dotenv 先加载。 */
let defaultProvider = null;

function getDefaultProvider() {
  if (!defaultProvider) {
    defaultProvider = createGlmProvider();
  }
  return defaultProvider;
}

/** 统一出口：上层直接调用 chat({ messages, scene })。 */
export function chat(params) {
  return getDefaultProvider().chat(params);
}

/** 阶段十：原始文本出口，供长文总结流水线使用。 */
export function complete(params) {
  return getDefaultProvider().complete(params);
}
