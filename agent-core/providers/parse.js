/**
 * 统一响应解析（两层）。
 *
 * 第一层：从服务商的 HTTP JSON 响应里找到"模型生成的文本"。
 *   知乎直答和讯飞 Spark 都是 OpenAI 兼容的 choices[0].message.content，
 *   但仍然按 Provider 分开适配，避免以后接口变化时互相牵连。
 *
 * 第二层：把模型文本解析成
 *   { "reply": "...", "pet_state": "idle" }
 *   并做严格校验。校验失败一律抛 INVALID_RESPONSE，
 *   绝不把非法 pet_state 偷偷改成 idle，也绝不返回原始响应。
 */

import { AppError, ERROR_CODES } from "./errors.js";
import { LIMITS, PET_STATES } from "../config.js";

/** 提取错误码的简写。 */
const INVALID = ERROR_CODES.INVALID_RESPONSE;

/** Markdown 代码围栏：```json ... ``` 或 ``` ... ``` */
const FENCE_PATTERN = /^```[ \t]*([A-Za-z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)\r?\n?```$/;

/**
 * 去掉可能包裹 JSON 的 Markdown 代码围栏。
 * 只处理"整段文本就是一个代码块"这一种情况，不去正文里挖 JSON。
 */
export function stripCodeFence(text) {
  const trimmed = text.trim();
  const match = FENCE_PATTERN.exec(trimmed);
  return match ? match[2].trim() : trimmed;
}

/** 统计字符数（按 Unicode 码点，避免把中文/emoji 算错）。 */
function countChars(text) {
  return Array.from(text).length;
}

/**
 * 第一层：从 HTTP 响应 JSON 中提取模型文本。
 *
 * @param {unknown} payload 已 JSON.parse 的响应体
 * @param {{ provider?: string }} [options]
 * @returns {string} 模型生成的文本（非空）
 */
export function extractAssistantText(payload, options = {}) {
  const provider = typeof options.provider === "string" ? options.provider : "unknown";

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new AppError("模型响应不是 JSON 对象", INVALID, { provider });
  }

  // 知乎直答与 Spark 均为 OpenAI 兼容结构；这里显式列出适配器，便于以后单独调整。
  const adapters = {
    zhihu: (body) => body?.choices?.[0]?.message?.content,
    spark: (body) => body?.choices?.[0]?.message?.content,
  };
  const adapter = adapters[provider] || adapters.zhihu;
  const content = adapter(payload);

  if (typeof content !== "string" || content.trim() === "") {
    throw new AppError("响应中缺少 choices[0].message.content", INVALID, { provider });
  }
  return content;
}

/**
 * 第二层：把模型文本解析成协议要求的 JSON 结构，并严格校验。
 *
 * 支持：
 * - 纯 JSON
 * - ```json 围栏 / ``` 围栏
 * - 前后空白、内部正常换行与转义
 *
 * 不接受：
 * - 非法 JSON
 * - 缺少 reply / 缺少 pet_state
 * - reply 不是字符串、为空、超长
 * - pet_state 不在九种白名单内
 *
 * @param {unknown} text
 * @param {{ provider?: string, maxReplyChars?: number }} [options]
 * @returns {{ reply: string, pet_state: string }}
 */
export function parseModelReply(text, options = {}) {
  const provider = typeof options.provider === "string" ? options.provider : "unknown";
  const maxReplyChars = options.maxReplyChars ?? LIMITS.maxReplyChars;

  if (typeof text !== "string" || text.trim() === "") {
    throw new AppError("模型返回文本为空", INVALID, { provider });
  }

  const jsonText = stripCodeFence(text);

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (cause) {
    throw new AppError("模型输出不是合法 JSON", INVALID, { provider, cause });
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AppError("模型输出必须是 JSON 对象", INVALID, { provider });
  }

  const { reply, pet_state: petState } = parsed;

  if (typeof reply !== "string") {
    throw new AppError("模型输出缺少字符串类型的 reply", INVALID, { provider });
  }
  const trimmedReply = reply.trim();
  if (trimmedReply === "") {
    throw new AppError("模型输出的 reply 为空", INVALID, { provider });
  }
  if (countChars(trimmedReply) > maxReplyChars) {
    throw new AppError(
      `模型输出的 reply 超过 ${maxReplyChars} 字符上限`,
      INVALID,
      { provider },
    );
  }

  if (typeof petState !== "string") {
    throw new AppError("模型输出缺少字符串类型的 pet_state", INVALID, { provider });
  }
  if (!PET_STATES.includes(petState)) {
    throw new AppError(`模型输出了非法 pet_state: ${petState}`, INVALID, { provider });
  }

  return { reply: trimmedReply, pet_state: petState };
}
