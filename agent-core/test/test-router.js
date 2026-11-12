/**
 * 场景路由单元测试。
 * 只验证「场景 → 主模型」的映射，不涉及任何网络请求。
 *
 * 方案 B：所有场景主模型都是 GLM；知乎仅作为备用模型保留。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_PROVIDER,
  SCENE_PROVIDERS,
  getPrimaryProvider,
  listScenes,
} from "../router.js";

test("emotion 场景主模型是 GLM", () => {
  assert.equal(getPrimaryProvider("emotion"), "glm");
});

test("study 场景主模型是 GLM", () => {
  assert.equal(getPrimaryProvider("study"), "glm");
});

test("zhihu 场景主模型是 GLM", () => {
  assert.equal(getPrimaryProvider("zhihu"), "glm");
});

test("chat 场景主模型是 GLM", () => {
  assert.equal(getPrimaryProvider("chat"), "glm");
});

test("task 场景主模型是 GLM", () => {
  assert.equal(getPrimaryProvider("task"), "glm");
});

test("knowledge 场景主模型是 GLM", () => {
  assert.equal(getPrimaryProvider("knowledge"), "glm");
});

test("未知场景安全默认为 GLM", () => {
  assert.equal(getPrimaryProvider("unknown-scene"), "glm");
  assert.equal(getPrimaryProvider(""), "glm");
  assert.equal(getPrimaryProvider(undefined), "glm");
  assert.equal(getPrimaryProvider(null), "glm");
  assert.equal(getPrimaryProvider(123), "glm");
  assert.equal(DEFAULT_PROVIDER, "glm");
});

test("场景名忽略大小写与首尾空白", () => {
  assert.equal(getPrimaryProvider("  Emotion "), "glm");
  assert.equal(getPrimaryProvider("STUDY"), "glm");
});

test("场景清单覆盖需求中的六种场景", () => {
  assert.deepEqual(listScenes().sort(), ["chat", "emotion", "knowledge", "study", "task", "zhihu"]);
  assert.equal(Object.isFrozen(SCENE_PROVIDERS), true);
});
