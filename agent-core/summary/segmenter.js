/**
 * 阶段十：长文本分析、策略选择与分段。
 *
 * 约束：
 * 1. 不把字符数当 Token 数；只提供保守估算并标注 estimated。
 * 2. 分段优先章节 → 段落 → 句子 → 字符，保持原文顺序与可追溯偏移。
 * 3. 不伪造章节标题；找不到章节标题时使用空标题。
 */

import { SUMMARY } from "../config.js";

const SENTENCE_END = /[。！？!?；;]/;

export function countChars(text) {
  return Array.from(typeof text === "string" ? text : "").length;
}

/** 保守估算：中文约 1.5 字符/token，只用于预算，不代表真实用量。 */
export function estimateTokens(chars, charsPerToken = SUMMARY.charsPerToken) {
  const value = Number(chars) || 0;
  return Math.ceil(value / Math.max(0.5, charsPerToken));
}

/** 找出章节标题在正文中的位置；找不到的标题跳过，不伪造。 */
function locateSections(content, sections) {
  const list = Array.isArray(sections) ? sections : [];
  const ranges = [];
  let cursor = 0;
  for (const section of list) {
    const title = typeof section?.title === "string" ? section.title.trim() : "";
    if (!title) continue;
    const at = content.indexOf(title, cursor);
    if (at < 0) continue;
    if (ranges.length > 0) ranges[ranges.length - 1].end = at;
    ranges.push({ title, start: at, end: content.length });
    cursor = at + title.length;
  }
  if (ranges.length === 0) ranges.push({ title: "", start: 0, end: content.length });
  else ranges[0].start = 0;
  return ranges;
}

/** 把一段拆成句子，保留句末标点；超长无标点时退化为字符切分。 */
export function splitSentences(text) {
  const source = String(text || "");
  const out = [];
  let buffer = "";
  for (const char of source) {
    buffer += char;
    if (SENTENCE_END.test(char) || char === "\n") {
      if (buffer.trim()) out.push(buffer);
      buffer = "";
    }
  }
  if (buffer.trim()) out.push(buffer);
  return out.length > 0 ? out : [source];
}

function splitLongBlock(block, maxChars) {
  if (countChars(block) <= maxChars) return [block];
  const pieces = [];
  let current = "";
  for (const sentence of splitSentences(block)) {
    if (countChars(current) + countChars(sentence) <= maxChars) {
      current += sentence;
      continue;
    }
    if (current.trim()) pieces.push(current);
    if (countChars(sentence) <= maxChars) {
      current = sentence;
      continue;
    }
    const chars = Array.from(sentence);
    for (let index = 0; index < chars.length; index += maxChars) {
      pieces.push(chars.slice(index, index + maxChars).join(""));
    }
    current = "";
  }
  if (current.trim()) pieces.push(current);
  return pieces.filter((item) => item.trim() !== "");
}

function tailForOverlap(previous, limit) {
  if (!previous || limit <= 0) return "";
  const sentences = splitSentences(previous).filter((item) => item.trim() !== "");
  let tail = "";
  for (let index = sentences.length - 1; index >= 0; index -= 1) {
    const candidate = sentences[index] + tail;
    if (countChars(candidate) > limit) break;
    tail = candidate;
  }
  return tail;
}

