/**
 * 阶段三十五：统一知识资产模型。
 *
 * 所有收藏、卡片、专题、标签、研究报告、图谱关系都使用这里的数据结构。
 * 设计原则：统一基础字段 + 类型专属 metadata；不把关系塞进自由 JSON。
 */
import { randomUUID } from "node:crypto";

import { normalizeZhihuUrl, parseZhihuUrl } from "../zhihu/url.js";

export const KB_SCHEMA_VERSION = 2;

export const ASSET_TYPES = Object.freeze([
  "zhihu_question",
  "zhihu_answer",
  "zhihu_article",
  "web_article",
  "note",
  "card",
  "viewpoint",
  "evidence",
  "research_report",
  "research_result",
  "learning_summary",
  "manual",
  "source",
]);

export const ASSET_TYPE_LABELS = Object.freeze({
  zhihu_question: "知乎问题",
  zhihu_answer: "知乎回答",
  zhihu_article: "知乎专栏",
  web_article: "网页文章",
  note: "知识笔记",
  card: "知识卡片",
  viewpoint: "观点",
  evidence: "证据",
  research_report: "研究报告",
  research_result: "研究成果",
  learning_summary: "学习总结",
  manual: "手动内容",
  source: "来源",
});

export const RELATION_TYPES = Object.freeze([
  "related",
  "supports",
  "opposes",
  "supplements",
  "prerequisite",
  "follow_up",
  "causes",
  "same_topic",
  "derived_from",
  "cites",
  "evidence_for",
  "evidence_against",
  "contains_claim",
  "contradicts",
  "related_to",
]);

export const RELATION_LABELS = Object.freeze({
  related: "相关",
  supports: "支持观点",
  opposes: "反对观点",
  supplements: "补充说明",
  prerequisite: "前置知识",
  follow_up: "后续知识",
  causes: "因果关系",
  same_topic: "同一主题",
  derived_from: "来源于",
  cites: "引用",
  evidence_for: "证据支持",
  evidence_against: "证据反驳",
  contains_claim: "包含观点",
  contradicts: "相互矛盾",
  related_to: "相关",
});

export const EVIDENCE_STATUSES = Object.freeze(["unknown", "cited", "verified", "disputed", "inferred"]);
export const KB_LIMITS = Object.freeze({
  assets: 2000,
  topics: 200,
  tags: 500,
  relations: 4000,
  title: 240,
  summary: 1200,
  content: 60000,
  note: 2000,
  description: 2000,
  query: 300,
  pageSize: 100,
});

function text(value, max) {
  return String(value == null ? "" : value).replace(/\r\n?/g, "\n").trim().slice(0, max);
}

function iso(value, fallback) {
  const date = new Date(value || fallback || Date.now());
  return Number.isNaN(date.getTime()) ? new Date(fallback || Date.now()).toISOString() : date.toISOString();
}

export function makeId(prefix) {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
}

export function normalizeUrl(value) {
  const raw = text(value, 2000);
  if (!raw) return "";
  try {
    const parsed = parseZhihuUrl(raw);
    if (parsed.ok) return parsed.canonicalUrl;
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    url.hash = "";
    for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "share_code", "s_r"]) {
      url.searchParams.delete(key);
    }
    return url.toString();
  } catch (_) {
    return "";
  }
}

export function normalizeSource(raw = {}) {
  const item = raw && typeof raw === "object" ? raw : {};
  const url = normalizeUrl(item.url || item.sourceUrl || item.source_url);
  const zhihu = url ? parseZhihuUrl(url) : { ok: false };
  return {
    type: text(item.type || item.sourceType || item.source_type, 40) || (zhihu.ok ? "zhihu" : "web"),
    url,
    title: text(item.title || item.sourceTitle || item.source_title, KB_LIMITS.title),
    author: text(item.author || item.authorName, 120),
    sourceId: text(item.sourceId || item.source_id || item.contentId || item.content_id || (zhihu.ok ? zhihu.contentId : ""), 120),
    method: text(item.method || item.sourceMethod || item.source_method, 40) || "unknown",
  };
}

