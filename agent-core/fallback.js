/**
 * 三级降级系统（本项目核心业务模块）。
 *
 * 第一级：主模型（router 决定；当前全部场景为 GLM）
 * 第二级：备用模型（GLM ↔ 知乎互换；备用为知乎时同样做额度判断）
 * 第三级：本地预设（presets.json，纯本地、不联网、不需要密钥）
 *
 * 关键约束：
 * 1. 所有依赖可注入，测试用 Mock Provider，禁止修改生产模块的全局状态。
 * 2. 单个模型失败绝不让整个请求崩溃；两个都失败也要尽量返回预设。
 * 3. 不把真实错误伪装成模型成功：降级结果里的 provider / fallback_level 如实标注。
 * 4. 错误原因只写内部日志（code + provider + 阶段），不返回给客户端。
 */

import { readFileSync } from "node:fs";

import { CHAT, LIMITS, REPLY_MAX_TOKENS } from "./config.js";
import { buildPromptMessages } from "./prompts.js";
import { normalizeMessages, normalizeScene } from "./context.js";
import { getPrimaryProvider } from "./router.js";
import { createResponse } from "./response.js";
import { recognizeIntent } from "./intent-engine.js";
import { AppError, ERROR_CODES, isAppError } from "./providers/errors.js";
import { createQuotaMonitor } from "./quota-monitor.js";
import { createCooldownRegistry, sharedCooldownRegistry } from "./provider-cooldown.js";
import * as zhihuProvider from "./providers/zhihu.js";
import * as glmProvider from "./providers/glm.js";

/** 预设文件位置（相对本文件，不受启动目录影响）。 */
const PRESETS_URL = new URL("./presets.json", import.meta.url);

/**
 * 阶段二十四：/chat 的入参上限仍是 20 条，但 ContextManager 组装后的
 * 动态上下文可能超过 20 条（摘要 + 近期完整对话）。三级降级接收的是
 * 已经过服务端预算裁剪的内部消息，不应再被入参条数上限误伤。
 */
const INTERNAL_FALLBACK_MAX_MESSAGES = 64;

/** 极端情况下的最后兜底（presets.json 缺少 generic 时才会用到）。 */
const LAST_RESORT_REPLY = "嗯，我在。";

/** 读取并校验本地预设，避免把坏数据当作正常文案返回。 */
function loadPresets() {
  let raw;
  try {
    raw = readFileSync(PRESETS_URL, "utf8");
  } catch (cause) {
    throw new AppError("无法读取 presets.json", ERROR_CODES.INTERNAL_ERROR, { cause });
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch (cause) {
    throw new AppError("presets.json 不是合法 JSON", ERROR_CODES.INTERNAL_ERROR, { cause });
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new AppError("presets.json 必须是对象", ERROR_CODES.INTERNAL_ERROR);
  }

  const groups = {};
  for (const [scene, list] of Object.entries(data)) {
    if (!Array.isArray(list)) continue;
    const cleaned = list
      .filter((item) => typeof item === "string" && item.trim() !== "")
      .map((item) => item.trim());
    if (cleaned.length > 0) groups[scene] = cleaned;
  }

  if (Object.keys(groups).length === 0) {
    throw new AppError("presets.json 里没有任何可用文案", ERROR_CODES.INTERNAL_ERROR);
  }
  return groups;
}

const PRESETS = loadPresets();

/** 校验 Provider 返回值，防止注入的 Mock 或未来改动绕过协议。 */
function assertProviderResult(value, providerName) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError("Provider 返回值不是对象", ERROR_CODES.INVALID_RESPONSE, {
      provider: providerName,
    });
  }
  if (typeof value.reply !== "string" || value.reply.trim() === "") {
    throw new AppError("Provider 返回的 reply 不合法", ERROR_CODES.INVALID_RESPONSE, {
      provider: providerName,
    });
  }
  if (Array.from(value.reply.trim()).length > LIMITS.maxReplyChars) {
    throw new AppError("Provider 返回的 reply 超长", ERROR_CODES.INVALID_RESPONSE, {
      provider: providerName,
    });
  }
  // pet_state 不合法不再判定整条失败：统一响应层（createResponse）会把它
  // 回退成安全默认值 idle，这样一条有用的回复不会因为一个姿态词被丢掉。
}

