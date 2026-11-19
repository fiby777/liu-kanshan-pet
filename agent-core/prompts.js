/**
 * 提示词门面（阶段十二）。
 *
 * 真正的分区构建逻辑在 prompt-builder.js：
 * 安全规则 → 场景任务 → 人格表达 → 意图 → 上下文 → 不可信边界。
 *
 * 保留原有导出（BASE_RULES / SCENE_PROMPTS / getSystemPrompt / buildPromptMessages），
 * 避免阶段八、九、十的调用方和测试需要同时改动。
 */

import { getBaseRules } from "./persona.js";
import {
  SCENE_PROMPTS,
  buildSystemPrompt,
  buildPromptMessages,
} from "./prompt-builder.js";

/** 九种姿态说明（与扩展 js/pet-state.js 完全一致，来源已迁移到 persona.js）。 */
export { PET_STATE_GUIDE } from "./persona.js";

/** 所有场景共享的角色规则（默认人格下的快照）。 */
export const BASE_RULES = getBaseRules();

export { SCENE_PROMPTS, buildPromptMessages };

/**
 * 取得某个场景的完整 system 提示词。
 * 兼容旧调用：不传意图/上下文时，只加载人格 + 场景。
 *
 * @param {string} scene
 * @param {{mode?:string, intent?:object|null, context?:object|null, capabilities?:object|string|null}} [options]
 */
export function getSystemPrompt(scene, options = {}) {
  return buildSystemPrompt({ mode: "chat", ...options, scene });
}
