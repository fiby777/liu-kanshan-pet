/**
 * 阶段二十六：任务分类 + 智能模型选择（纯规则，不调用模型）。
 *
 * 不读取 API Key、不修改模型配置；只消费 model-center 的公开 DTO。
 * 能力未知时不做“能力已确认”的假设，无法判断就回退默认模型。
 */

const TASK_TYPES = ["chat", "knowledge", "math", "coding", "long_text", "reasoning", "creative", "tool"];
const TASK_LABELS = {
  chat: "普通聊天",
  knowledge: "知识问答",
  math: "数学推导",
  coding: "编程开发",
  long_text: "长文本分析",
  reasoning: "复杂推理",
  creative: "内容创作",
  tool: "工具任务",
};
const MODES = ["manual", "default", "auto"];
const TASK_TAG_SET = new Set(TASK_TYPES);

function text(value, max = 4000) {
  return String(value == null ? "" : value).replace(/\r\n/g, "\n").trim().slice(0, max);
}

function has(value, pattern) {
  return pattern.test(value);
}

function normalizeMode(value, fallback = "default") {
  return MODES.includes(value) ? value : fallback;
}

function normalizeTags(value) {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.filter((item) => TASK_TAG_SET.has(item)))).slice(0, 8);
}

function classifyTask({ message, intent, scene } = {}) {
  const value = text(message, 12000);
  const category = text(intent?.category || intent?.module || "", 40);
  const intentId = text(intent?.intent || "", 80);
  const reasons = [];
  let task = "chat";

  if (/(代码|编程|函数|接口|bug|报错|调试|实现一个|重构|单元测试|typescript|javascript|python|node|api)/i.test(value)) {
    task = "coding";
    reasons.push("包含编程/代码信号");
  } else if (
    /(数学|高数|微积分|线代|线性代数|概率|证明|求导|积分|极限|方程|定理|推导)/.test(value) ||
    (category === "learning" && /(数学|高数|微积分|线代|概率|证明|求导|积分)/.test(value))
  ) {
    task = "math";
    reasons.push("包含数学/推导信号");
  } else if (
    /(证明|推理|多步|分析一下|为什么|因果|比较.*优缺点|方案权衡|逻辑)/.test(value) &&
    !/^(你好|嗨|在吗)/.test(value)
  ) {
    task = "reasoning";
    reasons.push("包含多步推理信号");
  } else if (/(总结|摘要|长文|文档|文章|全文|整理.*内容)/.test(value) && value.length > 800) {
    task = "long_text";
    reasons.push("长文本/总结信号");
  } else if (/(写一|写个|文案|改写|润色|创作|标题|公众号|邮件)/.test(value)) {
    task = "creative";
    reasons.push("内容创作信号");
  } else if (
    category === "tool" ||
    /(工具|搜索|查一下|知乎|浏览器|打开|提醒|任务|番茄钟)/.test(value) &&
      /(帮我|请|执行|调用|搜索|查)/.test(value)
  ) {
    task = "tool";
    reasons.push("工具/本机操作信号");
  } else if (
    category === "learning" ||
    category === "knowledge" ||
    /(是什么|为什么|如何|怎么|解释|区别|原理|概念|定义|举个例子)/.test(value) ||
    /[?？]\s*$/.test(value)
  ) {
    task = "knowledge";
    reasons.push("知识问答信号");
  }

  // 超长输入优先按长文本处理；除非明确是代码任务。
  if (task !== "coding" && value.length > 6000 && /(总结|摘要|分析|整理)/.test(value)) {
    task = "long_text";
    reasons.push("请求文本超过 6000 字符");
  }
  if (scene === "study" && task === "chat" && category === "learning") {
    task = "knowledge";
    reasons.push("学习场景");
  }
  if (task === "chat") reasons.push("未命中专用任务信号");
  return {
    task,
    label: TASK_LABELS[task],
    confidence: task === "chat" ? 0.4 : 0.7,
    intent: intentId || null,
    reasons: reasons.slice(0, 3),
  };
}

function isGlm(model) {
  return model && model.id === "glm";
}

function isUsable(model) {
  if (!model || model.enabled === false) return false;
  if (isGlm(model)) return true;
  return model.status === "CONNECTED";
}

function capability(model, key) {
  return model?.capabilities && typeof model.capabilities === "object" ? model.capabilities[key] : undefined;
}

function capabilitySupported(value) {
  return value === true || value === "supported";
}

function capabilityUnsupported(value) {
  return value === false || value === "unsupported";
}

function capabilityKnown(value) {
  return value === true || value === "supported" || value === false || value === "unsupported";
}

function modelLabel(model) {
  return model?.label || model?.id || "未知模型";
}

function failure(code, message, extra = {}) {
  return {
    ok: false,
    code,
    message,
    ...extra,
  };
}

/**
 * @returns {{ok:boolean, mode:string, task:string, taskLabel:string,
 *   modelId?:string, model?:object, reason:string, fallbackAllowed:boolean,
 *   fallbackModelId?:string, candidates?:Array<object>, warnings?:string[],
 *   code?:string, message?:string}}
 */
