/**
 * 集中配置。
 *
 * 原则：
 * 1. 所有超时、阈值、长度限制都在这里，避免散落在各模块里。
 * 2. 每一项都可以用环境变量覆盖，方便你自己调整而不用改代码。
 * 3. 这里不读取 .env 文件本身；.env 由 server.js 启动时通过 dotenv 加载。
 * 4. 没有密钥时不会报错，只会让对应 Provider 抛 PROVIDER_NOT_CONFIGURED。
 */

/** 读取整数环境变量；非法或缺失时使用默认值。min 允许 0（例如额度阈值）。 */
function readInt(name, fallback, min = 1) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < min) return fallback;
  return value;
}

/** 读取逗号分隔的字符串列表。 */
function readList(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const items = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : fallback;
}

export const HOST = "127.0.0.1";
export const PORT = readInt("PORT", 3210);

/** 知乎直答（官方文档：https://developer.zhihu.com/console/docs?key=zhida） */
export const ZHIHU = Object.freeze({
  baseUrl: process.env.ZHIHU_BASE_URL || "https://developer.zhihu.com",
  chatPath: "/v1/chat/completions",
  quotaPath: "/api/v1/quota",
  model: process.env.ZHIHU_MODEL || "zhida-fast-1p5",
  /** 额度接口中"直答"这一项的 APIID（官方文档已核实）。 */
  quotaApiId: "zhida_openai",
  timeoutMs: readInt("ZHIHU_TIMEOUT_MS", 5000),
  quotaTimeoutMs: readInt("ZHIHU_QUOTA_TIMEOUT_MS", 5000),
  /** 剩余次数 <= 阈值时跳过知乎。 */
  quotaThreshold: readInt("ZHIHU_QUOTA_THRESHOLD", 50, 0),
  /** 额度查询成功后的缓存时长：5 分钟。 */
  quotaCacheMs: readInt("ZHIHU_QUOTA_CACHE_MS", 5 * 60 * 1000),
  /** 额度查询失败后的短缓存：30 秒，避免反复打额度接口。 */
  quotaFailureCacheMs: readInt("ZHIHU_QUOTA_FAILURE_CACHE_MS", 30 * 1000),
});

/**
 * 智谱 GLM（官方文档：https://docs.bigmodel.cn/cn/guide/models/free/glm-4.7-flash）
 *
 * 默认模型用 glm-4-flash：同为免费模型，实测长期可用；
 * glm-4.7-flash 在高峰期经常返回 1305（平台过载），可通过 GLM_MODEL 切回。
 */
export const GLM = Object.freeze({
  baseUrl: process.env.GLM_BASE_URL || "https://open.bigmodel.cn/api/paas/v4",
  chatPath: "/chat/completions",
  model: process.env.GLM_MODEL || "glm-4-flash",
  /** 单次 API 请求超时：任务已开始执行后计时。 */
  requestTimeoutMs: readInt("GLM_TIMEOUT_MS", 12000),
  /** 队列等待超时：任务进入队列后迟迟没有开始执行时计时。 */
  queueTimeoutMs: readInt("GLM_QUEUE_TIMEOUT_MS", 20000),
  /**
   * 聊天请求超时：默认 20s。聊天是用户等待的前台交互，12s 在免费模型高峰期经常不够，
   * 会直接触发 fallback 让用户误以为“模型总是超时”。研究与长文仍用 requestTimeoutMs。
   */
  chatTimeoutMs: readInt("GLM_CHAT_TIMEOUT_MS", 20000),
  /** 并发上限：同时最多执行 1 个请求。 */
  concurrency: 1,
  /** 限流窗口内最多启动 2 个请求。 */
  intervalCap: 2,
  /** 限流窗口长度：1000ms。 */
  intervalMs: 1000,
  /**
   * GLM-4.7 系列默认开启思考，会明显增加延迟。
   * 默认关闭；需要深度思考时把 GLM_THINKING 设为 enabled。
   */
  thinking: process.env.GLM_THINKING === "enabled" ? "enabled" : "disabled",
  /**
   * 要求模型输出 JSON 对象（response_format）。默认开启；
   * 如果换成不支持该参数的模型，把 GLM_JSON_MODE 设为 off。
   */
  jsonMode: process.env.GLM_JSON_MODE !== "off",
});

/** 请求与上下文限制（6C 的 Express 输入校验会用到）。 */
export const LIMITS = Object.freeze({
  /** 请求体大小上限：64KB。 */
  bodyLimitBytes: 64 * 1024,
  /** 单次请求最多消息条数。 */
  maxMessages: 20,
  /** 单条消息最大字符数。 */
  maxMessageChars: 8000,
  /** 全部消息内容合计最大字符数。 */
  maxTotalChars: 20000,
  /** 模型回复的最大字符数（超过视为非法响应）。 */
  maxReplyChars: 1000,
});

