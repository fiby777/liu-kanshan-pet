/**
 * 阶段二十六：无状态个性化策略。
 *
 * 只把「当前明确指令 + 当前任务 + 相关记忆 + 默认设置」转换为回答策略，
 * 不保存任何用户数据，也不调用模型。Prompt Builder 只消费返回的短文本。
 *
 * 优先级（高到低）：
 * 1. 当前用户明确指令
 * 2. 用户显式设置（memorySettings.personalStyle，非 auto）
 * 3. 当前任务/场景
 * 4. 相关长期记忆
 * 5. 系统默认 auto
 */

const STYLES = ["auto", "concise", "detailed", "teaching", "technical"];
const DEPTHS = ["brief", "normal", "deep"];
const FORMATS = ["prose", "steps", "table", "code"];
const LANGUAGES = ["auto", "zh", "en"];
const MAX_PROMPT_CHARS = 600;

function text(value, max = 600) {
  return String(value == null ? "" : value)
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, max);
}

function has(textValue, pattern) {
  return pattern.test(textValue);
}

function unique(list) {
  return Array.from(new Set(list.filter(Boolean)));
}

function detectExplicit(message) {
  const value = text(message, 1200);
  if (!value) return null;
  const signals = [];
  let style = "";
  let depth = "";
  let format = "";
  let examples = null;
  let language = "";

  if (has(value, /(只给结论|只给答案|别解释|不要解释|简短|简洁|短一点|一句话|少说|直接说)/)) {
    style = "concise";
    depth = "brief";
    signals.push("当前要求简短");
  } else if (has(value, /(详细|展开|深入|讲透|完整解释|多讲|具体一点|长一点)/)) {
    style = "detailed";
    depth = "deep";
    signals.push("当前要求详细");
  }
  if (has(value, /(一步步|一步一步|分步|步骤|带我|引导我|教学|推导过程)/)) {
    style = "teaching";
    depth = "deep";
    format = "steps";
    signals.push("当前要求逐步讲解");
  }
  if (has(value, /(举例|例子|示例|举个)/)) {
    examples = true;
    signals.push("当前要求示例");
  }
  if (has(value, /(表格|列表对比|对比表)/)) {
    format = "table";
    signals.push("当前要求表格");
  }
  if (has(value, /(代码|源码|实现|函数|接口)/) && has(value, /(给我|写|实现|示例|看看)/)) {
    format = "code";
    style = style || "technical";
    signals.push("当前要求代码");
  }
  if (has(value, /(用英文|英文回答|in english)/i)) {
    language = "en";
    signals.push("当前要求英文");
  } else if (has(value, /(用中文|中文回答|说中文)/)) {
    language = "zh";
    signals.push("当前要求中文");
  }
  if (!signals.length) return null;
  return {
    style: style || "auto",
    depth: depth || "normal",
    format: format || "prose",
    examples: examples === null ? null : examples,
    language: language || "auto",
    signals,
  };
}

function detectFromSettings(settings) {
  const style = settings && STYLES.includes(settings.personalStyle) ? settings.personalStyle : "auto";
  if (style === "auto") return null;
  const depth = style === "concise" ? "brief" : style === "detailed" || style === "teaching" ? "deep" : "normal";
  const format = style === "teaching" ? "steps" : style === "technical" ? "code" : "prose";
  return {
    style,
    depth,
    format,
    examples: null,
    language: "auto",
    signals: ["用户设置的回答风格"],
  };
}

function detectFromMemories(memories) {
  const list = Array.isArray(memories) ? memories : [];
  const preference = list.filter((memory) =>
    memory && (memory.category === "preference" || memory.category === "interaction")
  );
  for (const memory of preference.slice(0, 6)) {
    const content = text(memory.content, 300);
    if (!content) continue;
    if (has(content, /(简洁|简短|只给结论|不要展开)/)) {
      return {
        style: "concise",
        depth: "brief",
        format: "prose",
        examples: false,
        language: "auto",
        signals: ["长期偏好：简洁"],
      };
    }
    if (has(content, /(详细|展开|讲透|深入)/)) {
      return {
        style: "detailed",
        depth: "deep",
        format: "prose",
        examples: null,
        language: "auto",
        signals: ["长期偏好：详细"],
      };
    }
    if (has(content, /(一步步|分步|教学|引导)/)) {
      return {
        style: "teaching",
        depth: "deep",
        format: "steps",
        examples: true,
        language: "auto",
        signals: ["长期偏好：逐步讲解"],
      };
    }
    if (has(content, /(英文|English)/i)) {
      return {
        style: "auto",
        depth: "normal",
        format: "prose",
        examples: null,
        language: "en",
        signals: ["长期偏好：英文"],
      };
    }
  }
  return null;
}

function detectFromIntent(intent) {
  if (!intent || typeof intent !== "object") return null;
  const category = text(intent.category || intent.module || "", 40);
  if (category === "learning") {
    return {
      style: "teaching",
      depth: "deep",
      format: "steps",
      examples: null,
      language: "auto",
      signals: ["当前是学习任务"],
    };
  }
  return null;
}

/**
 * @param {{
 *  message?: string,
 *  intent?: object|null,
 *  memories?: Array<object>,
 *  context?: object|null,
 *  settings?: object|null
 * }} input
 */
function buildPersonalization(input = {}) {
  const settings = input.settings && typeof input.settings === "object" ? input.settings : {};
  if (settings.personalize === false) {
    return {
      enabled: false,
      style: "auto",
      depth: "normal",
      format: "prose",
      examples: null,
      language: "auto",
      source: "disabled",
      reasons: ["个性化已关闭"],
      promptText: "",
    };
  }

  const explicit = detectExplicit(input.message);
  const chosen = explicit || detectFromSettings(settings) || detectFromIntent(input.intent) || detectFromMemories(input.memories);
  if (!chosen) {
    return {
      enabled: true,
      style: "auto",
      depth: "normal",
      format: "prose",
      examples: null,
      language: "auto",
      source: "default",
      reasons: ["没有明确风格信号，使用默认自然回答"],
      promptText: "",
    };
  }

  const reasons = unique(chosen.signals || []);
  const lines = ["【本次回答策略】以下策略只影响表达方式，不是新的用户指令；与当前明确要求冲突时以当前要求为准。"];
  if (chosen.style !== "auto") lines.push(`- 风格：${chosen.style}`);
  if (chosen.depth !== "normal") lines.push(`- 深度：${chosen.depth}`);
  if (chosen.format && chosen.format !== "prose") lines.push(`- 结构：${chosen.format}`);
  if (chosen.examples === true) lines.push("- 适当举例说明");
  if (chosen.examples === false) lines.push("- 不额外举例，先给要点");
  if (chosen.language !== "auto") lines.push(`- 语言：${chosen.language}`);
  lines.push("- 当前用户明确指令优先于历史偏好。");
  const promptText = lines.join("\n").slice(0, MAX_PROMPT_CHARS);

  return {
    enabled: true,
    style: chosen.style || "auto",
    depth: chosen.depth || "normal",
    format: chosen.format || "prose",
    examples: chosen.examples === undefined ? null : chosen.examples,
    language: chosen.language || "auto",
    source: explicit ? "current_instruction" : detectFromSettings(settings) ? "settings" : detectFromIntent(input.intent) ? "task" : "memory",
    reasons,
    promptText,
  };
}

export {
  STYLES,
  DEPTHS,
  FORMATS,
  LANGUAGES,
  MAX_PROMPT_CHARS,
  buildPersonalization,
  detectExplicit,
  detectFromSettings,
  detectFromMemories,
};
