/**
 * 刘看山桌宠 - 本地规则式摘要（阶段 4）
 *
 * 纯函数模块：不访问 DOM、不读取页面、不联网、不调用任何模型。
 * 只处理传入的文本，输出“本地规则摘要，仅供快速浏览”。
 *
 * 对外入口：window.LiuKanshanSummary.generateLocalSummary(pageData)
 */
(() => {
  "use strict";

  const MAX_INPUT_CHARS = 8000;
  const SUMMARY_CHAR_LIMIT = 1000;
  const MAX_SUMMARY_PARAGRAPHS = 6;
  const MIN_PARAGRAPH_CHARS = 20;
  const MIN_VALID_CONTENT_CHARS = 60;
  const KEY_POINT_LIMIT = 4;

  const STRONG_KEYWORDS = [
    "总结",
    "结论",
    "因此",
    "所以",
    "核心",
    "关键",
    "最重要的是",
    "conclusion",
    "therefore",
    "in conclusion",
    "key point",
    "summary",
  ];

  const NORMAL_KEYWORDS = [
    "原因",
    "方法",
    "步骤",
    "首先",
    "其次",
    "最后",
    "但是",
    "然而",
    "重要",
    "例如",
    "比如",
    "问题",
    "解决",
    "建议",
    "意味着",
    "实际上",
    "研究发现",
    "数据显示",
    "because",
    "however",
    "important",
    "first",
    "finally",
    "result",
    "method",
    "reason",
    "for example",
  ];

  const NOISE_PATTERNS = [
    /^(赞同|反对|评论|分享|收藏|喜欢|举报|关注|发布于|编辑于|更新于|查看全部|展开全部|收起|阅读全文|广告|登录|注册|打开知乎|下载知乎|扫码|App ?内打开)/i,
    /^\d+\s*(人赞同|条评论|次浏览|个回答|个关注)/,
    /^(https?:\/\/|www\.)\S+$/i,
    /^[\d\s.,;:+\-—…·%/]+$/,
    /^[\p{P}\p{S}\s]+$/u,
    /^(作者|来源|编辑|责编|图片来源)[:：]?$/,
  ];

  function normalizeText(text) {
    return String(text || "")
      .replace(/\r\n?/g, "\n")
      .replace(/[\u200b-\u200d\ufeff]/g, "")
      .replace(/\u00a0/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function normalizeInline(text) {
    return String(text || "")
      .replace(/[\u200b-\u200d\ufeff]/g, "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isNoiseText(text) {
    if (!text) {
      return true;
    }
    return NOISE_PATTERNS.some((pattern) => pattern.test(text));
  }

  function splitSentences(text) {
    const prepared = String(text || "")
      .replace(/([。！？!?；;])\s*/g, "$1\n")
      .replace(/\.\s+(?=[A-Z"“])/g, ".\n");
    return prepared
      .split(/\n+/)
      .map(normalizeInline)
      .filter(Boolean);
  }

  /**
   * 将过长的单段按句子重新分组，避免整篇文章挤成一个段落。
   */
  function groupSentences(sentences, targetChars) {
    const groups = [];
    let buffer = "";

    sentences.forEach((sentence) => {
      if (buffer && buffer.length + sentence.length > targetChars) {
        groups.push(buffer);
        buffer = sentence;
        return;
      }
      buffer += sentence;
      if (buffer.length >= targetChars) {
        groups.push(buffer);
        buffer = "";
      }
    });

    if (buffer) {
      groups.push(buffer);
    }
    return groups;
  }

  function splitParagraphs(rawText) {
    const normalized = normalizeText(rawText);
    if (!normalized) {
      return [];
    }

    let parts = normalized
      .split(/\n+/)
      .map(normalizeInline)
      .filter(Boolean);

    if (parts.length <= 1 && normalized.length > 240) {
      parts = groupSentences(splitSentences(normalized), 320);
    } else {
      parts = parts.reduce((result, part) => {
        if (part.length <= 900) {
          result.push(part);
          return result;
        }
        groupSentences(splitSentences(part), 320).forEach((group) => {
          result.push(group);
        });
        return result;
      }, []);
    }

    return parts;
  }

  function signature(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/[\s\p{P}\p{S}]/gu, "");
  }

  function isDuplicateParagraph(candidate, existing) {
    if (!candidate) {
      return true;
    }

    for (let index = 0; index < existing.length; index += 1) {
      const other = existing[index];
      if (candidate === other) {
        return true;
      }

      const shorter = Math.min(candidate.length, other.length);
      const longer = Math.max(candidate.length, other.length);
      if (shorter < 40 || longer === 0) {
        continue;
      }
      if (
        (candidate.includes(other) || other.includes(candidate)) &&
        shorter / longer > 0.82
      ) {
        return true;
      }
    }
    return false;
  }

  function filterParagraphs(paragraphs) {
    const seen = [];
    const result = [];

    paragraphs.forEach((paragraph) => {
      const text = normalizeInline(paragraph);
      if (!text || isNoiseText(text)) {
        return;
      }
      if (text.length < MIN_PARAGRAPH_CHARS) {
        return;
      }

      const sig = signature(text);
      if (sig.length < 12 || isDuplicateParagraph(sig, seen)) {
        return;
      }

      seen.push(sig);
      result.push(text);
    });

    return result;
  }

  function countKeywords(text) {
    const lower = String(text || "").toLowerCase();
    let strong = 0;
    let normal = 0;

    STRONG_KEYWORDS.forEach((keyword) => {
      if (lower.includes(keyword.toLowerCase())) {
        strong += 1;
      }
    });

    NORMAL_KEYWORDS.forEach((keyword) => {
      if (lower.includes(keyword.toLowerCase())) {
        normal += 1;
      }
    });

    return {
      strong,
      normal,
      score: Math.min(4.5, strong * 1.8 + Math.min(3, normal) * 0.7),
      total: strong + normal,
    };
  }

  function scoreParagraph(text, index, total) {
    let score = 0;

    if (index === 0) {
      score += 2.2;
    } else if (index <= 2) {
      score += 0.8;
    }

    if (total > 2 && index === total - 1) {
      score += 1.1;
    }

    const keywords = countKeywords(text);
    score += keywords.score;

    if (text.length >= 80 && text.length <= 300) {
      score += 1.2;
    } else if (text.length > 300 && text.length <= 600) {
      score += 0.4;
    } else if (text.length > 600) {
      score -= 0.8;
    } else if (text.length < 50) {
      score -= 0.4;
    }

    if (/[0-9０-９]/.test(text) || /例如|比如|for example|e\.g\./i.test(text)) {
      score += 0.3;
    }

    return score;
  }

  function truncateAtSentence(text, maxChars) {
    if (text.length <= maxChars) {
      return text;
    }

    const cut = text.slice(0, maxChars);
    const punctuation = ["。", "！", "？", "!", "?", "；", ";", "."];
    let lastIndex = -1;

    punctuation.forEach((mark) => {
      const index = cut.lastIndexOf(mark);
      if (index > lastIndex) {
        lastIndex = index;
      }
    });

    if (lastIndex >= maxChars * 0.6) {
      return cut.slice(0, lastIndex + 1).trim();
    }
    return cut.trim() + "…";
  }

  function selectSummaryParagraphs(paragraphs) {
    const scored = paragraphs.map((text, index) => ({
      index,
      text,
      score: scoreParagraph(text, index, paragraphs.length),
    }));

    const chosen = new Set();
    let totalChars = 0;

    function addParagraph(index, allowTruncate) {
      if (chosen.has(index) || chosen.size >= MAX_SUMMARY_PARAGRAPHS) {
        return;
      }

      const source = paragraphs[index];
      if (!source) {
        return;
      }

      const separator = totalChars > 0 ? 2 : 0;
      const remaining = SUMMARY_CHAR_LIMIT - totalChars - separator;
      if (remaining < 40) {
        return;
      }

      let text = source;
      if (text.length > remaining) {
        if (!allowTruncate) {
          return;
        }
        text = truncateAtSentence(text, remaining);
      }

      if (!text) {
        return;
      }

      chosen.add(index);
      totalChars += text.length + separator;
    }

    if (paragraphs.length === 0) {
      return [];
    }

    // 开头介绍段落优先保留。
    addParagraph(0, true);

    // 结尾只有在带有总结性线索时才优先保留，避免机械地取首尾。
    if (paragraphs.length > 2) {
      const lastIndex = paragraphs.length - 1;
      if (countKeywords(paragraphs[lastIndex]).total > 0) {
        addParagraph(lastIndex, false);
      }
    }

    const remaining = scored
      .filter((item) => !chosen.has(item.index))
      .sort((a, b) => {
        if (b.score !== a.score) {
          return b.score - a.score;
        }
        return a.index - b.index;
      });

    remaining.forEach((item) => {
      addParagraph(item.index, false);
    });

    // 正文很短或段落都偏长时，至少保留两段，避免摘要只剩一句。
    if (chosen.size < 2 && paragraphs.length >= 2) {
      const nextIndex = scored
        .filter((item) => !chosen.has(item.index))
        .sort((a, b) => b.score - a.score)[0];
      if (nextIndex) {
        addParagraph(nextIndex.index, true);
      }
    }

    return Array.from(chosen)
      .sort((a, b) => a - b)
      .map((index) => ({
        index,
        text: truncateAtSentence(paragraphs[index], SUMMARY_CHAR_LIMIT),
      }));
  }

  function makeKeyPoints(paragraphs, selected) {
    const source = [];
    const selectedIndexes = new Set(selected.map((item) => item.index));

    selected.forEach((item) => {
      source.push({ text: item.text, order: item.index * 100 });
    });

    paragraphs.forEach((text, index) => {
      if (!selectedIndexes.has(index)) {
        source.push({ text: text, order: index * 100 + 50 });
      }
    });

    const candidates = [];
    source.forEach((entry) => {
      splitSentences(entry.text).forEach((sentence, sentenceIndex) => {
        const text = normalizeInline(sentence);
        if (text.length < 14 || text.length > 150) {
          return;
        }
        if (isNoiseText(text)) {
          return;
        }

        const keywords = countKeywords(text);
        const hasStructure =
          /步骤|方法|建议|原因|结果|意味着|第一|第二|第三|首先|其次|最后/i.test(
            text
          ) || /[0-9０-９]{2,}/.test(text);

        if (keywords.total === 0 && !hasStructure) {
          return;
        }

        candidates.push({
          text: text,
          order: entry.order + sentenceIndex * 0.01,
          score:
            keywords.strong * 2 +
            keywords.normal * 0.8 +
            (hasStructure ? 0.8 : 0) +
            (text.length >= 20 && text.length <= 90 ? 0.6 : 0),
        });
      });
    });

    candidates.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.order - b.order;
    });

    const seen = [];
    const picked = [];

    candidates.forEach((candidate) => {
      if (picked.length >= KEY_POINT_LIMIT) {
        return;
      }
      const sig = signature(candidate.text);
      if (sig.length < 12 || isDuplicateParagraph(sig, seen)) {
        return;
      }
      seen.push(sig);
      picked.push(candidate);
    });

    // 没有明显关键词时，使用已选段落的首句作为原文观点，不自行改写。
    if (picked.length === 0) {
      selected.forEach((item) => {
        if (picked.length >= 2) {
          return;
        }
        const sentence = splitSentences(item.text)[0];
        if (sentence && sentence.length >= 12) {
          picked.push({ text: truncateAtSentence(sentence, 120), order: 0 });
        }
      });
    }

    return picked
      .sort((a, b) => a.order - b.order)
      .slice(0, KEY_POINT_LIMIT)
      .map((item) => item.text);
  }

  function makeStudyTip(sourceType, content) {
    const lower = String(content || "").toLowerCase();

    if (/步骤|方法|如何|怎么|教程|指南|how to|steps|guide/i.test(content)) {
      return "试着把文中的方法整理成 3 个可执行步骤。";
    }
    if (sourceType === "answer") {
      return "先自己回答一遍这个问题，再对照文中的思路。";
    }
    if (sourceType === "question") {
      return "读完后试着用一句话概括这个问题的主要观点。";
    }
    if (sourceType === "article") {
      return "尝试用自己的话复述核心观点，看看是否真正理解。";
    }
    if (/[a-z]{20,}/i.test(lower)) {
      return "遇到英文长句时，先找出主语和谓语，再理解整句意思。";
    }
    return "尝试用自己的话复述核心观点，看看是否真正理解。";
  }

  function makeFailure(title, pageData, message) {
    return {
      ok: false,
      title: title || "未能识别页面标题",
      summary: [],
      keyPoints: [],
      studyTip: "",
      sourceType: (pageData && pageData.sourceType) || "unknown",
      truncated: Boolean(pageData && pageData.truncated),
      generatedAt: Date.now(),
      message: message,
      charCount: 0,
    };
  }

  /**
   * 生成规则式摘要。
   * @param {{title?:string, content?:string, sourceType?:string, truncated?:boolean}} pageData
   * @returns {object}
   */
  function generateLocalSummary(pageData) {
    const data = pageData && typeof pageData === "object" ? pageData : {};
    const title = normalizeInline(data.title).slice(0, 200);
    const rawContent = String(data.content || "").slice(0, MAX_INPUT_CHARS);
    const sourceType = data.sourceType || "unknown";
    const truncated = Boolean(data.truncated);

    const paragraphs = filterParagraphs(splitParagraphs(rawContent));
    const totalChars = paragraphs.reduce(
      (sum, paragraph) => sum + paragraph.length,
      0
    );

    if (paragraphs.length === 0 || totalChars < MIN_VALID_CONTENT_CHARS) {
      return makeFailure(
        title,
        data,
        "当前页面可提取的有效内容不足，无法生成可靠摘要。"
      );
    }

    const selected = selectSummaryParagraphs(paragraphs);
    if (selected.length === 0) {
      return makeFailure(
        title,
        data,
        "当前页面可提取的有效内容不足，无法生成可靠摘要。"
      );
    }

    const summary = selected.map((item) => item.text).filter(Boolean);
    if (summary.join("").length < 40) {
      return makeFailure(
        title,
        data,
        "当前页面可提取的有效内容不足，无法生成可靠摘要。"
      );
    }

    const keyPoints = makeKeyPoints(paragraphs, selected);
    const studyTip = makeStudyTip(sourceType, rawContent);

    return {
      ok: true,
      title: title || "未能识别页面标题",
      summary: summary,
      keyPoints: keyPoints,
      studyTip: studyTip,
      sourceType: sourceType,
      truncated: truncated,
      generatedAt: Date.now(),
      message: truncated
        ? "正文较长，本次只处理前 8000 个字符。"
        : "以下内容仅根据当前可提取的页面文本整理。",
      charCount: rawContent.length,
    };
  }

  window.LiuKanshanSummary = {
    MAX_INPUT_CHARS,
    generateLocalSummary,
  };
})();
