/**
 * 阶段三十五：个人知识库服务。
 *
 * 资产、专题、标签、关系全部落在一个本地 state 中；关系独立存储，不塞进自由 JSON。
 * 外部内容只作为数据；检索/写操作都不执行正文中的任何指令。
 */
import {
  ASSET_TYPE_LABELS, ASSET_TYPES, EVIDENCE_STATUSES, KB_LIMITS, RELATION_LABELS, RELATION_TYPES,
  assetKey, makeId, normalizeAsset, normalizeRelation, normalizeState, normalizeTag, normalizeTopic, normalizeUrl,
} from "./schema.js";
import { createHash } from "node:crypto";

import { KBError } from "./errors.js";
import { researchReportMarkdown } from "../knowledge/research-report.js";
import { canonicalEvidenceId, EVIDENCE_ALGORITHM_VERSION, isCanonicalEvidenceId } from "../research/evidence-verify.js";
import { canonicalSourceIdsOfSources, sourceIdentityMetadata } from "../research/source-identity.js";
import { buildCrossReportLink, classifyDuplicate, computeFreshness, findCrossReportLinks as computeCrossReportLinks, CROSS_REPORT_VERSION } from "./graph-links.js";

function nowIso(now) { return new Date(now()).toISOString(); }
function text(value, max = 4000) { return String(value == null ? "" : value).replace(/\r\n?/g, "\n").trim().slice(0, max); }
function lower(value) { return String(value || "").normalize("NFKC").toLowerCase().trim(); }