/**
 * 单次聊天请求的服务端运行参数（阶段八新增）。
 *
 * deadlineMs：整个 /chat 请求的总时限。超过后中止正在进行的模型调用，
 *   返回 504 + 安全文案，避免前端无限等待、也避免额度被白白消耗。
 * dedupeWindowMs：同一会话、同一条消息在该窗口内重复到达时直接拒绝，
 *   不消耗模型额度（防止用户快速连点 / 前端重试）。
 * quotaCooldownMs：某 Provider 返回额度不足后，在冷却期内不再尝试它。
 * maxProviderAttempts：单次请求最多尝试几个 Provider（硬上限，防止无限降级）。
 */
export const CHAT = Object.freeze({
  deadlineMs: readInt("CHAT_DEADLINE_MS", 30000),
  dedupeWindowMs: readInt("CHAT_DEDUPE_WINDOW_MS", 2000),
  quotaCooldownMs: readInt("PROVIDER_QUOTA_COOLDOWN_MS", 60 * 1000),
  /** P1.9：限流冷却默认值（无 Retry-After 时使用）。 */
  rateLimitCooldownMs: readInt("PROVIDER_RATE_COOLDOWN_MS", 15 * 1000),
  /** P1.9：429 但无法区分限流/额度时的保守冷却。 */
  unknownRateCooldownMs: readInt("PROVIDER_UNKNOWN_RATE_COOLDOWN_MS", 10 * 1000),
  /** P1.9：任何冷却的硬上限，防止异常 Retry-After 造成超长不可用。 */
  maxCooldownMs: readInt("PROVIDER_MAX_COOLDOWN_MS", 5 * 60 * 1000),
  maxProviderAttempts: 2,
});

/**
 * 每次模型调用允许的最大输出 token 数（阶段八新增）。
 * 只作用于智谱 GLM：知乎直答的官方接口只接受 model/messages/stream 三个字段，
 * 多传字段会被判为非法参数，因此知乎侧继续只用 prompt 约束 + 事后长度校验。
 */
export const REPLY_MAX_TOKENS = Object.freeze({
  default: readInt("REPLY_MAX_TOKENS", 512),
  chat: readInt("REPLY_MAX_TOKENS_CHAT", 512),
  study: readInt("REPLY_MAX_TOKENS_STUDY", 1024),
  zhihu: readInt("REPLY_MAX_TOKENS_ZHIHU", 1200),
  task: readInt("REPLY_MAX_TOKENS_TASK", 512),
  knowledge: readInt("REPLY_MAX_TOKENS_KNOWLEDGE", 512),
  emotion: readInt("REPLY_MAX_TOKENS_EMOTION", 512),
});

/**
 * 后端上下文预算（阶段八新增，第二道保险）。
 *
 * 前端已经按「8 轮 / 12000 字符」裁剪过一次；这里再按 token 预算做一次
 * 保守裁剪，防止有人绕过前端直接调用 /chat 把超长历史塞进来。
 * 中文按 1 字符 ≈ 1 token 保守估算，宁可少发也不超预算。
 */
export const CONTEXT = Object.freeze({
  budgetTokens: readInt("CONTEXT_BUDGET_TOKENS", 6000),
  /** 保留的最近对话轮数上限（一轮 = 1 条 user + 1 条 assistant）。 */
  maxRounds: readInt("CONTEXT_MAX_ROUNDS", 8),
  /** 每条消息的固定开销（role 等结构字段的粗略折算）。 */
  perMessageOverhead: 4,
});

/**
 * 阶段十：长文本总结预算。
 *
 * 字符数不是 Token 数：这里的 charsPerToken 只用于保守估算，响应中必须标注
 * estimated；供应商返回真实 usage 时才写入真实 token 统计。
 */
export const SUMMARY = Object.freeze({
  maxInputChars: 60000,
  bodyLimitBytes: 256 * 1024,
  charsPerToken: 1.5,
  directMaxTokens: 3800,
  directMaxChars: 6000,
  chunkChars: 4200,
  chunkOverlapChars: 180,
  maxChunks: 14,
  maxCalls: 18,
  chunkRetries: 1,
  chunkMaxTokens: 700,
  aggregateMaxTokens: 1000,
  deadlineMs: 150000,
});

/** 阶段十三语义记忆专项：只接受短文本 + 少量上下文和旧记忆。 */
export const MEMORY = Object.freeze({
  /** POST /memory/analyze 的独立请求体上限（32KB）。 */
  bodyLimitBytes: 32 * 1024,
  maxTextChars: 1000,
  maxRecentMessages: 6,
  maxRecentMessageChars: 500,
  maxRelatedMemories: 10,
  maxMemoryChars: 220,
  maxCandidates: 5,
  maxTokens: 700,
  deadlineMs: 20000,
  /** 模型置信度低于该值时，候选仍然展示但强制需要确认。 */
  minConfidence: 0.35,
});

