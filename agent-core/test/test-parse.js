/**
 * 6A-4 统一响应解析测试（全部为纯函数测试，不联网、不需要 API Key）
 * 运行：npm test
 */

import test from "node:test";
import assert from "node:assert/strict";

import { AppError, ERROR_CODES } from "../providers/errors.js";
import {
  extractAssistantText,
  parseModelReply,
  stripCodeFence,
} from "../providers/parse.js";

/** 断言某个同步函数抛出指定 code 的 AppError。 */
function assertThrowsCode(fn, expectedCode) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof AppError, `应抛出 AppError，实际是 ${error?.constructor?.name}`);
    assert.equal(error.code, expectedCode);
    return true;
  });
}

/** 合法的模型输出。 */
const VALID_JSON = JSON.stringify({ reply: "今天先完成一件小事就好。", pet_state: "idle" });

test("解析：正常 JSON", () => {
  const result = parseModelReply(VALID_JSON, { provider: "glm" });
  assert.deepEqual(result, { reply: "今天先完成一件小事就好。", pet_state: "idle" });
});

test("解析：Markdown json 代码围栏", () => {
  const text = "```json\n" + VALID_JSON + "\n```";
  const result = parseModelReply(text, { provider: "zhihu" });
  assert.equal(result.reply, "今天先完成一件小事就好。");
  assert.equal(result.pet_state, "idle");
});

test("解析：无语言标记的 Markdown 代码围栏", () => {
  const text = "```\n" + VALID_JSON + "\n```";
  assert.deepEqual(parseModelReply(text, { provider: "glm" }), {
    reply: "今天先完成一件小事就好。",
    pet_state: "idle",
  });
});

test("解析：前后空白字符与换行", () => {
  const text = "\n\n   " + VALID_JSON + "  \n\n";
  assert.equal(parseModelReply(text).reply, "今天先完成一件小事就好。");
});

test("解析：reply 首尾空白会被去掉", () => {
  const text = JSON.stringify({ reply: "  慢慢来。  ", pet_state: "rest" });
  assert.deepEqual(parseModelReply(text), { reply: "慢慢来。", pet_state: "rest" });
});

test("解析：JSON 字符串内的转义正常（引号、换行）", () => {
  const text = JSON.stringify({ reply: '他说"别急"\n先喝口水。', pet_state: "worried_hold" });
  const result = parseModelReply(text);
  assert.equal(result.reply, '他说"别急"\n先喝口水。');
});

test("解析：非法 JSON → INVALID_RESPONSE", () => {
  assertThrowsCode(() => parseModelReply("{ reply: 你好 }"), ERROR_CODES.INVALID_RESPONSE);
});

test("解析：非 JSON 形态的纯文本 → 保留聊天内容，默认 idle", () => {
  assert.deepEqual(parseModelReply("数学挺有意思的，学得怎么样？", { provider: "glm" }), {
    reply: "数学挺有意思的，学得怎么样？",
    pet_state: "idle",
  });
});

test("解析：代码围栏中的纯文本 → 保留聊天内容", () => {
  const text = ["```", "先休息一下吧。", "```"].join("\n");
  assert.deepEqual(parseModelReply(text, { provider: "zhihu" }), {
    reply: "先休息一下吧。",
    pet_state: "idle",
  });
});

test("解析：纯文本也遵守 reply 长度上限", () => {
  assertThrowsCode(
    () => parseModelReply("很长的纯文本回复", { maxReplyChars: 3 }),
    ERROR_CODES.INVALID_RESPONSE,
  );
});

test("解析：截断 JSON 中可安全提取 reply", () => {
  const text = '{"reply":"先做五分钟就好。","pet_state":"focus","emotion":{';
  assert.deepEqual(parseModelReply(text, { provider: "glm" }), {
    reply: "先做五分钟就好。",
    pet_state: "idle",
  });
});

test("解析：空文本 → INVALID_RESPONSE", () => {
  assertThrowsCode(() => parseModelReply("   "), ERROR_CODES.INVALID_RESPONSE);
  assertThrowsCode(() => parseModelReply(null), ERROR_CODES.INVALID_RESPONSE);
});

test("解析：缺少 reply → INVALID_RESPONSE", () => {
  assertThrowsCode(
    () => parseModelReply(JSON.stringify({ pet_state: "idle" })),
    ERROR_CODES.INVALID_RESPONSE,
  );
});