/** 分析正文结构与长度。 */
export function analyzeText(content, sections = []) {
  const text = String(content || "");
  const paragraphs = text.split(/\n{2,}/).filter((item) => item.trim() !== "");
  const chars = countChars(text);
  const nonEmpty = text.trim();
  const duplicateParagraphs = paragraphs.length - new Set(paragraphs.map((p) => p.trim())).size;
  const emptyParagraphs = Math.max(0, text.split("\n").length - paragraphs.length);
  const codeFences = (text.match(/```/g) || []).length;
  const headingSections = (Array.isArray(sections) ? sections : []).filter(
    (section) => section && typeof section.title === "string" && section.title.trim() !== "",
  ).length;
  return {
    chars,
    paragraphs: paragraphs.length,
    sections: headingSections,
    code_blocks: Math.floor(codeFences / 2),
    empty_paragraphs: emptyParagraphs,
    duplicate_paragraphs: duplicateParagraphs,
    estimated_tokens: estimateTokens(chars),
    token_estimate: "estimated",
    empty: nonEmpty === "",
  };
}

/** 选择策略：只做保守预算判断，不假定所有模型一致。 */
export function chooseStrategy(analysis, config = SUMMARY) {
  if (analysis.empty || analysis.chars === 0) {
    return { strategy: "failed", reason: "empty" };
  }
  if (
    analysis.chars <= config.directMaxChars &&
    analysis.estimated_tokens <= config.directMaxTokens
  ) {
    return { strategy: "direct", reason: "within_direct_budget" };
  }
  const chunkCount = Math.ceil(analysis.chars / Math.max(1, config.chunkChars));
  return {
    strategy: chunkCount <= 2 ? "medium" : "long",
    reason: "exceeds_direct_budget",
  };
}

/**
 * 分段。
 * @returns {Array<{chunk_id,index,section_title,content,start_offset,end_offset,estimated_tokens,is_first,is_last,has_overlap}>}
 */
export function segmentText({ content, sections = [], config = SUMMARY } = {}) {
  const text = String(content || "");
  if (text.trim() === "") return [];
  const ranges = locateSections(text, sections);
  const maxChars = Math.max(200, config.chunkChars);
  const overlapChars = Math.max(0, Math.min(config.chunkOverlapChars, Math.floor(maxChars / 4)));
  const chunks = [];

  for (const range of ranges) {
    const sectionText = text.slice(range.start, range.end);
    if (sectionText.trim() === "") continue;
    const paragraphs = sectionText.split(/\n{2,}/);
    let buffer = "";
    let bufferStart = range.start;
    let cursor = range.start;
    let previousContent = "";

    const flush = () => {
      if (buffer.trim() === "") {
        buffer = "";
        return;
      }
      const overlap = tailForOverlap(previousContent, overlapChars);
      const body = overlap && !buffer.startsWith(overlap) ? `${overlap}\n\n${buffer}` : buffer;
      chunks.push({
        chunk_id: `chunk_${String(chunks.length + 1).padStart(3, "0")}`,
        index: chunks.length + 1,
        section_title: range.title,
        content: body,
        start_offset: bufferStart,
        end_offset: bufferStart + buffer.length,
        estimated_tokens: estimateTokens(countChars(body)),
        is_first: chunks.length === 0,
        is_last: false,
        has_overlap: Boolean(overlap && !buffer.startsWith(overlap)),
      });
      previousContent = buffer;
      buffer = "";
    };

    for (const paragraph of paragraphs) {
      const separator = buffer ? "\n\n" : "";
      const candidate = `${buffer}${separator}${paragraph}`;
      if (countChars(candidate) <= maxChars) {
        if (!buffer) bufferStart = cursor;
        buffer = candidate;
        cursor += paragraph.length + 2;
        continue;
      }
      flush();
      const pieces = splitLongBlock(paragraph, maxChars);
      for (let index = 0; index < pieces.length; index += 1) {
        if (index > 0) flush();
        if (!buffer) bufferStart = cursor;
        buffer = pieces[index];
        cursor += pieces[index].length;
      }
      if (buffer && countChars(buffer) >= maxChars) flush();
    }
    flush();
  }

  if (chunks.length > config.maxChunks) {
    const droppedStart = chunks[config.maxChunks]?.start_offset ?? text.length;
    chunks.length = config.maxChunks;
    chunks.truncated = true;
    chunks.dropped_chars = Math.max(0, text.length - droppedStart);
  }
  if (chunks.length > 0) chunks[chunks.length - 1].is_last = true;
  return chunks;
}