/**
 * 创建 generateReply（依赖注入版本）。
 *
 * @param {{
 *   providers: { zhihu: { chat: Function }, glm: { chat: Function } },
 *   quotaMonitor: { shouldUseZhihu: () => Promise<boolean> },
 *   presets?: Record<string, string[]>,
 *   logger?: { warn?: Function } | null,
 *   random?: () => number,
 * }} deps
 */
export function createGenerateReply(deps = {}) {
  const { providers, quotaMonitor } = deps;
  const presets = deps.presets ?? PRESETS;
  const logger = deps.logger ?? null;
  const random = deps.random ?? Math.random;

  if (!providers || typeof providers.zhihu?.chat !== "function" || typeof providers.glm?.chat !== "function") {
    throw new AppError(
      "createGenerateReply 需要注入 providers.zhihu.chat 与 providers.glm.chat",
      ERROR_CODES.INTERNAL_ERROR,
    );
  }
  if (typeof quotaMonitor?.shouldUseZhihu !== "function") {
    throw new AppError(
      "createGenerateReply 需要注入 quotaMonitor.shouldUseZhihu",
      ERROR_CODES.INTERNAL_ERROR,
    );
  }

  /** 从对应场景分组里随机取一条；没有该分组时退回 generic。 */
  function pickPreset(scene) {
    const group = Array.isArray(presets[scene]) && presets[scene].length > 0
      ? presets[scene]
      : presets.generic;
    if (!Array.isArray(group) || group.length === 0) return LAST_RESORT_REPLY;
    const index = Math.min(group.length - 1, Math.max(0, Math.floor(random() * group.length)));
    return group[index];
  }

  /**
   * Provider 冷却（P1.9 起按错误类别与可信 Retry-After 动态计算）：
   * - 额度不足：额度类冷却（默认 60s）
   * - 限流：优先 Retry-After，否则限流默认冷却（默认 15s）
   * - 429 但无法区分：保守冷却（默认 10s）
   * - 取消：不冷却
   * 并发/连续错误时保留更晚的到期时间，短冷却不覆盖长冷却。
   * @type {Map<string, {untilMs:number, durationMs:number, source:string, reason:string}>}
   */
  const now = deps.now ?? Date.now;
  const cooldownDefaults = {
    quotaCooldownMs: deps.quotaCooldownMs ?? CHAT.quotaCooldownMs,
    rateLimitCooldownMs: deps.rateLimitCooldownMs ?? CHAT.rateLimitCooldownMs,
    unknownRateCooldownMs: deps.unknownRateCooldownMs ?? CHAT.unknownRateCooldownMs,
    maxCooldownMs: deps.maxCooldownMs ?? CHAT.maxCooldownMs,
  };
  // P1.10：冷却状态改为可查询注册表；测试默认实例级隔离，生产注入共享注册表。
  const cooldownRegistry = deps.cooldownRegistry
    ?? createCooldownRegistry({ now, defaults: cooldownDefaults });
  const maxAttempts = deps.maxProviderAttempts ?? CHAT.maxProviderAttempts;

  function coolingEntry(providerName) {
    return cooldownRegistry.get(providerName);
  }

  /** 冷却中的 Provider 返回与真实原因一致的错误码，而不是一律说“额度不足”。 */
  function cooldownError(providerName, entry) {
    const code = entry.reason === ERROR_CODES.RATE_LIMITED
      ? ERROR_CODES.RATE_LIMITED
      : (entry.reason === ERROR_CODES.UNKNOWN_RATE_OR_QUOTA
        ? ERROR_CODES.UNKNOWN_RATE_OR_QUOTA
        : ERROR_CODES.QUOTA_EXCEEDED);
    return new AppError("该模型正在冷却，暂不重试", code, {
      provider: providerName,
      details: {
        cooldownReason: entry.reason,
        cooldownSource: entry.source,
        cooldownRemainingMs: Math.max(0, entry.untilMs - now()),
      },
    });
  }

  /**
   * 某些错误与具体 Provider 无关、换个模型也一定失败（例如请求参数本身不合法），
   * 这时不再尝试备用模型，直接进入第三级本地预设，省掉一次无意义的调用。
   */
  function isNonRetryable(error) {
    return error?.code === ERROR_CODES.INVALID_REQUEST;
  }

  return async function generateReply({ scene, messages, signal, requestId, context = null, memories = [], personalization = null } = {}) {
    // 1) 入参不合法直接抛 INVALID_REQUEST，不进入模型降级（这不是模型故障）。
    const normalizedScene = normalizeScene(scene);
    const normalizedMessages = normalizeMessages(messages, {
      maxMessages: INTERNAL_FALLBACK_MAX_MESSAGES,
      maxMessageChars: LIMITS.maxMessageChars,
      maxTotalChars: LIMITS.maxTotalChars,
    });

    // 意图只在本地用规则判断，不额外调用模型；结果同时用于 Prompt 与响应元数据。
    const lastUser = [...normalizedMessages]
      .reverse()
      .find((message) => message.role === "user");
    const intentResult = recognizeIntent(lastUser?.content ?? "");
    const promptMessages = buildPromptMessages({
      scene: normalizedScene,
      mode: "chat",
      messages: normalizedMessages,
      intent: intentResult,
      context,
      memories,
      personalization,
    });

    const primaryName = getPrimaryProvider(normalizedScene);
    const secondaryName = primaryName === "zhihu" ? "glm" : "zhihu";
    const maxTokens = REPLY_MAX_TOKENS[normalizedScene] ?? REPLY_MAX_TOKENS.default;
    const intent = intentResult.legacy_intent || "unknown";

    /** 调用一个模型；失败时返回结构化结果，而不是让异常冒出去。 */
    async function attempt(providerName, level) {
      if (signal?.aborted) {
        // P1.11：用户取消/连接中断统一记 CANCELLED，不再伪装成 TIMEOUT。
        return {
          ok: false,
          provider: providerName,
          level,
          error: new AppError("请求已取消", ERROR_CODES.CANCELLED, {
            provider: providerName,
          }),
        };
      }

      const token = cooldownRegistry.beginCall(providerName);
      if (!token.ok) {
        if (token.reason === "cooling") {
          return { ok: false, provider: providerName, level, error: cooldownError(providerName, token.entry) };
        }
        return {
          ok: false,
          provider: providerName,
          level,
          error: new AppError("该模型正在恢复探测，暂不并发调用", ERROR_CODES.RATE_LIMITED, {
            provider: providerName,
            details: { cooldownReason: ERROR_CODES.RATE_LIMITED, recovering: true },
          }),
        };
      }

      try {
        // 只要这次要调用知乎，就必须先过额度检查（主模型、备用模型都一样）。
        if (providerName === "zhihu") {
          const allowed = await quotaMonitor.shouldUseZhihu();
          if (!allowed) {
            throw new AppError("知乎剩余额度不足，跳过", ERROR_CODES.QUOTA_EXCEEDED, {
              provider: "zhihu",
            });
          }
        }

        // GLM 原生支持 system 角色，不需要像 Spark Lite 那样在业务层合并。
        const value = await providers[providerName].chat({
          scene: normalizedScene,
          messages: promptMessages,
          signal,
          maxTokens,
        });
        assertProviderResult(value, providerName);
        // P1.10/P1.11：成功即结束半开并清理本次调用开始前的冷却（endCall 统一负责）。
        cooldownRegistry.endCall(token, { success: true });

        return { ok: true, provider: providerName, level, value };
      } catch (error) {
        const appError = isAppError(error)
          ? error
          : new AppError("模型调用出现未分类异常", ERROR_CODES.INTERNAL_ERROR, {
              provider: providerName,
              cause: error,
            });
        cooldownRegistry.endCall(token, { success: false });
        const recorded = cooldownRegistry.record(appError, providerName);
        let cooldownMeta = null;
        if (recorded.entry) {
          cooldownMeta = {
            durationMs: recorded.entry.durationMs,
            source: recorded.entry.source,
            reason: recorded.entry.reason,
            /** 若已有更长冷却仍在生效，这里会与本次决策不同，便于排查。 */
            mergedFromShorter: Boolean(recorded.mergedFromShorter),
          };
        }
        logger?.warn?.("模型调用失败", {
          level,
          provider: providerName,
          code: appError.code,
          status: appError.status,
          /** 不可重试的错误单独标注，方便排查「为什么直接用了预设」。 */
          nonRetryable: isNonRetryable(appError),
          cooldown: cooldownMeta,
        });
        return { ok: false, provider: providerName, level, error: appError };
      }
    }

    const attempts = [];
    const primary = await attempt(primaryName, 1);
    attempts.push(primary);
    if (primary.ok) {
      return createResponse({
        reply: primary.value.reply,
        pet_state: primary.value.pet_state,
        emotion: primary.value.emotion,
        action: primary.value.action,
        intent,
        provider: primaryName,
        fallback_level: 1,
        request_id: requestId ?? null,
        usage: primary.value.usage ?? null,
      });
    }

    // 第二级：主模型失败后尝试备用模型。
    // 与具体 Provider 无关的错误（例如请求参数本身不合法）换模型也救不回来，
    // 直接进入第三级本地预设，省掉一次注定失败的调用。
    // 已取消时不再尝试备用模型（避免取消后仍发起模型请求）。
    const cancelled = signal?.aborted || primary.error?.code === ERROR_CODES.CANCELLED;
    if (!cancelled && attempts.length < maxAttempts && !isNonRetryable(primary.error)) {
      const secondary = await attempt(secondaryName, 2);
      attempts.push(secondary);
      if (secondary.ok) {
        return createResponse({
          reply: secondary.value.reply,
          pet_state: secondary.value.pet_state,
          emotion: secondary.value.emotion,
          action: secondary.value.action,
          intent,
          provider: secondaryName,
          fallback_level: 2,
          request_id: requestId ?? null,
          usage: secondary.value.usage ?? null,
        });
      }
    }

    // 第三级：两个模型都失败，用本地预设，保证桌宠还能说话。
    logger?.warn?.("两个模型均失败，使用本地预设", {
      scene: normalizedScene,
      failures: attempts.map((item) => ({
        provider: item.provider,
        code: item.error.code,
      })),
    });

    return createResponse({
      reply: pickPreset(normalizedScene),
      pet_state: "idle",
      intent,
      provider: "preset",
      fallback_level: 3,
      request_id: requestId ?? null,
      usage: null,
    });
  };
}

/** 生产环境默认依赖（延迟创建，保证 dotenv 先加载）。 */
let defaultGenerateReply = null;

function createDefaultGenerateReply() {
  return createGenerateReply({
    providers: { zhihu: zhihuProvider, glm: glmProvider },
    quotaMonitor: createQuotaMonitor({ getQuota: zhihuProvider.getQuota }),
    // 生产环境与 ModelManager 共享同一份冷却事实（P1.10）。
    cooldownRegistry: sharedCooldownRegistry,
    logger: {
      warn: (message, meta) => {
        // 6C 会换成正式日志器；这里先保证不静默吞错、也不打印敏感信息。
        console.warn("[agent-core]", message, meta ?? "");
      },
    },
  });
}

/** 生产环境统一入口。 */
export function generateReply(params) {
  if (!defaultGenerateReply) defaultGenerateReply = createDefaultGenerateReply();
  return defaultGenerateReply(params);
}
