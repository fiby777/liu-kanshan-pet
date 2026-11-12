/**
 * 讯飞 Spark Lite Provider。
 *
 * 官方文档已核实（2026-11）：
 * - POST https://spark-api-open.xf-yun.com/v1/chat/completions
 * - 请求头：Authorization: Bearer <APIPassword> + Content-Type: application/json
 * - 模型：lite（免费档）
 * - 响应：{ code: 0, message: "Success", sid, choices: [{ message: { role, content } }], usage }
 * - 错误码：10007 上一问未完成；11201 日流控/额度；11202 秒级流控；11203 并发流控
 *
 * QPS 与超时设计（这是本文件最容易被写错的地方）：
 * 1. 所有 Spark 请求都必须经过同一个 p-queue，并发 1、每秒最多启动 2 个。
 * 2. 有两种完全不同的超时：
 *    - QUEUE_TIMEOUT：进队列后 8 秒还没轮到执行 → 取消排队任务，绝不让它稍后偷跑。
 *    - TIMEOUT：已经开始执行，但 API 请求超过 8 秒 → 断开这次请求。
 * 3. 队列等待计时器在任务真正开始时清除，所以不会误杀正在执行的任务。
 * 4. 被取消的任务即使之后 reject，也已被 catch 掉，不会产生 unhandled rejection。
 */

import PQueue from "p-queue";
import { AppError, ERROR_CODES, looksLikeQuotaMessage } from "./errors.js";
import { extractAssistantText, parseModelReply } from "./parse.js";
import { LIMITS, SPARK } from "../config.js";

const PROVIDER = "spark";

/** 该错误码表示当天额度/调用量已用尽，属于额度类。 */
const QUOTA_CODES = new Set([11201]);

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
 * 创建一个 Spark Provider 实例。
 * 所有外部依赖都可注入：fetch、队列、超时时间，方便测试而不改全局状态。
 */