test("解析：缺少 emotion/action 不丢 reply", () => {
  const result = parseModelReply(JSON.stringify({ reply: "你好", pet_state: "happy_wave" }));
  assert.deepEqual(result, { reply: "你好", pet_state: "happy_wave" });
});

test("解析：缺少 pet_state → 回退 idle，但保留回复", () => {
  const result = parseModelReply(JSON.stringify({ reply: "你好" }));
  assert.deepEqual(result, { reply: "你好", pet_state: "idle" });
});

test("解析：reply 为空字符串 → INVALID_RESPONSE", () => {
  assertThrowsCode(
    () => parseModelReply(JSON.stringify({ reply: "   ", pet_state: "idle" })),
    ERROR_CODES.INVALID_RESPONSE,
  );
});

test("解析：reply 不是字符串 → INVALID_RESPONSE", () => {
  assertThrowsCode(
    () => parseModelReply(JSON.stringify({ reply: 123, pet_state: "idle" })),
    ERROR_CODES.INVALID_RESPONSE,
  );
});

test("解析：reply 超长 → INVALID_RESPONSE", () => {
  const text = JSON.stringify({ reply: "很".repeat(11), pet_state: "idle" });
  assertThrowsCode(
    () => parseModelReply(text, { maxReplyChars: 10 }),
    ERROR_CODES.INVALID_RESPONSE,
  );
});

test("解析：非法 pet_state 回退 idle，不丢回复", () => {
  const text = JSON.stringify({ reply: "你好", pet_state: "angry" });
  assert.deepEqual(parseModelReply(text), { reply: "你好", pet_state: "idle" });
});

test("解析：pet_state 大小写不同也回退 idle", () => {
  const text = JSON.stringify({ reply: "你好", pet_state: "Idle" });
  assert.deepEqual(parseModelReply(text), { reply: "你好", pet_state: "idle" });
});

test("解析：JSON 数组不是合法对象 → INVALID_RESPONSE", () => {
  assertThrowsCode(() => parseModelReply("[]"), ERROR_CODES.INVALID_RESPONSE);
});

test("解析：九种合法 pet_state 全部能通过", () => {
  const states = [
    "idle",
    "observing",
    "thinking",
    "focus",
    "happy_wave",
    "worried_hold",
    "tired",
    "rest",
    "note_push",
  ];
  for (const state of states) {
    const text = JSON.stringify({ reply: "好", pet_state: state });
    assert.equal(parseModelReply(text).pet_state, state);
  }
});

test("外层解析：正常 choices[0].message.content", () => {
  const payload = { choices: [{ message: { role: "assistant", content: VALID_JSON } }] };
  assert.equal(extractAssistantText(payload, { provider: "glm" }), VALID_JSON);
});

test("外层解析：缺少 choices → INVALID_RESPONSE", () => {
  assertThrowsCode(
    () => extractAssistantText({ code: 0 }, { provider: "glm" }),
    ERROR_CODES.INVALID_RESPONSE,
  );
});

test("外层解析：choices 为空数组 → INVALID_RESPONSE", () => {
  assertThrowsCode(
    () => extractAssistantText({ choices: [] }, { provider: "zhihu" }),
    ERROR_CODES.INVALID_RESPONSE,
  );
});

test("外层解析：content 为空字符串 → INVALID_RESPONSE", () => {
  assertThrowsCode(
    () => extractAssistantText({ choices: [{ message: { content: "   " } }] }, { provider: "zhihu" }),
    ERROR_CODES.INVALID_RESPONSE,
  );
});

test("外层解析：content 不是字符串 → INVALID_RESPONSE", () => {
  assertThrowsCode(
    () => extractAssistantText({ choices: [{ message: { content: 42 } }] }, { provider: "zhihu" }),
    ERROR_CODES.INVALID_RESPONSE,
  );
});

test("外层解析：响应不是对象 → INVALID_RESPONSE", () => {
  assertThrowsCode(() => extractAssistantText("oops", { provider: "zhihu" }), ERROR_CODES.INVALID_RESPONSE);
  assertThrowsCode(() => extractAssistantText(null, { provider: "glm" }), ERROR_CODES.INVALID_RESPONSE);
});

test("stripCodeFence：普通文本原样返回", () => {
  assert.equal(stripCodeFence("  hello  "), "hello");
});
