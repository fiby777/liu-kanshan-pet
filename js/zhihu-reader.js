/**
 * 刘看山桌宠 - 知乎页面读取模块（阶段 4）
 *
 * 只在用户点击「帮我看看当前页面」后由 content.js 调用。
 * 不自动读取、不联网、不写入 chrome.storage.local。
 *
 * 对外入口：window.LiuKanshanReader.readCurrentZhihuPage()
 */
(() => {
  "use strict";

  const MAX_CHARS = 8000;
  const MIN_CONTENT_CHARS = 30;
  const TITLE_MAX = 200;

  // 正文一般由这些块级元素组成。只取“叶子块”，避免父子元素重复取词。
  const BLOCK_SELECTOR =
    "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, figcaption, dt, dd, td";

  // 明确排除的无关区域和敏感控件。
  const SKIP_SELECTOR = [
    "script",
    "style",
    "noscript",
    "template",
    "svg",
    "canvas",
    "iframe",
    "nav",
    "header",
    "footer",
    "aside",
    "form",
    "input",
    "textarea",
    "select",
    "option",
    "button",
    "[hidden]",
    '[aria-hidden="true"]',
    '[role="navigation"]',
    '[role="banner"]',
    '[role="contentinfo"]',
    ".CommentEditor",
    ".Comments-container",
    ".CommentList",
    ".CommentItem",
    ".RichText-comment",
    ".ContentItem-actions",
    ".ContentItem-meta",
    ".Question-sideColumn",
    ".GlobalSideBar",
    ".Recommendations",
    ".Recommendation",
    ".Advert",
    ".Advertisement",
    '[data-ad]',
    ".Modal",
    ".Modal-content",
    ".SignFlow",
    ".Login",
    ".Reward",
    ".Post-SideActions",
    ".Post-topicsAndReviewer",
    ".Post-Author",
    ".Post-Header",
    ".QuestionHeader",
    ".QuestionHeader-content",
    ".QuestionHeader-footer",
    ".RichText-more",
    ".RichText-collapse",
  ].join(",");

  const NOISE_LINE_PATTERNS = [
    /^(赞同|反对|评论|分享|收藏|喜欢|举报|关注|发布于|编辑于|更新于|查看全部|展开全部|收起|阅读全文|广告|登录|注册|下载知乎|打开知乎|扫码|App ?内打开)/i,
    /^\d+\s*(人赞同|条评论|次浏览|个回答|个关注|个收藏)/,
    /^(https?:\/\/|www\.)\S+$/i,
    /^[\d\s.,;:+\-—…·%/]+$/,
    /^[\p{P}\p{S}\s]+$/u,
  ];

  function createFailure(message) {
    return {
      success: false,
      title: "",
      content: "",
      sourceType: "unknown",
      truncated: false,
      message: message,
      url: typeof location !== "undefined" ? location.href : "",
    };
  }

  function normalizeInline(text) {
    return String(text || "")
      .replace(/[\u200b-\u200d\ufeff]/g, "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isNoiseLine(text) {
    if (!text) {
      return true;
    }
    return NOISE_LINE_PATTERNS.some((pattern) => pattern.test(text));
  }

  function isVisible(element) {
    if (!element || !element.isConnected) {
      return false;
    }
    if (element.hidden) {
      return false;
    }
    if (element.getAttribute("aria-hidden") === "true") {
      return false;
    }

    try {
      if (typeof element.checkVisibility === "function") {
        if (
          !element.checkVisibility({
            checkOpacity: false,
            checkVisibilityCSS: true,
          })
        ) {
          return false;
        }
      } else {
        const style = window.getComputedStyle(element);
        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          style.visibility === "collapse"
        ) {
          return false;
        }
      }

      const rect = element.getBoundingClientRect();
      if (rect.width < 2 && rect.height < 2) {
        return false;
      }
    } catch (error) {
      // 页面结构异常时不强行读取，按不可见处理。
      return false;
    }

    return true;
  }

  function isAllowedBlock(element, root) {
    if (!element || !root.contains(element)) {
      return false;
    }
    const skipped = element.closest(SKIP_SELECTOR);
    if (skipped && skipped !== root && root.contains(skipped)) {
      return false;
    }
    return isVisible(element);
  }

  /**
   * 读取块元素内的可见文本，并跳过按钮、表单、广告等后代节点。
   */
  function getTextWithin(element, root) {
    if (!element || typeof document.createTreeWalker !== "function") {
      return "";
    }

    const chunks = [];
    let collectedChars = 0;
    const walker = document.createTreeWalker(
      element,
      typeof NodeFilter !== "undefined" && NodeFilter.SHOW_TEXT
        ? NodeFilter.SHOW_TEXT
        : 4
    );
    let node = walker.nextNode();

    while (node) {
      if (collectedChars > MAX_CHARS + 500) {
        break;
      }
      const parent = node.parentElement;
      if (parent) {
        const skipped = parent.closest(SKIP_SELECTOR);
        if (
          !skipped ||
          skipped === root ||
          !root.contains(skipped)
        ) {
          if (parent === element || isVisible(parent)) {
            const value = node.nodeValue || "";
            chunks.push(value);
            collectedChars += value.length;
          }
        }
      }
      node = walker.nextNode();
    }

    return normalizeInline(chunks.join(""));
  }

  function collectBlocks(root) {
    if (!root) {
      return [];
    }

    const all = Array.from(root.querySelectorAll(BLOCK_SELECTOR));
    const leaves = all.filter(
      (element) => !element.querySelector(BLOCK_SELECTOR)
    );
    const result = [];
    let collectedChars = 0;

    for (let index = 0; index < leaves.length; index += 1) {
      if (collectedChars > MAX_CHARS + 500) {
        break;
      }

      const element = leaves[index];
      if (!isAllowedBlock(element, root)) {
        continue;
      }
      const text = getTextWithin(element, root);
      if (!text || isNoiseLine(text)) {
        continue;
      }
      result.push(text);
      collectedChars += text.length + 2;
    }

    // 某些页面正文不在 p/li 等块级元素中，退回 innerText。
    if (result.length === 0) {
      const fallback = String(root.innerText || "")
        .replace(/\r\n?/g, "\n")
        .split(/\n+/)
        .map(normalizeInline)
        .filter((line) => line && !isNoiseLine(line));
      fallback.forEach((line) => {
        if (collectedChars > MAX_CHARS + 500) {
          return;
        }
        result.push(line);
        collectedChars += line.length + 2;
      });
    }

    // 去掉连续重复块，避免页面重复渲染造成摘要重复。
    const deduped = [];
    result.forEach((text) => {
      if (deduped[deduped.length - 1] !== text) {
        deduped.push(text);
      }
    });
    return deduped;
  }

  function limitContent(blocks) {
    let content = "";
    let truncated = false;

    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index];
      if (!block) {
        continue;
      }

      const separator = content ? "\n\n" : "";
      const remaining = MAX_CHARS - content.length - separator.length;
      if (remaining <= 0) {
        truncated = true;
        break;
      }

      const piece =
        block.length > remaining ? block.slice(0, remaining) : block;
      content += separator + piece;

      if (piece.length < block.length) {
        truncated = true;
        break;
      }
    }

    return { content: content.trim(), truncated };
  }

  function firstText(selectors) {
    for (let index = 0; index < selectors.length; index += 1) {
      const element = document.querySelector(selectors[index]);
      if (!element) {
        continue;
      }
      const text = normalizeInline(element.textContent);
      if (text) {
        return text;
      }
    }
    return "";
  }

  function cleanTitle(raw) {
    let title = normalizeInline(raw);
    title = title
      .replace(/\s*[-–—_|]\s*知乎(专栏|网|首页)?\s*$/i, "")
      .replace(/[（(]知乎[)）]\s*$/i, "")
      .trim();

    if (!title || /^知乎$/i.test(title)) {
      return "";
    }
    return title.slice(0, TITLE_MAX);
  }

  function getDocumentTitle() {
    return cleanTitle(document.title);
  }

  function getAnswerRoots() {
    const raw = Array.from(
      document.querySelectorAll(".AnswerItem, .AnswerCard, .ContentItem.AnswerItem")
    );
    const roots = raw.filter(
      (element) =>
        element.querySelector(".RichText.ztext, .RichText--withComment, .RichText")
    );

    return roots.filter(
      (element) =>
        !roots.some((other) => other !== element && other.contains(element))
    );
  }

  function getAnswerIdFromElement(element) {
    if (!element) {
      return "";
    }

    const name = element.getAttribute("name");
    if (name && /^\d+$/.test(name)) {
      return name;
    }

    const directAttrs = [
      "data-answer-id",
      "data-zop-answer-id",
      "data-za-answer-id",
    ];
    for (let index = 0; index < directAttrs.length; index += 1) {
      const value = element.getAttribute(directAttrs[index]);
      if (value && /^\d+$/.test(value)) {
        return value;
      }
    }

    const zop = element.getAttribute("data-zop");
    if (zop) {
      try {
        const data = JSON.parse(zop);
        const candidate =
          data && (data.itemId || data.answerId || data.id || data.answer_id);
        if (candidate && /^\d+$/.test(String(candidate))) {
          return String(candidate);
        }
      } catch (error) {
        // data-zop 不是合法 JSON 时忽略，不影响后续选择器。
      }
    }

    const link = element.querySelector('a[href*="/answer/"]');
    if (link) {
      const match = String(link.getAttribute("href") || "").match(
        /\/answer\/(\d+)/
      );
      if (match) {
        return match[1];
      }
    }

    const meta = element.querySelector('meta[itemprop="url"]');
    if (meta) {
      const match = String(meta.getAttribute("content") || "").match(
        /\/answer\/(\d+)/
      );
      if (match) {
        return match[1];
      }
    }

    return "";
  }

  function getAnswerRichText(root) {
    if (!root) {
      return null;
    }
    return (
      root.querySelector(
        ".RichText.ztext, .RichText--withComment, .RichText"
      ) || null
    );
  }

  function getQuestionTitle() {
    return cleanTitle(
      firstText([
        "h1.QuestionHeader-title",
        ".QuestionHeader-title",
        ".QuestionHeader h1",
        '[itemprop="name"]',
      ])
    );
  }

  function getArticleTitle() {
    return cleanTitle(
      firstText([
        ".Post-Title",
        ".Post-Header h1",
        "article h1",
        'h1[itemprop="headline"]',
      ])
    );
  }

  function makeSuccess(data) {
    return {
      success: true,
      title: data.title || "",
      content: data.content || "",
      sourceType: data.sourceType || "unknown",
      truncated: Boolean(data.truncated),
      message: data.message || "",
      url: typeof location !== "undefined" ? location.href : "",
    };
  }

  function readAnswerPage(pathInfo) {
    const roots = getAnswerRoots();
    let answerRoot = null;

    if (pathInfo.answerId) {
      answerRoot = roots.find(
        (element) => getAnswerIdFromElement(element) === pathInfo.answerId
      );

      if (!answerRoot) {
        try {
          const byName = document.querySelector(
            '[name="' + pathInfo.answerId + '"]'
          );
          const rich = getAnswerRichText(byName);
          if (rich) {
            answerRoot = byName;
          }
        } catch (error) {
          // 属性选择器异常时继续走兜底判断。
        }
      }

      if (!answerRoot && roots.length === 1) {
        answerRoot = roots[0];
      }

      if (!answerRoot) {
        return createFailure(
          roots.length > 1
            ? "未能定位你当前打开的回答正文。请刷新页面，或点开单个回答后再试。"
            : "未能定位当前回答正文，页面可能还没有加载完成。"
        );
      }
    } else {
      if (roots.length === 0) {
        return null;
      }
      if (roots.length > 1) {
        return createFailure(
          "当前页面包含多个回答，暂时无法判断你要读取哪一篇。请点开一个回答，进入单独回答页面后再试。"
        );
      }
      answerRoot = roots[0];
    }

    const richText = getAnswerRichText(answerRoot);
    if (!richText) {
      return createFailure(
        "找到了回答区域，但没有读取到正文。页面结构可能已经变化。"
      );
    }

    const limited = limitContent(collectBlocks(richText));
    if (limited.content.length < MIN_CONTENT_CHARS) {
      return createFailure("当前回答的可见正文过短，无法整理出可靠摘要。");
    }

    const title = getQuestionTitle() || getDocumentTitle();
    return makeSuccess({
      title: title,
      content: limited.content,
      sourceType: "answer",
      truncated: limited.truncated,
      message: limited.truncated
        ? "回答正文超过 8000 个字符，已截取前面部分。"
        : "",
    });
  }

  function readQuestionDescription() {
    const element = document.querySelector(
      ".QuestionRichText--withComment, .QuestionRichText, .QuestionRichText.ztext"
    );
    if (!element) {
      return null;
    }

    const limited = limitContent(collectBlocks(element));
    if (limited.content.length < MIN_CONTENT_CHARS) {
      return null;
    }

    return makeSuccess({
      title: getQuestionTitle() || getDocumentTitle(),
      content: limited.content,
      sourceType: "question",
      truncated: limited.truncated,
      message: limited.truncated
        ? "问题描述超过 8000 个字符，已截取前面部分。"
        : "",
    });
  }

  function readArticlePage() {
    const candidates = [
      ".Post-RichTextContainer",
      ".Post-RichText",
      ".Article-RichText",
      '[itemprop="articleBody"]',
      "article .RichText.ztext",
      ".Post-Main .RichText.ztext",
    ];

    for (let index = 0; index < candidates.length; index += 1) {
      const root = document.querySelector(candidates[index]);
      if (!root) {
        continue;
      }
      const limited = limitContent(collectBlocks(root));
      if (limited.content.length < MIN_CONTENT_CHARS) {
        continue;
      }

      return makeSuccess({
        title: getArticleTitle() || getDocumentTitle(),
        content: limited.content,
        sourceType: "article",
        truncated: limited.truncated,
        message: limited.truncated
          ? "文章正文超过 8000 个字符，已截取前面部分。"
          : "",
      });
    }

    return null;
  }

  /**
   * 读取当前知乎页面。只由用户点击触发。
   * @returns {Promise<object>} 统一结构化结果
   */
  async function readCurrentZhihuPage() {
    try {
      if (typeof location === "undefined" || !location.hostname) {
        return createFailure("当前不是可读取的知乎页面。");
      }
      if (!/(^|\.)zhihu\.com$/i.test(location.hostname)) {
        return createFailure("当前不是知乎页面。");
      }

      const path = String(location.pathname || "/");
      const normalizedPath = path.replace(/\/+$/, "") || "/";
      const answerMatch = path.match(/\/answer\/(\d+)/);
      const questionMatch = path.match(/\/question\/(\d+)/);
      const articleMatch = path.match(/\/p\/(\d+)/);

      const pathInfo = {
        answerId: answerMatch ? answerMatch[1] : "",
        questionId: questionMatch ? questionMatch[1] : "",
        articleId: articleMatch ? articleMatch[1] : "",
      };

      const isComplexPage =
        normalizedPath === "/" ||
        /^\/(search|follow|hot|explore|recommend|topic|market|paid|education|apps?)(\/|$)/i.test(
          normalizedPath
        );

      if (isComplexPage) {
        return createFailure(
          "当前页面内容结构较复杂，暂时无法准确识别主要正文。请打开一篇文章或单个回答页面后再试。"
        );
      }

      if (pathInfo.answerId || pathInfo.questionId) {
        const answerResult = readAnswerPage(pathInfo);
        if (answerResult) {
          return answerResult;
        }
        if (pathInfo.questionId) {
          const questionResult = readQuestionDescription();
          if (questionResult) {
            return questionResult;
          }
        }
        return createFailure(
          "当前问题页面没有可读取的回答正文，或页面还没有加载完成。"
        );
      }

      // 文章页面：路径命中 /p/，或页面上存在知乎文章正文容器。
      const articleResult = readArticlePage();
      if (articleResult) {
        return articleResult;
      }

      if (pathInfo.articleId) {
        return createFailure(
          "未能定位文章正文，页面可能还没有加载完成或结构已经变化。"
        );
      }

      return createFailure(
        "无法识别当前页面的主要正文。请打开一篇文章、问题或单个回答页面后再试。"
      );
    } catch (error) {
      console.warn("[刘看山] 读取知乎页面失败：", error);
      return createFailure("读取页面时出现异常，请刷新页面后重试。");
    }
  }

  window.LiuKanshanReader = {
    MAX_CHARS,
    readCurrentZhihuPage,
  };
})();