export function normalizeTag(raw = {}, now = Date.now) {
  const item = raw && typeof raw === "object" ? raw : {};
  const name = text(item.name || item.tag || item.title, 60);
  if (!name) return null;
  return {
    id: text(item.id, 80).match(/^tag_[a-z0-9]{8,40}$/) ? item.id : makeId("tag"),
    name,
    normalized: text(item.normalized, 60) || name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim(),
    description: text(item.description, 400),
    color: text(item.color, 30),
    createdAt: iso(item.createdAt, now()),
    updatedAt: iso(item.updatedAt, now()),
  };
}

export function normalizeTopic(raw = {}, now = Date.now) {
  const item = raw && typeof raw === "object" ? raw : {};
  const name = text(item.name || item.title, 80);
  if (!name) return null;
  const parentId = text(item.parentId || item.parent_id, 80);
  return {
    id: text(item.id, 80).match(/^topic_[a-z0-9]{8,40}$/) ? item.id : makeId("topic"),
    name,
    description: text(item.description, KB_LIMITS.description),
    parentId: parentId || null,
    sort: Number.isFinite(Number(item.sort)) ? Number(item.sort) : 0,
    createdAt: iso(item.createdAt, now()),
    updatedAt: iso(item.updatedAt, now()),
    archivedAt: item.archivedAt ? iso(item.archivedAt) : null,
  };
}

export function normalizeRelation(raw = {}, now = Date.now) {
  const item = raw && typeof raw === "object" ? raw : {};
  const fromId = text(item.fromId || item.from_id, 80);
  const toId = text(item.toId || item.to_id, 80);
  const type = text(item.type || item.relationType, 40).toLowerCase();
  if (!fromId || !toId || fromId === toId || !RELATION_TYPES.includes(type)) return null;
  const confidence = String(item.confidence || "unknown").toLowerCase();
  const method = String(item.method || item.relationMethod || (item.source === "user" ? "manual" : "rule")).toLowerCase();
  const status = String(item.status || (item.confirmed === false ? "candidate" : "inferred")).toLowerCase();
  const rawScore = Number(item.confidenceScore ?? item.confidence_score);
  const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(1, rawScore)) : ({ high: 0.85, medium: 0.6, low: 0.3 }[confidence] ?? null);
  const evidenceIds = Array.from(new Set((Array.isArray(item.evidenceIds) ? item.evidenceIds : []).map((id) => text(id, 80)).filter(Boolean))).slice(0, 50);
  return {
    id: text(item.id, 80).match(/^rel_[a-z0-9]{8,40}$/) ? item.id : makeId("rel"),
    fromId,
    toId,
    type,
    description: text(item.description, 600),
    source: text(item.source, 80) || method,
    method: ["rule", "model", "manual", "import"].includes(method) ? method : "rule",
    status: ["verified", "inferred", "candidate", "unsupported"].includes(status) ? status : "inferred",
    confidence: ["high", "medium", "low", "unknown"].includes(confidence) ? confidence : "unknown",
    confidenceScore: score,
    evidenceIds,
    explanation: text(item.explanation, 1000),
    aiGenerated: Boolean(item.aiGenerated || item.ai_generated),
    confirmed: item.confirmed !== false,
    createdAt: iso(item.createdAt, now()),
    updatedAt: iso(item.updatedAt, now()),
  };
}

