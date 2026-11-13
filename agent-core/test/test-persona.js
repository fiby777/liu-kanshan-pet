/**
 * 人格模块测试（阶段八新增）。
 *
 * 阶段八只把角色配置集中到一个入口，不开发人格设置 UI。
 * 这里锁定「默认输出与阶段七 system prompt 一致」，防止后续重构造成行为漂移。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { PET_STATES } from "../config.js";
import {
  DEFAULT_PERSONA,
  getBaseRules,
  getPersona,
  personaCoversAllStates,
  resetPersona,
  updatePersona,
} from "../persona.js";
import { BASE_RULES, buildPromptMessages, getSystemPrompt } from "../prompts.js";

test("默认人格：包含名称、身份、风格、互动原则与禁止行为", () => {
  const persona = getPersona();
  assert.equal(persona.name, "刘看山");
  assert.equal(persona.identity, "知乎的吉祥物，一只安静、温和的北极狐");
  assert.equal(persona.role, "桌宠");
  assert.equal(persona.speechStyle, DEFAULT_PERSONA.speechStyle);
  assert.equal(persona.interactionPrinciples.length, 3);
  assert.equal(persona.forbidden.length, 5);
});

test("getPersona：返回副本，外部修改不会污染配置", () => {
  const persona = getPersona();
  persona.name = "被别人改掉的名字";
  persona.personality.push("暴躁");
  assert.equal(getPersona().name, "刘看山");
  assert.equal(getPersona().personality.includes("暴躁"), false);
});

test("getBaseRules：九条规则，且包含 JSON 合同与全部姿态", () => {
  const rules = getBaseRules();
  assert.equal(rules.split("\n").length, 9);
  assert.equal(rules.includes("只输出一个 JSON 对象"), true);
  assert.equal(rules.includes('"pet_state"'), true);
  for (const state of PET_STATES) {
    assert.equal(rules.includes(state), true, `规则里缺少姿态 ${state}`);
  }
});

test("personaCoversAllStates：九种姿态全部有说明", () => {
  assert.equal(personaCoversAllStates(), true);
});

test("prompts.BASE_RULES 与人格模块默认输出一致（逐字）", () => {
  resetPersona();
  assert.equal(BASE_RULES, getBaseRules());
});

test("getSystemPrompt：基础规则在前，场景提示在后", () => {
  resetPersona();
  const prompt = getSystemPrompt("chat");
  assert.equal(prompt.startsWith(getBaseRules()), true);
  assert.equal(prompt.includes("当前是闲聊场景"), true);
});

test("getSystemPrompt：未知场景回退到通用提示", () => {
  resetPersona();
  assert.equal(getSystemPrompt("dancing").includes("当前是一般对话场景"), true);
});

test("buildPromptMessages：system 消息永远在最前面", () => {
  const messages = buildPromptMessages({
    scene: "chat",
    messages: [{ role: "user", content: "你好" }],
  });
  assert.equal(messages[0].role, "system");
  assert.equal(messages[1].role, "user");
  assert.equal(messages[1].content, "你好");
});

test("updatePersona：可以改名字与风格，并立即反映到规则里", () => {
  try {
    updatePersona({ name: "小狐", speechStyle: "说话更短一点。" });
    const rules = getBaseRules();
    assert.equal(rules.startsWith("你是小狐，"), true);
    assert.equal(rules.includes("说话更短一点。"), true);
    assert.equal(rules.includes("客服腔"), false);
  } finally {
    resetPersona();
  }
});

test("updatePersona：非法字段与非字符串抛 TypeError", () => {
  assert.throws(() => updatePersona({ personality: ["暴躁"] }), TypeError);
  assert.throws(() => updatePersona({ name: "" }), TypeError);
  assert.throws(() => updatePersona({ name: 123 }), TypeError);
  assert.throws(() => updatePersona(null), TypeError);
  // 失败后人格保持不变
  assert.equal(getPersona().name, "刘看山");
});

test("resetPersona：恢复默认配置", () => {
  updatePersona({ name: "临时" });
  resetPersona();
  assert.equal(getPersona().name, "刘看山");
  assert.equal(getBaseRules(), BASE_RULES);
});
