/**
 * 真实 API 测试（手动执行，不在 npm test 里）。
 *
 * 运行：
 *   npm run test:real
 *
 * 注意：
 * 1. 会真实消耗知乎/智谱额度，每次只发一条极短消息。
 * 2. 没有配置密钥的 Provider 标记为 NOT TESTED，不伪造结果。
 * 3. 不打印 API Key、Authorization、完整用户消息。
 * 4. 只要有一个 Provider 明确失败，进程退出码为 1。
 */

import { existsSync } from "node:fs";

import "../env.js";

import * as zhihu from "../providers/zhihu.js";
import * as glm from "../providers/glm.js";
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
  const upstreamCode = Number(error.details?.upstreamCode);
  if (upstreamCode === 1000 || upstreamCode === 1001) {
    console.log("提示：GLM 鉴权失败，请到 https://bigmodel.cn/usercenter/proj-mgmt/apikeys 重新复制完整密钥。");
  } else if (upstreamCode === 1113) {
    console.log("提示：GLM 账户欠费，请到智谱控制台检查余额（glm-4-flash 本身免费）。");
  } else if (upstreamCode === 1211) {
    console.log("提示：GLM 模型不存在，请检查 GLM_MODEL 是否为 glm-4-flash。");
  } else if (upstreamCode === 1305) {
    console.log("提示：GLM 平台过载（1305），不是额度问题；可稍后重试，或在 .env 设 GLM_MODEL=glm-4-flash。");
  } else if (upstreamCode === 1302 || upstreamCode === 1308) {
    console.log("提示：GLM 并发/用量受限，请稍后重试或到控制台查看用量。");
  } else if (upstreamCode === 1261) {
    console.log("提示：GLM 提示词超长，请缩短消息。");
  } else if (upstreamCode === 1301) {
    console.log("提示：GLM 内容审核未通过，请更换测试消息。");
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

  // 知乎额外验证额度接口；GLM 没有公开额度查询接口。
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

  await testProvider("智谱 GLM", glm, "GLM_API_KEY");
  await testProvider("知乎直答", zhihu, "ZHIHU_ACCESS_SECRET");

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