export function normalizeAsset(raw = {}, now = Date.now) {
  const item = raw && typeof raw === "object" ? raw : {};
  const type = ASSET_TYPES.includes(item.type || item.assetType) ? (item.type || item.assetType) : "manual";
  const source = normalizeSource(item.source || {});
  const title = text(item.title, KB_LIMITS.title) || source.title || "未命名知识";
  const content = text(item.content || item.body, KB_LIMITS.content);
  const summary = text(item.summary || item.excerpt || content.slice(0, 300), KB_LIMITS.summary);
  const tags = Array.from(new Set((Array.isArray(item.tags) ? item.tags : []).map((tag) => text(tag, 80)).filter(Boolean))).slice(0, 40);
  const topicIds = Array.from(new Set((Array.isArray(item.topicIds) ? item.topicIds : item.topicId ? [item.topicId] : []).map((id) => text(id, 80)).filter(Boolean))).slice(0, 20);
  const relatedIds = Array.from(new Set((Array.isArray(item.relatedIds) ? item.relatedIds : []).map((id) => text(id, 80)).filter(Boolean))).slice(0, 100);
  const confidence = String(item.confidence || "unknown").toLowerCase();
  const evidenceStatus = String(item.evidenceStatus || item.evidence_status || "unknown").toLowerCase();
  const createdAt = iso(item.createdAt, now());
  return {
    id: text(item.id, 80).match(/^kb_[a-z0-9]{8,40}$/) ? item.id : makeId("kb"),
    version: KB_SCHEMA_VERSION,
    type,
    typeLabel: ASSET_TYPE_LABELS[type] || "知识",
    title,
    summary,
    content,
    source,
    tags,
    topicIds,
    relatedIds,
    note: text(item.note, KB_LIMITS.note),
    favoriteAt: item.favoriteAt ? iso(item.favoriteAt) : createdAt,
    createdAt,
    updatedAt: iso(item.updatedAt, now()),
    deletedAt: item.deletedAt ? iso(item.deletedAt) : null,
    confidence: ["high", "medium", "low", "unknown"].includes(confidence) ? confidence : "unknown",
    evidenceStatus: EVIDENCE_STATUSES.includes(evidenceStatus) ? evidenceStatus : "unknown",
    status: text(item.status, 30) || "active",
    metadata: item.metadata && typeof item.metadata === "object" ? item.metadata : {},
  };
}

export function assetKey(asset) {
  const source = normalizeSource(asset.source || {});
  if (source.url) return `${asset.type}|${source.url}`;
  if (source.sourceId) return `${asset.type}|${source.sourceId}`;
  return `${asset.type}|${String(asset.title || "").normalize("NFKC").toLowerCase()}`;
}

export function assetSearchText(asset, topicNames = [], tagNames = []) {
  return [
    asset.title, asset.summary, asset.content, asset.note,
    asset.source?.title, asset.source?.author, asset.source?.url,
    ...(topicNames || []), ...(tagNames || []),
  ].filter(Boolean).join("\n");
}

export function migrateState(raw = {}, now = Date.now) {
  const item = raw && typeof raw === "object" ? raw : {};
  const previousVersion = Number(item.version) || 1;
  const state = normalizeState(item, now);
  if (previousVersion < 2) {
    for (const relation of state.relations) {
      if (!relation.method) relation.method = relation.source === "user" ? "manual" : "rule";
      if (!relation.status) relation.status = relation.confirmed === false ? "candidate" : "inferred";
      if (!relation.explanation) relation.explanation = relation.description || "";
      if (relation.confidenceScore == null) {
        relation.confidenceScore = { high: 0.85, medium: 0.6, low: 0.3 }[relation.confidence] ?? null;
      }
    }
    for (const asset of state.assets) {
      if (asset.type === "evidence" && !asset.metadata?.schemaVersion) {
        asset.metadata = { ...(asset.metadata || {}), schemaVersion: 2, migration: "v1->v2" };
      }
    }
  }
  return { ...state, version: KB_SCHEMA_VERSION, migratedFrom: previousVersion < 2 ? previousVersion : item.migratedFrom || null };
}

export function normalizeState(raw = {}, now = Date.now) {
  const item = raw && typeof raw === "object" ? raw : {};
  const assets = (Array.isArray(item.assets) ? item.assets : []).map((asset) => normalizeAsset(asset, now)).slice(0, KB_LIMITS.assets);
  const topics = (Array.isArray(item.topics) ? item.topics : []).map((topic) => normalizeTopic(topic, now)).filter(Boolean).slice(0, KB_LIMITS.topics);
  const tags = (Array.isArray(item.tags) ? item.tags : []).map((tag) => normalizeTag(tag, now)).filter(Boolean).slice(0, KB_LIMITS.tags);
  const relations = (Array.isArray(item.relations) ? item.relations : []).map((relation) => normalizeRelation(relation, now)).filter(Boolean).slice(0, KB_LIMITS.relations);
  return {
    version: KB_SCHEMA_VERSION,
    migratedFrom: Number(item.migratedFrom) || null,
    assets,
    topics,
    tags,
    relations,
    updatedAt: iso(item.updatedAt, now()),
  };
}

export function createEmptyState(now = Date.now) {
  return { version: KB_SCHEMA_VERSION, assets: [], topics: [], tags: [], relations: [], updatedAt: new Date(now()).toISOString() };
}

export const internal = Object.freeze({ text, iso });
