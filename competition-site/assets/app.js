/* 刘看山 AI 桌宠 · 参赛展示站脚本
   纯原生，无外部依赖；数据来自构建时生成的 file-manifest.json。 */
(function () {
  "use strict";

  var state = { manifest: null, files: [], tree: null, query: "", lastFocused: null };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function formatBytes(bytes) {
    if (!bytes && bytes !== 0) return "—";
    if (bytes < 1024) return bytes + " B";
    var kb = bytes / 1024;
    if (kb < 1024) return (kb < 10 ? kb.toFixed(1) : Math.round(kb)) + " KB";
    var mb = kb / 1024;
    if (mb < 1024) return (mb < 10 ? mb.toFixed(1) : Math.round(mb)) + " MB";
    return (mb / 1024).toFixed(2) + " GB";
  }

  function fileIcon(file) {
    switch (file.preview) {
      case "image": return "🖼";
      case "pdf": return "📕";
      case "markdown": return "📝";
      case "video": return "🎬";
      case "text": return "📄";
      default: return file.type === "pe" ? "🪟" : file.type === "zip" ? "🗜" : "📦";
    }
  }

  function previewLabel(file) {
    switch (file.preview) {
      case "image": return "图片 · 点击预览";
      case "pdf": return "PDF · 点击预览";
      case "markdown": return "Markdown · 点击阅读";
      case "video": return "视频 · 点击播放";
      case "text": return "文本 · 点击查看";
      default: return "文件 · 点击下载";
    }
  }

  /* ---------------- 下载中心 ---------------- */

  function renderDownloads(manifest) {
    var grid = $("#download-grid");
    if (!grid) return;
    grid.textContent = "";
    var files = manifest.files || [];
    var installer = files.filter(function (f) { return f.category === "installer"; })[0];
    var extension = files.filter(function (f) { return f.category === "extension"; })[0];
    var plan = files.filter(function (f) { return f.category === "plan"; })[0];
    var guide = files.filter(function (f) { return /RUNNING_GUIDE|USER_GUIDE/.test(f.name); })[0];
    var report = files.filter(function (f) { return /SUBMISSION_TEST_REPORT/.test(f.name); })[0] ||
      files.filter(function (f) { return f.category === "report"; })[0];

    function card(opts) {
      var box = el("article", "download" + (opts.primary ? " primary" : ""));
      var h = el("h3", null, opts.title);
      if (opts.tag) h.appendChild(el("span", "tag" + (opts.tagPlain ? " plain" : ""), opts.tag));
      box.appendChild(h);
      box.appendChild(el("p", null, opts.desc));
      if (opts.file) box.appendChild(el("div", "fileline", "submission/" + opts.file.rel));
      var row = el("div", "dl-row");
      if (opts.file) {
        var btn = el("a", "btn" + (opts.primary ? " btn-primary" : ""), opts.action || "下载");
        btn.href = opts.file.path;
        btn.setAttribute("download", "");
        row.appendChild(btn);
        row.appendChild(el("span", "size", formatBytes(opts.file.bytes)));
      } else {
        row.appendChild(el("span", "size", "文件缺失，未提供下载"));
      }
      box.appendChild(row);
      return box;
    }

    if (installer) {
      grid.appendChild(card({
        title: "Windows 安装包",
        tag: "推荐",
        primary: true,
        desc: "Windows x64 · 内置本地后端与扩展源码 · 未签名，SmartScreen 可能提示",
        file: installer,
        action: "下载安装包"
      }));
    }
    if (extension) {
      grid.appendChild(card({
        title: "Chrome 扩展包",
        tag: "MV3",
        desc: "Manifest V3 扩展包，Chrome 用「加载已解压的扩展程序」指向解压目录",
        file: extension,
        action: "下载 Chrome 扩展包"
      }));
      grid.appendChild(card({
        title: "Edge 扩展包",
        tag: "同一份文件",
        desc: "与 Chrome 完全相同的一份 MV3 包，Edge 同样可以加载；仓库里没有第二份二进制",
        file: extension,
        action: "下载 Edge 扩展包"
      }));
    }
    if (plan) {
      grid.appendChild(card({
        title: "产品计划书",
        tag: "Markdown",
        desc: "面向评委的作品定位、能力边界、技术路径与证据索引",
        file: plan,
        action: "阅读 / 下载"
      }));
    }
    if (guide) {
      grid.appendChild(card({
        title: "安装与使用教程",
        tag: "入门",
        desc: "从安装、加载扩展到第一次对话的完整步骤",
        file: guide,
        action: "打开教程"
      }));
    }
    if (report) {
      grid.appendChild(card({
        title: "验收测试报告",
        tag: "证据",
        desc: "真实后端、真实浏览器与 Mock 回归分开统计，未测项如实标注",
        file: report,
        action: "查看报告"
      }));
    }
    if (!grid.children.length) grid.appendChild(el("p", "loading", "没有找到可下载文件。"));
  }

  /* ---------------- 文件树 ---------------- */

  function buildTree(manifest) {
    var root = { name: "submission", path: "submission", dirs: [], files: [] };
    var index = { submission: root };

    (manifest.dirs || []).forEach(function (dir) {
      if (!dir || dir === "submission") return;
      var parentPath = dir.split("/").slice(0, -1).join("/");
      var parent = index[parentPath] || root;
      var node = { name: dir.split("/").pop(), path: dir, dirs: [], files: [] };
      parent.dirs.push(node);
      index[dir] = node;
    });

    (manifest.files || []).forEach(function (file) {
      var dir = file.path.split("/").slice(0, -1).join("/");
      (index[dir] || root).files.push(file);
    });

    return root;
  }

  function countFiles(node) {
    var n = node.files.length;
    node.dirs.forEach(function (d) { n += countFiles(d); });
    node.count = n;
    return n;
  }

  function renderNode(node, depth) {
    var wrap = el("div", "node");
    wrap.dataset.path = node.path;

    var row = el("button", "row");
    row.type = "button";
    row.setAttribute("aria-expanded", "false");
    row.appendChild(el("span", "chev", "▶"));
    row.appendChild(el("span", "ico", "🗂"));
    row.appendChild(el("span", "label", node.name + "/"));
    row.appendChild(el("span", "badge", String(node.count || 0)));

    var children = el("div", "children");
    row.addEventListener("click", function () {
      var open = wrap.classList.toggle("open");
      row.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) ensureChildren(wrap, children, node);
    });

    wrap.appendChild(row);
    wrap.appendChild(children);
    return wrap;
  }

  function ensureChildren(wrap, children, node) {
    if (children.dataset.ready === "1") return;
    children.dataset.ready = "1";
    node.dirs.forEach(function (dir) { children.appendChild(renderNode(dir, 0)); });
    node.files.forEach(function (file) { children.appendChild(renderFile(file)); });
  }

  var CATEGORY_WORDS = {
    installer: "安装包 windows 安装程序 setup installer exe",
    extension: "扩展包 浏览器扩展 chrome edge extension zip",
    plan: "计划书 产品计划 方案 plan",
    report: "报告 测试报告 验收 report",
    guide: "教程 指南 使用说明 安装 guide",
    screenshot: "截图 图片 界面 screenshot png image",
    pdf: "pdf 文档",
    markdown: "文档 markdown md",
    other: "文件"
  };

  function renderFile(file) {
    var wrap = el("div", "node node-file");
    wrap.dataset.path = file.path;
    wrap.dataset.search = (file.rel + " " + file.name + " " + file.category + " " +
      (CATEGORY_WORDS[file.category] || "")).toLowerCase();

    var row = el("button", "row");
    row.type = "button";
    row.appendChild(el("span", "chev", "·"));
    row.appendChild(el("span", "ico", fileIcon(file)));
    row.appendChild(el("span", "label", file.name));
    row.appendChild(el("span", "badge", formatBytes(file.bytes)));
    row.title = previewLabel(file);
    row.addEventListener("click", function () { openPreview(file, row); });

    wrap.appendChild(row);
    return wrap;
  }

  function renderTree() {
    var host = $("#file-tree");
    if (!host || !state.manifest) return;
    host.textContent = "";
    state.tree = buildTree(state.manifest);
    countFiles(state.tree);

    var rootRow = el("button", "row");
    rootRow.type = "button";
    rootRow.setAttribute("aria-expanded", "true");
    rootRow.appendChild(el("span", "chev", "▼"));
    rootRow.appendChild(el("span", "ico", "📁"));
    rootRow.appendChild(el("span", "label", "submission/"));
    rootRow.appendChild(el("span", "badge", String(state.tree.count || 0)));

    var children = el("div", "children");
    children.style.display = "block";
    state.tree.dirs.forEach(function (dir) { children.appendChild(renderNode(dir, 0)); });
    state.tree.files.forEach(function (file) { children.appendChild(renderFile(file)); });

    var rootWrap = el("div", "node open");
    rootWrap.appendChild(rootRow);
    rootWrap.appendChild(children);
    host.appendChild(rootWrap);

    updateCount();
  }

  function allRows() { return $$("#file-tree .node-file"); }
  function allDirNodes() { return $$("#file-tree .node:not(.node-file)"); }

  function expandAll(expand) {
    allDirNodes().forEach(function (node) {
      var row = node.querySelector(":scope > .row");
      var children = node.querySelector(":scope > .children");
      if (!row || !children || !node.querySelector(":scope > .row .chev")) return;
      if (expand) {
        node.classList.add("open");
        row.setAttribute("aria-expanded", "true");
        // 懒加载：点击时子节点才建立，这里用一次合成的展开触发
        if (!children.dataset.ready) row.click(), node.classList.add("open");
      } else {
        node.classList.remove("open");
        row.setAttribute("aria-expanded", "false");
      }
    });
  }

  function applySearch(query) {
    state.query = query.trim().toLowerCase();
    var rows = allRows();
    var visible = 0;

    rows.forEach(function (node) {
      var hit = !state.query || (node.dataset.search || "").indexOf(state.query) !== -1;
      node.hidden = !hit;
      if (hit) {
        visible += 1;
        var parent = node.parentElement;
        while (parent && parent.id !== "file-tree") {
          if (parent.classList && parent.classList.contains("node")) {
            parent.hidden = false;
            if (parent.querySelector(":scope > .row")) {
              parent.classList.add("open");
              var r = parent.querySelector(":scope > .row");
              if (r) r.setAttribute("aria-expanded", "true");
              var ch = parent.querySelector(":scope > .children");
              if (ch && !ch.dataset.ready) {
                var dirNode = state.tree ? findByPath(state.tree, parent.dataset.path) : null;
                if (dirNode) ensureChildren(parent, ch, dirNode);
              }
            }
          }
          parent = parent.parentElement;
        }
      }
    });

    // 没有命中的目录整体隐藏
    allDirNodes().forEach(function (node) {
      if (!state.query) { node.hidden = false; return; }
      var hasHit = node.querySelector(".node-file:not([hidden])");
      node.hidden = !hasHit;
    });

    updateCount(visible);
    var hint = $("#library-hint");
    if (hint) {
      hint.textContent = state.query
        ? "搜索「" + query + "」：命中 " + visible + " 个文件（共 " + rows.length + " 个）。清空搜索可恢复完整目录。"
        : "";
    }
  }

  function findByPath(node, path) {
    if (node.path === path) return node;
    for (var i = 0; i < node.dirs.length; i += 1) {
      var found = findByPath(node.dirs[i], path);
      if (found) return found;
    }
    return null;
  }

  function updateCount(visible) {
    var node = $("#library-count");
    if (!node || !state.manifest) return;
    var counts = state.manifest.counts;
    if (typeof visible === "number" && state.query) {
      node.textContent = visible + " / " + counts.publicFiles + " 个文件";
    } else {
      node.textContent = counts.publicFiles + " 个文件 · " + counts.dirs + " 个目录 · " + formatBytes(counts.publicBytes);
    }
    var fact = $("#fact-files");
    if (fact) fact.textContent = counts.publicFiles + " 个文件 / " + counts.dirs + " 个目录";
  }

  /* ---------------- 预览 ---------------- */

  function openPreview(file, trigger) {
    var modal = $("#preview");
    if (!modal) return;
    state.lastFocused = trigger || null;
    $("#preview-title").textContent = file.name;
    $("#preview-meta").textContent = "submission/" + file.rel + " · " + formatBytes(file.bytes) + " · " + previewLabel(file);
    var dl = $("#preview-download");
    dl.href = file.path;
    dl.setAttribute("download", "");
    var body = $("#preview-body");
    body.textContent = "";

    function show(node) { body.appendChild(node); modal.hidden = false; document.documentElement.style.overflow = "hidden"; }

    if (file.preview === "image") {
      var img = el("img");
      img.src = file.path;
      img.alt = file.name;
      img.loading = "eager";
      show(img);
      return;
    }
    if (file.preview === "pdf") {
      var frame = el("iframe");
      frame.src = file.path;
      frame.title = file.name;
      show(frame);
      return;
    }
    if (file.preview === "video") {
      var video = el("video");
      video.controls = true;
      video.src = file.path;
      show(video);
      return;
    }
    if (file.preview === "markdown" || file.preview === "text") {
      var pre = el("pre", null, "正在读取 " + file.name + " …");
      show(pre);
      fetch(file.path, { cache: "no-cache" })
        .then(function (res) {
          if (!res.ok) throw new Error("HTTP " + res.status);
          return res.text();
        })
        .then(function (text) {
          if (file.preview === "markdown") {
            var md = el("div", "md");
            md.innerHTML = renderMarkdown(text);
            body.textContent = "";
            body.appendChild(md);
          } else {
            pre.textContent = text;
          }
        })
        .catch(function (error) {
          pre.textContent = "读取失败：" + error.message + "\n\n可直接下载该文件查看。";
        });
      return;
    }

    var box = el("div", "no-preview");
    box.appendChild(el("p", null, "该格式不支持在线预览，请下载后查看。"));
    box.appendChild(el("p", null, file.type === "pe" ? "Windows 可执行文件（未签名）。" : file.type.toUpperCase() + " 文件。"));
    show(box);
  }

  function closePreview() {
    var modal = $("#preview");
    if (!modal) return;
    modal.hidden = true;
    document.documentElement.style.overflow = "";
    var body = $("#preview-body");
    if (body) body.textContent = "";
    if (state.lastFocused && state.lastFocused.focus) state.lastFocused.focus();
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function inlineFormat(text) {
    var out = escapeHtml(text);
    out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return out;
  }

  // 极简 Markdown 渲染：标题、列表、代码块、引用、表格、段落。无法识别的语法按原文保留。
  function renderMarkdown(source) {
    var lines = String(source).replace(/\r\n/g, "\n").split("\n");
    var html = [];
    var listType = null;
    var inCode = false;
    var codeBuf = [];
    var inTable = false;

    function closeList() {
      if (listType) { html.push("</" + listType + ">"); listType = null; }
    }
    function closeTable() {
      if (inTable) { html.push("</tbody></table>"); inTable = false; }
    }

    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];

      if (/^```/.test(line)) {
        if (inCode) {
          html.push("<pre><code>" + escapeHtml(codeBuf.join("\n")) + "</code></pre>");
          codeBuf = [];
          inCode = false;
        } else {
          closeList(); closeTable();
          inCode = true;
        }
        continue;
      }
      if (inCode) { codeBuf.push(line); continue; }

      if (!line.trim()) { closeList(); closeTable(); continue; }

      var heading = line.match(/^(#{1,4})\s+(.*)$/);
      if (heading) {
        closeList(); closeTable();
        var level = Math.min(heading[1].length, 3);
        html.push("<h" + level + ">" + inlineFormat(heading[2]) + "</h" + level + ">");
        continue;
      }

      if (/^>\s?/.test(line)) {
        closeList(); closeTable();
        html.push("<blockquote>" + inlineFormat(line.replace(/^>\s?/, "")) + "</blockquote>");
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        closeTable();
        if (listType !== "ul") { closeList(); html.push("<ul>"); listType = "ul"; }
        html.push("<li>" + inlineFormat(line.replace(/^\s*[-*+]\s+/, "")) + "</li>");
        continue;
      }
      if (/^\s*\d+\.\s+/.test(line)) {
        closeTable();
        if (listType !== "ol") { closeList(); html.push("<ol>"); listType = "ol"; }
        html.push("<li>" + inlineFormat(line.replace(/^\s*\d+\.\s+/, "")) + "</li>");
        continue;
      }

      if (/^\|.*\|$/.test(line) && lines[i + 1] && /^\|[\s:|-]+\|$/.test(lines[i + 1])) {
        closeList();
        var cells = line.split("|").slice(1, -1);
        html.push("<table><thead><tr>" + cells.map(function (c) { return "<th>" + inlineFormat(c.trim()) + "</th>"; }).join("") + "</tr></thead><tbody>");
        inTable = true;
        i += 1;
        continue;
      }
      if (inTable && /^\|.*\|$/.test(line)) {
        var row = line.split("|").slice(1, -1);
        html.push("<tr>" + row.map(function (c) { return "<td>" + inlineFormat(c.trim()) + "</td>"; }).join("") + "</tr>");
        continue;
      }

      closeList(); closeTable();
      html.push("<p>" + inlineFormat(line) + "</p>");
    }

    if (inCode && codeBuf.length) html.push("<pre><code>" + escapeHtml(codeBuf.join("\n")) + "</code></pre>");
    closeList(); closeTable();
    return html.join("\n");
  }

  /* ---------------- 事件与启动 ---------------- */

  function bind() {
    var search = $("#file-search");
    if (search) {
      search.addEventListener("input", function () { applySearch(search.value); });
    }
    var expand = $("#expand-all");
    if (expand) expand.addEventListener("click", function () { expandAll(true); });
    var collapse = $("#collapse-all");
    if (collapse) collapse.addEventListener("click", function () { expandAll(false); });

    var modal = $("#preview");
    if (modal) {
      modal.addEventListener("click", function (event) {
        if (event.target.getAttribute && event.target.getAttribute("data-close")) closePreview();
      });
      document.addEventListener("keydown", function (event) {
        if (event.key === "Escape" && !modal.hidden) closePreview();
      });
    }

    var top = $("#to-top");
    if (top) {
      top.addEventListener("click", function () { window.scrollTo({ top: 0, behavior: "smooth" }); });
      window.addEventListener("scroll", function () {
        top.hidden = window.scrollY < 480;
      }, { passive: true });
    }
  }

  function boot() {
    bind();
    fetch("file-manifest.json", { cache: "no-cache" })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (manifest) {
        state.manifest = manifest;
        state.files = manifest.files || [];
        renderDownloads(manifest);
        renderTree();
        var installer = (manifest.files || []).filter(function (f) { return f.category === "installer"; })[0];
        var cta = $("#cta-installer");
        if (installer && cta) { cta.href = installer.path; cta.setAttribute("download", ""); }
      })
      .catch(function (error) {
        var tree = $("#file-tree");
        if (tree) { tree.textContent = ""; tree.appendChild(el("p", "loading", "文件清单读取失败：" + error.message)); }
        var grid = $("#download-grid");
        if (grid) { grid.textContent = ""; grid.appendChild(el("p", "loading", "下载列表读取失败：" + error.message)); }
      });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();