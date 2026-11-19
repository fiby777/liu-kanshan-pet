import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import { normalizeText } from "./content.js";

export const ZHIHU_CLI_TIMEOUT_MS = 25000;

export class ZhihuError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "ZhihuError";
    this.code = code;
    this.details = details;
  }
}

export function defaultZhihuBinaryPath() {
  const configured = process.env.ZHIHU_CLI_PATH;
  if (configured && configured.trim()) return configured.trim();
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, "ZhihuCLI", "current", "zhihu-cli.exe");
  }
  return "zhihu-cli";
}

function errorFromCli(json, stderr) {
  const message = normalizeText(json?.Message || stderr || "知乎开放能力返回错误", 240);
  if (/AUTH|登录|授权|凭证|401|40353/i.test(message) || Number(json?.Code) === 401 || Number(json?.Code) === 40353) {
    return new ZhihuError("ZHIHU_AUTH_REQUIRED", "知乎开放能力未授权，请先完成本机知乎 CLI 登录");
  }
  if (/rate|限流|频率|429/i.test(message) || Number(json?.Code) === 429) {
    return new ZhihuError("ZHIHU_RATE_LIMITED", "知乎开放能力请求过于频繁，请稍后重试");
  }
  return new ZhihuError("ZHIHU_UPSTREAM_ERROR", message, { upstreamCode: Number(json?.Code) || null });
}

export function createZhihuCli(options = {}) {
  const binaryPath = options.binaryPath || defaultZhihuBinaryPath();
  const execFileImpl = options.execFileImpl || execFile;

  function run(args, { timeoutMs = ZHIHU_CLI_TIMEOUT_MS, signal } = {}) {
    return new Promise((resolve, reject) => {
      if (!existsSync(binaryPath)) {
        reject(new ZhihuError("ZHIHU_CLI_UNAVAILABLE", "本机未找到知乎 CLI，请安装并完成认证"));
        return;
      }
      execFileImpl(binaryPath, args, {
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        encoding: "utf8",
        signal,
      }, (error, stdout, stderr) => {
        if (signal?.aborted) {
          reject(new ZhihuError("ZHIHU_CANCELLED", "知乎工具调用已取消"));
          return;
        }
        if (error) {
          const code = error.killed || error.code === "ETIMEDOUT" ? "ZHIHU_TIMEOUT" : "ZHIHU_CLI_FAILED";
          reject(new ZhihuError(code, normalizeText(stderr || error.message, 200) || "知乎 CLI 调用失败"));
          return;
        }
        const raw = String(stdout || "").trim();
        if (!raw) {
          reject(new ZhihuError("ZHIHU_EMPTY_RESPONSE", "知乎 CLI 返回为空"));
          return;
        }
        let json;
        try {
          json = JSON.parse(raw);
        } catch {
          reject(new ZhihuError("ZHIHU_BAD_RESPONSE", "知乎 CLI 返回不是合法 JSON"));
          return;
        }
        if (Number(json?.Code) !== 0) {
          reject(errorFromCli(json, stderr));
          return;
        }
        resolve(json);
      });
    });
  }

  return {
    binaryPath,
    searchZhihu({ query, count = 5, signal } = {}) {
      return run(["search", "zhihu", "--query", query, "--count", String(count)], { signal });
    },
    searchGlobal({ query, count = 5, signal } = {}) {
      return run(["search", "global", "--query", query, "--count", String(count)], { signal });
    },
    hot({ limit = 10, signal } = {}) {
      return run(["hot", "--limit", String(limit)], { signal });
    },
    questionAnswers({ questionUrl, limit = 10, offset = 0, signal } = {}) {
      return run([
        "question", "answers",
        "--question-url", questionUrl,
        "--limit", String(limit),
        "--offset", String(offset),
      ], { timeoutMs: 30000, signal });
    },
  };
}
