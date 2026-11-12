/**
 * 三级降级系统（本项目核心业务模块）。
 *
 * 第一级：主模型（router 决定；知乎先做额度判断）
 * 第二级：备用模型（知乎 ↔ Spark 互换；备用为知乎时同样做额度判断）
 * 第三级：本地预设（presets.json，纯本地、不联网、不需要密钥）
 *
 * 关键约束：
 * 1. 所有依赖可注入，测试用 Mock Provider，禁止修改生产模块的全局状态。
 * 2. 单个模型失败绝不让整个请求崩溃；两个都失败也要尽量返回预设。
 * 3. 不把真实错误伪装成模型成功：降级结果里的 provider / fallback_level 如实标注。
 * 4. 错误原因只写内部日志（code + provider + 阶段），不返回给客户端。
 */

import { readFileSync } from "node:fs";

import { LIMITS, PET_STATES } from "./config.js";
import { buildPromptMessages } from "./prompts.js";
import { mergeSystemIntoUser, normalizeMessages, normalizeScene } from "./context.js";
import { getPrimaryProvider } from "./router.js";
import { AppError, ERROR_CODES, isAppError } from "./providers/errors.js";
import { createQuotaMonitor } from "./quota-monitor.js";
import * as zhihuProvider from "./providers/zhihu.js";
import * as sparkProvider from "./providers/spark.js";

/** 预设文件位置（相对本文件，不受启动目录影响）。 */
const PRESETS_URL = new URL("./presets.json", import.meta.url);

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
  if (!PET_STATES.includes(value.pet_state)) {
    throw new AppError("Provider 返回的 pet_state 不合法", ERROR_CODES.INVALID_RESPONSE, {
      provider: providerName,
    });
  }
}

/**
 * 创建 generateReply（依赖注入版本）。
 *
 * @param {{
 *   providers: { zhihu: { chat: Function }, spark: { chat: Function } },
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

  if (!providers || typeof providers.zhihu?.chat !== "function" || typeof providers.spark?.chat !== "function") {
    throw new AppError(
      "createGenerateReply 需要注入 providers.zhihu.chat 与 providers.spark.chat",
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

  return async function generateReply({ scene, messages } = {}) {
    // 1) 入参不合法直接抛 INVALID_REQUEST，不进入模型降级（这不是模型故障）。
    const normalizedScene = normalizeScene(scene);
    const normalizedMessages = normalizeMessages(messages);
    const promptMessages = buildPromptMessages({
      scene: normalizedScene,
      messages: normalizedMessages,
    });

    const primaryName = getPrimaryProvider(normalizedScene);
    const secondaryName = primaryName === "zhihu" ? "spark" : "zhihu";

    /** 调用一个模型；失败时返回结构化结果，而不是让异常冒出去。 */
    async function attempt(providerName, level) {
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

        // Spark Lite 对 system 角色的支持未核实，按已批准的方案在业务层合并。
        const providerMessages =
          providerName === "spark" ? mergeSystemIntoUser(promptMessages) : promptMessages;

        const value = await providers[providerName].chat({
          scene: normalizedScene,
          messages: providerMessages,
        });
        assertProviderResult(value, providerName);

        return { ok: true, provider: providerName, level, value };
      } catch (error) {
        const appError = isAppError(error)
          ? error
          : new AppError("模型调用出现未分类异常", ERROR_CODES.INTERNAL_ERROR, {
              provider: providerName,
              cause: error,
            });
        logger?.warn?.("模型调用失败", {
          level,
          provider: providerName,
          code: appError.code,
          status: appError.status,
        });
        return { ok: false, provider: providerName, level, error: appError };
      }
    }

    const primary = await attempt(primaryName, 1);
    if (primary.ok) {
      return {
        reply: primary.value.reply.trim(),
        pet_state: primary.value.pet_state,
        provider: primaryName,
        fallback_level: 1,
      };
    }

    const secondary = await attempt(secondaryName, 2);
    if (secondary.ok) {
      return {
        reply: secondary.value.reply.trim(),
        pet_state: secondary.value.pet_state,
        provider: secondaryName,
        fallback_level: 2,
      };
    }

    // 第三级：两个模型都失败，用本地预设，保证桌宠还能说话。
    logger?.warn?.("两个模型均失败，使用本地预设", {
      scene: normalizedScene,
      failures: [
        { provider: primary.provider, code: primary.error.code },
        { provider: secondary.provider, code: secondary.error.code },
      ],
    });

    return {
      reply: pickPreset(normalizedScene),
      pet_state: "idle",
      provider: "preset",
      fallback_level: 3,
    };
  };
}

/** 生产环境默认依赖（延迟创建，保证 dotenv 先加载）。 */
let defaultGenerateReply = null;

function createDefaultGenerateReply() {
  return createGenerateReply({
    providers: { zhihu: zhihuProvider, spark: sparkProvider },
    quotaMonitor: createQuotaMonitor({ getQuota: zhihuProvider.getQuota }),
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
