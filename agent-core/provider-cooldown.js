/**
 * Provider 冷却注册表（P1.10）。
 *
 * 背景：P1.9 的冷却逻辑只存在于 /chat 的 `createGenerateReply()` 闭包内，
 * 知识分析、Agent、阅读、上下文摘要等路径各自直接调用 ModelManager，
 * 既不查询也不写入冷却，导致“/chat 已冷却，其他链路仍立刻打同一个模型”。
 *
 * 本模块把“冷却事实”抽成可查询的注册表，供 /chat 与 ModelManager 共享：
 * - 写入策略复用 `rate-limit-recovery.js`（cooldownForError + mergeCooldown），
 *   不复制任何时长规则；
 * - 只接受白名单 Provider（glm / zhihu），避免任意名称写入冷却表；
 * - 到期读时惰性删除，成功时显式清除。
 */

import { CHAT } from "./config.js";
import { cooldownForError, mergeCooldown } from "./rate-limit-recovery.js";
import { ERROR_CODES } from "./providers/errors.js";

/** 允许进入冷却表的 Provider（知乎直答是独立辅助服务，也按 provider 维度冷却）。 */
export const KNOWN_PROVIDER_IDS = Object.freeze(["glm", "zhihu"]);

/** 冷却原因到诊断类别的映射，供 Manager 汇总 attempts 使用。 */
export const COOLDOWN_CATEGORIES = Object.freeze({
  [ERROR_CODES.QUOTA_EXCEEDED]: "QUOTA_EXCEEDED",
  [ERROR_CODES.RATE_LIMITED]: "RATE_LIMITED",
  [ERROR_CODES.UNKNOWN_RATE_OR_QUOTA]: "UNKNOWN_RATE_OR_QUOTA",
});

/**
 * 创建冷却注册表。
 *
 * @param {{
 *   now?: () => number,
 *   defaults?: {quotaCooldownMs?:number, rateLimitCooldownMs?:number, unknownRateCooldownMs?:number, maxCooldownMs?:number},
 * }} [options]
 */