/**
 * 阶段二十四：会话上下文管理。
 *
 * 只服务普通聊天；Agent Runtime 的工具上下文保持独立。
 * 上下文文件属于本地用户数据，发布包必须排除 .data。
 */
export const CONTEXT_MANAGEMENT = Object.freeze({
  enabled: process.env.CONTEXT_MANAGEMENT !== "off",
  /** 相对 agent-core 目录。 */
  dir: process.env.CONTEXT_STORE_DIR || ".data/conversations",
  maxMessages: readInt("CONTEXT_MAX_MESSAGES", 2000),
  maxFileBytes: readInt("CONTEXT_MAX_FILE_BYTES", 8 * 1024 * 1024),
  maxConversations: readInt("CONTEXT_MAX_CONVERSATIONS", 100),
  /** 模型未声明窗口时的保守默认值，不用于宣称真实模型上限。 */
  defaultContextTokens: readInt("CONTEXT_DEFAULT_WINDOW", 8192),
  defaultMaxOutputTokens: readInt("CONTEXT_DEFAULT_OUTPUT", 1200),
  safetyTokens: readInt("CONTEXT_SAFETY_TOKENS", 800),
  systemTokens: readInt("CONTEXT_SYSTEM_TOKENS", 900),
  historyRatio: 0.55,
  summaryRatio: 0.25,
  taskRatio: 0.1,
  currentReserveTokens: 200,
  summaryTriggerMessages: readInt("CONTEXT_SUMMARY_TRIGGER_MESSAGES", 12),
  summaryTriggerTokens: readInt("CONTEXT_SUMMARY_TRIGGER_TOKENS", 1200),
  recentKeepMessages: readInt("CONTEXT_RECENT_KEEP", 6),
  maxPromptMessages: readInt("CONTEXT_MAX_PROMPT_MESSAGES", 60),
  summaryMaxTokens: readInt("CONTEXT_SUMMARY_MAX_TOKENS", 1000),
  summaryTimeoutMs: readInt("CONTEXT_SUMMARY_TIMEOUT_MS", 45000),
  summaryMaxChars: readInt("CONTEXT_SUMMARY_MAX_CHARS", 1800),
  taskMaxChars: readInt("CONTEXT_TASK_MAX_CHARS", 600),
});

/** 统计数据的落盘位置（相对 agent-core 目录）。 */
export const STATS = Object.freeze({
  file: process.env.STATS_FILE || ".data/stats.json",
  /** 写盘失败最多重试 1 次；统计失败绝不影响聊天。 */
  flushRetries: 1,
});

/** 允许出现在 messages 里的角色。 */
export const ALLOWED_ROLES = Object.freeze(["system", "user", "assistant"]);

/** 允许访问本地 Agent Core 的来源白名单（不能用 *）。 */
export const ALLOWED_ORIGINS = Object.freeze(
  readList("ALLOWED_ORIGINS", ["https://www.zhihu.com"]),
);

/**
 * 是否允许浏览器扩展来源（chrome-extension://）访问本机服务。
 *
 * 背景：Chrome/Edge MV3 的 Service Worker 请求本机地址时，实测会带
 * `Origin: chrome-extension://<扩展ID>`；未打包扩展的 ID 由加载路径派生，
 * 无法提前写进 .env。因此这里默认放行该协议来源，并仍然精确回显真实
 * Origin，绝不使用 `*`。
 *
 * 如需收紧，可设置 ALLOWED_EXTENSION_IDS（逗号分隔）只允许指定扩展，
 * 或设置 ALLOW_CHROME_EXTENSION_ORIGINS=off 完全关闭。
 */
export const ALLOW_CHROME_EXTENSION_ORIGINS =
  String(process.env.ALLOW_CHROME_EXTENSION_ORIGINS || "").trim().toLowerCase() !== "off";

/** 可选的扩展 ID 白名单；为空表示不限制具体扩展 ID（仍只限 chrome-extension 协议）。 */
export const ALLOWED_EXTENSION_IDS = Object.freeze(
  readList("ALLOWED_EXTENSION_IDS", []),
);

/**
 * 九种桌宠姿态白名单。
 * 与浏览器扩展 js/pet-state.js 中的实际姿态完全一致，不得擅自增加。
 */
export const PET_STATES = Object.freeze([
  "idle",
  "observing",
  "thinking",
  "focus",
  "happy_wave",
  "worried_hold",
  "tired",
  "rest",
  "note_push",
]);
