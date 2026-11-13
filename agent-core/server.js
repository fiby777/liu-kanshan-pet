/**
 * Agent Core HTTP 服务（阶段 6C）。
 *
 * 安全基线：
 * 1. 只监听 127.0.0.1，不监听 0.0.0.0，公网/局域网无法直接访问。
 * 2. Host 头校验：只接受 127.0.0.1 / localhost / ::1，缓解 DNS 重绑定。
 * 3. CORS 使用环境变量白名单，绝不返回 Access-Control-Allow-Origin: *。
 * 4. 请求体、消息条数、单条长度、总长度全部有上限。
 * 5. 错误响应只返回 {error:{code,message}}，不含堆栈、请求头、密钥。
 * 6. 日志带 [agent-core] 前缀，并过滤敏感字段。
 *
 * 注意：CORS 只约束浏览器，不能替代身份认证。
 * 本机其他程序仍然可以直接请求本服务；是否需要"本地访问令牌"属于
 * 接口认证约定的变更，必须由用户确认后才能实施（见 README 安全说明）。
 */

import "./env.js";

import { pathToFileURL } from "node:url";

import express from "express";

import {
  ALLOWED_EXTENSION_IDS,
  ALLOWED_ORIGINS,
  ALLOW_CHROME_EXTENSION_ORIGINS,
  HOST,
  LIMITS,
  PET_STATES,
  PORT,
} from "./config.js";
import { normalizeMessages } from "./context.js";
import { generateReply as defaultGenerateReply } from "./fallback.js";
import { AppError, ERROR_CODES, PUBLIC_MESSAGES, isAppError } from "./providers/errors.js";

const LOG_PREFIX = "[agent-core]";

/** 本机允许的 Host 名（不含端口）。 */
const ALLOWED_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1"]);

/** 日志里需要脱敏的字段名。 */
const SENSITIVE_KEY_PATTERN = /secret|api[-_]?key|token|authorization|cookie|password|access/i;

/**
 * 递归脱敏：敏感字段替换为 [redacted]，其余只保留可安全序列化的值。
 * 同时限制字符串长度，避免把整段上下文写进日志。
 */
function redactValue(key, value, depth = 0) {
  if (typeof key === "string" && SENSITIVE_KEY_PATTERN.test(key)) return "[redacted]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return value.length > 200 ? `${value.slice(0, 200)}…` : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (depth >= 2) return "[object]";
  if (Array.isArray(value)) return value.slice(0, 10).map((item) => redactValue("", item, depth + 1));
  if (typeof value === "object") {
    const output = {};
    for (const [childKey, childValue] of Object.entries(value)) {
      output[childKey] = redactValue(childKey, childValue, depth + 1);
    }
    return output;
  }
  return "[unknown]";
}

/** 创建带 [agent-core] 前缀、自动脱敏的日志器。 */
export function createLogger(sink = console) {
  function write(level, message, meta) {
    const line = `${LOG_PREFIX} ${message}`;
    const fn = typeof sink[level] === "function" ? sink[level].bind(sink) : sink.log.bind(sink);
    if (meta === undefined) fn(line);
    else fn(line, redactValue("", meta));
  }
  return {
    info: (message, meta) => write("info", message, meta),
    warn: (message, meta) => write("warn", message, meta),
    error: (message, meta) => write("error", message, meta),
  };
}

/** 从 Host 头里取出主机名（兼容 IPv6 的 [::1]:3210 写法）。 */
function hostnameOf(hostHeader) {
  if (typeof hostHeader !== "string" || hostHeader.trim() === "") return null;
  const host = hostHeader.trim().toLowerCase();
  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    return end === -1 ? null : host.slice(1, end);
  }
  return host.split(":")[0];
}