function selectModel({ task, models, mode = "default", manualId, defaultId = "glm", estimatedTokens = 0, allowFallback = true } = {}) {
  const normalizedMode = normalizeMode(mode);
  const list = Array.isArray(models) ? models.filter(Boolean) : [];
  const taskType = TASK_TYPES.includes(task) ? task : "chat";
  const warnings = [];
  const byId = new Map(list.map((model) => [model.id, model]));
  const defaultModel = byId.get(defaultId) || byId.get("glm") || list.find(isGlm) || null;
  const glm = byId.get("glm") || list.find(isGlm) || null;
  const usable = list.filter(isUsable);

  if (normalizedMode === "manual") {
    const requested = text(manualId, 80);
    if (!requested) return failure("MODEL_REQUIRED", "手动模式需要指定模型", { mode: normalizedMode, task: taskType, taskLabel: TASK_LABELS[taskType] });
    const model = byId.get(requested);
    if (!model) return failure("MODEL_NOT_FOUND", "指定模型不存在", { mode: normalizedMode, task: taskType, taskLabel: TASK_LABELS[taskType] });
    if (!isUsable(model)) {
      return failure("MODEL_UNAVAILABLE", `${modelLabel(model)} 当前不可用`, {
        mode: normalizedMode, task: taskType, taskLabel: TASK_LABELS[taskType],
        modelId: requested, requestedModelId: requested, fallbackAllowed: Boolean(allowFallback),
      });
    }
    const fallbackModel = allowFallback ? (defaultModel && defaultModel.id !== requested ? defaultModel : glm) : null;
    return {
      ok: true, mode: normalizedMode, task: taskType, taskLabel: TASK_LABELS[taskType],
      modelId: requested, model, reason: `手动指定 ${modelLabel(model)}`,
      fallbackAllowed: Boolean(allowFallback),
      fallbackModelId: fallbackModel && fallbackModel.id !== requested ? fallbackModel.id : null,
      candidates: [{ id: requested, label: modelLabel(model), score: 0, reason: "手动指定" }],
      warnings,
    };
  }

  if (normalizedMode === "default") {
    const target = isUsable(defaultModel) ? defaultModel : usable.find((model) => isGlm(model)) || glm;
    if (!target || !isUsable(target)) {
      return failure("MODEL_UNAVAILABLE", "当前没有可用模型", { mode: normalizedMode, task: taskType, taskLabel: TASK_LABELS[taskType] });
    }
    return {
      ok: true, mode: normalizedMode, task: taskType, taskLabel: TASK_LABELS[taskType],
      modelId: target.id, model: target,
      reason: target.id === defaultId ? `使用默认模型 ${modelLabel(target)}` : `默认模型不可用，回退 ${modelLabel(target)}`,
      fallbackAllowed: Boolean(allowFallback), fallbackModelId: target.id === "glm" ? null : "glm",
      candidates: [{ id: target.id, label: modelLabel(target), score: 0, reason: target.id === defaultId ? "默认模型" : "默认不可用回退" }],
      warnings,
    };
  }

  // auto：只从真正可用模型中选择；能力 unknown 不当作 supported。
  const scored = [];
  for (const model of usable) {
    const contextTokens = Number(capability(model, "contextTokens"));
    if (Number.isFinite(contextTokens) && contextTokens > 0 && estimatedTokens > contextTokens) {
      warnings.push(`${modelLabel(model)} 上下文窗口不足`);
      continue;
    }
    const tags = normalizeTags(model.tags);
    let score = 0;
    const why = [];
    if (tags.includes(taskType)) {
      score += 4;
      why.push("适用任务匹配");
    }
    if (taskType === "coding" && (capabilitySupported(capability(model, "code")) || tags.includes("coding"))) {
      score += 2;
      why.push("代码能力");
    }
    if ((taskType === "reasoning" || taskType === "math") && (capabilitySupported(capability(model, "reasoning")) || tags.includes("reasoning"))) {
      score += 2;
      why.push("推理能力");
    }
    if (taskType === "long_text" && (capabilitySupported(capability(model, "longContext")) || tags.includes("long_text"))) {
      score += 2;
      why.push("长上下文");
    }
    if (capabilitySupported(capability(model, "textChat"))) score += 0.5;
    if (capabilityUnsupported(capability(model, "textChat"))) {
      warnings.push(`${modelLabel(model)} 不支持文本聊天`);
      continue;
    }
    const priority = Number.isFinite(Number(model.priority)) ? Math.max(0, Math.min(100, Number(model.priority))) : 50;
    score += priority / 100;
    if (model.id === defaultId) {
      score += 0.2;
      why.push("当前默认");
    }
    if (isGlm(model)) {
      score += 0.1;
      why.push("内置通用模型");
    }
    if (!capabilityKnown(capability(model, "contextTokens"))) why.push("窗口未知");
    scored.push({ id: model.id, label: modelLabel(model), score: Number(score.toFixed(2)), reason: why.join("、") || "通用可用", model });
  }
  scored.sort((a, b) => b.score - a.score || (a.id === defaultId ? -1 : b.id === defaultId ? 1 : 0));
  const best = scored[0];
  if (!best) {
    if (glm && isUsable(glm)) {
      return {
        ok: true, mode: normalizedMode, task: taskType, taskLabel: TASK_LABELS[taskType],
        modelId: "glm", model: glm, reason: "没有能力的匹配模型，回退默认 GLM",
        fallbackAllowed: Boolean(allowFallback), fallbackModelId: null,
        candidates: [], warnings,
      };
    }
    return failure("MODEL_UNAVAILABLE", "没有可用模型", { mode: normalizedMode, task: taskType, taskLabel: TASK_LABELS[taskType], warnings });
  }
  const defaultReason = best.reason && best.reason !== "通用可用" ? best.reason : "能力/优先级匹配";
  return {
    ok: true, mode: normalizedMode, task: taskType, taskLabel: TASK_LABELS[taskType],
    modelId: best.id, model: best.model, reason: `自动选择 ${best.label}：${defaultReason}`,
    fallbackAllowed: Boolean(allowFallback),
    fallbackModelId: best.id !== "glm" ? "glm" : null,
    candidates: scored.slice(0, 8).map(({ model, ...item }) => item),
    warnings,
  };
}

export {
  TASK_TYPES,
  TASK_LABELS,
  MODES,
  normalizeMode,
  normalizeTags,
  classifyTask,
  selectModel,
  isUsable,
};
