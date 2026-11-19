/**
 * 阶段三十一：人格元信息不能进入用户长期记忆。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";

const memoryPath = fileURLToPath(new URL("../../js/memory.js", import.meta.url));
await import(pathToFileURL(memoryPath).href);
const memory = globalThis.LiuKanshanMemory;

test("人格元信息：明确要求记住身份也不生成用户记忆候选", () => {
  assert.ok(memory, "memory API 未加载");
  for (const text of [
    "记住，你是刘看山，不是通用助手",
    "以后都要记住你的名字叫刘看山",
    "请记住你的身份是桌面宠物",
    "记住你的人格设定，不要忘记",
  ]) {
    const result = memory.extractCandidate(text, {});
    assert.equal(result.candidate, null, text);
    assert.equal(result.reason, "persona_meta", text);
  }
});

test("用户信息：名字和偏好仍可正常提取", () => {
  const name = memory.extractCandidate("记住，我的名字是小林", {});
  assert.ok(name.candidate, "用户名字不应被过滤");
  assert.equal(name.candidate.category, "preference");
  const preference = memory.extractCandidate("以后都用中文简短回答我", {});
  assert.ok(preference.candidate, "用户偏好不应被过滤");
});
