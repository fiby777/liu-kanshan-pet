/**
 * 刘看山桌宠 - 本地规则式摘要（阶段 4 专项优化版）
 *
 * 纯函数模块：不访问 DOM、不读取页面、不联网、不调用任何模型。
 * 只处理传入的文本，输出“本地规则摘要，仅供快速浏览”。
 *
 * 算法流程：
 * 预处理 -> 句子切分 -> 多特征评分 -> 相似度去重 -> MMR 多样性选择
 * -> 章节覆盖补足 -> 恢复原文顺序 -> 知识卡片字段输出。
 *
 * 对外入口：window.LiuKanshanSummary.generateLocalSummary(pageData, options)
 */
(() => {
  "use strict";

  /**
   * 所有可调参数集中在这里。
   * 权重之和为 1；修改权重后建议重新运行 tests/run-summary-tests.js。
   */
  const CONFIG = Object.freeze({
    maxInputChars: 8000,
    minValidContentChars: 12,
    minParagraphChars: 4,
    minSentenceChars: 6,
    minSummaryChars: 8,

    weights: Object.freeze({
      title: 0.16,
      keyword: 0.28,
      position: 0.12,
      cue: 0.1,
      density: 0.12,
      section: 0.14,
      type: 0.08,
    }),

    similarity: Object.freeze({
      duplicateThreshold: 0.92,
      mmrLambda: 0.7,
      keyPointThreshold: 0.86,
    }),

    selection: Object.freeze({
      // 单句摘要通常很短，长文需要更多句子才能达到目标长度。
      // hardMax 仍是最终长度上限，因此这里放宽句数不会让摘要无限增长。
      maxSentences: 30,
      sentenceLengthEstimate: 26,
      hardMaxRatio: 1.15,
      stopMarginalScore: -0.02,
      tangentPenalty: 0.18,
    }),

    section: Object.freeze({
      maxRatio: 0.45,
      coverageBonus: 0.1,
      overusePenalty: 0.15,
      minImportanceForCoverage: 0.35,
    }),

    keyPoints: Object.freeze({
      limit: 4,
      minChars: 10,
      maxChars: 220,
    }),

    // 原文长度 -> 摘要目标长度。短文章按比例，长文章按区间插值。
    lengthTiers: Object.freeze([
      Object.freeze({
        maxSource: 500,
        mode: "ratio",
        ratioMin: 0.4,
        ratioMax: 0.7,
        min: 40,
        max: 350,
      }),
      Object.freeze({
        maxSource: 2000,
        sourceMin: 500,
        targetMin: 300,
        targetMax: 500,
      }),
      Object.freeze({
        maxSource: 5000,
        sourceMin: 2000,
        targetMin: 500,
        targetMax: 800,
      }),
      Object.freeze({
        maxSource: Infinity,
        sourceMin: 5000,
        span: 3000,
        targetMin: 800,
        targetMax: 1000,
      }),
    ]),
  });

  const NOISE_PATTERNS = [
    /^(赞同|反对|评论|分享|收藏|喜欢|举报|关注|发布于|编辑于|更新于|查看全部|展开全部|收起|阅读全文|广告|登录|注册|打开知乎|下载知乎|扫码|App ?内打开)/i,
    /^\d+\s*(人赞同|条评论|次浏览|个回答|个关注|个收藏)/,
    /^(https?:\/\/|www\.)\S+$/i,
    /^[\d\s.,;:+\-—…·%/]+$/,
    /^[\p{P}\p{S}\s]+$/u,
    /^(作者|来源|编辑|责编|图片来源)[:：]?$/,
  ];

  // 中英文观点提示词。只作为辅助特征，不直接决定入选。
  const CUE_GROUPS = [
    {
      name: "conclusion",
      weight: 1,
      patterns: [
        /总之/, /综上/, /由此可见/, /因此/, /所以/, /结论/, /核心是/,
        /本质上/, /关键在于/, /最重要的是/, /主要原因/, /值得注意的是/,
        /需要注意/, /归根结底/, /最终/, /结论先行/,
        // “意识到”“建议”常出现在经验总结或行动建议中，作为弱结论线索。
        /意识到/, /建议/, /学到/, /启示/,
        /\bin conclusion\b/i, /\btherefore\b/i,
        /\bthus\b/i, /\bthe key is\b/i, /\bthe main reason\b/i, /\bultimately\b/i,
      ],
    },
    {
      name: "contrast",
      weight: 0.7,
      patterns: [/但是/, /然而/, /不过/, /事实上/, /实际上/, /\bhowever\b/i, /\bbut\b/i],
    },
    {
      name: "enumeration",
      weight: 0.6,
      patterns: [
        /首先/, /其次/, /再次/, /最后/, /第一/, /第二/, /第三/, /第四/, /第五/,
        /一方面/, /另一方面/, /\bfirst\b/i, /\bsecond\b/i, /\bfinally\b/i,
        // “从健康角度看”“在成本方面”是常见的分点论述框架。
        /^(从|在|对|对于)[^，。；]{1,10}(角度|方面|来看|看)/,
      ],
    },
    {
      name: "reason",
      weight: 0.5,
      patterns: [
        /因为/, /由于/, /导致/, /说明/, /研究表明/, /数据显示/, /这意味着/,
        /\bbecause\b/i, /\bsince\b/i, /\bresult\b/i, /\bevidence\b/i,
      ],
    },
    {
      name: "example",
      weight: 0.4,
      patterns: [/例如/, /比如/, /举例/, /\bfor example\b/i, /\be\.g\./i],
    },
    {
      name: "advice",
      weight: 0.6,
      patterns: [
        /建议/, /应该/, /避免/, /减少/, /有助于/, /最好/, /不妨/, /记得/, /睡前/,
        /\bshould\b/i, /\bavoid\b/i, /\brecommend\b/i,
      ],
    },
    {
      name: "definition",
      weight: 0.55,
      patterns: [
        /是指/, /指的是/, /定义为/, /称为/, /涉及/, /包括/, /分为/,
        /\bdefined as\b/i, /\brefers to\b/i,
      ],
    },
  ];

  // 明显的跑题/插叙标记。只做轻微降权，避免误伤“顺便补充一个相关例子”这类内容。
  const TANGENT_RE =
    /^(顺便|顺带|题外话|插一句|说句题外话|另外说一句|扯远了)|(?:顺便说一句|顺便提一句|题外话)/;

  // 常见中文虚词/功能字。用于降低“的、了、是”等字符组合的权重，
  // 这不是分词，只是轻量词面特征过滤。
  const CJK_STOP_CHARS = new Set(
    "的了是在和与及或而也都就又还被把让给对从到于为以其这那些个们我你他她它很更最不没无有会能可要应需将已经过着地得之乎者也".split("")
  );

  const CJK_STOP_BIGRAMS = new Set([
    "我们", "你们", "他们", "她们", "它们", "这个", "那个", "这些", "那些",
    "一个", "一种", "一些", "没有", "不是", "就是", "还是", "也是", "但是",
    "然而", "因为", "所以", "如果", "虽然", "而且", "并且", "以及", "对于",
    "关于", "通过", "进行", "可以", "能够", "需要", "应该", "已经", "现在",
    "时候", "什么", "怎么", "怎样", "为什么", "如何", "其中", "这种", "那种",
    "这样", "那样", "方面", "问题", "情况", "时候", "非常", "比较", "更加",
  ]);

  const EN_STOPWORDS = new Set([
    "the", "a", "an", "and", "or", "but", "if", "then", "than", "so", "because",
    "as", "of", "to", "in", "on", "at", "by", "for", "with", "from", "into",
    "about", "over", "after", "before", "between", "is", "are", "was", "were",
    "be", "been", "being", "do", "does", "did", "have", "has", "had", "will",
    "would", "can", "could", "should", "may", "might", "must", "this", "that",
    "these", "those", "it", "its", "we", "you", "they", "he", "she", "i", "my",
    "our", "your", "their", "his", "her", "not", "no", "yes", "very", "more",
    "most", "some", "any", "all", "each", "other", "such", "which", "who",
    "whom", "whose", "what", "when", "where", "why", "how", "there", "here",
  ]);

  const ABBREVIATIONS = new Set([
    "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc", "e.g",
    "i.e", "fig", "no", "inc", "ltd", "co", "u.s", "a.m", "p.m", "approx",
    "dept", "est", "al",
  ]);

  const HEADING_PATTERNS = [
    /^#{1,6}\s+/,
    /^第[一二三四五六七八九十百千0-9]+[章节部分篇]/,
    /^第[一二三四五六七八九十0-9]+步/,
    /^[一二三四五六七八九十]+[、.．]/,
    /^[（(][一二三四五六七八九十0-9]+[)）]/,
    /^\d+[、.．]\s*/,
  ];

  const HEADING_KEYWORD_RE =
    /^(前言|序言|引言|背景|简介|概述|核心|原理|方法|步骤|流程|实践|案例|示例|注意事项|常见问题|总结|结论|讨论|参考|附录|后记|写在最后|准备工作|准备|目标|结果|原因|分析|建议)/;

  const QUESTION_HEADING_RE =
    /^(什么|为什么|如何|怎么|怎样|哪些|是否).{0,24}[？?]?$/;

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
        shorter / longer > 0.9
      ) {
        return true;
      }
    }
    return false;
  }

  function joinTexts(left, right) {
    if (!left) {
      return right;
    }
    if (!right) {
      return left;
    }
    const last = left[left.length - 1];
    // 中文句末/标点后直接拼接；英文句点、逗号后接中文时保留一个空格，
    // 避免出现 "analysis.它" 这种混排粘连。
    if (/[\u3400-\u4dbf\u4e00-\u9fff。！？；：，、”’）】]/.test(last)) {
      return left + right;
    }
    return left + " " + right;
  }

  /**
   * 按句子切分。英文句点会排除小数、常见缩写和域名；
   * 中文按句号、问号、感叹号、分号、省略号切分。
   */
  function splitSentences(text) {
    const source = normalizeInline(text);
    if (!source) {
      return [];
    }

    const pieces = [];
    let start = 0;

    for (let index = 0; index < source.length; index += 1) {
      const char = source[index];
      let boundary = false;

      if ("。！？!?；;".includes(char)) {
        boundary = true;
      } else if (char === "…") {
        boundary = true;
        while (source[index + 1] === "…") {
          index += 1;
        }
      } else if (char === ".") {
        const prev = source[index - 1] || "";
        const next = source[index + 1] || "";
        if (/\d/.test(prev) && /\d/.test(next)) {
          continue;
        }
        if (next && !/\s/.test(next)) {
          continue;
        }
        const before = source.slice(Math.max(0, index - 12), index);
        const wordMatch = before.match(/([A-Za-z.]+)$/);
        if (wordMatch) {
          const word = wordMatch[1].toLowerCase().replace(/\.$/, "");
          if (ABBREVIATIONS.has(word) || /^[a-z]$/.test(word)) {
            continue;
          }
        }
        const after = source.slice(index + 1).replace(/^\s+/, "");
        if (
          after &&
          !/^[A-Z0-9"'“‘(\[]/.test(after) &&
          !/^[\u3400-\u4dbf\u4e00-\u9fff]/.test(after)
        ) {
          continue;
        }
        boundary = true;
      }

      if (!boundary) {
        continue;
      }

      let end = index + 1;
      while (end < source.length && /[”’」』）)】\]"']/.test(source[end])) {
        end += 1;
      }
      const piece = source.slice(start, end).trim();
      if (piece) {
        pieces.push(piece);
      }
      start = end;
      index = end - 1;
    }

    const tail = source.slice(start).trim();
    if (tail) {
      pieces.push(tail);
    }

    // 分号切出的“首先”“总之”等短片段并入后一句，避免碎片进入摘要。
    const merged = [];
    for (let index = 0; index < pieces.length; index += 1) {
      const piece = pieces[index];
      if (piece.length < CONFIG.minSentenceChars && index + 1 < pieces.length) {
        pieces[index + 1] = joinTexts(piece, pieces[index + 1]);
        continue;
      }
      if (piece.length < CONFIG.minSentenceChars && merged.length > 0) {
        merged[merged.length - 1] = joinTexts(merged[merged.length - 1], piece);
        continue;
      }
      merged.push(piece);
    }
    return merged;
  }

  function groupSentences(sentences, targetChars) {
    const groups = [];
    let buffer = "";

    sentences.forEach((sentence) => {
      if (buffer && buffer.length + sentence.length > targetChars) {
        groups.push(buffer);
        buffer = sentence;
        return;
      }
      buffer = joinTexts(buffer, sentence);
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
      const expanded = [];
      parts.forEach((part) => {
        if (part.length > 700) {
          groupSentences(splitSentences(part), 360).forEach((group) => {
            expanded.push(group);
          });
        } else {
          expanded.push(part);
        }
      });
      parts = expanded;
    }

    return parts;
  }

  function filterParagraphs(paragraphs) {
    const seen = [];
    const result = [];

    paragraphs.forEach((paragraph) => {
      const text = normalizeInline(paragraph);
      if (!text || isNoiseText(text)) {
        return;
      }
      if (text.length < CONFIG.minParagraphChars) {
        return;
      }

      const sig = signature(text);
      if (sig.length < 4 || isDuplicateParagraph(sig, seen)) {
        return;
      }

      seen.push(sig);
      result.push(text);
    });

    return result;
  }

  /**
   * 保守识别章节标题。只有明确编号、常见标题词或问句标题才算章节，
   * 没有明显结构时不强行制造章节。
   */
  function detectHeading(text, index, paragraphs) {
    const clean = normalizeInline(text);
    if (!clean || clean.length > 40 || isNoiseText(clean)) {
      return false;
    }

    const hasSentenceEnd = /[。！？!?；;]$/.test(clean);
    const isQuestion = /[？?]$/.test(clean);
    if (hasSentenceEnd && !isQuestion) {
      return false;
    }
    if ((clean.match(/[，,]/g) || []).length > 1) {
      return false;
    }

    if (HEADING_PATTERNS.some((pattern) => pattern.test(clean))) {
      return true;
    }
    if (HEADING_KEYWORD_RE.test(clean) && clean.length <= 24) {
      return true;
    }
    if (QUESTION_HEADING_RE.test(clean)) {
      return true;
    }
    return index < paragraphs.length - 1 && clean.length <= 12 && /[:：]$/.test(clean);
  }

  function buildSections(paragraphs) {
    const sections = [];
    let current = { title: "", paragraphs: [] };

    paragraphs.forEach((text, index) => {
      if (detectHeading(text, index, paragraphs)) {
        if (current.paragraphs.length > 0 || current.title) {
          sections.push(current);
        }
        current = { title: text, paragraphs: [] };
      } else {
        current.paragraphs.push({ text, index });
      }
    });

    if (current.paragraphs.length > 0 || current.title) {
      sections.push(current);
    }

    return sections.filter((section) => section.paragraphs.length > 0);
  }

  function isContentBigram(bigram) {
    if (CJK_STOP_BIGRAMS.has(bigram)) {
      return false;
    }
    const first = bigram[0];
    const second = bigram[1];
    return !(CJK_STOP_CHARS.has(first) && CJK_STOP_CHARS.has(second));
  }

  function addFeature(features, token) {
    features.set(token, (features.get(token) || 0) + 1);
  }

  /**
   * 轻量词面特征：英文单词 + 中文字符二元组。
   * 这不是真正的中文分词，只用于词频、相似度和标题重合度计算。
   */
  function extractFeatures(text) {
    const features = new Map();
    const value = String(text || "");

    const englishWords = value.match(/[A-Za-z][A-Za-z0-9'’\-]{1,}/g) || [];
    englishWords.forEach((word) => {
      const clean = word.toLowerCase().replace(/^[-']+|[-']+$/g, "");
      if (clean.length < 2 || EN_STOPWORDS.has(clean)) {
        return;
      }
      addFeature(features, "w:" + clean);
    });

    const cjkRuns =
      value.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g) || [];
    cjkRuns.forEach((run) => {
      if (run.length === 1) {
        if (!CJK_STOP_CHARS.has(run)) {
          addFeature(features, "c:" + run);
        }
        return;
      }
      for (let index = 0; index < run.length - 1; index += 1) {
        const bigram = run.slice(index, index + 2);
        if (isContentBigram(bigram)) {
          addFeature(features, "c:" + bigram);
        }
      }
    });

    return features;
  }

  function buildIdf(sections) {
    const documents = [];
    sections.forEach((section) => {
      section.paragraphs.forEach((paragraph) => {
        documents.push(paragraph.text);
      });
    });

    const docCount = Math.max(1, documents.length);
    const df = new Map();
    documents.forEach((document) => {
      const features = extractFeatures(document);
      features.forEach((count, token) => {
        df.set(token, (df.get(token) || 0) + 1);
      });
    });

    const idf = new Map();
    df.forEach((count, token) => {
      idf.set(token, Math.log((docCount + 1) / (count + 1)) + 1);
    });
    return { idf, docCount };
  }

  function getTokenWeight(idf, token) {
    const value = idf.get(token);
    return value || 1.5;
  }

  function buildVector(features, idf) {
    const weights = new Map();
    let sumSquares = 0;

    features.forEach((count, token) => {
      const weight = count * getTokenWeight(idf, token);
      weights.set(token, weight);
      sumSquares += weight * weight;
    });

    return { weights, norm: Math.sqrt(sumSquares) };
  }

  function cosineSimilarity(left, right) {
    if (!left.norm || !right.norm) {
      return 0;
    }
    const smaller = left.weights.size <= right.weights.size ? left : right;
    const larger = smaller === left ? right : left;
    let dot = 0;

    smaller.weights.forEach((weight, token) => {
      const other = larger.weights.get(token);
      if (other) {
        dot += weight * other;
      }
    });

    return dot / (left.norm * right.norm);
  }

  function getTitleRelevance(unit, titleFeatures, idf, softMatch) {
    if (titleFeatures.size === 0) {
      return 0;
    }

    let total = 0;
    let matched = 0;
    let matchedCount = 0;

    titleFeatures.forEach((token) => {
      const weight = getTokenWeight(idf, token);
      total += weight;
      if (unit.features.has(token)) {
        matched += weight;
        matchedCount += 1;
      }
    });

    if (total === 0) {
      return 0;
    }

    let score = matched / total;
    if (!softMatch) {
      if (matchedCount === 1 && titleFeatures.size >= 3) {
        score *= 0.45;
      } else if (matchedCount === 2 && titleFeatures.size >= 4) {
        score *= 0.75;
      } else if (matchedCount === 1 && titleFeatures.size <= 2) {
        score *= 0.7;
      }
    }

    return clamp(score, 0, 1);
  }

  function detectCues(text) {
    let raw = 0;
    const groups = new Set();

    CUE_GROUPS.forEach((group) => {
      const hit = group.patterns.some((pattern) => pattern.test(text));
      if (hit) {
        raw += group.weight;
        groups.add(group.name);
      }
    });

    return { raw: Math.min(1, raw / 2.2), groups };
  }

  function countMatches(text, pattern) {
    const matches = text.match(pattern);
    return matches ? matches.length : 0;
  }

  /**
   * 基于文本线索的启发式内容类型判断，不是 AI 语义分类。
   * 只用于轻微调整评分和学习提示，不改变原文结论。
   */
  function detectContentType(text) {
    const lengthK = Math.max(1, text.length / 1000);
    const scores = {
      tutorial:
        (countMatches(text, /步骤|教程|如何|怎么|方法|操作|首先|然后|接着|最后|注意|准备|安装|配置|指南|第一|第二|第三|第四|结论先行|下周计划/g) +
          countMatches(text, /\b(step|how to|guide|install|setup|first|then|finally)\b/gi)) /
        lengthK,
      experience:
        (countMatches(text, /我|我的|我们|经历|当时|后来|之前|建议|踩坑|经验|实践|尝试|感受/g) +
          countMatches(text, /\b(i|my|we|experience|advice|learned)\b/gi)) /
        lengthK,
      opinion:
        (countMatches(text, /认为|觉得|观点|看法|支持|反对|理由|论证|争议|问题在于|然而|但是|因此|所以/g) +
          countMatches(text, /\b(opinion|argue|believe|should|however|therefore)\b/gi)) /
        lengthK,
      knowledge:
        (countMatches(text, /定义|概念|原理|机制|本质|研究|数据|实验|科学|理论|是指|意味着|发现|证明/g) +
          countMatches(text, /\b(theory|research|study|evidence|define|mechanism)\b/gi)) /
        lengthK,
    };

    if (countMatches(text, /我|我们/g) >= 5) {
      scores.experience += 1;
    }

    let best = "general";
    let bestScore = 0;
    let secondScore = 0;
    Object.keys(scores).forEach((key) => {
      if (scores[key] > bestScore) {
        secondScore = bestScore;
        bestScore = scores[key];
        best = key;
      } else if (scores[key] > secondScore) {
        secondScore = scores[key];
      }
    });

    if (bestScore < 2.2 || bestScore - secondScore < 0.7) {
      return "general";
    }
    return best;
  }

  function getTypeBonus(type, text) {
    switch (type) {
      case "tutorial":
        return /步骤|方法|操作|注意|首先|然后|接着|结论先行|下周计划|第[一二三四五]，|step|how to|guide/i.test(
          text
        )
          ? 1
          : 0;
      case "experience":
        return /我|我的|经历|建议|经验|踩坑|实践|尝试/i.test(text) ? 1 : 0;
      case "opinion":
        return /认为|觉得|观点|理由|因此|但是|然而|支持|反对/i.test(text) ? 1 : 0;
      case "knowledge":
        return /定义|概念|原理|机制|本质|是指|意味着|研究|数据|实验/i.test(text) ? 1 : 0;
      default:
        return 0;
    }
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function relativePosition(index, count) {
    if (count <= 1) {
      return 0.5;
    }
    return index / (count - 1);
  }

  function getPositionScore(unit) {
    const globalPos =
      unit.totalUnits > 1 ? unit.order / (unit.totalUnits - 1) : 0.5;
    const paragraphPos = relativePosition(
      unit.sentenceIndex,
      unit.paragraphSentenceCount
    );
    const sectionPos = relativePosition(
      unit.sectionSentenceIndex,
      unit.sectionSentenceCount
    );

    let score = 0;
    if (unit.order === 0) {
      score += 0.18;
    }
    if (globalPos <= 0.12) {
      score += 0.08;
    }
    if (sectionPos <= 0.12) {
      score += 0.12;
    }
    if (paragraphPos <= 0.12) {
      score += 0.08;
    }
    if (sectionPos >= 0.8) {
      score += 0.1;
    }
    if (globalPos >= 0.85) {
      score += 0.1;
    }
    if (unit.order === unit.totalUnits - 1) {
      score += 0.15;
    }
    if (
      unit.sectionSentenceCount >= 4 &&
      unit.sectionSentenceIndex === unit.sectionSentenceCount - 1
    ) {
      score += 0.08;
    }

    return clamp(score, 0, 1);
  }

  function getDensityScore(text, features) {
    const length = text.length;
    let score;

    if (length < 8) {
      score = 0.15;
    } else if (length < 16) {
      score = 0.45;
    } else if (length < 26) {
      score = 0.75;
    } else if (length <= 120) {
      score = 1;
    } else if (length <= 180) {
      score = 0.82;
    } else if (length <= 260) {
      score = 0.6;
    } else {
      score = 0.38;
    }

    const digits = (text.match(/[0-9０-９]/g) || []).length;
    const digitRatio = digits / Math.max(1, length);
    if (digitRatio > 0.5) {
      score -= 0.35;
    } else if (digitRatio > 0.3) {
      score -= 0.15;
    }

    const punctuation = (text.match(/[，,、；;：:]/g) || []).length;
    if (punctuation / Math.max(1, length) > 0.12) {
      score -= 0.1;
    }

    let tokenCount = 0;
    features.forEach((count) => {
      tokenCount += count;
    });
    if (tokenCount >= 8 && features.size / tokenCount < 0.45) {
      score -= 0.15;
    }

    if (/(https?:\/\/|www\.|@[a-z0-9.-]+\.[a-z]{2,})/i.test(text)) {
      score -= 0.4;
    }
    if (length < 40 && !/[。！？!?；;.”"')）】]$/.test(text)) {
      score -= 0.12;
    }

    return clamp(score, 0, 1);
  }

  function buildSentenceUnits(sections) {
    const units = [];

    sections.forEach((section, sectionIndex) => {
      const sectionUnits = [];

      section.paragraphs.forEach((paragraph) => {
        const sentences = splitSentences(paragraph.text);
        sentences.forEach((sentence, sentenceIndex) => {
          const text = normalizeInline(sentence);
          if (!text || isNoiseText(text)) {
            return;
          }

          const cue = detectCues(text);
          if (text.length < CONFIG.minSentenceChars && cue.raw === 0) {
            return;
          }

          sectionUnits.push({
            text,
            paragraphIndex: paragraph.index,
            sentenceIndex,
            paragraphSentenceCount: sentences.length,
            sectionIndex,
            sectionTitle: section.title,
            sectionSentenceIndex: 0,
            sectionSentenceCount: 1,
            order: 0,
            totalUnits: 1,
            cueRaw: cue.raw,
            cueGroups: cue.groups,
          });
        });
      });

      sectionUnits.forEach((unit, index) => {
        unit.sectionSentenceIndex = index;
        unit.sectionSentenceCount = sectionUnits.length;
        unit.id = units.length;
        unit.coverageKey =
          sections.length > 1
            ? "s:" + sectionIndex
            : "p:" + unit.paragraphIndex;
        units.push(unit);
      });
    });

    units.forEach((unit, index) => {
      unit.order = index;
      unit.totalUnits = units.length;
    });

    return units;
  }

  function computeSectionImportance(sections, units, titleFeatures, idf) {
    const bySection = new Map();
    units.forEach((unit) => {
      if (!bySection.has(unit.sectionIndex)) {
        bySection.set(unit.sectionIndex, []);
      }
      bySection.get(unit.sectionIndex).push(unit);
    });

    const stats = sections.map((section, index) => {
      const list = bySection.get(index) || [];
      if (list.length === 0) {
        return { index, raw: 0, importance: 0.5 };
      }

      const top = list
        .slice()
        .sort((left, right) => right.keywordRaw - left.keywordRaw)
        .slice(0, 3);
      const averageKeyword =
        top.reduce((sum, unit) => sum + unit.keywordRaw, 0) / top.length;
      const averageCue =
        list.reduce((sum, unit) => sum + unit.cueRaw, 0) / list.length;
      const chars = section.paragraphs.reduce(
        (sum, paragraph) => sum + paragraph.text.length,
        0
      );
      const headingRelevance = section.title
        ? getTitleRelevance(
            { features: extractFeatures(section.title) },
            titleFeatures,
            idf
          )
        : 0.5;

      return {
        index,
        averageKeyword,
        averageCue,
        chars,
        headingRelevance,
        raw: 0,
        importance: 0.5,
      };
    });

    const maxKeyword = Math.max(
      1e-9,
      ...stats.map((item) => item.averageKeyword || 0)
    );
    const maxChars = Math.max(1, ...stats.map((item) => item.chars || 0));

    stats.forEach((item) => {
      const keyword = clamp((item.averageKeyword || 0) / maxKeyword, 0, 1);
      const cue = clamp(item.averageCue || 0, 0, 1);
      const length = clamp(
        Math.log1p(item.chars || 0) / Math.log1p(maxChars),
        0,
        1
      );
      item.raw =
        0.6 * keyword +
        0.2 * cue +
        0.15 * length +
        0.05 * (item.headingRelevance || 0);
    });

    const maxRaw = Math.max(1e-9, ...stats.map((item) => item.raw));
    stats.forEach((item) => {
      item.importance = clamp(item.raw / maxRaw, 0, 1);
    });

    if (stats.length === 1) {
      stats[0].importance = 0.5;
    }
    return stats;
  }

  /**
   * 关键词分数按“相对最高分”缩放，而不是 min-max。
   * TF-IDF 关键词密度在句子之间往往只差几个百分点，min-max 会把微小差异
   * 放大成 0 和 1，导致长句或生僻词偶然主导摘要。相对最高分更稳定。
   */
  function normalizeKeywordScores(values) {
    if (values.length === 0) {
      return [];
    }
    const max = Math.max(1e-9, ...values);
    return values.map((value) => clamp(value / max, 0, 1));
  }

  function scoreCandidates(units, title, sections, idf, contentType) {
    const titleFeatures = new Set(extractFeatures(title).keys());

    // 段落级标题相关性：避免把“只在句子层面没有标题词”的主旨句误判为跑题。
    const paragraphText = new Map();
    sections.forEach((section) => {
      section.paragraphs.forEach((paragraph) => {
        paragraphText.set(paragraph.index, paragraph.text);
      });
    });
    const paragraphTitleCache = new Map();
    function getParagraphTitleRelevance(paragraphIndex) {
      if (!paragraphText.has(paragraphIndex)) {
        return 0;
      }
      if (!paragraphTitleCache.has(paragraphIndex)) {
        const text = paragraphText.get(paragraphIndex);
        paragraphTitleCache.set(
          paragraphIndex,
          getTitleRelevance(
            { features: extractFeatures(text) },
            titleFeatures,
            idf,
            true
          )
        );
      }
      return paragraphTitleCache.get(paragraphIndex);
    }

    units.forEach((unit) => {
      unit.features = extractFeatures(unit.text);
      unit.vector = buildVector(unit.features, idf);
      unit.keywordRaw = keywordImportance(unit.features, unit.vector);
      unit.titleRaw = Math.max(
        getTitleRelevance(unit, titleFeatures, idf),
        getParagraphTitleRelevance(unit.paragraphIndex) * 0.75
      );
      unit.positionRaw = getPositionScore(unit);
      unit.densityRaw = getDensityScore(unit.text, unit.features);
      // 短但有明确观点提示的句子（如“结论先行”）不能因为长度被压得过低。
      if (unit.cueRaw >= 0.6 && unit.text.length >= 6) {
        unit.densityRaw = Math.max(unit.densityRaw, 0.55);
      }
      unit.typeRaw = getTypeBonus(contentType, unit.text);
    });

    // 章节重要性依赖句子的 TF-IDF 与提示词分数，必须放在这些分数计算之后。
    const sectionStats = computeSectionImportance(
      sections,
      units,
      titleFeatures,
      idf
    );

    // 只有 TF-IDF 关键词分数是无界值，需要按最高分缩放；
    // 其余特征本身已在 0~1 区间，直接保留原始差异。
    const keywordNormalized = normalizeKeywordScores(
      units.map((unit) => unit.keywordRaw)
    );

    units.forEach((unit, index) => {
      unit.sectionImportance = sectionStats[unit.sectionIndex]
        ? sectionStats[unit.sectionIndex].importance
        : 0.5;
      unit.norm = {
        titleRaw: clamp(unit.titleRaw, 0, 1),
        keywordRaw: keywordNormalized[index],
        positionRaw: clamp(unit.positionRaw, 0, 1),
        cueRaw: clamp(unit.cueRaw, 0, 1),
        densityRaw: clamp(unit.densityRaw, 0, 1),
        sectionImportance: clamp(unit.sectionImportance, 0, 1),
        typeRaw: clamp(unit.typeRaw, 0, 1),
      };
      unit.baseNorm =
        CONFIG.weights.title * unit.norm.titleRaw +
        CONFIG.weights.keyword * unit.norm.keywordRaw +
        CONFIG.weights.position * unit.norm.positionRaw +
        CONFIG.weights.cue * unit.norm.cueRaw +
        CONFIG.weights.density * unit.norm.densityRaw +
        CONFIG.weights.section * unit.norm.sectionImportance +
        CONFIG.weights.type * unit.norm.typeRaw;
      unit.baseNorm = clamp(unit.baseNorm, 0, 1);
      // 带有“顺便说一句”等标记的插叙通常与主题无关，轻微降权。
      // 同一段的其他句子也应一起降权，避免插叙段只过滤掉第一句。
      const paragraph = paragraphText.get(unit.paragraphIndex) || unit.text;
      if (TANGENT_RE.test(paragraph)) {
        unit.baseNorm = clamp(
          unit.baseNorm - CONFIG.selection.tangentPenalty,
          0,
          1
        );
      }
      // 段落首句若带有明确观点/步骤提示，通常是主题句，给予小幅优先。
      if (unit.sentenceIndex === 0 && unit.cueRaw >= 0.5) {
        unit.baseNorm = clamp(unit.baseNorm + 0.05, 0, 1);
      }
    });

    return { titleFeatures, sectionStats };
  }

  function keywordImportance(features, vector) {
    let tokenCount = 0;
    features.forEach((count) => {
      tokenCount += count;
    });
    if (tokenCount === 0) {
      return 0;
    }
    return vector.norm / Math.sqrt(tokenCount);
  }

  function prefilterDuplicates(units) {
    const sorted = units
      .slice()
      .sort((left, right) => right.baseNorm - left.baseNorm || left.order - right.order);
    const kept = [];

    sorted.forEach((unit) => {
      const duplicate = kept.some(
        (other) =>
          cosineSimilarity(unit.vector, other.vector) >=
          CONFIG.similarity.duplicateThreshold
      );
      if (!duplicate) {
        kept.push(unit);
      }
    });

    return kept.sort((left, right) => left.order - right.order);
  }

  function getSelectionPlan(sourceChars) {
    const tier =
      CONFIG.lengthTiers.find((item) => sourceChars <= item.maxSource) ||
      CONFIG.lengthTiers[CONFIG.lengthTiers.length - 1];
    let target;

    if (tier.mode === "ratio") {
      target = clamp(
        sourceChars * 0.55,
        sourceChars * tier.ratioMin,
        sourceChars * tier.ratioMax
      );
      target = clamp(target, tier.min, tier.max);
    } else {
      const span =
        tier.maxSource === Infinity ? tier.span : tier.maxSource - tier.sourceMin;
      const ratio = clamp((sourceChars - tier.sourceMin) / span, 0, 1);
      target = tier.targetMin + ratio * (tier.targetMax - tier.targetMin);
    }

    target = Math.min(sourceChars, Math.round(target));
    const hardMax = Math.min(
      sourceChars,
      Math.round(target * CONFIG.selection.hardMaxRatio)
    );
    const maxSentences =
      sourceChars < 60
        ? 1
        : Math.min(
            CONFIG.selection.maxSentences,
            Math.max(
              2,
              Math.ceil(target / CONFIG.selection.sentenceLengthEstimate)
            )
          );
    const minSentences = sourceChars < 80 ? 1 : 2;

    return {
      targetChars: Math.max(CONFIG.minSummaryChars, target),
      hardMax: Math.max(CONFIG.minSummaryChars, hardMax),
      maxSentences,
      minSentences,
    };
  }

  /**
   * 先按相似度去掉近重复句，再用 MMR 在“重要性”和“多样性”之间平衡。
   * 最后补足重要章节、文章后半部分和结论句，避免只选开头。
   */
  function selectSummaryUnits(candidates, plan, sectionStats) {
    if (candidates.length === 0) {
      return [];
    }

    const selected = [];
    const selectedIds = new Set();
    const coverageCounts = new Map();
    const sectionCount = sectionStats.length;
    const paragraphCount = new Set(
      candidates.map((unit) => unit.paragraphIndex)
    ).size;
    const coverageCap =
      sectionCount > 1
        ? Math.max(1, Math.ceil(plan.maxSentences * CONFIG.section.maxRatio))
        : paragraphCount >= 4
        ? 1
        : 2;
    const lambda = CONFIG.similarity.mmrLambda;
    let totalChars = 0;

    function addUnit(unit) {
      selected.push(unit);
      selectedIds.add(unit.id);
      // 摘要输出按段落拼接，不额外插入分隔符；这里只统计实际正文字符。
      totalChars += unit.text.length;
      const key = unit.coverageKey;
      coverageCounts.set(key, (coverageCounts.get(key) || 0) + 1);
    }

    function canFit(unit) {
      return totalChars + unit.text.length <= plan.hardMax;
    }

    function tryAdd(unit, allowReplace) {
      if (!unit || selectedIds.has(unit.id)) {
        return false;
      }
      if (selected.length === 0 || canFit(unit)) {
        addUnit(unit);
        return true;
      }
      if (!allowReplace || selected.length <= plan.minSentences) {
        return false;
      }

      // 从低分句开始尝试替换，但必须保证替换后仍不超过 hardMax。
      const lowest = selected
        .slice()
        .sort((left, right) => left.baseNorm - right.baseNorm)
        .find(
          (candidate) =>
            totalChars - candidate.text.length + unit.text.length <=
              plan.hardMax &&
            unit.baseNorm >= candidate.baseNorm - 0.08 &&
            unit.text.length <= candidate.text.length + 60
        );
      if (!lowest) {
        return false;
      }

      const index = selected.indexOf(lowest);
      selected.splice(index, 1);
      selectedIds.delete(lowest.id);
      totalChars -= lowest.text.length;
      const key = lowest.coverageKey;
      coverageCounts.set(key, Math.max(0, (coverageCounts.get(key) || 0) - 1));
      addUnit(unit);
      return true;
    }

    while (selected.length < plan.maxSentences) {
      let best = null;
      let bestScore = -Infinity;

      candidates.forEach((unit) => {
        if (selectedIds.has(unit.id)) {
          return;
        }
        if (!canFit(unit) && selected.length >= plan.minSentences) {
          return;
        }

        let maxSimilarity = 0;
        selected.forEach((chosen) => {
          maxSimilarity = Math.max(
            maxSimilarity,
            cosineSimilarity(unit.vector, chosen.vector)
          );
        });

        const coverageCount = coverageCounts.get(unit.coverageKey) || 0;
        const coverageBonus =
          sectionCount > 1 && coverageCount === 0
            ? CONFIG.section.coverageBonus * unit.sectionImportance
            : 0;
        const overusePenalty =
          coverageCount >= coverageCap ? CONFIG.section.overusePenalty : 0;
        const score =
          lambda * unit.baseNorm -
          (1 - lambda) * maxSimilarity +
          coverageBonus -
          overusePenalty;

        if (
          score > bestScore ||
          (Math.abs(score - bestScore) < 1e-9 &&
            best &&
            unit.baseNorm > best.baseNorm)
        ) {
          best = unit;
          bestScore = score;
        }
      });

      if (!best) {
        break;
      }
      // 目标长度明显不足时继续补充，避免两句话就提前结束；
      // 只有接近目标且边际收益已经为负时，才允许提前停止。
      if (
        selected.length >= plan.minSentences &&
        totalChars >= plan.targetChars * 0.9 &&
        bestScore < CONFIG.selection.stopMarginalScore
      ) {
        break;
      }
      addUnit(best);
    }

    // 章节覆盖：优先补足尚未出现的两个高重要章节。
    if (sectionCount > 1) {
      const topSections = sectionStats
        .filter(
          (section) =>
            section.importance >= CONFIG.section.minImportanceForCoverage
        )
        .sort((left, right) => right.importance - left.importance);
      let added = 0;
      topSections.forEach((section) => {
        if (added >= 2) {
          return;
        }
        if (selected.some((unit) => unit.sectionIndex === section.index)) {
          return;
        }
        const best = candidates
          .filter(
            (unit) =>
              unit.sectionIndex === section.index && !selectedIds.has(unit.id)
          )
          .sort((left, right) => right.baseNorm - left.baseNorm)[0];
        if (best && tryAdd(best, true)) {
          added += 1;
        }
      });
    }

    const totalUnits = candidates[0].totalUnits;
    const globalPosition = (unit) =>
      totalUnits > 1 ? unit.order / (totalUnits - 1) : 0.5;

    // 防止摘要全部来自前半部分。
    if (!selected.some((unit) => globalPosition(unit) >= 0.5)) {
      const late = candidates
        .filter(
          (unit) =>
            !selectedIds.has(unit.id) &&
            globalPosition(unit) >= 0.55 &&
            unit.baseNorm >= 0.45
        )
        .sort((left, right) => right.baseNorm - left.baseNorm)[0];
      if (late) {
        tryAdd(late, true);
      }
    }

    // 有明确结论句时，尽量保留一句，但不强行加入低分句。
    if (!selected.some((unit) => unit.cueGroups.has("conclusion"))) {
      const conclusion = candidates
        .filter(
          (unit) =>
            !selectedIds.has(unit.id) &&
            unit.cueGroups.has("conclusion") &&
            unit.baseNorm >= 0.4
        )
        .sort((left, right) => right.baseNorm - left.baseNorm)[0];
      if (conclusion) {
        tryAdd(conclusion, true);
      }
    }

    // 有章节结构时，尽量保留最后一节的结论句，避免正文后半部分被忽略。
    if (sectionCount > 1) {
      const finalSectionIndex = sectionStats.length - 1;
      const hasFinalConclusion = selected.some(
        (unit) =>
          unit.sectionIndex === finalSectionIndex &&
          unit.cueGroups.has("conclusion")
      );
      if (!hasFinalConclusion) {
        const finalConclusion = candidates
          .filter(
            (unit) =>
              !selectedIds.has(unit.id) &&
              unit.sectionIndex === finalSectionIndex &&
              unit.cueGroups.has("conclusion") &&
              unit.baseNorm >= 0.35
          )
          .sort((left, right) => right.baseNorm - left.baseNorm)[0];
        if (finalConclusion) {
          tryAdd(finalConclusion, true);
        }
      }

      // 最后一节也常包含可执行建议；如果只有结论没有建议，补一句高分的建议句。
      const hasFinalAdvice = selected.some(
        (unit) =>
          unit.sectionIndex === finalSectionIndex &&
          unit.cueGroups.has("advice")
      );
      if (!hasFinalAdvice) {
        const finalAdvice = candidates
          .filter(
            (unit) =>
              !selectedIds.has(unit.id) &&
              unit.sectionIndex === finalSectionIndex &&
              unit.cueGroups.has("advice") &&
              unit.baseNorm >= 0.45
          )
          .sort((left, right) => right.baseNorm - left.baseNorm)[0];
        if (finalAdvice) {
          tryAdd(finalAdvice, true);
        }
      }
    }

    return selected.sort((left, right) => left.order - right.order);
  }

  function groupSelectedUnits(selected) {
    const groups = [];
    let current = null;

    selected.forEach((unit) => {
      if (
        current &&
        unit.paragraphIndex === current.paragraphIndex &&
        unit.sentenceIndex === current.lastSentenceIndex + 1
      ) {
        current.text = joinTexts(current.text, unit.text);
        current.lastSentenceIndex = unit.sentenceIndex;
        return;
      }

      current = {
        text: unit.text,
        paragraphIndex: unit.paragraphIndex,
        lastSentenceIndex: unit.sentenceIndex,
      };
      groups.push(current);
    });

    return groups.map((group) => group.text).filter(Boolean);
  }

  /**
   * 观点句只从已选摘要句子中挑选，不读取未入选段落，避免卡片出现
   * 摘要之外的“新内容”。
   */
  function makeKeyPoints(selected) {
    const candidates = selected.filter(
      (unit) =>
        unit.text.length >= CONFIG.keyPoints.minChars &&
        unit.text.length <= CONFIG.keyPoints.maxChars
    );

    const scored = candidates.map((unit) => ({
      unit,
      score:
        0.55 * unit.baseNorm +
        0.25 * unit.norm.cueRaw +
        0.15 * unit.norm.keywordRaw +
        0.05 * unit.norm.titleRaw +
        (unit.cueGroups.has("conclusion") ? 0.08 : 0),
    }));

    scored.sort((left, right) => {
      if (right.score !== left.score) {
        return right.score - left.score;
      }
      return left.unit.order - right.unit.order;
    });

    const picked = [];
    scored.forEach((item) => {
      if (picked.length >= CONFIG.keyPoints.limit) {
        return;
      }
      const duplicate = picked.some(
        (other) =>
          cosineSimilarity(item.unit.vector, other.unit.vector) >=
          CONFIG.similarity.keyPointThreshold
      );
      if (!duplicate) {
        picked.push(item);
      }
    });

    if (picked.length === 0) {
      selected.slice(0, 2).forEach((unit) => {
        if (unit.text.length >= CONFIG.keyPoints.minChars) {
          picked.push({ unit });
        }
      });
    }

    return picked
      .sort((left, right) => left.unit.order - right.unit.order)
      .slice(0, CONFIG.keyPoints.limit)
      .map((item) => item.unit.text);
  }

  function makeStudyTip(contentType, sourceType, rawContent) {
    if (contentType === "tutorial") {
      return "试着把文中的方法整理成 3 个可执行步骤。";
    }
    if (contentType === "experience") {
      return "读完后想一想：作者的经验里，哪一条可以直接用到你的学习或工作里？";
    }
    if (contentType === "opinion") {
      return "先找出作者的核心论点，再看文中用了哪些理由支持它。";
    }
    if (contentType === "knowledge") {
      return "尝试用自己的话解释文中的核心概念，并检查是否漏掉关键条件。";
    }

    const englishChars = (rawContent.match(/[A-Za-z]/g) || []).length;
    const cjkChars = (rawContent.match(/[\u3400-\u4dbf\u4e00-\u9fff]/g) || [])
      .length;
    if (englishChars > cjkChars * 0.6) {
      return "遇到英文长句时，先找出主语和谓语，再理解整句意思。";
    }
    if (sourceType === "answer") {
      return "先自己回答一遍这个问题，再对照文中的思路。";
    }
    if (sourceType === "question") {
      return "读完后试着用一句话概括这个问题的主要观点。";
    }
    return "尝试用自己的话复述核心观点，看看是否真正理解。";
  }

  function makeFailure(title, pageData, message, generatedAt) {
    return {
      ok: false,
      title: title || "未能识别页面标题",
      summary: [],
      keyPoints: [],
      studyTip: "",
      sourceType: (pageData && pageData.sourceType) || "unknown",
      truncated: Boolean(pageData && pageData.truncated),
      generatedAt: generatedAt,
      message: message,
      charCount: 0,
    };
  }

  /**
   * 生成规则式摘要。
   * @param {{title?:string, content?:string, sourceType?:string, truncated?:boolean}} pageData
   * @param {{now?:number}} [options] 仅用于测试固定 generatedAt，不影响摘要内容
   * @returns {object}
   */
  function generateLocalSummary(pageData, options) {
    const data = pageData && typeof pageData === "object" ? pageData : {};
    const title = normalizeInline(data.title).slice(0, 200);
    const rawContent = String(data.content || "").slice(
      0,
      CONFIG.maxInputChars
    );
    const sourceType = data.sourceType || "unknown";
    const truncated = Boolean(data.truncated);
    const generatedAt =
      options && Number.isFinite(options.now) ? options.now : Date.now();

    const paragraphs = filterParagraphs(splitParagraphs(rawContent));
    const totalChars = paragraphs.reduce(
      (sum, paragraph) => sum + paragraph.length,
      0
    );

    if (paragraphs.length === 0 || totalChars < CONFIG.minValidContentChars) {
      return makeFailure(
        title,
        data,
        "当前页面可提取的有效内容不足，无法生成可靠摘要。",
        generatedAt
      );
    }

    const sections = buildSections(paragraphs);
    const units = buildSentenceUnits(sections);
    if (sections.length === 0 || units.length === 0) {
      return makeFailure(
        title,
        data,
        "当前页面可提取的有效内容不足，无法生成可靠摘要。",
        generatedAt
      );
    }

    const { idf } = buildIdf(sections);
    const contentType = detectContentType(rawContent);
    const { sectionStats } = scoreCandidates(
      units,
      title,
      sections,
      idf,
      contentType
    );
    const deduped = prefilterDuplicates(units);
    const plan = getSelectionPlan(totalChars);
    const selected = selectSummaryUnits(deduped, plan, sectionStats);

    if (selected.length === 0) {
      return makeFailure(
        title,
        data,
        "当前页面可提取的有效内容不足，无法生成可靠摘要。",
        generatedAt
      );
    }

    const summary = groupSelectedUnits(selected);
    const summaryChars = summary.join("").length;
    if (summary.length === 0 || summaryChars < Math.min(CONFIG.minSummaryChars, totalChars)) {
      return makeFailure(
        title,
        data,
        "当前页面可提取的有效内容不足，无法生成可靠摘要。",
        generatedAt
      );
    }

    return {
      ok: true,
      title: title || "未能识别页面标题",
      summary: summary,
      keyPoints: makeKeyPoints(selected),
      studyTip: makeStudyTip(contentType, sourceType, rawContent),
      sourceType: sourceType,
      truncated: truncated,
      generatedAt: generatedAt,
      message: truncated
        ? "正文较长，本次只处理前 8000 个字符。"
        : "以下内容仅根据当前可提取的页面文本整理。",
      charCount: rawContent.length,
    };
  }

  window.LiuKanshanSummary = {
    MAX_INPUT_CHARS: CONFIG.maxInputChars,
    CONFIG: CONFIG,
    generateLocalSummary: generateLocalSummary,
  };
})();
