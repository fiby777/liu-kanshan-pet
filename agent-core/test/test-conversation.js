/**
 * Conversation Context Manager 测试（阶段八新增）。
 *
 * 覆盖：token 估算、相邻去重、按轮数与预算裁剪、会话隔离、清空、TTL。
 * 全部纯本地，不调用任何模型。
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  appendRound,
  createConversationManager,
  dedupeConsecutive,
  estimateTokens,
  normalizeSessionId,
  trimMessages,
} from "../conversation.js";

function msg(role, content) {
  return { role, content };
}

test("estimateTokens：空数组为 0，每条消息带固定开销", () => {
  assert.equal(estimateTokens([]), 0);
  const tokens = estimateTokens([msg("user", "你好")], { perMessageOverhead: 4 });
  assert.equal(tokens, 6);
});

test("dedupeConsecutive：相邻同角色同内容只留一条", () => {
  const result = dedupeConsecutive([
    msg("user", "你好"),
    msg("user", "你好"),
    msg("assistant", "在"),
  ]);
  assert.deepEqual(result, [msg("user", "你好"), msg("assistant", "在")]);
});

test("dedupeConsecutive：不相邻的重复内容保留", () => {
  const result = dedupeConsecutive([
    msg("user", "你好"),
    msg("assistant", "在"),
    msg("user", "你好"),
  ]);
  assert.equal(result.length, 3);
});

test("trimMessages：system 永远保留在最前", () => {
  const result = trimMessages(
    [
      msg("system", "规则"),
      ...Array.from({ length: 20 }, (_, index) =>
        index % 2 === 0 ? msg("user", `问题${index}`) : msg("assistant", `回答${index}`),
      ),
    ],
    { maxRounds: 2, budgetTokens: 100000 },
  );
  assert.equal(result[0].role, "system");
  assert.equal(result[0].content, "规则");
  // 2 轮 = 4 条消息
  assert.equal(result.length, 5);
});

test("trimMessages：裁剪后一定从 user 开始，不留半个问答", () => {
  const result = trimMessages(
    [
      msg("user", "一"),
      msg("assistant", "二"),
      msg("user", "三"),
      msg("assistant", "四"),
    ],
    { maxRounds: 1, budgetTokens: 100000 },
  );
  assert.equal(result[0].role, "user");
  assert.equal(result.length, 2);
});

test("trimMessages：预算不足时按整轮从头部删除", () => {
  const result = trimMessages(
    [
      msg("user", "旧的".repeat(50)),
      msg("assistant", "旧的答".repeat(50)),
      msg("user", "新的"),
      msg("assistant", "新的答"),
    ],
    { maxRounds: 8, budgetTokens: 30 },
  );
  assert.equal(result.length, 2);
  assert.equal(result[0].content, "新的");
});

test("trimMessages：预算极小时至少保留最后一条，不会清空", () => {
  const result = trimMessages([msg("user", "很长".repeat(100))], { budgetTokens: 5 });
  assert.equal(result.length, 1);
  assert.equal(result[0].role, "user");
});

test("appendRound：追加一轮并保留最近的条数上限", () => {
  const history = appendRound([], "你好", "在");
  assert.deepEqual(history, [msg("user", "你好"), msg("assistant", "在")]);

  const long = Array.from({ length: 30 }, (_, index) => msg("user", `第${index}条`));
  const trimmed = appendRound(long, "最后的问", "最后的答");
  assert.equal(trimmed.length <= 20, true);
  assert.equal(trimmed[trimmed.length - 1].content, "最后的答");
});

test("normalizeSessionId：缺省与超长都归一化", () => {
  assert.equal(normalizeSessionId(undefined), "default");
  assert.equal(normalizeSessionId("  "), "default");
  assert.equal(normalizeSessionId("abc"), "abc");
  assert.equal(normalizeSessionId("x".repeat(100)).length, 64);
});

test("会话隔离：不同 sessionId 的历史互不影响", () => {
  const manager = createConversationManager();
  manager.append("a", [msg("user", "A 的话"), msg("assistant", "A 的回应")]);
  manager.append("b", [msg("user", "B 的话")]);

  assert.equal(manager.history("a").length, 2);
  assert.equal(manager.history("b").length, 1);
  assert.equal(manager.history("a")[0].content, "A 的话");
});

test("clear：清空后历史立即为空，其它会话不受影响", () => {
  const manager = createConversationManager();
  manager.append("a", [msg("user", "A")]);
  manager.append("b", [msg("user", "B")]);

  assert.equal(manager.clear("a"), true);
  assert.deepEqual(manager.history("a"), []);
  assert.equal(manager.history("b").length, 1);
});

test("clearAll：全部清空", () => {
  const manager = createConversationManager();
  manager.append("a", [msg("user", "A")]);
  manager.append("b", [msg("user", "B")]);
  manager.clearAll();
  assert.equal(manager.getStatus().sessions, 0);
});

test("TTL：过期的会话会被清理", () => {
  let now = 1_000_000;
  const manager = createConversationManager({ ttlMs: 1000, now: () => now });
  manager.append("a", [msg("user", "A")]);
  now += 2000;
  assert.deepEqual(manager.history("a"), []);
});

test("getStatus：只暴露会话数量与预算，不含聊天正文", () => {
  const manager = createConversationManager({ budgetTokens: 123, maxRounds: 3 });
  manager.append("a", [msg("user", "秘密内容")]);
  const status = manager.getStatus();
  assert.equal(status.sessions, 1);
  assert.equal(status.budgetTokens, 123);
  assert.equal(status.maxRounds, 3);
  assert.equal(JSON.stringify(status).includes("秘密内容"), false);
});
