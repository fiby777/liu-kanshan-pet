/**
 * 统一错误系统。
 *
 * 所有模块失败时都必须抛出 AppError，并且只能使用下面 9 个 code。
 * 这样上层（fallback / server / 真实 API 测试）就能用统一方式判断错误类型。
 *
 * 安全要求：
 * 1. 返回给浏览器的错误消息只能是固定的安全文案，不能包含 API Key、请求头、堆栈。
 * 2. 原始错误保留在 error.cause 里，只用于内部日志排查。
 */

/** 唯一允许的错误码。 */
export const ERROR_CODES = Object.freeze({
  /** 额度不足 / 被限流（HTTP 429、讯飞日额度用尽等）。 */
  QUOTA_EXCEEDED: "QUOTA_EXCEEDED",
  /** 请求已经开始执行，但超过请求超时时间。 */
  TIMEOUT: "TIMEOUT",
  /** 请求在队列里等待过久，尚未开始执行就被取消。 */
  QUEUE_TIMEOUT: "QUEUE_TIMEOUT",
  /** DNS、连接失败、连接被重置等网络层错误。 */
  NETWORK_ERROR: "NETWORK_ERROR",
  /** HTTP 层正常，但响应结构或模型输出不符合协议。 */
  INVALID_RESPONSE: "INVALID_RESPONSE",
  /** 缺少 API Key / access secret。 */
  PROVIDER_NOT_CONFIGURED: "PROVIDER_NOT_CONFIGURED",
  /** 服务端返回了非 2xx 状态，且不属于额度类错误。 */
  PROVIDER_HTTP_ERROR: "PROVIDER_HTTP_ERROR",
  /** 调用方传入的参数不合法（6C 的请求校验会用到）。 */
  INVALID_REQUEST: "INVALID_REQUEST",
  /** 未归类的内部错误。 */
  INTERNAL_ERROR: "INTERNAL_ERROR",
  /** 阶段二十二：模型 API Key 无效/未配置。 */
  INVALID_API_KEY: "INVALID_API_KEY",
  /** 阶段二十二：模型 Base URL 不合法或不被允许。 */
  INVALID_BASE_URL: "INVALID_BASE_URL",
  /** 阶段二十二：请求的模型不存在。 */
  MODEL_NOT_FOUND: "MODEL_NOT_FOUND",
  /** 阶段二十二：模型不支持请求的能力。 */
  CAPABILITY_UNSUPPORTED: "CAPABILITY_UNSUPPORTED",
  /** 阶段二十二：没有可用模型。 */
  MODEL_UNAVAILABLE: "MODEL_UNAVAILABLE",
  /** 阶段二十二：请求频率超限，可稍后重试。 */
  RATE_LIMITED: "RATE_LIMITED",
  /** 阶段二十二：请求被调用方取消。 */
  CANCELLED: "CANCELLED",
  /** 阶段三十：请求模式与入口不匹配。 */
  MODE_MISMATCH: "MODE_MISMATCH",
  /** 阶段四十 P1.7：Provider 层的其他异常（不属于上面更具体的类别）。 */
  PROVIDER_ERROR: "PROVIDER_ERROR",
  /** 阶段四十 P1.8：收到 429/限流类响应，但上游没有足够信息区分频率限制与额度不足。 */
  UNKNOWN_RATE_OR_QUOTA: "UNKNOWN_RATE_OR_QUOTA",
});

/** 可以返回给客户端的固定安全文案（绝不含敏感信息）。 */
export const PUBLIC_MESSAGES = Object.freeze({
  QUOTA_EXCEEDED: "模型额度不足，请稍后再试",
  TIMEOUT: "模型响应超时",
  QUEUE_TIMEOUT: "模型请求排队超时",
  NETWORK_ERROR: "模型服务网络连接失败",
  INVALID_RESPONSE: "模型返回内容不合法",
  PROVIDER_NOT_CONFIGURED: "模型服务尚未配置",
  PROVIDER_HTTP_ERROR: "模型服务返回错误",
  INVALID_REQUEST: "请求参数不合法",
  INTERNAL_ERROR: "服务内部错误",
  PROVIDER_ERROR: "模型调用失败",
  UNKNOWN_RATE_OR_QUOTA: "模型服务暂时不可用，请稍后再试",
  INVALID_API_KEY: "模型 API Key 无效或未配置",
  INVALID_BASE_URL: "模型 API 地址不合法",
  MODEL_NOT_FOUND: "请求的模型不存在",
  CAPABILITY_UNSUPPORTED: "模型不支持当前能力",
  MODEL_UNAVAILABLE: "当前没有可用的模型",
  RATE_LIMITED: "模型请求频率超限，请稍后再试",
  CANCELLED: "模型请求已取消",
  MODE_MISMATCH: "消息模式与处理入口不匹配",
});

