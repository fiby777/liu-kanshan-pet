/**
 * P1.6-D-B 真实网络验证（不调用模型、不建研究任务）：
 * 1) 真实 Bing 搜索拿 snippet；
 * 2) 真实抓取页面正文；
 * 3) 用 locateSnippetInBody 从正文取摘录；
 * 4) 走统一闸门 verifyEvidence：snippet 原文必须 mismatch 且被隐藏，定位到的正文片段必须 verified。
 * 输出 ../tests/p1-6-db-real.json
 */
import fs from "node:fs";

import { fetchPublicPage } from "../web/fetch.js";
import { webSearch } from "../web/search.js";
import { bestBodySentence, locateSnippetInBody } from "../research/executor.js";
import { unifyReportEvidence, verifyEvidence } from "../research/evidence-verify.js";

const queries = ["Node.js 官方文档", "Python 官方教程", "MDN JavaScript 指南"];
const output = { version: "p1-6-db-real-1.0", startedAt: new Date().toISOString(), cases: [], errors: [] };

function memoryStore() {
  const map = new Map();
  return {
    async put({ content, ...meta }) {
      const ref = `ref_${map.size + 1}`;
      map.set(ref, { content, ...meta });
      return { contentRef: ref };
    },
    async get(ref) {
      return map.get(ref) || null;
    },
    refs: () => [...map.keys()],
  };
}

for (const query of queries) {
  let items = [];
  try {
    const found = await webSearch(query, { limit: 3 });
    items = found.items || [];
  } catch (error) {
    output.errors.push({ query, stage: "search", code: error.code || error.name, message: String(error.message).slice(0, 200) });
    continue;
  }
  for (const item of items.slice(0, 2)) {
    const entry = { query, url: item.url, title: item.title, snippetLength: String(item.snippet || "").length };
    let page = null;
    try {
      page = await fetchPublicPage(item.url, { timeoutMs: 20000 });
    } catch (error) {
      entry.fetchError = error.code || error.name;
      output.cases.push(entry);
      continue;
    }
    const body = String(page.content || "");
    const store = memoryStore();
    const saved = await store.put({ content: body });
    const source = {
      id: item.url,
      url: page.finalUrl || item.url,
      title: page.title || item.title,
      contentRef: saved.contentRef,
      contentStatus: body.length > 800 ? "FULL_TEXT" : "PARTIAL_TEXT",
      evidenceEligible: true,
    };
    const sourcesById = new Map([[source.id, source]]);
    entry.bodyLength = body.length;
    entry.finalUrl = page.finalUrl || item.url;

    // 旧行为：把搜索摘要当摘录 → 必须 mismatch 且被隐藏
    const snippetRecord = await verifyEvidence({ sourceIds: [source.id], excerpt: item.snippet, sourcesById, contentStore: store });
    entry.snippetAsExcerpt = {
      status: snippetRecord.verificationStatus,
      reason: snippetRecord.verificationReason,
      excerptLength: String(snippetRecord.excerpt || "").length,
      rawLength: String(snippetRecord.excerptRaw || "").length,
    };

    // 新行为：从正文定位 → 通过则为 verified，定位不到必须留空
    const located = locateSnippetInBody(body, item.snippet) || bestBodySentence(body, page.title || item.title || "");
    entry.locatedExcerpt = { length: located.length, preview: located.slice(0, 80) };
    if (located) {
      const record = await verifyEvidence({ sourceIds: [source.id], excerpt: located, sourcesById, contentStore: store });
      entry.locatedVerification = { status: record.verificationStatus, reason: record.verificationReason, matchMode: record.matchMode };
    }

    // 报告层闸门：模型概述必须被隐藏
    const report = {
      references: [
        { sourceId: source.id, url: entry.finalUrl, excerpt: located || "" },
        { sourceId: source.id, url: entry.finalUrl, excerpt: "介绍了该页面的主要内容。" },
      ],
      evidence: [{ claim: page.title || item.title || "页面主题", supportingSourceIds: [source.id], opposingSourceIds: [], excerpt: located || "" }],
    };
    await unifyReportEvidence({ report, sources: [source], contentStore: store });
    entry.gate = {
      reference0: { status: report.references[0].verificationStatus, excerptLength: String(report.references[0].excerpt || "").length },
      reference1: {
        status: report.references[1].verificationStatus,
        reason: report.references[1].verificationReason,
        excerptLength: String(report.references[1].excerpt || "").length,
        rawLength: String(report.references[1].excerptRaw || "").length,
      },
      evidence0: { status: report.evidence[0].verificationStatus, excerptLength: String(report.evidence[0].excerpt || "").length },
      checks: {
        verified: report.citationChecks.verified,
        excerpt_mismatch: report.citationChecks.excerpt_mismatch,
        excerpt_hidden: report.citationChecks.excerpt_hidden,
      },
    };
    output.cases.push(entry);
  }
}

output.casesCount = output.cases.length;
output.verifiedLocated = output.cases.filter((row) => row.locatedVerification?.status === "verified").length;
output.snippetHidden = output.cases.filter((row) => row.snippetAsExcerpt?.status !== "verified" && row.snippetAsExcerpt?.excerptLength === 0).length;
output.gateHiddenParaphrase = output.cases.filter((row) => row.gate?.reference1?.excerptLength === 0 && row.gate?.reference1?.rawLength > 0).length;
output.finishedAt = new Date().toISOString();
fs.writeFileSync("../tests/p1-6-db-real.json", JSON.stringify(output, null, 2));
process.stdout.write(JSON.stringify({
  cases: output.casesCount,
  verifiedLocated: output.verifiedLocated,
  snippetHidden: output.snippetHidden,
  gateHiddenParaphrase: output.gateHiddenParaphrase,
  errors: output.errors.length,
}, null, 2) + "\n");