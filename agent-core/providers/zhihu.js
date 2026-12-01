/**
 * 知乎直答 Provider。
 *
 * 官方文档已核实（2026-11）：
 * - POST https://developer.zhihu.com/v1/chat/completions
 * - 请求头：Authorization: Bearer <access_secret>
 *            X-Request-Timestamp: <秒级时间戳，必填，与服务端相差不超过 10 分钟>
 *            Content-Type: application/json
 * - 请求体：model / messages / stream（stream 默认 false）
 * - 响应：OpenAI 兼容的 choices[0].message.content
 * - 额度：GET https://developer.zhihu.com/api/v1/quota?APIIDs=zhida_openai
 *
 * 注意：
 * 1. 本文件只负责"调 API + 解析"，不决定业务场景、不写业务提示词。
 * 2. 时间戳每次请求都重新生成，绝不缓存。
 * 3. API Key 只从环境变量读取，不会出现在任何返回值和日志里。
 */

import { AppError, ERROR_CODES, looksLikeQuotaMessage } from "./errors.js";
import { extractAssistantText, parseModelReply } from "./parse.js";
import { normalizeUsage } from "../response.js";
import { LIMITS, ZHIHU } from "../config.js";

const PROVIDER = "zhihu";

/**
 * 阶段四十六：知乎直答作为“可选辅助服务”的运行时配置。
 *
 * 背景：知乎直答此前只认 .env 的 ZHIHU_ACCESS_SECRET，模型中心无法配置/停用。
 * 这里提供进程内可变值：
 * - runtimeSecret 由模型中心保存（DPAPI 凭证）后注入，优先于环境变量；
 * - runtimeEnabled=false 时 Provider 直接判定未配置，聊天链会跳过它并如实降级；
 * - 环境变量始终保留为兜底，兼容既有的 .env 配置。
 */
let runtimeSecret = "";
let runtimeEnabled = true;

export function setRuntimeZhihuSecret(value) {
  runtimeSecret = String(value ?? "").trim();
  return runtimeSecret.length > 0;
}

export function hasRuntimeZhihuSecret() {
  return runtimeSecret.length > 0;
}

export function clearRuntimeZhihuSecret() {
  runtimeSecret = "";
}

export function setRuntimeZhihuEnabled(value) {
  runtimeEnabled = Boolean(value);
  return runtimeEnabled;
}

export function isRuntimeZhihuEnabled() {
  return runtimeEnabled;
}


