/**
 * 场景路由单元测试。
 * 只验证"场景 → 主模型"的映射，不涉及任何网络请求。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_PROVIDER,
  SCENE_PROVIDERS,
  getPrimaryProvider,
  listScenes,
} from "../router.js";

test("emotion 场景主模型是 spark", () => {
  assert.equal(getPrimaryProvider("emotion"), "spark");
});

test("study 场景主模型是知乎", () => {
  assert.equal(getPrimaryProvider("study"), "zhihu");
});

test("zhihu 场景主模型是知乎", () => {
  assert.equal(getPrimaryProvider("zhihu"), "zhihu");
});

test("chat 场景主模型是 spark", () => {
  assert.equal(getPrimaryProvider("chat"), "spark");
});

test("task 场景主模型是 spark", () => {
  assert.equal(getPrimaryProvider("task"), "spark");
});

test("knowledge 场景主模型是知乎", () => {
  assert.equal(getPrimaryProvider("knowledge"), "zhihu");
});

test("未知场景安全默认为知乎", () => {
  assert.equal(getPrimaryProvider("unknown-scene"), "zhihu");
  assert.equal(getPrimaryProvider(""), "zhihu");
  assert.equal(getPrimaryProvider(undefined), "zhihu");
  assert.equal(getPrimaryProvider(null), "zhihu");
  assert.equal(getPrimaryProvider(123), "zhihu");
  assert.equal(DEFAULT_PROVIDER, "zhihu");
});

test("场景名忽略大小写与首尾空白", () => {
  assert.equal(getPrimaryProvider("  Emotion "), "spark");
  assert.equal(getPrimaryProvider("STUDY"), "zhihu");
});

test("场景清单覆盖需求中的六种场景", () => {
  assert.deepEqual(listScenes().sort(), ["chat", "emotion", "knowledge", "study", "task", "zhihu"]);
  assert.equal(Object.isFrozen(SCENE_PROVIDERS), true);
});
