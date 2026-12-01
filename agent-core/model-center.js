/**
 * 阶段二十三：用户模型配置中心。
 *
 * 普通配置与 API Key 分离；只把 OpenAI-Compatible 模型接入阶段二十二
 * ModelManager/Registry。知乎直答不进入此列表。
 */

import { GLM } from "./config.js";
import { createDefaultModelManager, createProviderAdapter, normalizeCapabilities } from "./model-manager.js";
import { setRuntimeGlmApiKey } from "./providers/glm.js";
import { createModelConfigStore } from "./model-config-store.js";
import { createCredentialStore } from "./credential-store.js";
import { createGlmProvider } from "./providers/glm.js";
import { createOpenAiCompatibleProvider } from "./providers/openai-compatible.js";
import { validateModelBaseUrl } from "./model-url.js";

const TEST_TIMEOUT_MS = 20000;

export const MODEL_PRESETS = Object.freeze({
  glm: { provider: "glm", label: "智谱 GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4-flash", protocol: "glm-chat", builtin: true },
  deepseek: { provider: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", protocol: "openai-chat" },
  qwen: { provider: "qwen", label: "通义千问", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus", protocol: "openai-chat" },
  openai: { provider: "openai-compatible", label: "OpenAI-Compatible", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", protocol: "openai-chat" },
  custom: { provider: "custom", label: "自定义 API", baseUrl: "", model: "", protocol: "openai-chat" },
});

const ERROR_MESSAGES = Object.freeze({
  INVALID_API_KEY: "API Key 无效或未配置",
  INVALID_BASE_URL: "Base URL 不合法",
  MODEL_NOT_FOUND: "模型不存在或不可用",
  MODEL_UNAVAILABLE: "模型不可用",
  RATE_LIMITED: "请求被限流，请稍后再试",
  TIMEOUT: "连接超时",
  CANCELLED: "测试已取消",
  NETWORK_ERROR: "网络连接失败",
  PROVIDER_HTTP_ERROR: "供应商返回错误",
  INVALID_RESPONSE: "供应商返回内容无效",
  CREDENTIAL_STORE_UNAVAILABLE: "本机安全凭证存储不可用",
  CAPABILITY_UNSUPPORTED: "当前协议或模型不支持该能力",
  MODEL_NOT_VERIFIED: "请先测试连接成功再设为默认",
  UNKNOWN: "未知错误",
});

function codeOf(error) {
  return String(error?.code || error?.details?.code || "UNKNOWN").toUpperCase();
}
function messageOf(code, extra = {}) {
  const status = Number(extra.status || 0);
  // 阶段四十二：跨环境诊断要求“可操作的下一步”，不能一律显示供应商返回错误。
  if (code === "PROVIDER_HTTP_ERROR" || code === "AUTH_ERROR") {
    if (status === 401 || status === 403) {
      return `GLM Key 校验失败（HTTP ${status}），请检查 Key 是否正确、是否已过期`;
    }
    if (status === 429) return "请求被限流（HTTP 429），请稍后再试";
    if (status >= 500) return `供应商服务异常（HTTP ${status}），请稍后再试`;
  }
  if (code === "AUTH_ERROR") return "API Key 无效或未授权，请重新填写";
  return ERROR_MESSAGES[code] || "模型请求失败";
}
function testResult(ok, extra = {}) {
  return {
    ok: Boolean(ok),
    status: ok ? "CONNECTED" : "FAILED",
    testedAt: Date.now(),
    latencyMs: extra.latencyMs ?? null,
    provider: extra.provider || "",
    model: extra.model || "",
    capabilities: normalizeCapabilities(extra.capabilities || {}),
    errorCode: ok ? null : (extra.errorCode || "UNKNOWN"),
    message: ok ? "连接成功" : messageOf(extra.errorCode, { status: extra.status }),
  };
}
function makeId(input) {
  const raw = String(input.id || input.provider || "").toLowerCase().trim();
  const cleaned = raw.replace(/[^a-z0-9_-]/g, "-").replace(/-+/g, "-").slice(0, 32);
  return cleaned.length >= 3 ? cleaned : `model-${Date.now().toString(36)}`;
}

export function createModelCenter(options = {}) {
  const logger = options.logger || null;
  const now = options.now || Date.now;
  const configStore = options.configStore || createModelConfigStore({ logger, now });
  const credentialStore = options.credentialStore || createCredentialStore({ logger, now });
  const manager = options.modelManager || createDefaultModelManager({ logger });
  const fetchImpl = options.fetchImpl || null;
  let initialized = false;
  const glmTest = { status: "NOT_TESTED", lastTestedAt: null, lastError: "" };
  const glmCredential = { loaded: false, credentialId: null, secret: "" };

  function loadGlmCredential() {
    if (glmCredential.loaded) return;
    glmCredential.loaded = true;
    try {
      const found = credentialStore.findCredentialByModelId?.("glm");
      if (found?.secret) {
        glmCredential.credentialId = found.credentialId;
        glmCredential.secret = found.secret;
      }
      // 阶段四十二：让默认 GLM Provider（fallback 链）也能读到 UI 保存的 Key。
      setRuntimeGlmApiKey(glmCredential.secret || "");
    } catch (error) {
      logger?.warn?.("GLM 用户密钥读取失败", { code: codeOf(error) });
    }
  }

  function glmSecret() {
    loadGlmCredential();
    return String(glmCredential.secret || process.env.GLM_API_KEY || "");
  }

  function glmAdapter(secret) {
    const provider = createGlmProvider({ apiKey: secret, fetchImpl: fetchImpl || globalThis.fetch });
    return createProviderAdapter({
      id: "glm", label: "智谱 GLM", kind: "glm", protocol: "glm-chat",
      model: GLM.model, provider,
      capabilities: normalizeCapabilities({
        textChat: true, multiTurn: true, streaming: false, toolCalling: false,
        structuredOutput: "unknown", cancellation: true, multimodal: false,
        contextTokens: "unknown", maxOutputTokens: "unknown",
      }),
    });
  }

  function applyGlmAdapter(secret) {
    const adapter = glmAdapter(secret);
    manager.registerAdapter(adapter, { replace: true });
    return adapter;
  }

  async function setGlmKey(secret) {
    const key = String(secret || "").trim();
    if (key.length < 8 || key.length > 4096) {
      const error = new Error("GLM API Key 长度不合法");
      error.code = "INVALID_API_KEY";
      throw error;
    }
    if (!credentialStore.isAvailable?.()) {
      const error = new Error("本机安全凭证存储不可用");
      error.code = "CREDENTIAL_STORE_UNAVAILABLE";
      throw error;
    }
    const adapter = glmAdapter(key);
    try {
      const result = await adapter.complete({
        messages: [{ role: "user", content: "只回复 OK" }],
        maxTokens: 12, timeoutMs: TEST_TIMEOUT_MS, temperature: 0,
      });
      if (!result?.text || !result.text.trim()) {
        const error = new Error("GLM 验证返回为空");
        error.code = "INVALID_RESPONSE";
        throw error;
      }
    } catch (error) {
      const wrapped = new Error(messageOf(codeOf(error), { status: error?.status || error?.details?.status }));
      wrapped.code = codeOf(error);
      throw wrapped;
    }
    const credentialId = credentialStore.saveCredential({ modelId: "glm", secret: key, credentialId: glmCredential.credentialId || undefined });
    glmCredential.credentialId = credentialId;
    glmCredential.secret = key;
    glmCredential.loaded = true;
    glmTest.status = "CONNECTED";
    glmTest.lastTestedAt = Date.now();
    glmTest.lastError = "";
    setRuntimeGlmApiKey(key);
    applyGlmAdapter(key);
    return glmInfo();
  }

  function clearGlmKey() {
    loadGlmCredential();
    if (glmCredential.credentialId) credentialStore.deleteCredential(glmCredential.credentialId);
    glmCredential.credentialId = null;
    glmCredential.secret = "";
    glmCredential.loaded = true;
    glmTest.status = "NOT_TESTED";
    glmTest.lastTestedAt = null;
    glmTest.lastError = "";
    setRuntimeGlmApiKey(process.env.GLM_API_KEY || "");
    applyGlmAdapter(process.env.GLM_API_KEY || "");
    return glmInfo();
  }

  function glmInfo() {
    loadGlmCredential();
    const adapter = manager.getModel("glm");
    return {
      id: "glm", label: adapter?.label || "智谱 GLM", provider: "glm", kind: "glm",
      protocol: "glm-chat", model: adapter?.model || GLM.model, baseUrl: null,
      enabled: true, builtin: true,
      capabilities: adapter?.capabilities || normalizeCapabilities({
        textChat: true, multiTurn: true, streaming: false, toolCalling: false, cancellation: true,
      }),
      priority: 50,
      tags: [],
      status: glmTest.status, lastTestedAt: glmTest.lastTestedAt, lastError: glmTest.lastError,
      apiKeyConfigured: Boolean(glmSecret()),
    };
  }

  function buildAdapter(config) {
    const key = config.credentialId ? credentialStore.getCredential(config.credentialId) : "";
    if (!key) {
      const error = new Error("模型缺少 API Key");
      error.code = "INVALID_API_KEY";
      throw error;
    }
    const provider = createOpenAiCompatibleProvider({
      id: config.id, label: config.label, baseUrl: config.baseUrl, apiKey: key,
      model: config.model, allowLocalhost: config.allowLocalhost,
      timeoutMs: TEST_TIMEOUT_MS, maxTokens: 1200, fetchImpl,
    });
    return createProviderAdapter({
      id: config.id, label: config.label, kind: "openai-compatible",
      protocol: "openai-chat", model: config.model, provider,
      enabled: config.enabled !== false,
      capabilities: normalizeCapabilities({
        ...(config.capabilities || {}), textChat: true, multiTurn: true,
        streaming: provider.capabilities?.streaming ?? "unknown",
        toolCalling: config.capabilities?.toolCalling ?? "unknown",
        structuredOutput: config.capabilities?.structuredOutput ?? "unknown",
        cancellation: true,
      }),
    });
  }

  function ensureInit() {
    if (initialized) return;
    initialized = true;
    configStore.load();
    loadGlmCredential();
    if (glmCredential.secret) {
      try {
        applyGlmAdapter(glmCredential.secret);
      } catch (error) {
        logger?.warn?.("GLM 用户密钥应用失败", { code: codeOf(error) });
      }
    }
    for (const item of configStore.list()) {
      try {
        manager.registerAdapter(buildAdapter(item), { replace: true });
      } catch (error) {
        logger?.warn?.("模型配置无法加载", { id: item.id, code: codeOf(error) });
        configStore.setStatus(item.id, "CONFIG_INCOMPLETE", { lastError: messageOf(codeOf(error), { status: error?.status || error?.details?.status }) });
      }
    }
    const defaultId = configStore.getDefaultId();
    const adapter = manager.getModel(defaultId);
    if (defaultId === "glm" || (adapter && adapter.enabled !== false && adapter.configured)) {
      try {
        manager.setDefault(defaultId);
      } catch {
        manager.setDefault("glm");
        configStore.setDefault("glm");
      }
    } else {
      manager.setDefault("glm");
      configStore.setDefault("glm");
    }
  }

  function publicModel(item, defaultId) {
    const configured = item.id === "glm"
      ? Boolean(glmSecret())
      : Boolean(item.credentialId && credentialStore.hasCredential(item.credentialId));
    let status = item.status || "NOT_TESTED";
    if (item.enabled === false) status = "DISABLED";
    else if (!configured) status = "CONFIG_INCOMPLETE";
    return {
      id: item.id, label: item.label, provider: item.provider, kind: item.kind,
      protocol: item.protocol, model: item.model, baseUrl: item.baseUrl || null,
      builtin: item.id === "glm", enabled: item.enabled !== false,
      isDefault: item.id === defaultId, status, apiKeyConfigured: configured,
      capabilities: normalizeCapabilities(item.capabilities || {}),
      priority: Number.isFinite(Number(item.priority)) ? Number(item.priority) : 50,
      tags: Array.isArray(item.tags) ? item.tags.slice(0, 8) : [],
      lastTestedAt: item.lastTestedAt || null, lastError: item.lastError || "",
      updatedAt: item.updatedAt || null,
    };
  }

  /**
   * 阶段四十二：面向健康检查/诊断的只读状态，绝不返回密钥本身。
   */
  function glmStatus() {
    ensureInit();
    const info = glmInfo();
    const adapter = manager.getModel("glm");
    return {
      configured: Boolean(info.apiKeyConfigured),
      apiKeyConfigured: Boolean(info.apiKeyConfigured),
      providerInitialized: Boolean(adapter),
      model: info.model || GLM.model,
      baseUrl: GLM.baseUrl,
      baseUrlValid: /^https?:\/\//i.test(String(GLM.baseUrl || "")),
      defaultId: configStore.getDefaultId(),
      lastTestStatus: glmTest.status,
      lastTestedAt: glmTest.lastTestedAt,
      lastError: glmTest.lastError || "",
    };
  }

  function listModels() {
    ensureInit();
    const defaultId = configStore.getDefaultId();
    return [publicModel({ ...glmInfo(), builtin: true }, defaultId),
      ...configStore.list().map((item) => publicModel(item, defaultId))];
  }

  function getModel(id) {
    ensureInit();
    if (id === "glm") return publicModel({ ...glmInfo(), builtin: true }, configStore.getDefaultId());
    const item = configStore.get(id);
    return item ? publicModel(item, configStore.getDefaultId()) : null;
  }

  async function testModel(id, { signal } = {}) {
    const started = Date.now();
    if (id === "glm") {
      try {
        const result = await manager.complete({
          order: ["glm"], messages: [{ role: "user", content: "只回复 OK" }],
          maxTokens: 12, timeoutMs: TEST_TIMEOUT_MS, signal,
        });
        glmTest.status = "CONNECTED";
        glmTest.lastTestedAt = Date.now();
        glmTest.lastError = "";
        return testResult(true, { latencyMs: Date.now() - started, provider: "glm", model: result.modelId, capabilities: glmInfo().capabilities });
      } catch (error) {
        const code = codeOf(error);
      const failureStatus = error?.status || error?.details?.status || null;
        glmTest.status = "FAILED";
        glmTest.lastTestedAt = Date.now();
        glmTest.lastError = messageOf(code, { status: failureStatus });
        return testResult(false, { latencyMs: Date.now() - started, provider: "glm", model: GLM.model, errorCode: code });
      }
    }
    const config = configStore.get(id);
    if (!config) return testResult(false, { provider: id, errorCode: "MODEL_NOT_FOUND" });
    try {
      const adapter = buildAdapter(config);
      const result = await adapter.complete({
        messages: [{ role: "user", content: "只回复 OK" }], maxTokens: 12,
        timeoutMs: TEST_TIMEOUT_MS, temperature: 0, signal,
      });
      if (!result?.text || !result.text.trim()) {
        const error = new Error("测试返回为空");
        error.code = "INVALID_RESPONSE";
        throw error;
      }
      configStore.setStatus(id, "CONNECTED", {
        lastTestedAt: Date.now(), lastError: "", capabilities: result.capabilities || adapter.capabilities,
      });
      return testResult(true, { latencyMs: Date.now() - started, provider: id, model: config.model, capabilities: result.capabilities || adapter.capabilities });
    } catch (error) {
      const code = codeOf(error);
      configStore.setStatus(id, "FAILED", { lastTestedAt: Date.now(), lastError: messageOf(code, { status: error?.status || error?.details?.status }) });
      return testResult(false, { latencyMs: Date.now() - started, provider: id, model: config.model, errorCode: code });
    }
  }

  async function testDraft(input = {}, { signal } = {}) {
    const started = Date.now();
    try {
      let checked;
      try {
        checked = validateModelBaseUrl(String(input.baseUrl || "").trim(), { allowLocalhost: Boolean(input.allowLocalhost) });
      } catch (error) {
        error.code = error.code || "INVALID_BASE_URL";
        throw error;
      }
      const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
      if (!apiKey) {
        const error = new Error("API Key 未填写");
        error.code = "INVALID_API_KEY";
        throw error;
      }
      const provider = createOpenAiCompatibleProvider({
        id: "draft", baseUrl: checked, apiKey, model: String(input.model || "").trim(),
        allowLocalhost: Boolean(input.allowLocalhost), timeoutMs: TEST_TIMEOUT_MS, maxTokens: 12, fetchImpl,
      });
      const result = await provider.complete({
        messages: [{ role: "user", content: "只回复 OK" }], maxTokens: 12,
        timeoutMs: TEST_TIMEOUT_MS, temperature: 0, signal,
      });
      if (!result?.text || !result.text.trim()) {
        const error = new Error("测试返回为空");
        error.code = "INVALID_RESPONSE";
        throw error;
      }
      return testResult(true, { latencyMs: Date.now() - started, provider: "draft", model: input.model, capabilities: provider.capabilities });
    } catch (error) {
      return testResult(false, { latencyMs: Date.now() - started, provider: "draft", model: input?.model, errorCode: codeOf(error) });
    }
  }

  function createModel(input = {}, { apiKey } = {}) {
    ensureInit();
    const baseUrl = String(input.baseUrl || "").trim();
    const model = String(input.model || "").trim();
    const duplicate = configStore.list().find((item) => item.baseUrl === baseUrl && item.model === model);
    if (duplicate) {
      const error = new Error("已存在相同 Base URL 和 Model ID 的模型");
      error.code = "MODEL_DUPLICATE";
      throw error;
    }
    const created = configStore.create({
      ...input, id: makeId(input), status: "NOT_TESTED", credentialId: null,
    });
    let credentialId = null;
    try {
      if (apiKey && String(apiKey).trim()) {
        credentialId = credentialStore.saveCredential({ modelId: created.id, secret: String(apiKey).trim() });
        const updated = configStore.update(created.id, { credentialId });
        manager.registerAdapter(buildAdapter(updated), { replace: true });
        return publicModel(updated, configStore.getDefaultId());
      }
      configStore.setStatus(created.id, "CONFIG_INCOMPLETE", { lastError: "API Key 未配置" });
      return publicModel(configStore.get(created.id), configStore.getDefaultId());
    } catch (error) {
      if (credentialId) credentialStore.deleteCredential(credentialId);
      configStore.remove(created.id);
      throw error;
    }
  }

  function updateModel(id, patch = {}, { apiKey } = {}) {
    ensureInit();
    if (id === "glm") {
      const error = new Error("内置 GLM 不能在此修改");
      error.code = "MODEL_BUILTIN";
      throw error;
    }
    const current = configStore.get(id);
    if (!current) return null;
    let credentialId = current.credentialId;
    let newCredential = null;
    try {
      if (typeof apiKey === "string" && apiKey.trim()) {
        if (credentialId) credentialStore.updateCredential(credentialId, apiKey.trim());
        else {
          newCredential = credentialStore.saveCredential({ modelId: id, secret: apiKey.trim() });
          credentialId = newCredential;
        }
      }
      const updated = configStore.update(id, {
        ...patch, credentialId, status: "NOT_TESTED", lastTestedAt: null, lastError: "",
      });
      manager.registerAdapter(buildAdapter(updated), { replace: true });
      if (configStore.getDefaultId() === id) manager.setDefault(id);
      return publicModel(updated, configStore.getDefaultId());
    } catch (error) {
      if (newCredential) credentialStore.deleteCredential(newCredential);
      throw error;
    }
  }

  function deleteModel(id, { fallbackDefault = "glm" } = {}) {
    ensureInit();
    if (id === "glm") {
      const error = new Error("不允许删除内置 GLM");
      error.code = "MODEL_BUILTIN";
      throw error;
    }
    const current = configStore.get(id);
    if (!current) return false;
    if (configStore.getDefaultId() === id) {
      const target = fallbackDefault !== "glm" && configStore.get(fallbackDefault) ? fallbackDefault : "glm";
      if (target !== "glm") {
        const candidate = configStore.get(target);
        if (!candidate || candidate.enabled === false || !candidate.credentialId) {
          const error = new Error("请先选择其他可用模型作为默认模型");
          error.code = "MODEL_DEFAULT_REQUIRED";
          throw error;
        }
      }
      manager.setDefault(target);
      configStore.setDefault(target);
    }
    manager.removeModel(id);
    configStore.remove(id);
    if (current.credentialId) credentialStore.deleteCredential(current.credentialId);
    return true;
  }

  function setDefault(id) {
    ensureInit();
    if (id !== "glm") {
      const config = configStore.get(id);
      if (!config) {
        const error = new Error("模型不存在");
        error.code = "MODEL_NOT_FOUND";
        throw error;
      }
      if (config.enabled === false) {
        const error = new Error("模型已禁用");
        error.code = "MODEL_DISABLED";
        throw error;
      }
      if (config.status !== "CONNECTED") {
        const error = new Error("请先测试连接成功再设为默认");
        error.code = "MODEL_NOT_VERIFIED";
        throw error;
      }
    }
    manager.setDefault(id);
    configStore.setDefault(id);
    return listModels();
  }

  function setEnabled(id, enabled) {
    ensureInit();
    if (id === "glm") return getModel(id);
    const current = configStore.get(id);
    if (!current) return null;
    if (!enabled && configStore.getDefaultId() === id) {
      const error = new Error("默认模型不能直接禁用，请先切换默认模型");
      error.code = "MODEL_DEFAULT_IN_USE";
      throw error;
    }
    const updated = configStore.setEnabled(id, enabled);
    manager.setEnabled(id, enabled);
    return publicModel(updated, configStore.getDefaultId());
  }

  return {
    presets: MODEL_PRESETS, manager, configStore, credentialStore,
    init: ensureInit,
    isCredentialStoreAvailable: () => credentialStore.isAvailable(),
    glmStatus,
    listModels, getModel, createModel, updateModel, deleteModel, testModel, testDraft,
    setGlmKey, clearGlmKey,
    setDefault, setEnabled,
    getDefaultId: () => configStore.getDefaultId(),
  };
}
