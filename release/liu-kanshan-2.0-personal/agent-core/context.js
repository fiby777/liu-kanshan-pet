/**
 * Context Manager（上下文规范化）。
 *
 * 只做三件事：
 * 1. 校验并规范化调用方"明确传入"的消息（角色、非空、长度、条数、总量）。
 * 2. 组装本阶段约定的上下文结构（不含数据库、不读浏览器、不读知乎页面）。
 * 3. 保留一个可选的"system 合并进首条 user"转换，供不支持 system 角色的模型使用。
 *
 * 最小必要原则：调用方没传的字段一律不采集、不推断。
 */

import { ALLOWED_ROLES, LIMITS, PET_STATES } from "./config.js";
import { AppError, ERROR_CODES } from "./providers/errors.js";

/** 统一抛 INVALID_REQUEST。 */
function invalid(message) {
  return new AppError(message, ERROR_CODES.INVALID_REQUEST);
}

/** 按 Unicode 码点统计字符数。 */
function countChars(text) {
  return Array.from(text).length;
}

/**
 * 规范化场景名：非字符串或空白时回退到 chat。
 * 注意：未知但非空的场景名会原样保留，由 router 负责安全默认。
 */
export function normalizeScene(scene) {
  if (typeof scene !== "string") return "chat";
  const trimmed = scene.trim();
  return trimmed === "" ? "chat" : trimmed;
}

/**
 * 校验并规范化消息数组。
 *
 * 规则：role 必须在 system/user/assistant 白名单内；content 必须是非空字符串；
 * 不允许额外字段混入（只取 role 与 content），保证消息顺序不变。
 *
 * @param {unknown} messages
 * @param {{ maxMessages?: number, maxMessageChars?: number, maxTotalChars?: number }} [limits]
 * @returns {Array<{ role: "system"|"user"|"assistant", content: string }>}
 */
export function normalizeMessages(messages, limits = LIMITS) {
  const maxMessages = limits.maxMessages ?? LIMITS.maxMessages;
  const maxMessageChars = limits.maxMessageChars ?? LIMITS.maxMessageChars;
  const maxTotalChars = limits.maxTotalChars ?? LIMITS.maxTotalChars;

  if (!Array.isArray(messages)) throw invalid("messages 必须是数组");
  if (messages.length === 0) throw invalid("messages 不能为空");
  if (messages.length > maxMessages) {
    throw invalid(`messages 不能超过 ${maxMessages} 条`);
  }

  const normalized = [];
  let totalChars = 0;

  messages.forEach((item, index) => {
    const position = index + 1;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw invalid(`第 ${position} 条消息必须是对象`);
    }
    const { role, content } = item;
    if (typeof role !== "string" || !ALLOWED_ROLES.includes(role)) {
      throw invalid(`第 ${position} 条消息的 role 不合法`);
    }
    if (typeof content !== "string" || content.trim() === "") {
      throw invalid(`第 ${position} 条消息的 content 必须是非空字符串`);
    }
    const length = countChars(content);
    if (length > maxMessageChars) {
      throw invalid(`第 ${position} 条消息超过 ${maxMessageChars} 字符`);
    }
    totalChars += length;
    if (totalChars > maxTotalChars) {
      throw invalid(`全部消息内容合计不能超过 ${maxTotalChars} 字符`);
    }
    normalized.push({ role, content });
  });

  return normalized;
}

/**
 * 组装本阶段约定的上下文结构。
 *
 * 可选 context 字段只接受字符串或 null，其它类型直接拒绝，
 * 避免把任意对象透传给模型。
 *
 * @param {{ scene?: unknown, messages: unknown, pet_state?: unknown, context?: unknown }} input
 * @returns {{ scene: string, pet_state: string, messages: Array<{role:string, content:string}>,
 *             context: { current_task: string|null, pomodoro_status: string|null, selected_zhihu_content: string|null } }}
 */
export function buildContext(input = {}) {
  const scene = normalizeScene(input.scene);
  const messages = normalizeMessages(input.messages);

  let petState = "idle";
  if (input.pet_state !== undefined && input.pet_state !== null) {
    if (typeof input.pet_state !== "string" || !PET_STATES.includes(input.pet_state)) {
      throw invalid("pet_state 不合法");
    }
    petState = input.pet_state;
  }

  const context = {
    current_task: null,
    pomodoro_status: null,
    selected_zhihu_content: null,
  };

  if (input.context !== undefined && input.context !== null) {
    if (typeof input.context !== "object" || Array.isArray(input.context)) {
      throw invalid("context 必须是对象");
    }
    for (const key of Object.keys(context)) {
      const value = input.context[key];
      if (value === undefined || value === null) continue;
      if (typeof value !== "string") {
        throw invalid(`context.${key} 必须是字符串或 null`);
      }
      const trimmed = value.trim();
      if (trimmed !== "") context[key] = trimmed;
    }
  }

  return { scene, pet_state: petState, messages, context };
}

/**
 * 把 system 消息合并进首条 user 消息。
 *
 * 原因：讯飞官方说明 system 角色仅 Ultra/Max 支持，Lite 是否支持未核实。
 * 为了不改动 Provider 的纯净接口，这个适配放在业务层。
 *
 * @param {Array<{role:string, content:string}>} messages 已规范化的消息
 * @returns {Array<{role:string, content:string}>} 新数组，不修改入参
 */
export function mergeSystemIntoUser(messages) {
  if (!Array.isArray(messages)) throw invalid("messages 必须是数组");

  const systems = messages.filter((item) => item.role === "system");
  const rest = messages.filter((item) => item.role !== "system");

  if (systems.length === 0) {
    return rest.map((item) => ({ ...item }));
  }

  const prefix = systems.map((item) => item.content).join("\n\n");

  if (rest.length > 0 && rest[0].role === "user") {
    return [
      { role: "user", content: `${prefix}\n\n${rest[0].content}` },
      ...rest.slice(1).map((item) => ({ ...item })),
    ];
  }

  // 只有 system、或首条不是 user：补一条 user 放到最前面，保持剩余顺序。
  return [{ role: "user", content: prefix }, ...rest.map((item) => ({ ...item }))];
}
