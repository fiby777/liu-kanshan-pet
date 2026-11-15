/**
 * 聊天消息安全格式化（阶段十七）。
 *
 * 目标：把模型回复中的基础 Markdown 渲染成 DOM 节点，
 * 同时保证任何模型/网页文本都只能成为文本节点，绝不执行 HTML。
 *
 * 支持：标题、段落、无序/有序列表、引用、代码块、行内代码、
 * 粗体、斜体、http(s) 链接、$...$ 公式文本。
 * 不支持：原始 HTML、脚本、表格、脚注、任意协议链接。
 */
(function attachChatFormat(global) {
  "use strict";

  const SAFE_URL = /^https?:\/\/[^\s]+$/i;
  const INLINE_PATTERN =
    /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|\[[^\]\n]+\]\([^)\s]+\)|https?:\/\/[^\s<]+|\$[^$\n]+\$)/g;
  const TRAILING_PUNCTUATION = /[.,;:!?，。；：！？）】》"']+$/;

  function create(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function safeHref(raw) {
    const value = String(raw || "").trim();
    if (!SAFE_URL.test(value)) return "";
    return value;
  }

  function appendInline(parent, text) {
    const source = String(text == null ? "" : text);
    if (!source) return;

    // 含 HTML 形态字符的文本整段按纯文本保留，避免 Markdown 吃掉下划线/尖括号，
    // 也让注入尝试以原文显示而不是被部分格式化。
    if (/<\/?[a-zA-Z][^>]*>/.test(source)) {
      parent.appendChild(document.createTextNode(source));
      return;
    }

    let lastIndex = 0;
    INLINE_PATTERN.lastIndex = 0;
    let match;
    while ((match = INLINE_PATTERN.exec(source)) !== null) {
      if (match.index > lastIndex) {
        parent.appendChild(document.createTextNode(source.slice(lastIndex, match.index)));
      }
      const token = match[0];
      if (token.startsWith("`") && token.endsWith("`")) {
        parent.appendChild(create("code", "lks-md-code", token.slice(1, -1)));
      } else if (token.startsWith("**") || token.startsWith("__")) {
        parent.appendChild(create("strong", "", token.slice(2, -2)));
      } else if (token.startsWith("*") || token.startsWith("_")) {
        parent.appendChild(create("em", "", token.slice(1, -1)));
      } else if (token.startsWith("[")) {
        const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
        if (linkMatch) {
          const href = safeHref(linkMatch[2]);
          if (href) {
            const link = create("a", "lks-md-link", linkMatch[1]);
            link.href = href;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            parent.appendChild(link);
          } else {
            parent.appendChild(document.createTextNode(linkMatch[1]));
          }
        } else {
          parent.appendChild(document.createTextNode(token));
        }
      } else if (/^https?:\/\//i.test(token)) {
        const href = safeHref(token.replace(TRAILING_PUNCTUATION, ""));
        if (href) {
          const link = create("a", "lks-md-link", href);
          link.href = href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          parent.appendChild(link);
        } else {
          parent.appendChild(document.createTextNode(token));
        }
      } else if (token.startsWith("$") && token.endsWith("$")) {
        parent.appendChild(create("code", "lks-md-math", token.slice(1, -1)));
      } else {
        parent.appendChild(document.createTextNode(token));
      }
      lastIndex = match.index + token.length;
    }
    if (lastIndex < source.length) {
      parent.appendChild(document.createTextNode(source.slice(lastIndex)));
    }
  }

  function isBlockStart(line) {
    return (
      /^\s*```/.test(line) ||
      /^\s*#{1,3}\s+/.test(line) ||
      /^\s*>\s?/.test(line) ||
      /^\s*[-*+]\s+/.test(line) ||
      /^\s*\d+[.)]\s+/.test(line) ||
      /^\s*(?:---|\*\*\*|___)\s*$/.test(line)
    );
  }

  function renderInto(container, text) {
    if (!container) return;
    container.textContent = "";
    const source = String(text == null ? "" : text).replace(/\r\n?/g, "\n");
    const lines = source.split("\n");
    let index = 0;

    while (index < lines.length) {
      const line = lines[index];
      if (/^\s*$/.test(line)) {
        index += 1;
        continue;
      }

      // 围栏代码块：内部原样保留，不做行内 Markdown。
      const fence = /^\s*```\s*([\w-]*)\s*$/.exec(line);
      if (fence) {
        index += 1;
        const codeLines = [];
        while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
          codeLines.push(lines[index]);
          index += 1;
        }
        if (index < lines.length) index += 1;
        const pre = create("pre", "lks-md-pre");
        const code = create("code", "lks-md-block", codeLines.join("\n"));
        if (fence[1]) code.className += " language-" + fence[1].slice(0, 24);
        pre.appendChild(code);
        container.appendChild(pre);
        continue;
      }

      const heading = /^\s*(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
      if (heading) {
        const level = Math.min(3, heading[1].length);
        const el = create("h" + (level + 2), "lks-md-heading");
        appendInline(el, heading[2]);
        container.appendChild(el);
        index += 1;
        continue;
      }

      if (/^\s*(?:---|\*\*\*|___)\s*$/.test(line)) {
        container.appendChild(create("hr", "lks-md-hr"));
        index += 1;
        continue;
      }

      if (/^\s*>\s?/.test(line)) {
        const quote = create("blockquote", "lks-md-quote");
        const quoteLines = [];
        while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
          quoteLines.push(lines[index].replace(/^\s*>\s?/, ""));
          index += 1;
        }
        quoteLines.forEach((part, lineIndex) => {
          if (lineIndex > 0) quote.appendChild(create("br"));
          appendInline(quote, part);
        });
        container.appendChild(quote);
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        const list = create("ul", "lks-md-list");
        while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) {
          const item = create("li");
          appendInline(item, lines[index].replace(/^\s*[-*+]\s+/, ""));
          list.appendChild(item);
          index += 1;
        }
        container.appendChild(list);
        continue;
      }

      if (/^\s*\d+[.)]\s+/.test(line)) {
        const list = create("ol", "lks-md-list");
        while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) {
          const item = create("li");
          appendInline(item, lines[index].replace(/^\s*\d+[.)]\s+/, ""));
          list.appendChild(item);
          index += 1;
        }
        container.appendChild(list);
        continue;
      }

      // 普通段落：连续非空、非块起始行合并，行间用 <br>，保留聊天式换行。
      const paragraph = create("p", "lks-md-paragraph");
      let lineCount = 0;
      while (index < lines.length && !/^\s*$/.test(lines[index]) && !isBlockStart(lines[index])) {
        if (lineCount > 0) paragraph.appendChild(create("br"));
        appendInline(paragraph, lines[index]);
        lineCount += 1;
        index += 1;
      }
      if (lineCount === 0) {
        // 防御：无法识别的块起始行也必须前进，避免死循环。
        appendInline(paragraph, lines[index]);
        index += 1;
      }
      container.appendChild(paragraph);
    }
  }

  function formatTime(value) {
    const timestamp = Number(value);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) return "";
    const now = new Date();
    const sameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();
    const pad = (number) => String(number).padStart(2, "0");
    const time = pad(date.getHours()) + ":" + pad(date.getMinutes());
    return sameDay ? time : date.getMonth() + 1 + "/" + date.getDate() + " " + time;
  }

  const api = { renderInto, formatTime, appendInline };
  global.LiuKanshanChatFormat = api;
})(typeof window !== "undefined" ? window : globalThis);