/** 尽力把响应当成 JSON 解析；失败返回 null，由调用方按错误类型处理。 */
function tryParseJson(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * 创建一个知乎 Provider 实例。
 * 所有外部依赖都可注入，便于自动化测试（不请求真实 API）。
 */
export function createZhihuProvider(options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    accessSecret = process.env.ZHIHU_ACCESS_SECRET,
    baseUrl = ZHIHU.baseUrl,
    model = ZHIHU.model,
    timeoutMs = ZHIHU.timeoutMs,
    quotaTimeoutMs = ZHIHU.quotaTimeoutMs,
    maxReplyChars = LIMITS.maxReplyChars,
    now = Date.now,
  } = options;

  if (typeof fetchImpl !== "function") {
    throw new AppError("当前运行环境没有可用的 fetch", ERROR_CODES.INTERNAL_ERROR, {
      provider: PROVIDER,
    });
  }

  /** 当前生效密钥：模型中心保存的运行时密钥优先，其次环境变量。 */
  function effectiveSecret() {
    return runtimeSecret || String(accessSecret || "").trim();
  }

  function assertConfigured() {
    if (!runtimeEnabled) {
      throw new AppError(
        "知乎直答已在模型中心停用",
        ERROR_CODES.PROVIDER_NOT_CONFIGURED,
        { provider: PROVIDER, disabled: true },
      );
    }
    if (!effectiveSecret()) {
      throw new AppError(
        "知乎直答未配置：缺少辅助服务密钥",
        ERROR_CODES.PROVIDER_NOT_CONFIGURED,
        { provider: PROVIDER },
      );
    }
  }

  /** 每次调用都生成新的请求头（时间戳不缓存、用秒而不是毫秒）。 */
  function buildHeaders() {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${effectiveSecret()}`,
      "X-Request-Timestamp": Math.floor(now() / 1000).toString(),
    };
  }

  /**
   * 发一个请求并读回文本。
   * 超时和网络错误在这里区分开：超时 → TIMEOUT，其余 → NETWORK_ERROR。
   *
   * signal 是阶段八新增的「本次聊天总时限」信号：上层 deadline 触发时，
   * 这个请求会被立刻中止，避免前端已经放弃、后端还在白等额度。
   */
  async function request({ url, method, body, timeoutMs: requestTimeoutMs, signal }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
    const externalAborted = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        throw new AppError("知乎请求已被上层取消", ERROR_CODES.TIMEOUT, {
          provider: PROVIDER,
        });
      }
      signal.addEventListener("abort", externalAborted, { once: true });
    }
    try {
      const response = await fetchImpl(url, {
        method,
        headers: buildHeaders(),
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      const raw = await response.text();
      return { response, raw };
    } catch (cause) {
      if (controller.signal.aborted) {
        const byDeadline = Boolean(signal?.aborted);
        throw new AppError(
          byDeadline
            ? "知乎请求超过本次聊天总时限"
            : `知乎请求超过 ${requestTimeoutMs}ms`,
          ERROR_CODES.TIMEOUT,
          { provider: PROVIDER, cause },
        );
      }
      throw new AppError("知乎网络请求失败", ERROR_CODES.NETWORK_ERROR, {
        provider: PROVIDER,
        cause,
      });
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", externalAborted);
    }
  }

  /** 统一处理 HTTP 状态与错误体，成功时返回解析好的 JSON。 */
  function ensureSuccess({ response, raw }) {
    const json = tryParseJson(raw);
    const upstreamCode = json?.error?.code;
    const upstreamMessage = json?.error?.message;

    if (!response.ok) {
      if (
        response.status === 429 ||
        looksLikeQuotaMessage(upstreamCode, upstreamMessage)
      ) {
        throw new AppError("知乎返回额度不足或请求过于频繁", ERROR_CODES.QUOTA_EXCEEDED, {
          provider: PROVIDER,
          status: response.status,
          details: { upstreamCode: upstreamCode ?? null },
        });
      }
      throw new AppError(`知乎返回 HTTP ${response.status}`, ERROR_CODES.PROVIDER_HTTP_ERROR, {
        provider: PROVIDER,
        status: response.status,
        details: { upstreamCode: upstreamCode ?? null },
      });
    }

    if (json === null) {
      throw new AppError("知乎响应不是合法 JSON", ERROR_CODES.INVALID_RESPONSE, {
        provider: PROVIDER,
        status: response.status,
      });
    }

    // 少数网关会返回 HTTP 200 + 错误体，这里同样要识别。
    if (json.error) {
      if (looksLikeQuotaMessage(upstreamCode, upstreamMessage)) {
        throw new AppError("知乎返回额度不足", ERROR_CODES.QUOTA_EXCEEDED, {
          provider: PROVIDER,
          status: response.status,
          details: { upstreamCode: upstreamCode ?? null },
        });
      }
      throw new AppError(
        `知乎返回错误：${upstreamMessage || "未知错误"}`,
        ERROR_CODES.PROVIDER_HTTP_ERROR,
        {
          provider: PROVIDER,
          status: response.status,
          details: { upstreamCode: upstreamCode ?? null },
        },
      );
    }

    return json;
  }

  /**
   * 调用直答。
   *
   * @param {{
   *   messages: Array<{role: string, content: string}>,
   *   scene?: string,
   *   signal?: AbortSignal,
   * }} params
   *   scene 只是透传信息，Provider 不根据它做任何业务决策。
   * @returns {Promise<{ reply: string, pet_state: string, provider: "zhihu", usage: object }>}
   */
  async function chat({ messages, scene, signal, rawText = false, timeoutMs: timeoutOverride } = {}) {
    void scene; // 显式声明：Provider 不参与场景路由。
    assertConfigured();

    if (!Array.isArray(messages) || messages.length === 0) {
      throw new AppError("知乎 Provider 需要非空的 messages", ERROR_CODES.INVALID_REQUEST, {
        provider: PROVIDER,
      });
    }

    const { response, raw } = await request({
      url: `${baseUrl}${ZHIHU.chatPath}`,
      method: "POST",
      // 官方文档明确只支持 model / messages / stream 三个字段。
      // 因此这里不能加 max_tokens（会被判为非法参数），输出长度靠提示词约束。
      body: { model, messages, stream: false },
      timeoutMs: Number(timeoutOverride) > 0 ? Number(timeoutOverride) : timeoutMs,
      signal,
    });

    const json = ensureSuccess({ response, raw });
    const text = extractAssistantText(json, { provider: PROVIDER });
    const usage = normalizeUsage(json?.usage);

    if (rawText) {
      return { text, provider: PROVIDER, usage };
    }

    const parsed = parseModelReply(text, { provider: PROVIDER, maxReplyChars });

    const normalized = {
      reply: parsed.reply,
      pet_state: parsed.pet_state,
      provider: PROVIDER,
      usage,
    };
    if (parsed.emotion !== undefined) normalized.emotion = parsed.emotion;
    if (parsed.action !== undefined) normalized.action = parsed.action;
    return normalized;
  }

  /**
   * 查询知乎直答的剩余额度（单位：次数）。
   *
   * 返回结构是内部统一后的形状，不是官方原始结构：
   * { provider, apiId, name, remaining, total, used }
   *
   * 任何一项无法确认都抛错，绝不猜测、绝不伪造额度。
   */
  async function getQuota() {
    assertConfigured();

    const url = `${baseUrl}${ZHIHU.quotaPath}?APIIDs=${encodeURIComponent(ZHIHU.quotaApiId)}`;
    const { response, raw } = await request({
      url,
      method: "GET",
      timeoutMs: quotaTimeoutMs,
    });

    const json = tryParseJson(raw);
    if (json === null) {
      throw new AppError("知乎额度响应不是合法 JSON", ERROR_CODES.INVALID_RESPONSE, {
        provider: PROVIDER,
        status: response.status,
      });
    }

    if (!response.ok) {
      const message = json?.Message || json?.error?.message;
      if (response.status === 429 || looksLikeQuotaMessage(message)) {
        throw new AppError("知乎额度查询被限流", ERROR_CODES.QUOTA_EXCEEDED, {
          provider: PROVIDER,
          status: response.status,
        });
      }
      throw new AppError(`知乎额度接口返回 HTTP ${response.status}`, ERROR_CODES.PROVIDER_HTTP_ERROR, {
        provider: PROVIDER,
        status: response.status,
      });
    }

    // 官方结构：{ Code: 0, Message: "success", Data: [ { APIID, APIName, TotalQuota, TotalUsed, RemainingQuota } ] }
    if (json.Code !== 0) {
      throw new AppError(
        `知乎额度接口返回 Code=${json.Code ?? "未知"}：${json.Message || ""}`.trim(),
        ERROR_CODES.PROVIDER_HTTP_ERROR,
        {
          provider: PROVIDER,
          status: response.status,
          details: { upstreamCode: json.Code ?? null },
        },
      );
    }

    const items = Array.isArray(json.Data) ? json.Data : [];
    const item = items.find((entry) => entry?.APIID === ZHIHU.quotaApiId);
    if (!item) {
      throw new AppError(
        `知乎额度数据缺少 ${ZHIHU.quotaApiId} 项`,
        ERROR_CODES.INVALID_RESPONSE,
        { provider: PROVIDER, status: response.status },
      );
    }

    const remaining = Number(item.RemainingQuota);
    if (!Number.isFinite(remaining)) {
      throw new AppError("知乎额度字段 RemainingQuota 不是数字", ERROR_CODES.INVALID_RESPONSE, {
        provider: PROVIDER,
        status: response.status,
      });
    }

    return {
      provider: PROVIDER,
      apiId: item.APIID,
      name: typeof item.APIName === "string" ? item.APIName : null,
      remaining,
      total: Number.isFinite(Number(item.TotalQuota)) ? Number(item.TotalQuota) : null,
      used: Number.isFinite(Number(item.TotalUsed)) ? Number(item.TotalUsed) : null,
    };
  }

  return {
    name: PROVIDER,
    chat,
    /** 阶段十：原始文本出口，不经过 reply 协议。 */
    complete: async ({ messages, signal, timeoutMs } = {}) =>
      chat({ messages, signal, rawText: true, timeoutMs }),
    getQuota,
    isConfigured: () => runtimeEnabled && Boolean(effectiveSecret()),
  };
}

/** 默认实例延迟创建，保证 dotenv 先加载、环境变量后读取。 */
let defaultProvider = null;

function getDefaultProvider() {
  if (!defaultProvider) {
    defaultProvider = createZhihuProvider();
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

/** 统一出口：额度监控调用 getQuota()。 */
export function getQuota() {
  return getDefaultProvider().getQuota();
}
