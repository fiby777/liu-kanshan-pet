/**
 * 记忆更新候选的纯函数工具（阶段十三语义专项）。
 *
 * 约束：模型只提案；本模块只构造/校验候选，不读写存储。
 * 正式写入必须由前端在用户确认后调用 applyUpdateToMemories 的结果完成。
 */

import { createHash } from "node:crypto";

export const UPDATE_RELATIONS = Object.freeze([
  "add",
  "replace",
  "refine",
  "conflict",
  "temporary",
  "none",
]);

const UPDATE_ACTIONS = new Set(["replace", "refine", "conflict"]);

export function normalizeRelation(value) {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (raw === "supplement" || raw === "update" || raw === "modify") return "refine";
  if (raw === "correct" || raw === "change") return "replace";
  if (raw === "conflicting") return "conflict";
  if (UPDATE_RELATIONS.includes(raw)) return raw;
  return "add";
}

export function isUpdateRelation(value) {
  return UPDATE_ACTIONS.has(normalizeRelation(value));
}

export function fingerprintOf(parts) {
  const input = parts.map((part) => String(part ?? "")).join("\u0000");
  return createHash("sha256").update(input).digest("hex").slice(0, 20);
}

export function createUpdateCandidate({ relation, memory, candidate, now = new Date() }) {
  const normalized = normalizeRelation(relation);
  if (!UPDATE_ACTIONS.has(normalized)) return null;
  if (!memory || typeof memory.id !== "string" || !memory.id) return null;
  const newContent = String(candidate?.new_content || candidate?.content || "").trim();
  if (newContent.length < 4) return null;

  const oldContent = String(memory.content || "").trim();
  const fingerprint = fingerprintOf([
    "update",
    normalized,
    memory.id,
    newContent,
    oldContent,
  ]);

  return {
    id: `upd_${fingerprint}`,
    action: normalized,
    relation: normalized,
    target_memory_id: memory.id,
    category: memory.category || "preference",
    old_content: oldContent,
    new_content: newContent,
    reason: String(candidate?.reason || candidate?.semantic_summary || "").slice(0, 240),
    confidence: clamp01(candidate?.confidence, 0.6),
    evidence: normalizeEvidence(candidate?.evidence),
    source_text: String(candidate?.source_text || "").slice(0, 300),
    source: "semantic_model",
    needs_confirmation: true,
    created_at: now.toISOString(),
    status: "pending",
    fingerprint,
  };
}

export function validateUpdateCandidate(update, memories = []) {
  if (!update || typeof update !== "object") return null;
  const relation = normalizeRelation(update.relation || update.action);
  if (!isUpdateRelation(relation)) return null;
  const target = (Array.isArray(memories) ? memories : []).find(
    (memory) => memory && memory.id === update.target_memory_id,
  );
  if (!target) return null;
  const newContent = String(update.new_content || "").trim();
  if (newContent.length < 4 || newContent.length > 300) return null;
  return {
    ...update,
    action: relation,
    relation,
    category: target.category || update.category || "preference",
    old_content: String(target.content || "").trim(),
    new_content: newContent,
    needs_confirmation: true,
    status: "pending",
  };
}

export function mergeUpdateCandidates(updates) {
  const seen = new Set();
  const output = [];
  for (const update of Array.isArray(updates) ? updates : []) {
    if (!update || !update.fingerprint) continue;
    if (seen.has(update.fingerprint)) continue;
    seen.add(update.fingerprint);
    output.push(update);
  }
  return output;
}

/**
 * 纯函数：把一条已确认的更新应用到记忆数组，返回新数组。
 * replace/refine/conflict：替换内容并保留最多 5 条 history。
 */
export function applyUpdateToMemories(memories, update, now = new Date()) {
  const list = Array.isArray(memories) ? memories.map((item) => ({ ...item })) : [];
  if (!update || !update.target_memory_id) return list;
  const index = list.findIndex((memory) => memory.id === update.target_memory_id);
  if (index < 0) return list;
  const target = list[index];
  const newContent = String(update.new_content || "").trim();
  if (newContent.length < 4) return list;

  const oldContent = String(target.content || "");
  const history = Array.isArray(target.history) ? target.history.slice(-4) : [];
  history.push({
    content: oldContent,
    summary: target.summary || oldContent.slice(0, 80),
    updated_at: now.toISOString(),
    reason: String(update.reason || "用户确认更新").slice(0, 240),
  });

  list[index] = {
    ...target,
    content: newContent.slice(0, 300),
    summary: String(update.summary || newContent).slice(0, 80),
    category: update.category || target.category,
    source: "user_confirmed",
    updated_at: now.toISOString(),
    history,
  };
  return list;
}

function clamp01(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(1, Math.max(0, number));
}

function normalizeEvidence(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => typeof item === "string")
    .map((item) => item.trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, 5);
}
