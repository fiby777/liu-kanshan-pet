/**
 * 真实 API 测试（手动执行，不在 npm test 里）。
 *
 * 运行：
 *   npm run test:real
 *
 * 注意：
 * 1. 会真实消耗知乎/讯飞额度，每次只发一条极短消息。
 * 2. 没有配置密钥的 Provider 标记为 NOT TESTED，不伪造结果。
 * 3. 不打印 API Key、Authorization、完整用户消息。
 * 4. 只要有一个 Provider 明确失败，进程退出码为 1。
 */

import { existsSync } from "node:fs";

import "../env.js";

import * as zhihu from "../providers/zhihu.js";
import * as spark from "../providers/spark.js";
import { isAppError } from "../providers/errors.js";
import { buildPromptMessages } from "../prompts.js";

const ENV_PATH = new URL("../.env", import.meta.url);
// 使用与线上一致的完整消息（含 system 提示词），否则模型不会按 JSON 协议输出。
const TEST_MESSAGES = buildPromptMessages({
  scene: "chat",
  messages: [{ role: "user", content: "在吗" }],
});

const results = [];

function record(provider, status, detail) {
  results.push({ provider, status, detail });
  const label = status === "PASS" ? "PASS" : status === "FAIL" ? "FAIL" : "NOT TESTED";
  console.log(`[${label}] ${provider}${detail ? ` — ${detail}` : ""}`);
}

function preview(text, max = 20) {
  const chars = Array.from(String(text));
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("");
}

function describeError(error) {
  if (isAppError(error)) {
    const extra = [];
    if (error.status) extra.push(`status=${error.status}`);
    // 讯飞的业务错误码（如 11200 AppIdNoAuthError）对排查最有用。
    if (error.details?.upstreamCode) extra.push(`upstreamCode=${error.details.upstreamCode}`);
    return `code=${error.code}${extra.length > 0 ? ` ${extra.join(" ")}` : ""}`;
  }
  return `code=INTERNAL_ERROR name=${error?.name ?? "Error"}`;
}

function printHint(error) {
  if (!isAppError(error)) return;
  if (error.details?.reason === "invalid_key_format") {
    console.log("提示：SPARK_API_KEY 里是 APIKey:APISecret，请改成讯飞控制台的 APIPassword（单独一串）。");
  } else if (Number(error.details?.upstreamCode) === 11200) {
    console.log("提示：Spark 返回 11200（AppIdNoAuthError），请确认填的是控制台的 APIPassword，且应用已开通 Spark Lite。");
  } else if (error.code === "QUOTA_EXCEEDED") {
    console.log("提示：额度或频率受限，请到对应平台控制台查看剩余额度。");
  } else if (error.code === "INVALID_RESPONSE") {
    console.log("提示：模型没有按约定输出 JSON，或响应结构变化；线上会自动降级到备用模型。");
  }
}

async function testProvider(name, module, keyName) {
  console.log(`\n--- ${name} ---`);

  if (!process.env[keyName]) {
    record(name, "NOT TESTED", `未配置 ${keyName}，跳过`);
    return;
  }
  console.log(`已检测到 ${keyName}（值不显示）`);

  const startedAt = Date.now();
  try {
    const result = await module.chat({ scene: "chat", messages: TEST_MESSAGES });
    const ms = Date.now() - startedAt;
    console.log(`耗时 ${ms}ms，provider=${result.provider}，pet_state=${result.pet_state}`);
    console.log(`回复长度 ${Array.from(result.reply).length} 字，预览：${preview(result.reply)}`);
    record(name, "PASS", `chat 正常，${ms}ms`);
  } catch (error) {
    const ms = Date.now() - startedAt;
    console.log(`耗时 ${ms}ms`);
    record(name, "FAIL", `chat 失败 ${describeError(error)}，${ms}ms`);
    printHint(error);
    return;
  }

  // 知乎额外验证额度接口；Spark 没有公开额度接口。
  if (name !== "知乎直答") return;

  const quotaStartedAt = Date.now();
  try {
    const quota = await module.getQuota();
    const ms = Date.now() - quotaStartedAt;
    console.log(`额度查询 ${ms}ms：remaining=${quota.remaining}，total=${quota.total}，used=${quota.used}`);
    record("知乎额度", "PASS", `剩余 ${quota.remaining} 次，${ms}ms`);
  } catch (error) {
    const ms = Date.now() - quotaStartedAt;
    record("知乎额度", "FAIL", `额度查询失败 ${describeError(error)}，${ms}ms`);
  }
}

async function main() {
  console.log("=== 刘看山 Agent Core 真实 API 测试 ===");
  console.log(`.env 文件：${existsSync(ENV_PATH) ? "存在" : "不存在（将全部标记 NOT TESTED）"}`);

  await testProvider("知乎直答", zhihu, "ZHIHU_ACCESS_SECRET");
  await testProvider("讯飞 Spark", spark, "SPARK_API_KEY");

  const pass = results.filter((item) => item.status === "PASS").length;
  const fail = results.filter((item) => item.status === "FAIL").length;
  const skipped = results.filter((item) => item.status === "NOT TESTED").length;

  console.log("\n=== 汇总 ===");
  console.log(`PASS ${pass} / FAIL ${fail} / NOT TESTED ${skipped}`);

  if (fail > 0) {
    console.log("存在真实 API 失败，请根据上面的错误 code 排查。");
    process.exitCode = 1;
  } else if (pass === 0) {
    console.log("未执行任何真实调用（缺少密钥）。Mock 测试通过不代表真实 API 通过。");
  }
}

main().catch((error) => {
  console.error("真实 API 测试脚本异常：", describeError(error));
  process.exitCode = 1;
});