/** 规范化 Origin：只比较 scheme://host:port，忽略末尾斜杠与大小写。 */
function normalizeOrigin(origin) {
  if (typeof origin !== "string" || origin.trim() === "") return null;
  try {
    const url = new URL(origin.trim());
    if (url.protocol === "chrome-extension:") {
      // 非特殊协议的 URL.origin 在 Node 里会变成 "null"，这里手动拼。
      return url.host ? `chrome-extension://${url.host}`.toLowerCase() : null;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin.toLowerCase();
  } catch {
    return null;
  }
}

/** 把白名单转成规范化集合；拒绝空值和通配符。 */
function buildOriginSet(allowedOrigins) {
  if (!Array.isArray(allowedOrigins)) {
    throw new AppError("ALLOWED_ORIGINS 必须是数组", ERROR_CODES.INTERNAL_ERROR);
  }
  const set = new Set();
  for (const item of allowedOrigins) {
    if (typeof item !== "string" || item.trim() === "") continue;
    if (item.trim() === "*") {
      throw new AppError("ALLOWED_ORIGINS 不允许使用通配符 *", ERROR_CODES.INTERNAL_ERROR);
    }
    const normalized = normalizeOrigin(item);
    if (!normalized) {
      throw new AppError("ALLOWED_ORIGINS 中存在不合法的来源", ERROR_CODES.INTERNAL_ERROR);
    }
    set.add(normalized);
  }
  return set;
}

/** 从规范化后的 chrome-extension:// 来源里取出扩展 ID。 */
function extensionIdOf(normalizedOrigin) {
  const prefix = "chrome-extension://";
  if (typeof normalizedOrigin !== "string" || !normalizedOrigin.startsWith(prefix)) return null;
  const id = normalizedOrigin.slice(prefix.length);
  return /^[a-p]{32}$/.test(id) ? id : id || null;
}

/**
 * 判断扩展来源是否允许。
 *
 * 只允许 chrome-extension:// 协议，且始终回显真实 Origin，不返回 `*`。
 * 配置了 ALLOWED_EXTENSION_IDS 时再按扩展 ID 收紧。
 */
function isAllowedExtensionOrigin(normalizedOrigin, options) {
  if (!options.allowExtensionOrigins) return false;
  const id = extensionIdOf(normalizedOrigin);
  if (!id) return false;
  const ids = options.allowedExtensionIds;
  if (Array.isArray(ids) && ids.length > 0) {
    return ids.includes(id);
  }
  return true;
}

/** 统一的错误响应体。 */
function sendError(res, status, code, message) {
  res.status(status).json({ error: { code, message } });
}

/** 校验 scene：必须是去空白后非空的字符串，未知场景交给 router 安全默认。 */
function validateScene(scene) {
  if (typeof scene !== "string") {
    throw new AppError("scene 必须是字符串", ERROR_CODES.INVALID_REQUEST);
  }
  const trimmed = scene.trim();
  if (trimmed === "") {
    throw new AppError("scene 不能为空", ERROR_CODES.INVALID_REQUEST);
  }
  if (trimmed.length > 64) {
    throw new AppError("scene 过长", ERROR_CODES.INVALID_REQUEST);
  }
  return trimmed;
}

/** 校验 generateReply 的返回值，避免把意外结构返回给客户端。 */
function assertReplyShape(result) {
  if (!result || typeof result !== "object") {
    throw new AppError("回复结构不合法", ERROR_CODES.INTERNAL_ERROR);
  }
  const { reply, pet_state: petState, provider, fallback_level: fallbackLevel } = result;
  if (typeof reply !== "string" || reply.trim() === "") {
    throw new AppError("回复内容不合法", ERROR_CODES.INTERNAL_ERROR);
  }
  if (!PET_STATES.includes(petState)) {
    throw new AppError("回复姿态不合法", ERROR_CODES.INTERNAL_ERROR);
  }
  if (typeof provider !== "string" || provider === "") {
    throw new AppError("回复来源不合法", ERROR_CODES.INTERNAL_ERROR);
  }
  if (![1, 2, 3].includes(fallbackLevel)) {
    throw new AppError("降级级别不合法", ERROR_CODES.INTERNAL_ERROR);
  }
  return {
    reply,
    pet_state: petState,
    provider,
    fallback_level: fallbackLevel,
  };
}

/**
 * 创建 Express 应用。
 *
 * 依赖注入（generateReply / logger / allowedOrigins / limits）是为了自动化测试，
 * 生产环境全部使用默认值。
 */
export function createApp(options = {}) {
  const {
    generateReply = defaultGenerateReply,
    logger = createLogger(),
    allowedOrigins = ALLOWED_ORIGINS,
    allowExtensionOrigins = ALLOW_CHROME_EXTENSION_ORIGINS,
    allowedExtensionIds = ALLOWED_EXTENSION_IDS,
    limits = LIMITS,
  } = options;

  if (typeof generateReply !== "function") {
    throw new AppError("createApp 需要 generateReply 函数", ERROR_CODES.INTERNAL_ERROR);
  }

  const originSet = buildOriginSet(allowedOrigins);
  if (originSet.size === 0) {
    throw new AppError("ALLOWED_ORIGINS 不能为空", ERROR_CODES.INTERNAL_ERROR);
  }

  const app = express();
  app.disable("x-powered-by");
  app.set("etag", false);

  // 1) Host 校验（缓解 DNS 重绑定；与 CORS 是两件事，都要做）。
  app.use((req, res, next) => {
    const hostname = hostnameOf(req.headers.host);
    if (!hostname || !ALLOWED_HOSTNAMES.has(hostname)) {
      logger.warn("安全事件：拒绝异常的 Host 头", {
        host: req.headers.host,
        method: req.method,
        path: req.path,
      });
      sendError(res, 403, ERROR_CODES.INVALID_REQUEST, "请求地址不被允许");
      return;
    }
    next();
  });

  // 2) CORS 白名单 + OPTIONS 预检。
  app.use((req, res, next) => {
    const origin = req.headers.origin;

    if (origin === undefined) {
      // 非浏览器请求（curl / 本机进程）没有 Origin，不属于 CORS 范畴。
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
      next();
      return;
    }

    const normalized = normalizeOrigin(origin);
    const explicitlyAllowed = normalized !== null && originSet.has(normalized);
    const extensionAllowed =
      !explicitlyAllowed &&
      normalized !== null &&
      isAllowedExtensionOrigin(normalized, { allowExtensionOrigins, allowedExtensionIds });

    if (!normalized || (!explicitlyAllowed && !extensionAllowed)) {
      logger.warn("安全事件：拒绝来源", {
        origin,
        method: req.method,
        path: req.path,
      });
      sendError(res, 403, ERROR_CODES.INVALID_REQUEST, "请求来源不被允许");
      return;
    }

    res.setHeader("Access-Control-Allow-Origin", normalized);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Max-Age", "600");

    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  // 3) 请求体解析：超过 64KB 由这里拦截。
  app.use(
    express.json({
      limit: limits.bodyLimitBytes,
      strict: true,
      type: "application/json",
    }),
  );

  // 4) 健康检查：不暴露任何环境变量、额度或模型状态。
  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  // 5) 对话接口。
  app.post("/chat", async (req, res, next) => {
    const startedAt = Date.now();
    try {
      if (!req.is("application/json")) {
        throw new AppError("Content-Type 必须是 application/json", ERROR_CODES.INVALID_REQUEST);
      }

      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new AppError("请求体必须是 JSON 对象", ERROR_CODES.INVALID_REQUEST);
      }

      const scene = validateScene(body.scene);
      // 消息数量、单条长度、总长度、role 白名单都在这里校验。
      const messages = normalizeMessages(body.messages, limits);

      const result = await generateReply({ scene, messages });
      const payload = assertReplyShape(result);

      logger.info("chat 完成", {
        scene,
        provider: payload.provider,
        fallback_level: payload.fallback_level,
        messages: messages.length,
        replyChars: Array.from(payload.reply).length,
        ms: Date.now() - startedAt,
      });

      res.json(payload);
    } catch (error) {
      next(error);
    }
  });

  // 6) 未知路由。
  app.use((req, res) => {
    sendError(res, 404, ERROR_CODES.INVALID_REQUEST, "接口不存在");
  });

  // 7) 统一错误处理：只输出安全文案，详情写内部日志。
  app.use((error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }

    // 请求体超限 / JSON 语法错误由 body-parser 抛出，带 type 标记。
    if (error?.type === "entity.too.large") {
      logger.warn("请求体超过大小限制", { method: req.method, path: req.path });
      sendError(res, 413, ERROR_CODES.INVALID_REQUEST, "请求体超过大小限制");
      return;
    }
    if (error?.type === "entity.parse.failed") {
      logger.warn("请求体不是合法 JSON", { method: req.method, path: req.path });
      sendError(res, 400, ERROR_CODES.INVALID_REQUEST, "请求体不是合法的 JSON");
      return;
    }
    if (error?.type === "encoding.unsupported" || error?.type === "charset.unsupported") {
      logger.warn("请求体编码不受支持", { method: req.method, path: req.path });
      sendError(res, 400, ERROR_CODES.INVALID_REQUEST, "请求体编码不受支持");
      return;
    }

    if (isAppError(error) && error.code === ERROR_CODES.INVALID_REQUEST) {
      const status = error.status === 403 ? 403 : 400;
      sendError(res, status, ERROR_CODES.INVALID_REQUEST, error.message);
      return;
    }

    // 其余错误一律 500，只记录安全元数据，不把 message / stack 返回客户端。
    const code = isAppError(error) ? error.code : ERROR_CODES.INTERNAL_ERROR;
    logger.error("未处理的内部错误", {
      code,
      provider: isAppError(error) ? error.provider : null,
      name: error?.name,
      method: req.method,
      path: req.path,
    });
    if (isAppError(error) && error.status && error.status >= 500 && error.status <= 599) {
      sendError(res, error.status, code, PUBLIC_MESSAGES[code] ?? PUBLIC_MESSAGES[ERROR_CODES.INTERNAL_ERROR]);
      return;
    }
    sendError(res, 500, ERROR_CODES.INTERNAL_ERROR, PUBLIC_MESSAGES[ERROR_CODES.INTERNAL_ERROR]);
  });

  return app;
}

/** 启动前检查明显错误的配置，避免带着通配符 CORS 跑起来。 */
export function validateStartupConfig({
  port = PORT,
  allowedOrigins = ALLOWED_ORIGINS,
  allowExtensionOrigins = ALLOW_CHROME_EXTENSION_ORIGINS,
  allowedExtensionIds = ALLOWED_EXTENSION_IDS,
  logger,
} = {}) {
  // 允许 0：由系统分配空闲端口，仅用于自动化测试。
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new AppError("PORT 必须是 0-65535 之间的整数", ERROR_CODES.INTERNAL_ERROR);
  }
  if (!Array.isArray(allowedOrigins) || allowedOrigins.length === 0) {
    throw new AppError("ALLOWED_ORIGINS 不能为空", ERROR_CODES.INTERNAL_ERROR);
  }
  if (allowedOrigins.some((item) => typeof item === "string" && item.trim() === "*")) {
    throw new AppError("ALLOWED_ORIGINS 不允许使用通配符 *", ERROR_CODES.INTERNAL_ERROR);
  }
  if (!process.env.ZHIHU_ACCESS_SECRET && !process.env.GLM_API_KEY) {
    logger?.warn?.("未检测到任何模型密钥，所有回复都会走本地预设");
  }
  if (allowExtensionOrigins && (!Array.isArray(allowedExtensionIds) || allowedExtensionIds.length === 0)) {
    logger?.warn?.(
      "已允许任意 chrome-extension:// 来源访问本机服务（仍只监听 127.0.0.1）；" +
        "如需收紧，请设置 ALLOWED_EXTENSION_IDS",
    );
  }
}