export function createSparkProvider(options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    apiKey = process.env.SPARK_API_KEY,
    baseUrl = SPARK.baseUrl,
    model = SPARK.model,
    requestTimeoutMs = SPARK.requestTimeoutMs,
    queueTimeoutMs = SPARK.queueTimeoutMs,
    queueOptions = {},
    maxReplyChars = LIMITS.maxReplyChars,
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
      concurrency: SPARK.concurrency,
      intervalCap: SPARK.intervalCap,
      interval: SPARK.intervalMs,
      strict: true,
      ...queueOptions,
    });

  function assertConfigured() {
    if (!apiKey || String(apiKey).trim() === "") {
      throw new AppError(
        "讯飞 Spark 未配置：缺少环境变量 SPARK_API_KEY",
        ERROR_CODES.PROVIDER_NOT_CONFIGURED,
        { provider: PROVIDER },
      );
    }
    // HTTP 接口只认控制台的 APIPassword；APIKey:APISecret 是 WebSocket 的凭证，
    // 拼成一对传进来只会得到 11200 AppIdNoAuthError。这里提前拦住，避免白跑一次网络请求。
    if (String(apiKey).includes(":")) {
      throw new AppError(
        "SPARK_API_KEY 格式不正确：这里需要控制台的 APIPassword，而不是 APIKey:APISecret",
        ERROR_CODES.PROVIDER_NOT_CONFIGURED,
        { provider: PROVIDER, details: { reason: "invalid_key_format" } },
      );
    }
  }

  /** 单次 API 请求（已开始执行之后的 8 秒超时在这里）。 */
  async function callApi(messages) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      const response = await fetchImpl(`${baseUrl}${SPARK.chatPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ model, messages }),
        signal: controller.signal,
      });
      const raw = await response.text();
      return { response, raw };
    } catch (cause) {
      if (controller.signal.aborted) {
        throw new AppError(`Spark 请求超过 ${requestTimeoutMs}ms`, ERROR_CODES.TIMEOUT, {
          provider: PROVIDER,
          cause,
        });
      }
      throw new AppError("Spark 网络请求失败", ERROR_CODES.NETWORK_ERROR, {
        provider: PROVIDER,
        cause,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  /** 校验 HTTP 状态与响应体 code，返回 JSON；任何异常都转成统一错误。 */
  function ensureSuccess({ response, raw }) {
    const json = tryParseJson(raw);
    const upstreamCode = Number(json?.code ?? json?.error?.code);
    const upstreamMessage = json?.message ?? json?.error?.message;

    if (!response.ok) {
      if (QUOTA_CODES.has(upstreamCode) || response.status === 429 || looksLikeQuotaMessage(upstreamMessage)) {
        throw new AppError("Spark 返回额度不足或请求被限流", ERROR_CODES.QUOTA_EXCEEDED, {
          provider: PROVIDER,
          status: response.status,
          details: { upstreamCode: Number.isFinite(upstreamCode) ? upstreamCode : null },
        });
      }
      throw new AppError(`Spark 返回 HTTP ${response.status}`, ERROR_CODES.PROVIDER_HTTP_ERROR, {
        provider: PROVIDER,
        status: response.status,
        details: {
          upstreamCode: Number.isFinite(upstreamCode) ? upstreamCode : null,
          retryable: true,
        },
      });
    }

    if (json === null) {
      throw new AppError("Spark 响应不是合法 JSON", ERROR_CODES.INVALID_RESPONSE, {
        provider: PROVIDER,
        status: response.status,
      });
    }

    // Spark 流控可能以 HTTP 200 + 非 0 code 返回，必须同时校验。
    if (Number.isFinite(upstreamCode) && upstreamCode !== 0) {
      if (QUOTA_CODES.has(upstreamCode) || looksLikeQuotaMessage(upstreamMessage)) {
        throw new AppError("Spark 返回额度不足或请求被限流", ERROR_CODES.QUOTA_EXCEEDED, {
          provider: PROVIDER,
          status: response.status,
          details: { upstreamCode },
        });
      }
      throw new AppError(
        `Spark 返回错误码 ${upstreamCode}：${upstreamMessage || ""}`.trim(),
        ERROR_CODES.PROVIDER_HTTP_ERROR,
        {
          provider: PROVIDER,
          status: response.status,
          details: { upstreamCode, retryable: true },
        },
      );
    }

    return json;
  }

  /**
   * 调用 Spark Lite。
   *
   * @param {{ messages: Array<{role: string, content: string}>, scene?: string }} params
   * @returns {Promise<{ reply: string, pet_state: string, provider: "spark" }>}
   */
  async function chat({ messages, scene } = {}) {
    void scene; // Provider 不参与场景决策。
    assertConfigured();

    if (!Array.isArray(messages) || messages.length === 0) {
      throw new AppError("Spark Provider 需要非空的 messages", ERROR_CODES.INVALID_REQUEST, {
        provider: PROVIDER,
      });
    }

    const queueController = new AbortController();
    let started = false;
    let queueTimer = null;

    // 1) 把任务放进队列。signal 让"排队超时"能真正取消这个任务。
    const queued = queue.add(
      async () => {
        if (queueController.signal.aborted) {
          // 极小概率：取消和启动同时发生，这里再兜底一次，保证被取消的任务不执行。
          throw new AppError("Spark 排队任务已取消", ERROR_CODES.QUEUE_TIMEOUT, {
            provider: PROVIDER,
          });
        }
        started = true;
        if (queueTimer) {
          clearTimeout(queueTimer);
          queueTimer = null;
        }
        return callApi(messages);
      },
      { signal: queueController.signal },
    );

    // 任务被取消后必然 reject；这里先接住，避免 unhandled rejection。
    queued.catch(() => {});

    // 2) 排队等待超时：只有"还没开始执行"时才取消。
    const queueTimeout = new Promise((_, reject) => {
      queueTimer = setTimeout(() => {
        if (started) return; // 已开始执行：交给请求超时处理，不能误取消。
        queueController.abort();
        reject(
          new AppError(`Spark 排队超过 ${queueTimeoutMs}ms`, ERROR_CODES.QUEUE_TIMEOUT, {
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
    }

    const json = ensureSuccess(result);
    const text = extractAssistantText(json, { provider: PROVIDER });
    const parsed = parseModelReply(text, { provider: PROVIDER, maxReplyChars });

    return { reply: parsed.reply, pet_state: parsed.pet_state, provider: PROVIDER };
  }

  return {
    name: PROVIDER,
    chat,
    /** 暴露队列实例只用于观察状态/测试，业务代码不应绕过它直接调用 API。 */
    queue,
    isConfigured: () => Boolean(apiKey && String(apiKey).trim() !== ""),
  };
}

/** 默认实例延迟创建，保证 dotenv 先加载。 */
let defaultProvider = null;

function getDefaultProvider() {
  if (!defaultProvider) {
    defaultProvider = createSparkProvider();
  }
  return defaultProvider;
}

/** 统一出口：上层直接调用 chat({ messages, scene })。 */
export function chat(params) {
  return getDefaultProvider().chat(params);
}
