/**
 * P1.7-C P1.6：真实 Provider 兼容性探针（1 次低成本直连 + 1 次知识分析）。
 * 只记录元数据，不记录 API Key、Authorization、正文。
 * 输出：tests/p1-7-c-p16-provider.json
 */
import "../env.js";

import fs from "node:fs";
import path from "node:path";

import { createDefaultModelManager } from "../model-manager.js";
import { createModelCenter } from "../model-center.js";
import { createModelRoutingStore } from "../model-routing-store.js";
import { createKnowledgeEngine } from "../knowledge/engine.js";

const started = Date.now();
const modelManager = createDefaultModelManager({ logger: { info() {}, warn() {}, error() {} } });
const modelCenter = createModelCenter({ modelManager });
if (typeof modelCenter?.init === "function") modelCenter.init();
const routingStore = createModelRoutingStore();
const engine = createKnowledgeEngine({ modelManager, modelCenter, routingStore });

const models = (modelCenter.listModels?.() || []).map((item) => ({
  id: item.id,
  label: item.label,
  protocol: item.protocol,
  enabled: item.enabled !== false,
  status: item.status || null,
  apiKeyConfigured: Boolean(item.apiKeyConfigured),
  textChat: Boolean(item.capabilities?.textChat),
}));
const defaultId = modelCenter.getDefaultId?.() || "";

const result = {
  generatedAt: new Date().toISOString(),
  models,
  defaultId,
  direct: null,
  knowledge: null,
  errors: [],
};

try {
  const answer = await modelManager.complete({
    messages: [{ role: "user", content: "只回复两个字符：OK" }],
    maxTokens: 64,
    timeoutMs: 30000,
    temperature: 0,
  });
  result.direct = {
    provider: answer?.provider || null,
    finishReason: answer?.finishReason ?? null,
    finishReasonAvailable: answer?.finishReason != null,
    latencyMs: Number(answer?.latencyMs || 0) || null,
    textLength: String(answer?.text || "").length,
    empty: String(answer?.text || "").trim() === "",
  };
} catch (error) {
  result.errors.push({ stage: "direct", code: error?.code || error?.name || "UNKNOWN", message: String(error?.message || "").slice(0, 120) });
}

if (!result.errors.some((item) => item.stage === "direct")) {
  try {
    const analysis = await engine.analyzeContent({
      contentId: "probe-p16",
      title: "探针",
      content: "主动回忆比重复阅读更有效。作者建议先回忆再核对答案，并把错题记录下来。",
    });
    result.knowledge = {
      degraded: Boolean(analysis?.partial),
      partial: Boolean(analysis?.partial),
      finish_reason: analysis?.model_info?.finish_reason ?? null,
      finish_reason_available: analysis?.model_info?.finish_reason_available ?? null,
      retry_count: analysis?.model_info?.retry_count ?? null,
      retry_reason: analysis?.model_info?.retry_reason ?? null,
      attempts: analysis?.model_info?.attempts ?? null,
      invalid_response_kind: analysis?.model_info?.invalid_response_kind ?? null,
      selected_model_id: analysis?.model_info?.selected_model_id ?? null,
      viewpoints: Array.isArray(analysis?.viewpoints) ? analysis.viewpoints.length : null,
      warnings: Array.isArray(analysis?.warnings) ? analysis.warnings.slice(0, 3) : [],
    };
  } catch (error) {
    result.errors.push({ stage: "knowledge", code: error?.code || error?.name || "UNKNOWN", message: String(error?.message || "").slice(0, 120) });
  }
}

result.elapsedMs = Date.now() - started;
fs.writeFileSync(path.join(process.cwd(), "..", "tests", "p1-7-c-p16-provider.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));