/** 启动 HTTP 服务（只监听 127.0.0.1）。 */
export function startServer(options = {}) {
  const {
    port = PORT,
    host = HOST,
    logger = createLogger(),
    app = createApp({ logger }),
  } = options;

  validateStartupConfig({ port, logger });

  const server = app.listen(port, host);

  server.on("listening", () => {
    const address = server.address();
    logger.info(`服务已启动：http://${host}:${typeof address === "object" ? address.port : port}`);
    logger.info("仅监听本机回环地址，公网与局域网无法直接访问");
  });

  server.on("error", (error) => {
    if (error?.code === "EADDRINUSE") {
      logger.error(`端口 ${port} 已被占用，请关闭占用程序或修改 .env 里的 PORT`);
    } else if (error?.code === "EACCES") {
      logger.error(`没有权限监听端口 ${port}`);
    } else {
      logger.error("服务启动失败", { code: error?.code });
    }
    process.exitCode = 1;
  });

  return server;
}

/** 判断当前文件是否被 node server.js 直接执行（而非被测试 import）。 */
function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(entry).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const logger = createLogger();
  try {
    const server = startServer({ logger });
    const shutdown = (signal) => {
      logger.info(`收到 ${signal}，正在关闭服务`);
      server.close(() => process.exit(0));
      // 兜底：3 秒内没关完就强制退出。
      setTimeout(() => process.exit(1), 3000).unref();
    };
    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  } catch (error) {
    logger.error("启动失败", { code: isAppError(error) ? error.code : error?.name });
    process.exitCode = 1;
  }
}
