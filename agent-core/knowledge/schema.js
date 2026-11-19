/**
 * 阶段三十三：知识分析结果规范化。
 * 所有输出都是可序列化数据；来源必须保留，缺失不得伪造。
 */
export const KNOWLEDGE_VERSION = 1;

const TYPES = new Set(["fact", "opinion", "experience", "speculation", "value", "advice"]);
const EVIDENCE_STATUS = new Set([
  "source_present", "source_missing", "author_experience",
  "logical_argument", "unverified_claim", "insufficient_context",
]);
const CONFIDENCE = new Set(["high", "medium", "low", "unknown"]);

function text(value, max = 2000) {
  return String(value == null ? "" : value).replace(/\r\n?/g, "\n").trim().slice(0, max);
}

function list(value, max = 20, chars = 500) {
  return (Array.isArray(value) ? value : []).slice(0, max).map((item) => {
    if (item && typeof item === "object") return text(item.content || item.point || item.text || item.claim || item.summary, chars);
    return text(item, chars);
  }).filter(Boolean);
}

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function paragraph(raw) {
  if (Number.isInteger(raw?.paragraph_index)) return raw.paragraph_index;
  if (Number.isInteger(raw?.paragraphIndex)) return raw.paragraphIndex;
  return null;
}

export function normalizeSourceRef(raw = {}) {
  const item = object(raw);
  const excerpt = text(item.excerpt || item.quote, 300);
  const paragraphIndex = paragraph(item);
  return {
    sourceContentId: text(item.sourceContentId || item.source_content_id || item.contentId, 120),
    sourceUrl: text(item.sourceUrl || item.source_url || item.url, 2000),
    sourceType: text(item.sourceType || item.source_type || item.contentType, 30),
    title: text(item.title, 240),
    author: text(item.author, 120),
    sourceMethod: text(item.sourceMethod || item.source_method, 30),
    paragraphIndex,
    excerpt,
    located: item.located === true && Boolean(excerpt),
  };
}

export function normalizeViewpoint(raw = {}, source = {}) {
  const item = object(raw);
  const excerpt = text(item.excerpt || item.quote, 300);
  const paragraphIndex = paragraph(item);
  return {
    viewpointId: text(item.viewpointId || item.id, 80) || `vp_${Math.random().toString(36).slice(2, 9)}`,
    content: text(item.content || item.claim, 1200),
    explanation: text(item.explanation, 1200),
    author: text(item.author || source.author, 120),
    sourceContentId: text(item.sourceContentId || source.contentId, 120),
    sourceUrl: text(item.sourceUrl || source.url, 2000),
    sourceMethod: text(item.sourceMethod || source.sourceMethod, 30),
    viewpointType: TYPES.has(item.viewpointType || item.type) ? (item.viewpointType || item.type) : "opinion",
    supportingArguments: list(item.supportingArguments || item.arguments, 10, 500),
    originalEvidence: (Array.isArray(item.originalEvidence || item.evidence) ? (item.originalEvidence || item.evidence) : [])
      .slice(0, 8)
      .map((evidence) => normalizeSourceRef({ ...evidence, sourceContentId: source.contentId, sourceUrl: source.url }))
      .filter((evidence) => evidence.excerpt || evidence.paragraphIndex !== null),
    limitations: list(item.limitations, 8, 400),
    confidence: CONFIDENCE.has(item.confidence) ? item.confidence : "unknown",
    source: normalizeSourceRef({
      sourceContentId: item.sourceContentId || source.contentId,
      sourceUrl: item.sourceUrl || source.url,
      title: source.title,
      author: source.author || item.author,
      sourceType: source.contentType,
      sourceMethod: source.sourceMethod,
      paragraphIndex,
      excerpt,
      located: item.located === true || Boolean(excerpt && paragraphIndex !== null),
    }),
  };
}

export function dedupeViewpoints(viewpoints = []) {
  const out = [];
  for (const item of viewpoints) {
    const vp = normalizeViewpoint(item);
    if (!vp.content) continue;
    const key = `${vp.sourceContentId}|${vp.content.replace(/\s+/g, "").toLowerCase()}`;
    if (out.some((existing) => `${existing.sourceContentId}|${existing.content.replace(/\s+/g, "").toLowerCase()}` === key)) continue;
    out.push(vp);
  }
  return out;
}

export function normalizeComparison(raw = {}, sources = []) {
  const item = object(raw);
  const sourceMap = new Map((Array.isArray(sources) ? sources : []).map((source) => [String(source.contentId || source.id || ""), source]));
  const rows = (Array.isArray(item.rows) ? item.rows : []).slice(0, 20).map((row) => {
    const value = object(row);
    const values = (Array.isArray(value.values) ? value.values : []).slice(0, 5).map((entry) => {
      const cell = object(entry);
      const id = text(cell.sourceContentId || cell.source_content_id, 120);
      return {
        sourceContentId: id,
        sourceTitle: text(cell.sourceTitle || cell.title || sourceMap.get(id)?.title, 160),
        value: text(cell.value || cell.text, 1200),
        status: cell.status === "not_provided" || !text(cell.value || cell.text, 10) || /^未提供|未说明|无$/.test(text(cell.value || cell.text, 20)) ? "not_provided" : "provided",
      };
    });
    return { dimension: text(value.dimension || row.dimension, 120), values };
  }).filter((row) => row.dimension);
  return {
    dimensions: Array.from(new Set([...(Array.isArray(item.dimensions) ? item.dimensions : []), ...rows.map((row) => row.dimension)])).slice(0, 20),
    rows,
  };
}

