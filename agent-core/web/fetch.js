/**
 * 阶段三十八：受限公开网页抓取。
 *
 * 只允许 http(s) 公开地址；拒绝 localhost/私网/链路本地/云元数据；
 * DNS 解析后再次校验，重定向逐跳校验；限制大小、超时与内容类型。
 * 不执行 JavaScript，不下载文件。
 */

import dns from "node:dns/promises";
import net from "node:net";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 15_000;

export class WebError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "WebError";
    this.code = code;
    this.details = details;
  }
}

function privateIpv4(ip) {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  return a === 10
    || a === 127
    || a === 0
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127)
    || a >= 224;
}

function privateIpv6(ip) {
  const value = ip.toLowerCase();
  if (value === "::1" || value === "::") return true;
  if (value.startsWith("fc") || value.startsWith("fd")) return true;
  if (/^fe[89ab]/.test(value)) return true;
  if (value.startsWith("::ffff:")) return privateIpv4(value.slice(7));
  return false;
}

export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) return privateIpv4(ip);
  if (net.isIPv6(ip)) return privateIpv6(ip);
  return true;
}

async function assertPublicUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new WebError("WEB_INVALID_URL", "网页地址不合法");
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new WebError("WEB_UNSAFE_PROTOCOL", "只允许 http/https 公开网页");
  if (url.username || url.password) throw new WebError("WEB_UNSAFE_URL", "网页地址不能包含凭据");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new WebError("WEB_PRIVATE_ADDRESS", "不允许访问本地地址");
  }
  if (net.isIP(host) && isPrivateAddress(host)) throw new WebError("WEB_PRIVATE_ADDRESS", "不允许访问私网地址");
  const records = await dns.lookup(host, { all: true }).catch(() => []);
  if (!records.length) throw new WebError("WEB_DNS_FAILED", "无法解析网页域名");
  if (records.some((record) => isPrivateAddress(record.address))) {
    throw new WebError("WEB_PRIVATE_ADDRESS", "域名解析到私网地址，已拒绝");
  }
  url.hash = "";
  return url;
}

export function htmlToText(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr|blockquote)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function fetchPublicPage(rawUrl, options = {}) {
  const maxBytes = Math.min(MAX_BYTES, Number(options.maxBytes) || MAX_BYTES);
  const signal = options.signal;
  let current = await assertPublicUrl(rawUrl);
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), Math.min(TIMEOUT_MS, Number(options.timeoutMs) || TIMEOUT_MS));
    try {
      const response = await fetch(current, {
        redirect: "manual",
        signal: controller.signal,
        headers: {
          // 允许调用方覆盖 UA：Bing 等搜索页面对非浏览器 UA 会返回 302/空页或长时间不响应。
          "user-agent": String(options.userAgent || "Mozilla/5.0 (compatible; LiuKanshan/1.0; +local)"),
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.1",
        },
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location) throw new WebError("WEB_REDIRECT_INVALID", "重定向缺少地址");
        current = await assertPublicUrl(new URL(location, current).toString());
        continue;
      }
      if (!response.ok) throw new WebError("WEB_HTTP_ERROR", `网页返回 ${response.status}`, { status: response.status });
      const type = String(response.headers.get("content-type") || "").toLowerCase();
      const textual = ["text/html", "text/plain", "application/xhtml", "application/xml", "application/rss+xml", "text/xml"]
        .some((kind) => type.includes(kind));
      if (!textual) {
        throw new WebError("WEB_UNSUPPORTED_CONTENT", "不是可读取的文本网页");
      }
      const declared = Number(response.headers.get("content-length") || 0);
      if (declared > maxBytes) throw new WebError("WEB_TOO_LARGE", "网页内容超过大小限制");
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > maxBytes) throw new WebError("WEB_TOO_LARGE", "网页内容超过大小限制");
      const raw = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
      const text = type.includes("text/plain") ? raw.trim() : htmlToText(raw);
      return {
        url: current.toString(),
        title: (raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/\s+/g, " ").trim().slice(0, 200),
        content: text.slice(0, Number(options.maxChars) || 60_000),
        html: type.includes("text/html") ? raw.slice(0, maxBytes) : "",
        contentType: type.split(";")[0],
        bytes: buffer.byteLength,
      };
    } catch (error) {
      if (error?.name === "AbortError") throw new WebError("WEB_TIMEOUT", "网页读取超时");
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }
  throw new WebError("WEB_TOO_MANY_REDIRECTS", "重定向次数过多");
}
