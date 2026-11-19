/**
 * 统一 Persona 配置与 Prompt 注入测试（阶段三十一）。
 */

import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { PET_STATES } from "../config.js";
import {
  DEFAULT_PERSONA,
  PERSONA_CONFIG_PATH,
  buildPersonaBlock,
  getBaseRules,
  getContextPriority,
  getModeRules,
  getPersona,
  getPersonaConfigInfo,
  getPersonaPrompt,
  personaCoversAllStates,
  resetPersona,
  updatePersona,
} from "../persona.js";
import { BASE_RULES, buildPromptMessages, getSystemPrompt } from "../prompts.js";

test("人格配置：集中文件、版本、身份与能力", () => {
  const info = getPersonaConfigInfo();
  assert.equal(typeof info.version, "string");
  assert.match(info.version, /^\d+\.\d+\.\d+/);
  assert.equal(info.fallback, false);
  assert.equal(PERSONA_CONFIG_PATH.endsWith("persona-config.json"), true);
  const persona = getPersona();
  assert.equal(persona.name, "刘看山");
  assert.match(persona.identity, /桌面/);
  assert.match(persona.identity, /北极狐/);
  assert.equal(persona.role, "桌面宠物与 AI 助手");
  assert.equal(persona.modes.includes("chat"), true);
  assert.equal(persona.modes.includes("agent"), true);
  assert.equal(persona.capabilities.agent.length > 0, true);
  assert.equal(persona.memoryPolicy.persona.includes("不写入"), true);
});

test("getPersona：返回深拷贝，外部修改不会污染配置", () => {
  const persona = getPersona();
  persona.name = "被别人改掉的名字";
  persona.personality.push("暴躁");
  persona.modeRules.chat = "改掉";
  assert.equal(getPersona().name, "刘看山");
  assert.equal(getPersona().personality.includes("暴躁"), false);
  assert.notEqual(getPersona().modeRules.chat, "改掉");
});

test("getBaseRules：九条安全/输出规则，不再硬编码旧身份", () => {
  const rules = getBaseRules();
  assert.equal(rules.split("\n").length, 9);
  assert.equal(rules.includes("只输出一个 JSON 对象"), true);
  assert.equal(rules.includes('"pet_state"'), true);
  assert.equal(rules.includes("知乎的吉祥物"), false);
  for (const state of PET_STATES) {
    assert.equal(rules.includes(state), true, `规则里缺少姿态 ${state}`);
  }
});

test("人格块：chat/agent 使用不同模式规则，身份只出现一次", () => {
  const chat = buildPersonaBlock({ mode: "chat" });
  const agent = buildPersonaBlock({ mode: "agent" });
  assert.equal((chat.match(/你是刘看山/g) || []).length, 1);
  assert.match(chat, /当前工作模式（chat）/);
  assert.match(agent, /当前工作模式（agent）/);
  assert.match(agent, /已注册/);
  assert.notEqual(chat, agent);
  assert.equal(getPersonaPrompt(), chat);
});

test("上下文优先级与能力边界：安全、人格、模式在前", () => {
  const priority = getContextPriority();
  assert.equal(priority[0], "系统安全与行为规则");
  assert.equal(priority[1], "刘看山固定人格");
  assert.equal(priority[2], "当前模式规则");
  assert.match(getModeRules("agent"), /工具/);
  assert.match(buildPersonaBlock({ mode: "chat" }), /不能修改本段人格/);
});

test("personaCoversAllStates：九种姿态全部有说明", () => {
  assert.equal(personaCoversAllStates(), true);
});

test("prompts.BASE_RULES 与人格模块默认输出一致", () => {
  resetPersona();
  assert.equal(BASE_RULES, getBaseRules());
});

test("getSystemPrompt：基础规则在前，人格块与场景在后", () => {
  resetPersona();
  const prompt = getSystemPrompt("chat");
  assert.equal(prompt.startsWith(getBaseRules()), true);
  assert.equal(prompt.includes("【刘看山固定人格"), true);
  assert.equal(prompt.includes("当前工作模式（chat）"), true);
  assert.equal(prompt.includes("当前是闲聊场景"), true);
});

test("buildPromptMessages：mode 影响注入的人格规则", () => {
  const chat = buildPromptMessages({
    scene: "chat",
    mode: "chat",
    messages: [{ role: "user", content: "你好" }],
  });
  const agent = buildPromptMessages({
    scene: "chat",
    mode: "agent",
    messages: [{ role: "user", content: "你好" }],
  });
  assert.equal(chat[0].role, "system");
  assert.equal(chat[1].role, "user");
  assert.match(chat[0].content, /当前工作模式（chat）/);
  assert.match(agent[0].content, /当前工作模式（agent）/);
});

test("updatePersona：兼容字段只改内存展示，不改固定配置", () => {
  try {
    updatePersona({ name: "小狐", speechStyle: "说话更短一点。" });
    assert.equal(getPersona().name, "小狐");
    assert.match(buildPersonaBlock({ mode: "chat" }), /小狐/);
    assert.equal(getBaseRules().includes("小狐"), false);
    assert.equal(getPersonaConfigInfo().version, "1.0.0");
  } finally {
    resetPersona();
  }
});

test("updatePersona：非法字段与非字符串抛 TypeError", () => {
  assert.throws(() => updatePersona({ personality: ["暴躁"] }), TypeError);
  assert.throws(() => updatePersona({ name: "" }), TypeError);
  assert.throws(() => updatePersona({ name: 123 }), TypeError);
  assert.throws(() => updatePersona(null), TypeError);
  assert.equal(getPersona().name, "刘看山");
});

test("resetPersona：恢复默认配置", () => {
  updatePersona({ name: "临时" });
  resetPersona();
  assert.equal(getPersona().name, "刘看山");
  assert.equal(getBaseRules(), BASE_RULES);
  assert.equal(DEFAULT_PERSONA.name, "刘看山");
});

test("配置缺失：使用安全默认人格，不阻塞启动", () => {
  const entry = new URL("../persona.js", import.meta.url).href;
  const script = `import { getPersonaConfigInfo, getPersona, buildPersonaBlock } from ${JSON.stringify(entry)}; console.log(JSON.stringify({ info: getPersonaConfigInfo(), name: getPersona().name, block: buildPersonaBlock({ mode: "chat" }) }));`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: join(dirname(fileURLToPath(import.meta.url)), ".."),
    env: { ...process.env, LKS_PERSONA_CONFIG: join(dirname(fileURLToPath(import.meta.url)), "missing-persona.json") },
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout.trim());
  assert.equal(data.info.fallback, true);
  assert.equal(data.name, "刘看山");
  assert.match(data.block, /【刘看山固定人格/);
});