/** 看起来像密钥的字段名，写日志前必须剔除。 */
const SECRET_KEY_PATTERN = /key|secret|token|authorization|cookie|password/i;

/**
 * 把 details 里像密钥的字段剔除，避免它被日志打印出来。
 * 只保留一层，不做深拷贝以外的处理。
 */
function sanitizeDetails(details) {
  if (!details || typeof details !== "object" || Array.isArray(details)) return null;
  const safe = {};
  for (const [key, value] of Object.entries(details)) {
    if (SECRET_KEY_PATTERN.test(key)) continue;
    if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
      safe[key] = value;
    }
  }
  return Object.keys(safe).length > 0 ? Object.freeze(safe) : null;
}

export class AppError extends Error {
  /**
   * @param {string} message 内部排查用消息（可以含状态码、字段名，但绝不能含密钥）
   * @param {string} code ERROR_CODES 中的某一个
   * @param {{ provider?: string, cause?: unknown, status?: number, details?: object }} [options]
   */
  constructor(message, code = ERROR_CODES.INTERNAL_ERROR, options = {}) {
    const normalizedCode = Object.prototype.hasOwnProperty.call(ERROR_CODES, code)
      ? code
      : ERROR_CODES.INTERNAL_ERROR;
    super(message, options.cause === undefined ? undefined : { cause: options.cause });

    this.name = "AppError";
    this.code = normalizedCode;
    /** 出错的服务商：zhihu / glm，未知时为 null。 */
    this.provider = typeof options.provider === "string" ? options.provider : null;
    /** 上游 HTTP 状态码（如果有）。 */
    this.status = Number.isInteger(options.status) ? options.status : null;
    /** 安全的附加信息，例如上游错误码、重试建议。 */
    this.details = sanitizeDetails(options.details);
  }

  /** 可以安全返回给客户端的文案。 */
  get publicMessage() {
    return PUBLIC_MESSAGES[this.code];
  }

  /** 可安全返回给客户端的对象。 */
  toPublicJSON() {
    return { code: this.code, message: this.publicMessage };
  }

  /** 内部日志用对象：保留 code、provider、status、原因消息，但剔除敏感字段。 */
  toLogObject() {
    return {
      code: this.code,
      message: this.message,
      provider: this.provider,
      status: this.status,
      details: this.details,
      cause: this.cause instanceof Error ? this.cause.message : undefined,
    };
  }
}

/** 额度类错误的关键字（中英文都覆盖），用于把服务商错误体归类成 QUOTA_EXCEEDED。 */
const QUOTA_HINT_PATTERN = /quota|额度|余额|用尽|耗尽|超限|insufficient|exceeded/i;

/** 判断若干段错误文本里是否提到额度不足。 */
export function looksLikeQuotaMessage(...values) {
  return values.some(
    (value) => typeof value === "string" && QUOTA_HINT_PATTERN.test(value),
  );
}

/** 判断一个值是不是 AppError。 */
export function isAppError(value) {
  return value instanceof AppError;
}

/**
 * 把任意异常收敛成 AppError。
 * 已经统一过的异常原样返回；否则包成 INTERNAL_ERROR，并保留 cause。
 */
export function toAppError(error, options = {}) {
  if (isAppError(error)) return error;
  const message =
    options.message || (error instanceof Error ? error.message : String(error));
  return new AppError(message, options.code || ERROR_CODES.INTERNAL_ERROR, {
    provider: options.provider,
    cause: error,
    status: options.status,
  });
}
