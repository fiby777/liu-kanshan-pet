/**
 * 场景路由。
 *
 * 职责只有一件事：根据场景名选"主模型"。
 * 不请求 API、不检查额度、不处理降级、不写提示词。
 *
 * 场景集中配置在 SCENE_PROVIDERS 里，以后加场景只改这一处。
 */

/** 场景 → 主模型。当前全部走 GLM；知乎保留为备用模型（额度耗尽时会被跳过）。 */
export const SCENE_PROVIDERS = Object.freeze({
  emotion: "glm",
  study: "glm",
  zhihu: "glm",
  chat: "glm",
  task: "glm",
  knowledge: "glm",
});

/** 未知场景的安全默认值。 */
export const DEFAULT_PROVIDER = "glm";

/** 未知场景使用的默认场景名。 */
export const DEFAULT_SCENE = "chat";

/**
 * 根据场景选择主模型。
 *
 * @param {unknown} scene
 * @returns {"glm" | "zhihu"}
 */
export function getPrimaryProvider(scene) {
  if (typeof scene !== "string") return DEFAULT_PROVIDER;
  const key = scene.trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(SCENE_PROVIDERS, key)) {
    return DEFAULT_PROVIDER;
  }
  return SCENE_PROVIDERS[key];
}

/** 当前支持的全部场景（供测试与文档使用）。 */
export function listScenes() {
  return Object.keys(SCENE_PROVIDERS);
}