export function createCooldownRegistry(options = {}) {
  const now = typeof options.now === "function" ? options.now : Date.now;
  const defaults = {
    quotaCooldownMs: options.defaults?.quotaCooldownMs ?? CHAT.quotaCooldownMs,
    rateLimitCooldownMs: options.defaults?.rateLimitCooldownMs ?? CHAT.rateLimitCooldownMs,
    unknownRateCooldownMs: options.defaults?.unknownRateCooldownMs ?? CHAT.unknownRateCooldownMs,
    maxCooldownMs: options.defaults?.maxCooldownMs ?? CHAT.maxCooldownMs,
  };

  /**
   * @type {Map<string, {untilMs:number, durationMs:number, source:string, reason:string}>}
   */
  const entries = new Map();
  /** 半开状态：冷却刚到期时只放行一个探测请求，避免到期瞬间的并发冲击。 */
  const halfOpen = new Map();

  function isKnown(providerId) {
    return typeof providerId === "string" && KNOWN_PROVIDER_IDS.includes(providerId);
  }

  /**
   * 读取冷却；已到期则删除并返回 null（恢复即在此发生）。
   * 返回副本：调用方不能通过修改返回值影响内部状态（P1.12）。
   */
  function get(providerId) {
    if (!isKnown(providerId)) return null;
    const entry = entries.get(providerId);
    if (!entry) return null;
    if (entry.untilMs <= now()) {
      entries.delete(providerId);
      // 冷却到期：进入半开，只允许一个探测请求先验证上游是否恢复。
      halfOpen.set(providerId, { probeActive: false });
      return null;
    }
    return { ...entry };
  }

  /**
   * 调用前申请许可（P1.11）。返回 token，成功/失败后必须 endCall 归还。
   * - 冷却中：{ ok:false, reason:"cooling", entry }
   * - 半开且已有探测在跑：{ ok:false, reason:"half_open_busy" }
   * - 半开首个请求：{ ok:true, probe:true }
   * - 正常：{ ok:true, probe:false }
   * 未知 Provider 不参与冷却，直接放行（保持既有自定义 Provider 行为）。
   */
  function beginCall(providerId, { bypass = false } = {}) {
    if (!isKnown(providerId)) return { ok: true, probe: false, provider: providerId, known: false };
    if (bypass) {
      // 受控重试（如已按 Retry-After 等待过）：不参与半开竞争，但保留“可清理调用前冷却”的事件锚点。
      return { ok: true, probe: false, bypass: true, provider: providerId, known: true, permitId: null, startedSeq: eventSeq, ended: false };
    }
    const entry = entries.get(providerId);
    if (entry) {
      if (entry.untilMs > now()) {
        return { ok: false, reason: "cooling", provider: providerId, entry: { ...entry } };
      }
      entries.delete(providerId);
      halfOpen.set(providerId, { probeActive: false });
    }
    const state = halfOpen.get(providerId);
    if (state) {
      if (state.probeActive) return { ok: false, reason: "half_open_busy", provider: providerId };
      state.probeActive = true;
      return { ok: true, probe: true, provider: providerId, known: true, permitId: nextPermitId(), startedSeq: eventSeq, ended: false };
    }
    return { ok: true, probe: false, provider: providerId, known: true, permitId: nextPermitId(), startedSeq: eventSeq, ended: false };
  }

  let permitSeq = 0;
  function nextPermitId() {
    permitSeq += 1;
    return permitSeq;
  }

  /** 单调事件序号：区分“调用开始前写入的冷却”和“调用期间新写入的冷却”。 */
  let eventSeq = 0;
  function nextSeq() {
    eventSeq += 1;
    return eventSeq;
  }

  /**
   * 归还许可（P1.12 收紧）：
   * - 只有真正持有半开探测许可的 token 才会改动 HALF_OPEN 状态；
   *   普通请求（probe=false）即使成功，也不能释放/结束别人的探测许可。
   * - token 单次有效：重复 endCall 直接忽略，避免迟到的重复释放清除新冷却。
   * - 探测成功 → CLOSED；探测失败/取消/超时 → 仅释放探测标记，冷却由 record() 决定。
   */
  function endCall(token, { success = false } = {}) {
    if (!token || !token.known || token.ended) return false;
    token.ended = true;
    const providerId = token.provider;
    if (success) {
      const entry = entries.get(providerId);
      // 只清理“本次调用开始之前”的冷却；调用期间其他请求刚写入的冷却必须保留。
      if (entry && entry.recordSeq <= token.startedSeq) entries.delete(providerId);
    }
    if (!token.probe) return false;
    const state = halfOpen.get(providerId);
    if (state) {
      state.probeActive = false;
      if (success) halfOpen.delete(providerId);
    }
    return true;
  }

  function halfOpenState(providerId) {
    return halfOpen.get(providerId) ? { ...halfOpen.get(providerId) } : null;
  }

  function isCooling(providerId) {
    return get(providerId) !== null;
  }

  /**
   * 根据错误写入冷却。非白名单 Provider、不可冷却错误（取消/鉴权/网络/超时）
   * 都不会产生条目。
   * @returns {{entry: object|null, ignored: string|null, mergedFromShorter?: boolean}}
   */
  function record(error, providerId) {
    if (!isKnown(providerId)) return { entry: null, ignored: "unknown_provider" };
    const decision = cooldownForError(error, { now: now(), defaults });
    if (!decision.cool) return { entry: null, ignored: "not_coolable" };
    const merged = Object.freeze({ ...mergeCooldown(entries.get(providerId), decision), recordSeq: nextSeq() });
    entries.set(providerId, merged);
    return { entry: merged, ignored: null, mergedFromShorter: merged !== decision };
  }

  /** 成功调用后清除该 Provider 的冷却，保证“恢复”可观察。 */
  function markSuccess(providerId) {
    if (!isKnown(providerId)) return false;
    return entries.delete(providerId);
  }

  function clear(providerId) {
    if (!isKnown(providerId)) return false;
    return entries.delete(providerId);
  }

  /** 只读快照（不含任何请求内容/密钥），用于诊断与测试。 */
  function snapshot() {
    const at = now();
    const list = [];
    for (const [providerId, entry] of entries) {
      if (entry.untilMs <= at) {
        entries.delete(providerId);
        continue;
      }
      list.push({
        provider: providerId,
        reason: entry.reason,
        source: entry.source,
        durationMs: entry.durationMs,
        remainingMs: Math.max(0, entry.untilMs - at),
      });
    }
    return { at, entries: list };
  }

  return { get, isCooling, record, markSuccess, clear, snapshot, defaults, isKnown, beginCall, endCall, halfOpenState };
}

/**
 * 进程级共享注册表：生产环境的 /chat 与 ModelManager 共用同一份冷却事实。
 * 测试应各自 `createCooldownRegistry()`，避免用例互相污染。
 */
export const sharedCooldownRegistry = createCooldownRegistry();