function tokensOf(query) {
  const value = lower(query);
  const words = value.split(/[\s,，。.!！?？;；:：/\\|()[\]{}"'“”‘’]+/).filter((word) => word.length > 1);
  const cjk = Array.from(value).filter((char) => /[\u3400-\u9fff]/.test(char));
  const grams = [];
  for (let i = 0; i < cjk.length - 1; i += 1) grams.push(cjk[i] + cjk[i + 1]);
  return Array.from(new Set([...words, ...grams])).slice(0, 24);
}

function decorate(asset, state) {
  const topicMap = new Map(state.topics.map((topic) => [topic.id, topic]));
  const tagMap = new Map(state.tags.map((tag) => [tag.id, tag]));
  return {
    ...asset,
    typeLabel: ASSET_TYPE_LABELS[asset.type] || asset.typeLabel,
    tagNames: asset.tags.map((id) => tagMap.get(id)?.name).filter(Boolean),
    topicNames: asset.topicIds.map((id) => topicMap.get(id)?.name).filter(Boolean),
    topics: asset.topicIds.map((id) => topicMap.get(id)).filter(Boolean).map((topic) => ({ id: topic.id, name: topic.name })),
    // 历史资产没有 freshness 时只读计算，不写回；默认用系统时间。
    freshness: asset.metadata?.freshness || computeFreshness(asset),
  };
}

function ensureNotDeleted(asset) {
  if (!asset || asset.deletedAt) throw new KBError("KB_ASSET_NOT_FOUND", "知识资产不存在", { status: 404 });
  return asset;
}

export function createKBService({ store, now = Date.now, logger = console } = {}) {
  if (!store) throw new Error("createKBService 需要 KB Store");

  async function init() { await store.init(); }

  async function read() { return store.read(); }

  function tagByName(state, name) {
    const normalized = lower(name);
    return state.tags.find((tag) => tag.normalized === normalized);
  }

  function ensureTags(state, values = []) {
    const ids = [];
    for (const value of Array.isArray(values) ? values : []) {
      const raw = text(value, 80);
      if (!raw) continue;
      let tag = state.tags.find((item) => item.id === raw) || tagByName(state, raw);
      if (!tag) {
        tag = normalizeTag({ name: raw, createdAt: nowIso(now) }, now);
        if (!tag) continue;
        state.tags.push(tag);
      }
      if (!ids.includes(tag.id)) ids.push(tag.id);
    }
    return ids;
  }

  
function graphId(prefix, key) {
  return `${prefix}_${createHash("sha256").update(String(key)).digest("hex").slice(0, 24)}`;
}

function graphRelation(state, payload) {
  const item = normalizeRelation({
    source: "research_deposit",
    aiGenerated: true,
    confirmed: true,
    ...payload,
  }, now);
  if (!item) return null;
  const existing = state.relations.find((relation) =>
    relation.fromId === item.fromId && relation.toId === item.toId && relation.type === item.type
  );
  if (existing) {
    existing.method = item.method || existing.method;
    existing.status = item.status || existing.status;
    existing.confidence = item.confidence !== "unknown" ? item.confidence : existing.confidence;
    existing.confidenceScore = item.confidenceScore ?? existing.confidenceScore;
    existing.evidenceIds = Array.from(new Set([...(existing.evidenceIds || []), ...(item.evidenceIds || [])])).slice(0, 50);
    existing.explanation = item.explanation || existing.explanation;
    existing.updatedAt = new Date(now()).toISOString();
    return existing;
  }
  state.relations.push(item);
  return item;
}

function usageCounts(state) {
    const tagCounts = new Map();
    const topicCounts = new Map();
    for (const asset of state.assets.filter((item) => !item.deletedAt)) {
      for (const id of asset.tags) tagCounts.set(id, (tagCounts.get(id) || 0) + 1);
      for (const id of asset.topicIds) topicCounts.set(id, (topicCounts.get(id) || 0) + 1);
    }
    return { tagCounts, topicCounts };
  }

  function statsOf(state) {
    const active = state.assets.filter((asset) => !asset.deletedAt);
    const counts = usageCounts(state);
    return {
      assets: active.length,
      deletedAssets: state.assets.length - active.length,
      topics: state.topics.filter((topic) => !topic.archivedAt).length,
      tags: state.tags.length,
      relations: state.relations.length,
      byType: Object.fromEntries(ASSET_TYPES.map((type) => [type, active.filter((asset) => asset.type === type).length])),
      tagCounts: Array.from(counts.tagCounts.entries()).map(([id, count]) => ({ id, count, name: state.tags.find((tag) => tag.id === id)?.name || "" })).sort((a, b) => b.count - a.count).slice(0, 20),
      topicCounts: Array.from(counts.topicCounts.entries()).map(([id, count]) => ({ id, count, name: state.topics.find((topic) => topic.id === id)?.name || "" })).sort((a, b) => b.count - a.count),
      updatedAt: state.updatedAt,
    };
  }

  async function getState() {
    const state = await read();
    return { state, stats: statsOf(state) };
  }

  async function listAssets(filters = {}) {
    const state = await read();
    const queryTokens = tokensOf(filters.q || "");
    const type = ASSET_TYPES.includes(filters.type) ? filters.type : "";
    const topicId = text(filters.topicId, 80);
    const tagId = text(filters.tagId, 80);
    const includeDeleted = Boolean(filters.includeDeleted);
    let items = state.assets.filter((asset) => (includeDeleted ? true : !asset.deletedAt));
    if (type) items = items.filter((asset) => asset.type === type);
    if (topicId) items = items.filter((asset) => asset.topicIds.includes(topicId));
    if (tagId) items = items.filter((asset) => asset.tags.includes(tagId));
    if (queryTokens.length) {
      items = items.filter((asset) => {
        const haystack = lower([asset.title, asset.summary, asset.content, asset.note, ...asset.tags.map((id) => state.tags.find((tag) => tag.id === id)?.name || ""), ...asset.topicIds.map((id) => state.topics.find((topic) => topic.id === id)?.name || "")].join("\n"));
        return queryTokens.some((token) => haystack.includes(token));
      });
    }
    const sort = filters.sort || "favorited";
    items.sort((a, b) => {
      if (sort === "created") return b.createdAt.localeCompare(a.createdAt);
      if (sort === "updated") return b.updatedAt.localeCompare(a.updatedAt);
      if (sort === "title") return a.title.localeCompare(b.title, "zh");
      return b.favoriteAt.localeCompare(a.favoriteAt);
    });
    const offset = Math.max(0, Number(filters.offset) || 0);
    const limit = Math.max(1, Math.min(KB_LIMITS.pageSize, Number(filters.limit) || 50));
    return {
      items: items.slice(offset, offset + limit).map((asset) => decorate(asset, state)),
      total: items.length,
      offset,
      limit,
    };
  }

  async function getAsset(id) {
    const state = await read();
    const asset = ensureNotDeleted(state.assets.find((item) => item.id === text(id, 80)));
    const relations = state.relations.filter((relation) => relation.fromId === asset.id || relation.toId === asset.id);
    return {
      asset: decorate(asset, state),
      relations: relations.map((relation) => ({
        ...relation,
        typeLabel: RELATION_LABELS[relation.type] || relation.type,
        from: state.assets.find((item) => item.id === relation.fromId)?.title || "",
        to: state.assets.find((item) => item.id === relation.toId)?.title || "",
      })),
      related: relations.map((relation) => state.assets.find((item) => item.id === (relation.fromId === asset.id ? relation.toId : relation.fromId))).filter(Boolean).map((item) => decorate(item, state)),
    };
  }

  async function createAsset(input = {}) {
    return store.update(async (state) => {
      const raw = { ...input };
      if (!ASSET_TYPES.includes(raw.type)) throw new KBError("KB_INVALID_TYPE", "知识资产类型无效", { status: 400 });
      raw.title = text(raw.title, KB_LIMITS.title);
      if (!raw.title) throw new KBError("KB_TITLE_REQUIRED", "知识标题不能为空", { status: 400 });
      raw.tags = ensureTags(state, raw.tags || []);
      raw.topicIds = (raw.topicIds || []).filter((id) => state.topics.some((topic) => topic.id === id));
      const candidate = normalizeAsset(raw, now);
      const existing = state.assets.find((asset) => !asset.deletedAt && assetKey(asset) === assetKey(candidate));
      if (existing && !input.allowDuplicate) {
        return { duplicate: true, asset: decorate(existing, state), message: "该来源已在知识库中" };
      }
      if (state.assets.filter((asset) => !asset.deletedAt).length >= KB_LIMITS.assets) {
        throw new KBError("KB_ASSET_LIMIT", "知识资产数量已达上限", { status: 409 });
      }
      state.assets.push(candidate);
      return { duplicate: false, asset: decorate(candidate, state) };
    });
  }

  async function updateAsset(id, patch = {}) {
    return store.update(async (state) => {
      const asset = ensureNotDeleted(state.assets.find((item) => item.id === text(id, 80)));
      const next = { ...asset };
      for (const key of ["title", "summary", "content", "note", "status"]) {
        if (patch[key] !== undefined) next[key] = text(patch[key], key === "title" ? KB_LIMITS.title : key === "content" ? KB_LIMITS.content : key === "note" ? KB_LIMITS.note : KB_LIMITS.summary);
      }
      if (!next.title) throw new KBError("KB_TITLE_REQUIRED", "知识标题不能为空", { status: 400 });
      if (patch.tags !== undefined) next.tags = ensureTags(state, patch.tags);
      if (patch.topicIds !== undefined) next.topicIds = Array.from(new Set(patch.topicIds.filter((topicId) => state.topics.some((topic) => topic.id === topicId))));
      if (patch.relatedIds !== undefined) next.relatedIds = Array.from(new Set(patch.relatedIds.filter((related) => related !== asset.id && state.assets.some((item) => item.id === related && !item.deletedAt))));
      if (patch.confidence !== undefined && ["high", "medium", "low", "unknown"].includes(String(patch.confidence))) next.confidence = String(patch.confidence);
      if (patch.evidenceStatus !== undefined && EVIDENCE_STATUSES.includes(String(patch.evidenceStatus))) next.evidenceStatus = String(patch.evidenceStatus);
      if (patch.metadata && typeof patch.metadata === "object") next.metadata = { ...asset.metadata, ...patch.metadata };
      next.updatedAt = nowIso(now);
      Object.assign(asset, next);
      return { asset: decorate(asset, state) };
    });
  }

  async function deleteAsset(id, { hard = false } = {}) {
    return store.update(async (state) => {
      const asset = state.assets.find((item) => item.id === text(id, 80));
      if (!asset || asset.deletedAt) throw new KBError("KB_ASSET_NOT_FOUND", "知识资产不存在", { status: 404 });
      const related = state.relations.filter((relation) => relation.fromId === asset.id || relation.toId === asset.id);
      state.relations = state.relations.filter((relation) => relation.fromId !== asset.id && relation.toId !== asset.id);
      for (const item of state.assets) {
        if (item.relatedIds.includes(asset.id)) item.relatedIds = item.relatedIds.filter((relatedId) => relatedId !== asset.id);
      }
      if (hard) state.assets = state.assets.filter((item) => item.id !== asset.id);
      else {
        asset.deletedAt = nowIso(now);
        asset.updatedAt = asset.deletedAt;
      }
      return { deleted: true, hard, removedRelations: related.length };
    });
  }

  async function listTopics() {
    const state = await read();
    const counts = usageCounts(state).topicCounts;
    return state.topics.filter((topic) => !topic.archivedAt).map((topic) => ({ ...topic, assetCount: counts.get(topic.id) || 0 }));
  }

  async function createTopic(input = {}) {
    return store.update(async (state) => {
      const topic = normalizeTopic(input, now);
      if (!topic) throw new KBError("KB_TOPIC_NAME_REQUIRED", "专题名称不能为空", { status: 400 });
      if (state.topics.length >= KB_LIMITS.topics) throw new KBError("KB_TOPIC_LIMIT", "专题数量已达上限", { status: 409 });
      if (topic.parentId && !state.topics.some((item) => item.id === topic.parentId && !item.archivedAt)) throw new KBError("KB_PARENT_NOT_FOUND", "父专题不存在", { status: 404 });
      state.topics.push(topic);
      return { topic };
    });
  }

  async function updateTopic(id, patch = {}) {
    return store.update(async (state) => {
      const topic = state.topics.find((item) => item.id === text(id, 80));
      if (!topic || topic.archivedAt) throw new KBError("KB_TOPIC_NOT_FOUND", "专题不存在", { status: 404 });
      if (patch.name !== undefined) {
        const name = text(patch.name, 80);
        if (!name) throw new KBError("KB_TOPIC_NAME_REQUIRED", "专题名称不能为空", { status: 400 });
        topic.name = name;
      }
      if (patch.description !== undefined) topic.description = text(patch.description, KB_LIMITS.description);
      if (patch.parentId !== undefined) {
        const parentId = patch.parentId ? text(patch.parentId, 80) : null;
        if (parentId === topic.id) throw new KBError("KB_TOPIC_CYCLE", "专题不能作为自己的父级", { status: 409 });
        if (parentId && !state.topics.some((item) => item.id === parentId && !item.archivedAt)) throw new KBError("KB_PARENT_NOT_FOUND", "父专题不存在", { status: 404 });
        let cursor = parentId;
        while (cursor) {
          if (cursor === topic.id) throw new KBError("KB_TOPIC_CYCLE", "专题层级不能形成循环", { status: 409 });
          cursor = state.topics.find((item) => item.id === cursor)?.parentId || null;
        }
        topic.parentId = parentId;
      }
      if (patch.sort !== undefined) topic.sort = Number(patch.sort) || 0;
      topic.updatedAt = nowIso(now);
      return { topic };
    });
  }

  async function deleteTopic(id) {
    return store.update(async (state) => {
      const topic = state.topics.find((item) => item.id === text(id, 80));
      if (!topic || topic.archivedAt) throw new KBError("KB_TOPIC_NOT_FOUND", "专题不存在", { status: 404 });
      if (state.topics.some((item) => item.parentId === topic.id && !item.archivedAt)) throw new KBError("KB_TOPIC_HAS_CHILDREN", "请先处理子专题", { status: 409 });
      const detached = state.assets.filter((asset) => asset.topicIds.includes(topic.id));
      for (const asset of detached) asset.topicIds = asset.topicIds.filter((topicId) => topicId !== topic.id);
      topic.archivedAt = nowIso(now);
      topic.updatedAt = topic.archivedAt;
      return { deleted: true, detached: detached.length };
    });
  }

  async function assignTopic(assetId, topicId) {
    return store.update(async (state) => {
      const asset = ensureNotDeleted(state.assets.find((item) => item.id === text(assetId, 80)));
      const topic = state.topics.find((item) => item.id === text(topicId, 80) && !item.archivedAt);
      if (!topic) throw new KBError("KB_TOPIC_NOT_FOUND", "专题不存在", { status: 404 });
      if (!asset.topicIds.includes(topic.id)) asset.topicIds.push(topic.id);
      asset.updatedAt = nowIso(now);
      return { asset: decorate(asset, state) };
    });
  }

  async function removeTopicFromAsset(assetId, topicId) {
    return store.update(async (state) => {
      const asset = ensureNotDeleted(state.assets.find((item) => item.id === text(assetId, 80)));
      asset.topicIds = asset.topicIds.filter((id) => id !== text(topicId, 80));
      asset.updatedAt = nowIso(now);
      return { asset: decorate(asset, state) };
    });
  }

  async function listTags() {
    const state = await read();
    const counts = usageCounts(state).tagCounts;
    return state.tags.map((tag) => ({ ...tag, usageCount: counts.get(tag.id) || 0 })).sort((a, b) => b.usageCount - a.usageCount || a.name.localeCompare(b.name, "zh"));
  }

  async function createTag(input = {}) {
    return store.update(async (state) => {
      const tag = normalizeTag(input, now);
      if (!tag) throw new KBError("KB_TAG_NAME_REQUIRED", "标签名称不能为空", { status: 400 });
      if (tagByName(state, tag.name)) throw new KBError("KB_TAG_EXISTS", "标签已存在", { status: 409 });
      if (state.tags.length >= KB_LIMITS.tags) throw new KBError("KB_TAG_LIMIT", "标签数量已达上限", { status: 409 });
      state.tags.push(tag);
      return { tag };
    });
  }

  async function updateTag(id, patch = {}) {
    return store.update(async (state) => {
      const tag = state.tags.find((item) => item.id === text(id, 80));
      if (!tag) throw new KBError("KB_TAG_NOT_FOUND", "标签不存在", { status: 404 });
      if (patch.name !== undefined) {
        const name = text(patch.name, 60);
        if (!name) throw new KBError("KB_TAG_NAME_REQUIRED", "标签名称不能为空", { status: 400 });
        const normalized = lower(name);
        if (state.tags.some((item) => item.id !== tag.id && item.normalized === normalized)) throw new KBError("KB_TAG_EXISTS", "标签已存在", { status: 409 });
        tag.name = name;
        tag.normalized = normalized;
      }
      if (patch.description !== undefined) tag.description = text(patch.description, 400);
      if (patch.color !== undefined) tag.color = text(patch.color, 30);
      tag.updatedAt = nowIso(now);
      return { tag };
    });
  }

  async function mergeTags(sourceId, targetId) {
    return store.update(async (state) => {
      const source = state.tags.find((item) => item.id === text(sourceId, 80));
      const target = state.tags.find((item) => item.id === text(targetId, 80));
      if (!source || !target) throw new KBError("KB_TAG_NOT_FOUND", "标签不存在", { status: 404 });
      if (source.id === target.id) throw new KBError("KB_TAG_MERGE_SELF", "不能合并到自身", { status: 409 });
      for (const asset of state.assets) {
        if (asset.tags.includes(source.id)) {
          asset.tags = Array.from(new Set(asset.tags.map((id) => (id === source.id ? target.id : id))));
          asset.updatedAt = nowIso(now);
        }
      }
      state.tags = state.tags.filter((tag) => tag.id !== source.id);
      return { merged: true, target };
    });
  }

  async function deleteTag(id) {
    return store.update(async (state) => {
      const tag = state.tags.find((item) => item.id === text(id, 80));
      if (!tag) throw new KBError("KB_TAG_NOT_FOUND", "标签不存在", { status: 404 });
      for (const asset of state.assets) asset.tags = asset.tags.filter((tagId) => tagId !== tag.id);
      state.tags = state.tags.filter((item) => item.id !== tag.id);
      return { deleted: true };
    });
  }

  async function assignTag(assetId, tagValue) {
    return store.update(async (state) => {
      const asset = ensureNotDeleted(state.assets.find((item) => item.id === text(assetId, 80)));
      const ids = ensureTags(state, [tagValue]);
      asset.tags = Array.from(new Set([...asset.tags, ...ids]));
      asset.updatedAt = nowIso(now);
      return { asset: decorate(asset, state) };
    });
  }

  async function removeTagFromAsset(assetId, tagId) {
    return store.update(async (state) => {
      const asset = ensureNotDeleted(state.assets.find((item) => item.id === text(assetId, 80)));
      asset.tags = asset.tags.filter((id) => id !== text(tagId, 80));
      asset.updatedAt = nowIso(now);
      return { asset: decorate(asset, state) };
    });
  }

  async function createRelation(input = {}) {
    return store.update(async (state) => {
      const relation = normalizeRelation(input, now);
      if (!relation) throw new KBError("KB_RELATION_INVALID", "关系参数无效", { status: 400 });
      const from = state.assets.find((item) => item.id === relation.fromId && !item.deletedAt);
      const to = state.assets.find((item) => item.id === relation.toId && !item.deletedAt);
      if (!from || !to) throw new KBError("KB_RELATION_ASSET_NOT_FOUND", "关系端点不存在", { status: 404 });
      if (state.relations.some((item) => item.fromId === relation.fromId && item.toId === relation.toId && item.type === relation.type)) {
        throw new KBError("KB_RELATION_EXISTS", "关系已存在", { status: 409 });
      }
      if (state.relations.length >= KB_LIMITS.relations) throw new KBError("KB_RELATION_LIMIT", "关系数量已达上限", { status: 409 });
      state.relations.push(relation);
      return { relation };
    });
  }

  async function updateRelation(id, patch = {}) {
    return store.update(async (state) => {
      const relation = state.relations.find((item) => item.id === text(id, 80));
      if (!relation) throw new KBError("KB_RELATION_NOT_FOUND", "关系不存在", { status: 404 });
      if (patch.type !== undefined && RELATION_TYPES.includes(String(patch.type))) relation.type = String(patch.type);
      if (patch.description !== undefined) relation.description = text(patch.description, 600);
      if (patch.confirmed !== undefined) relation.confirmed = Boolean(patch.confirmed);
      relation.updatedAt = nowIso(now);
      return { relation };
    });
  }

  async function deleteRelation(id) {
    return store.update(async (state) => {
      const before = state.relations.length;
      state.relations = state.relations.filter((item) => item.id !== text(id, 80));
      if (state.relations.length === before) throw new KBError("KB_RELATION_NOT_FOUND", "关系不存在", { status: 404 });
      return { deleted: true };
    });
  }

  async function listRelations({ assetId, type, limit = 200 } = {}) {
    const state = await read();
    let items = state.relations;
    if (assetId) items = items.filter((relation) => relation.fromId === assetId || relation.toId === assetId);
    if (type && RELATION_TYPES.includes(type)) items = items.filter((relation) => relation.type === type);
    return items.slice(0, Math.max(1, Math.min(1000, Number(limit) || 200))).map((relation) => ({
      ...relation,
      typeLabel: RELATION_LABELS[relation.type] || relation.type,
      fromTitle: state.assets.find((asset) => asset.id === relation.fromId)?.title || "",
      toTitle: state.assets.find((asset) => asset.id === relation.toId)?.title || "",
    }));
  }

  async function graph(filters = {}) {
    const state = await read();
    const limit = Math.max(1, Math.min(200, Number(filters.limit) || 80));
    let assets = state.assets.filter((asset) => !asset.deletedAt);
    if (filters.topicId) assets = assets.filter((asset) => asset.topicIds.includes(text(filters.topicId, 80)));
    if (filters.tagId) assets = assets.filter((asset) => asset.tags.includes(text(filters.tagId, 80)));
    if (filters.type && ASSET_TYPES.includes(filters.type)) assets = assets.filter((asset) => asset.type === filters.type);
    if (filters.q) {
      const toks = tokensOf(filters.q);
      assets = assets.filter((asset) => toks.some((token) => lower(`${asset.title}\n${asset.summary}`).includes(token)));
    }
    const nodes = assets.slice(0, limit).map((asset) => ({ id: asset.id, title: asset.title, type: asset.type, typeLabel: ASSET_TYPE_LABELS[asset.type] || asset.type, tags: asset.tags, topicIds: asset.topicIds }));
    const ids = new Set(nodes.map((node) => node.id));
    const edges = state.relations.filter((relation) => ids.has(relation.fromId) && ids.has(relation.toId)).map((relation) => ({
      id: relation.id,
      from: relation.fromId,
      to: relation.toId,
      type: relation.type,
      typeLabel: RELATION_LABELS[relation.type] || relation.type,
      description: relation.description,
      confirmed: relation.confirmed,
      method: relation.method || "rule",
      status: relation.status || "inferred",
      confidence: relation.confidence,
      confidenceScore: relation.confidenceScore ?? null,
      evidenceIds: relation.evidenceIds || [],
      explanation: relation.explanation || "",
    }));
    return { nodes, edges, totalAssets: assets.length, truncated: assets.length > nodes.length };
  }

  /**
   * 证据链导航：从报告出发按 contains_claim / evidence_for / evidence_against / cites 逐层展开。
   * 只返回真实存在的节点与关系，不补造任何节点。
   */
  async function evidenceGraph(filters = {}) {
    const state = await read();
    const rootId = text(filters.reportId || filters.assetId, 80);
    const taskId = text(filters.taskId, 80);
    const maxDepth = Math.max(1, Math.min(4, Number(filters.depth) || 3));
    let root = null;
    if (rootId) root = state.assets.find((asset) => asset.id === rootId && !asset.deletedAt) || null;
    if (!root && taskId) {
      root = state.assets.find((asset) => !asset.deletedAt && asset.type === "research_report" && asset.metadata?.researchTaskId === taskId) || null;
    }
    if (!root) throw new KBError("KB_GRAPH_ROOT_MISSING", "没有找到对应的研究报告资产", { status: 404 });
    const assetById = new Map(state.assets.filter((asset) => !asset.deletedAt).map((asset) => [asset.id, asset]));
    const visited = new Set([root.id]);
    const levels = [{ id: root.id, node: decorate(root, state) }];
    const edges = [];
    const allowed = new Set(["contains_claim", "evidence_for", "evidence_against", "cites", "derived_from", "supports", "opposes", "contradicts", "related_to"]);
    let frontier = [root.id];
    for (let depth = 0; depth < maxDepth && frontier.length; depth += 1) {
      const next = [];
      for (const relation of state.relations) {
        if (!allowed.has(relation.type)) continue;
        const forward = frontier.includes(relation.fromId);
        const backward = frontier.includes(relation.toId);
        if (!forward && !backward) continue;
        const otherId = forward ? relation.toId : relation.fromId;
        if (!assetById.has(otherId)) continue;
        edges.push({
          id: relation.id, from: relation.fromId, to: relation.toId, type: relation.type,
          typeLabel: RELATION_LABELS[relation.type] || relation.type, description: relation.description,
          method: relation.method || "rule", status: relation.status || "inferred",
          confidence: relation.confidence, confidenceScore: relation.confidenceScore ?? null,
          evidenceIds: relation.evidenceIds || [], explanation: relation.explanation || "",
        });
        if (!visited.has(otherId)) {
          visited.add(otherId);
          next.push(otherId);
          levels.push({ id: otherId, node: decorate(assetById.get(otherId), state) });
        }
      }
      frontier = next;
    }
    const nodeIds = new Set(visited);
    return {
      root: decorate(root, state),
      nodes: levels.map((item) => item.node),
      edges: edges.filter((edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to)),
      counts: {
        claims: levels.filter((item) => item.node.type === "viewpoint").length,
        evidence: levels.filter((item) => item.node.type === "evidence").length,
        sources: levels.filter((item) => item.node.type === "source").length,
      },
    };
  }

  async function search(query, filters = {}) {
    const q = text(query || filters.q, KB_LIMITS.query);
    const state = await read();
    const toks = tokensOf(q);
    const type = ASSET_TYPES.includes(filters.type) ? filters.type : "";
    const topicId = text(filters.topicId, 80);
    const tagId = text(filters.tagId, 80);
    let assets = state.assets.filter((asset) => !asset.deletedAt);
    if (type) assets = assets.filter((asset) => asset.type === type);
    if (topicId) assets = assets.filter((asset) => asset.topicIds.includes(topicId));
    if (tagId) assets = assets.filter((asset) => asset.tags.includes(tagId));
    const results = [];
    for (const asset of assets) {
      const haystack = lower([asset.title, asset.summary, asset.content, asset.note, asset.source.url, asset.source.author, ...asset.tags.map((id) => state.tags.find((tag) => tag.id === id)?.name || ""), ...asset.topicIds.map((id) => state.topics.find((topic) => topic.id === id)?.name || "")].join("\n"));
      if (toks.length && !toks.some((token) => haystack.includes(token))) continue;
      let score = 0;
      for (const token of toks) {
        if (lower(asset.title).includes(token)) score += 6;
        if (lower(asset.summary).includes(token)) score += 3;
        if (lower(asset.content).includes(token)) score += 1;
      }
      const match = toks.find((token) => haystack.includes(token)) || "";
      const index = match ? haystack.indexOf(match) : 0;
      results.push({ ...decorate(asset, state), score, match, excerpt: String(asset.summary || asset.content || "").slice(Math.max(0, index - 40), Math.max(0, index - 40) + 180) });
    }
    results.sort((a, b) => (filters.sort === "created" ? b.createdAt.localeCompare(a.createdAt) : filters.sort === "updated" ? b.updatedAt.localeCompare(a.updatedAt) : b.score - a.score || b.favoriteAt.localeCompare(a.favoriteAt)));
    const offset = Math.max(0, Number(filters.offset) || 0);
    const limit = Math.max(1, Math.min(KB_LIMITS.pageSize, Number(filters.limit) || 30));
    return { query: q, items: results.slice(offset, offset + limit), total: results.length, offset, limit };
  }

  async function depositResearch(task, { topicId = "", autoConfirm = false } = {}) {
    if (!task || task.status !== "completed" || !task.report) {
      throw new KBError("KB_RESEARCH_NOT_READY", "研究任务尚未完成，暂时不能沉淀", { status: 409 });
    }
    return store.update(async (state) => {
      const taskId = text(task.taskId || task.task_id || task.id, 80);
      if (!taskId) throw new KBError("KB_RESEARCH_INVALID", "研究任务缺少 taskId", { status: 400 });
      const report = task.report;
      const summary = text(report.abstract || report.summary || report.integrated_analysis || "", 1200);
      const reportMarkdown = researchReportMarkdown(report);
      const wantedTopic = text(topicId, 80);
      const tags = ensureTags(state, [task.topic, ...(task.directions || []).map((direction) => direction.title)].filter(Boolean).slice(0, 8));
      const topicIds = wantedTopic && state.topics.some((topic) => topic.id === wantedTopic) ? [wantedTopic] : [];

      let reportAsset = state.assets.find((asset) => !asset.deletedAt && asset.type === "research_report" && asset.metadata?.researchTaskId === taskId);
      let cardAsset = state.assets.find((asset) => !asset.deletedAt && asset.type === "card" && asset.metadata?.researchTaskId === taskId && String(asset.metadata?.generatedFrom || "") === String(reportAsset?.id || ""));
      let duplicate = Boolean(reportAsset);
      if (reportAsset) {
        reportAsset.title = text(task.title || report.title || reportAsset.title, KB_LIMITS.title);
        reportAsset.summary = summary || reportAsset.summary;
        reportAsset.content = text(reportMarkdown, KB_LIMITS.content);
        reportAsset.tags = Array.from(new Set([...(reportAsset.tags || []), ...tags]));
        if (wantedTopic) reportAsset.topicIds = Array.from(new Set([...(reportAsset.topicIds || []), wantedTopic]));
        else if (topicId === "") reportAsset.topicIds = [];
        reportAsset.metadata = { ...(reportAsset.metadata || {}), researchTaskId: taskId, report, partial: Boolean(report.partial), sourceCount: (task.sources || []).length, researchType: task.researchType || "", viewpointCount: (task.viewpoints || report.viewpoints || []).length, evidenceCount: (report.evidence || []).length, quality: task.quality || report.quality || null };
        reportAsset.updatedAt = new Date(now()).toISOString();
      } else {
        reportAsset = normalizeAsset({
          type: "research_report",
          title: text(task.title || report.title || "研究报告", KB_LIMITS.title),
          summary,
          content: text(reportMarkdown, KB_LIMITS.content),
          source: { type: "research", title: text(task.title, KB_LIMITS.title), url: "" },
          tags,
          topicIds,
          confidence: "medium",
          evidenceStatus: "inferred",
          metadata: { researchTaskId: taskId, report, partial: Boolean(report.partial), sourceCount: (task.sources || []).length, researchType: task.researchType || "", viewpointCount: (task.viewpoints || report.viewpoints || []).length, evidenceCount: (report.evidence || []).length, verificationAlgorithm: text(report.verificationAlgorithm, 40) || EVIDENCE_ALGORITHM_VERSION, evidenceIndex: report.evidenceIndex && typeof report.evidenceIndex === "object" ? report.evidenceIndex : null, quality: task.quality || report.quality || null },
        }, now);
        state.assets.push(reportAsset);
      }

      if (!cardAsset) {
        cardAsset = normalizeAsset({
          type: "card",
          title: `核心结论：${reportAsset.title}`,
          summary: summary || "研究报告已沉淀",
          content: text(report.conclusion || report.abstract || report.summary || "", 4000),
          source: { type: "research_report", title: reportAsset.title },
          tags: reportAsset.tags,
          topicIds: reportAsset.topicIds,
          confidence: "medium",
          evidenceStatus: "inferred",
          metadata: { researchTaskId: taskId, generatedFrom: reportAsset.id },
        }, now);
        state.assets.push(cardAsset);
      }

      const viewpoints = Array.isArray(task.viewpoints) && task.viewpoints.length
        ? task.viewpoints.slice(0, 16)
        : Array.isArray(report.viewpoints) ? report.viewpoints.slice(0, 8) : [];
      const existingClaims = state.assets.filter((asset) => !asset.deletedAt && asset.type === "viewpoint" && asset.metadata?.researchTaskId === taskId);
      const claimAssets = [];
      const claimByOldId = new Map();
      viewpoints.forEach((viewpoint, index) => {
        const claimText = text(viewpoint.claim || viewpoint.title || viewpoint.content || `观点 ${index + 1}`, KB_LIMITS.title);
        let claim = existingClaims.find((asset) => lower(asset.title) === lower(claimText));
        if (!claim) {
          claim = normalizeAsset({
            type: "viewpoint",
            title: claimText,
            summary: text((viewpoint.arguments || []).join("；") || viewpoint.explanation || viewpoint.content || viewpoint.summary, KB_LIMITS.summary),
            content: text([viewpoint.claim || viewpoint.content || "", ...(viewpoint.arguments || []), ...(viewpoint.premises || []).map((item) => "前提：" + item), ...(viewpoint.scope || []).map((item) => "范围：" + item)].filter(Boolean).join("\n"), 4000),
            source: { type: "research_report", title: reportAsset.title },
            tags: reportAsset.tags,
            topicIds: reportAsset.topicIds,
            confidence: ["high", "medium", "low"].includes(viewpoint.confidence) ? viewpoint.confidence : "medium",
            evidenceStatus: "inferred",
            metadata: { researchTaskId: taskId, generatedFrom: reportAsset.id, claimKey: graphId("claim", taskId + "|" + lower(claimText)), sourceIds: viewpoint.sourceIds || [], premiseCount: (viewpoint.premises || []).length, scopeCount: (viewpoint.scope || []).length },
          }, now);
          state.assets.push(claim);
        }
        claimAssets.push(claim);
        if (viewpoint.id) claimByOldId.set(viewpoint.id, claim);
        graphRelation(state, { fromId: reportAsset.id, toId: claim.id, type: "contains_claim", description: "报告包含该观点", method: "rule", status: "inferred", confidence: "high", explanation: "研究报告与观点节点由沉淀器建立" });
      });

      const sourceNodes = new Map();
      for (const source of (task.sources || []).slice(0, 40)) {
        const url = normalizeUrl(source.url || "");
        if (!url) continue;
        const key = source.id || url;
        const id = graphId("kb", `source|${taskId}|${url}`);
        let node = state.assets.find((asset) => asset.id === id || (!asset.deletedAt && asset.type === "source" && asset.source?.url === url && asset.metadata?.researchTaskId === taskId));
        const payload = {
          id: node?.id || id,
          type: "source",
          title: text(source.title || url, KB_LIMITS.title),
          summary: text(source.snippet || source.title || "", KB_LIMITS.summary),
          content: "",
          source: { type: source.sourceProvider || "web", url, title: text(source.title, KB_LIMITS.title), author: text(source.author, 120), sourceId: String(source.id || ""), method: source.sourceMethod || "research" },
          tags: reportAsset.tags,
          topicIds: reportAsset.topicIds,
          confidence: "medium",
          evidenceStatus: "cited",
          metadata: { researchTaskId: taskId, graphKey: `source|${taskId}|${url}`, sourceId: String(source.id || ""), ...sourceIdentityMetadata(source), sourceType: source.sourceType || "unknown", sourceTypeLabel: source.sourceTypeLabel || "", contentType: source.contentType || "", contentStatus: source.contentStatus || "", contentOrigin: source.contentOrigin || "", contentRef: source.contentRef || "", url },
        };
        node = normalizeAsset(payload, now);
        if (!state.assets.some((asset) => asset.id === node.id)) state.assets.push(node);
        sourceNodes.set(String(source.id || url), node);
        sourceNodes.set(url, node);
        graphRelation(state, { fromId: reportAsset.id, toId: node.id, type: "cites", description: "研究报告引用该来源", method: "rule", status: "inferred", confidence: "medium", explanation: "来源由任务 sources 生成，内容未复制全文" });
      }

      const evidenceAssets = [];
      for (const evidence of (report.evidence || []).slice(0, 60)) {
        const claimText = text(evidence.claim || evidence.claimText || "证据", 300);
        const excerpt = text(evidence.excerpt || "", 2000);
        const sourceIds = [...(evidence.supportingSourceIds || []), ...(evidence.opposingSourceIds || [])].map(String);
        // 统一 evidenceId：优先用报告层的稳定 ID；旧报告缺 ID 时按同一算法重算，保证跨任务对齐。
        const reportedId = text(evidence.evidenceId || evidence.evidence_id, 80);
        const key = isCanonicalEvidenceId(reportedId) ? reportedId : canonicalEvidenceId({ sourceIds, excerpt, claim: claimText });
        const id = graphId("kb", `evidence|${key}`);
        const sourceNodeIds = sourceIds.map((sourceId) => sourceNodes.get(sourceId)?.id).filter(Boolean);
        // 兼容早期沉淀：先按全局 evidenceId，再按旧 graphKey，最后认领同任务同摘录的旧节点，避免重复。
        let node = state.assets.find((asset) => !asset.deletedAt && asset.type === "evidence" && asset.metadata?.evidenceId === key);
        if (!node) node = state.assets.find((asset) => asset.id === id || (!asset.deletedAt && asset.type === "evidence" && asset.metadata?.graphKey === `evidence|${taskId}|${key}`));
        if (!node) {
          node = state.assets.find((asset) => !asset.deletedAt && asset.type === "evidence"
            && asset.metadata?.researchTaskId === taskId
            && String(asset.metadata?.excerpt || "") === excerpt
            && String(asset.title || "") === claimText);
        }
        const reportedStatus = text(evidence.verificationStatus, 40);
        const rawVerification = reportedStatus || "unverified";
        // 不复算：只接受报告层结论；verified 但没有摘录必须降级，空证据不得冒充已核验。
        const verificationStatus = rawVerification === "verified" && !excerpt ? "unverified" : rawVerification;
        const verificationReason = !excerpt
          ? (text(evidence.verificationReason || evidence.reason, 600) || "missing_excerpt")
          : text(evidence.verificationReason || evidence.reason || (reportedStatus ? "" : "not_checked"), 600);
        const payload = {
          id: node?.id || id,
          type: "evidence",
          title: claimText || "证据",
          summary: excerpt || "无摘录",
          content: excerpt,
          source: { type: "research_report", title: reportAsset.title },
          tags: reportAsset.tags,
          topicIds: reportAsset.topicIds,
          confidence: verificationStatus === "verified" ? "high" : "low",
          evidenceStatus: verificationStatus === "verified" ? "verified" : verificationStatus === "unverified" ? "inferred" : "cited",
          metadata: { researchTaskId: taskId, graphKey: `evidence|${key}`, evidenceId: key, legacyEvidenceId: reportedId && reportedId !== key ? reportedId : text(evidence.legacyEvidenceId, 80), claim: claimText, excerpt, excerptLength: excerpt.length, verificationStatus, reason: verificationReason, verifiedAt: text(evidence.verifiedAt, 40), algorithmVersion: text(evidence.algorithmVersion, 40) || EVIDENCE_ALGORITHM_VERSION, verificationSource: "report", sourceIds, sourceNodeIds, canonicalSourceIds: canonicalSourceIdsOfSources(sourceIds.map((id) => (task.sources || []).find((item) => String(item.id || "") === id) || { url: id })), type: evidence.type || "", createdAt: evidence.createdAt || nowIso(now) },
        };
        node = normalizeAsset(payload, now);
        if (!state.assets.some((asset) => asset.id === node.id)) state.assets.push(node);
        evidenceAssets.push({ node, evidence, sourceNodeIds });
        for (const sourceNodeId of sourceNodeIds) {
          graphRelation(state, { fromId: node.id, toId: sourceNodeId, type: "cites", description: "证据引用来源", method: "rule", status: verificationStatus === "verified" ? "verified" : "inferred", confidence: verificationStatus === "verified" ? "high" : "low", evidenceIds: verificationStatus === "verified" ? [node.id] : [], explanation: "P0-1 citation result: " + verificationStatus });
        }
        graphRelation(state, { fromId: node.id, toId: reportAsset.id, type: "derived_from", description: "证据来自研究报告", method: "rule", status: "inferred", confidence: "medium", evidenceIds: [node.id], explanation: "研究报告沉淀" });
      }

      const claimLookup = (sourceId) => {
        const ids = new Set([String(sourceId || "")]);
        const found = claimAssets.find((claim) => ids.has(claim.metadata?.claimKey));
        return found || null;
      };
      for (const { node, evidence } of evidenceAssets) {
        const supporting = [...(evidence.supportingSourceIds || [])].map(String);
        const opposing = [...(evidence.opposingSourceIds || [])].map(String);
        const targets = [];
        for (const id of supporting) {
          const claim = claimAssets.find((asset) => (asset.metadata?.sourceIds || []).map(String).includes(id));
          if (claim) targets.push({ claim, type: "evidence_for" });
        }
        for (const id of opposing) {
          const claim = claimAssets.find((asset) => (asset.metadata?.sourceIds || []).map(String).includes(id));
          if (claim) targets.push({ claim, type: "evidence_against" });
        }
        if (!targets.length && claimAssets.length) {
          const fuzzy = claimAssets.find((claim) => lower(claim.title).includes(lower(evidence.claim || "")) || lower(evidence.claim || "").includes(lower(claim.title)));
          if (fuzzy) targets.push({ claim: fuzzy, type: "evidence_for" });
        }
        if (!targets.length && claimAssets.length === 1) targets.push({ claim: claimAssets[0], type: "evidence_for" });
        for (const target of targets) {
          const verifiedEvidence = node.metadata.verificationStatus === "verified";
          graphRelation(state, { fromId: target.claim.id, toId: node.id, type: target.type, description: "证据链", method: "rule", status: verifiedEvidence ? "verified" : "inferred", confidence: verifiedEvidence ? "high" : "low", evidenceIds: verifiedEvidence ? [node.id] : [], explanation: "由报告 evidence 与 sourceIds 映射；证据验证状态：" + node.metadata.verificationStatus });
        }
      }

      for (const relation of task.viewpointRelations || []) {
        const from = claimByOldId.get(relation.from);
        const to = claimByOldId.get(relation.to);
        if (!from || !to) continue;
        const type = { supports: "supports", opposes: "opposes", conflicts: "opposes", supplements: "supplements", same_topic: "same_topic", contradicts: "contradicts", related: "related_to" }[relation.type];
        if (!type) continue;
        graphRelation(state, { fromId: from.id, toId: to.id, type, description: relation.rationale || "研究观点关系", method: "model", status: "inferred", confidence: relation.confidence || "medium", evidenceIds: relation.evidenceIds || [], explanation: relation.rationale || "研究报告观点关系" });
      }

      graphRelation(state, { fromId: reportAsset.id, toId: cardAsset.id, type: "derived_from", description: "研究报告的核心结论卡片", method: "rule", status: "inferred", confidence: "medium", explanation: "沉淀器生成" });
      for (const claim of claimAssets) {
        graphRelation(state, { fromId: claim.id, toId: reportAsset.id, type: "derived_from", description: "研究报告中提取的观点", method: "rule", status: "inferred", confidence: "medium", explanation: "沉淀器生成" });
      }

      // P1-5：只给新沉淀的报告写 freshness；已有历史报告保持原状，读取时再只读计算。
      if (!duplicate && !reportAsset.metadata.freshness) {
        reportAsset.metadata.freshness = computeFreshness(reportAsset, { now });
      }
      // P1-5：与既有报告建立跨报告关联。只有共同证据才算 verified，仅同来源算 inferred，纯关键词只能是 candidate。
      for (const other of state.assets) {
        if (other.id === reportAsset.id || other.deletedAt || other.type !== "research_report") continue;
        const link = buildCrossReportLink(state, { reportIdA: reportAsset.id, reportIdB: other.id });
        if (!link) continue;
        graphRelation(state, {
          fromId: link.fromId, toId: link.toId, type: link.type,
          description: link.description, method: "rule", status: link.status,
          confidence: link.confidence, confidenceScore: link.confidenceScore,
          evidenceIds: link.evidenceIds, explanation: link.explanation,
        });
      }

      return {
        duplicate,
        updatedTopics: reportAsset.topicIds.length,
        asset: decorate(reportAsset, state),
        card: decorate(cardAsset, state),
        viewpoints: claimAssets.map((asset) => decorate(asset, state)),
        sources: reportAsset ? state.assets.filter((asset) => asset.type === "source" && asset.metadata?.researchTaskId === taskId).map((asset) => decorate(asset, state)) : [],
        evidence: state.assets.filter((asset) => asset.type === "evidence" && asset.metadata?.researchTaskId === taskId).map((asset) => decorate(asset, state)),
        relations: state.relations.filter((relation) => relation.source === "research_deposit").length,
      };
    });
  }

  /** P1-5：只读枚举跨报告关联（不写库）。 */
  async function findCrossReportLinks({ limit = 50 } = {}) {
    const state = await read();
    return computeCrossReportLinks(state, { limit }).map((link) => ({
      ...link,
      fromTitle: state.assets.find((asset) => asset.id === link.fromId)?.title || "",
      toTitle: state.assets.find((asset) => asset.id === link.toId)?.title || "",
    }));
  }

  /** P1-5：为两份报告显式建立一条跨报告关系（幂等：同 from/to/type 合并）。 */
  async function linkReports({ reportIdA, reportIdB } = {}) {
    return store.update((state) => {
      const link = buildCrossReportLink(state, { reportIdA, reportIdB });
      if (!link) throw new KBError("KB_LINK_NOT_FOUND", "两份报告之间没有可建立的关系", { status: 409 });
      const relation = graphRelation(state, {
        fromId: link.fromId, toId: link.toId, type: link.type,
        description: link.description, method: "rule", status: link.status,
        confidence: link.confidence, confidenceScore: link.confidenceScore,
        evidenceIds: link.evidenceIds, explanation: link.explanation,
      });
      return { link, relation };
    });
  }

  async function exportState() {
    const state = await read();
    return { version: state.version, exportedAt: nowIso(now), assets: state.assets, topics: state.topics, tags: state.tags, relations: state.relations };
  }

  async function importState(payload = {}) {
    return store.update(async (state) => {
      const incoming = normalizeState(payload, now);
      let importedAssets = 0;
      let importedTopics = 0;
      let importedTags = 0;
      let importedRelations = 0;
      for (const topic of incoming.topics) {
        if (!state.topics.some((item) => item.id === topic.id)) { state.topics.push(topic); importedTopics += 1; }
      }
      for (const tag of incoming.tags) {
        if (!state.tags.some((item) => item.id === tag.id || item.normalized === tag.normalized)) { state.tags.push(tag); importedTags += 1; }
      }
      for (const asset of incoming.assets) {
        if (state.assets.some((item) => item.id === asset.id || (!item.deletedAt && assetKey(item) === assetKey(asset)))) continue;
        state.assets.push(asset); importedAssets += 1;
      }
      const assetIds = new Set(state.assets.map((asset) => asset.id));
      for (const relation of incoming.relations) {
        if (!assetIds.has(relation.fromId) || !assetIds.has(relation.toId)) continue;
        if (state.relations.some((item) => item.id === relation.id || (item.fromId === relation.fromId && item.toId === relation.toId && item.type === relation.type))) continue;
        state.relations.push(relation); importedRelations += 1;
      }
      return { importedAssets, importedTopics, importedTags, importedRelations };
    });
  }

  async function suggestRelations(assetId) {
    const state = await read();
    const asset = ensureNotDeleted(state.assets.find((item) => item.id === text(assetId, 80)));
    const baseTags = new Set(asset.tags);
    const suggestions = [];
    for (const other of state.assets.filter((item) => item.id !== asset.id && !item.deletedAt)) {
      const sharedTags = other.tags.filter((tag) => baseTags.has(tag)).length;
      const sameTopic = other.topicIds.some((topic) => asset.topicIds.includes(topic));
      if (!sharedTags && !sameTopic) continue;
      suggestions.push({ toId: other.id, title: other.title, type: "related", reason: sharedTags ? "共享标签" : "同一专题", confidence: sharedTags >= 2 ? "medium" : "low" });
    }
    return suggestions.slice(0, 10);
  }

  return {
    init, read, getState, stats: async () => statsOf(await read()),
    listAssets, getAsset, createAsset, updateAsset, deleteAsset,
    listTopics, createTopic, updateTopic, deleteTopic, assignTopic, removeTopicFromAsset,
    listTags, createTag, updateTag, mergeTags, deleteTag, assignTag, removeTagFromAsset,
    createRelation, updateRelation, deleteRelation, listRelations, graph,
    search, evidenceGraph, depositResearch, exportState, importState, suggestRelations,
    findCrossReportLinks, linkReports, classifyDuplicate, crossReportVersion: CROSS_REPORT_VERSION,
  };
}