export function normalizeConsensus(raw = []) {
  return (Array.isArray(raw) ? raw : []).slice(0, 20).map((entry) => {
    const item = object(entry);
    return {
      consensusId: text(item.consensusId || item.id, 80) || `cs_${Math.random().toString(36).slice(2, 9)}`,
      statement: text(item.statement || item.content, 1200),
      type: ["explicit", "partial", "conditional", "surface"].includes(item.type) ? item.type : "explicit",
      sources: (Array.isArray(item.sources) ? item.sources : []).slice(0, 8).map(normalizeSourceRef),
      note: text(item.note, 600),
    };
  }).filter((item) => item.statement);
}

export function normalizeDisagreement(raw = []) {
  return (Array.isArray(raw) ? raw : []).slice(0, 20).map((entry) => {
    const item = object(entry);
    const position = (value) => {
      const pos = object(value);
      return { claim: text(pos.claim || pos.content, 1000), sources: (Array.isArray(pos.sources) ? pos.sources : []).slice(0, 8).map(normalizeSourceRef) };
    };
    return {
      issue: text(item.issue, 600),
      positionA: position(item.positionA),
      positionB: position(item.positionB),
      disagreementType: text(item.disagreementType || item.type, 60) || "conclusion",
      keyDifferences: list(item.keyDifferences, 8, 400),
      unresolvedQuestions: list(item.unresolvedQuestions, 8, 400),
    };
  }).filter((item) => item.issue && (item.positionA.claim || item.positionB.claim));
}

export function normalizeEvidence(raw = []) {
  return (Array.isArray(raw) ? raw : []).slice(0, 30).map((entry) => {
    const item = object(entry);
    return {
      claim: text(item.claim, 1000),
      type: text(item.type, 40) || "unknown",
      status: EVIDENCE_STATUS.has(item.status) ? item.status : "insufficient_context",
      excerpt: text(item.excerpt, 300),
      paragraphIndex: paragraph(item),
      sources: (Array.isArray(item.sources) ? item.sources : []).slice(0, 6).map(normalizeSourceRef),
      note: text(item.note, 600),
    };
  }).filter((item) => item.claim);
}

export function normalizeUncertainties(raw = []) {
  return (Array.isArray(raw) ? raw : []).slice(0, 20)
    .map((entry) => (typeof entry === "string" ? text(entry, 600) : text(entry?.question || entry?.text, 600)))
    .filter(Boolean);
}

export function normalizeSingleAnalysis(raw = {}, meta = {}) {
  const item = object(raw);
  const summary = object(item.summary);
  const structure = object(item.structure);
  return {
    version: KNOWLEDGE_VERSION,
    kind: "single",
    summary: {
      topic: text(summary.topic || item.topic, 300),
      main_point: text(summary.main_point || summary.mainPoint, 1200),
      value: text(summary.value, 800),
      conclusion: text(summary.conclusion || item.conclusion, 1200),
    },
    structure: {
      sections: (Array.isArray(structure.sections) ? structure.sections : []).slice(0, 30).map((section) => ({
        title: text(section.title, 180),
        summary: text(section.summary, 1000),
        argument_sequence: list(section.argument_sequence || section.points, 10, 300),
      })).filter((section) => section.title || section.summary),
      argument_order: text(structure.argument_order || item.argument_order, 2000),
      conclusion: text(structure.conclusion, 1200),
    },
    viewpoints: dedupeViewpoints(item.viewpoints),
    concepts: (Array.isArray(item.concepts) ? item.concepts : []).slice(0, 30).map((concept) => ({
      term: text(concept.term, 100),
      meaning: text(concept.meaning, 800),
      relation: text(concept.relation, 500),
    })).filter((concept) => concept.term),
    questions: list(item.questions || item.further_questions, 6, 300),
    classifications: normalizeEvidence(item.classifications || item.evidence),
    sources: (Array.isArray(item.sources) ? item.sources : []).slice(0, 30).map(normalizeSourceRef),
    partial: Boolean(meta.partial),
    warnings: Array.isArray(meta.warnings) ? meta.warnings.slice(0, 20) : [],
    model_info: meta.modelInfo || null,
    analyzed: meta.analyzed || null,
  };
}

export function normalizeReport(raw = {}, meta = {}) {
  const item = object(raw);
  return {
    version: KNOWLEDGE_VERSION,
    reportId: text(item.reportId || meta.reportId, 80) || `report_${Date.now()}`,
    title: text(item.title || meta.title, 240),
    createdAt: meta.createdAt || new Date().toISOString(),
    analysisScope: {
      contentIds: Array.isArray(meta.contentIds) ? meta.contentIds : [],
      contentCount: Number(meta.contentCount || 0),
      sourceTypes: Array.isArray(meta.sourceTypes) ? meta.sourceTypes : [],
    },
    summary: text(item.summary, 4000),
    viewpoints: dedupeViewpoints(item.viewpoints),
    comparison: normalizeComparison(item.comparison, meta.sources),
    consensus: normalizeConsensus(item.consensus),
    disagreements: normalizeDisagreement(item.disagreements),
    evidence: normalizeEvidence(item.evidence),
    uncertainties: normalizeUncertainties(item.uncertainties || item.unresolved),
    integrated_analysis: text(item.integrated_analysis, 5000),
    further_questions: list(item.further_questions, 12, 400),
    sources: (Array.isArray(item.sources) ? item.sources : Array.isArray(meta.sources) ? meta.sources : []).slice(0, 30).map(normalizeSourceRef),
    partial: Boolean(meta.partial),
    warnings: Array.isArray(meta.warnings) ? meta.warnings.slice(0, 20) : [],
    model_info: meta.modelInfo || null,
  };
}
