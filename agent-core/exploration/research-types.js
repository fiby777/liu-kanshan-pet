/**
 * 通用研究类型与维度选择。规则优先，未知时保守回退 topic。
 */
import { normalizeResearchType } from "./schema.js";

const RULES = [
  {
    type: "commodity",
    pattern: /乒乓球拍|球拍|底板|胶皮|成品拍|跑鞋|耳机|键盘|显示器|相机|手机|电脑|笔记本|器材|商品|购物/,
    dimensions: ["型号", "配置", "参考价格", "适用人群", "优点", "缺点", "性价比"],
    confidence: "high",
  },
  {
    type: "product",
    pattern: /比较.*(?:产品|型号|方案)|选购|推荐.*(?:产品|设备)|哪款|对比.*(?:产品|设备)/,
    dimensions: ["产品", "参数", "用户评价", "价格", "适用场景", "优点", "缺点"],
    confidence: "medium",
  },
  {
    type: "technology",
    pattern: /技术|架构|框架|模型|协议|工程|开发|Agent|AI|系统设计/,
    dimensions: ["架构", "能力", "复杂度", "成本", "适用场景", "局限"],
    confidence: "medium",
  },
  {
    type: "learning_material",
    pattern: /课程|教材|学习资料|网课|教程|书单|学习路线/,
    dimensions: ["难度", "覆盖范围", "练习", "评价", "适合阶段"],
    confidence: "medium",
  },
  {
    type: "knowledge_map",
    pattern: /知识体系|知识图谱|概念|学习顺序|知识框架|梳理.*领域/,
    dimensions: ["核心概念", "前置关系", "学习顺序", "常见误区"],
    confidence: "medium",
  },
];

const DEFAULT_DIMENSIONS = ["主要观点", "关键论据", "前提", "适用范围", "争议", "证据"];

export function classifyResearchType(goal = "") {
  const text = String(goal || "");
  for (const rule of RULES) {
    if (rule.pattern.test(text)) {
      return normalizeResearchType({
        type: rule.type,
        confidence: rule.confidence,
        dimensions: rule.dimensions,
        missingSlots: [],
      });
    }
  }
  return normalizeResearchType({
    type: "topic",
    confidence: text.length > 8 ? "medium" : "low",
    dimensions: DEFAULT_DIMENSIONS,
    missingSlots: [],
  });
}

export function dimensionsFor(type) {
  const rule = RULES.find((item) => item.type === type);
  return rule ? [...rule.dimensions] : [...DEFAULT_DIMENSIONS];
}

export function missingSlotsFor(goal = "", classification = {}) {
  const text = String(goal || "");
  const missing = [];
  if (["commodity", "product"].includes(classification.type)) {
    if (!/预算|价格|元|价位|便宜|贵|\d+\s*(?:元|块)/.test(text)) missing.push("预算或价格范围");
    if (!/打法|弧圈|快攻|削球|控制|初学者|入门|进阶|水平/.test(text)) missing.push("使用场景或水平");
  }
  if (classification.type === "technology" && !/范围|时间|场景|国内|国外/.test(text)) missing.push("研究范围或时间");
  return missing;
}

/**
 * P1-1：按研究类型给出期望来源类型（不是“必须有”，而是“缺了要报告”）。
 * required 用于覆盖度缺口；preferred 用于自适应提示。
 */
const SOURCE_PLANS = Object.freeze({
  technology: {
    preferred: ["documentation", "official", "community", "news"],
    required: ["documentation", "official"],
    notes: "技术主题需要官方文档/规范，社区讨论只能作体验补充。",
  },
  product: {
    preferred: ["documentation", "official", "community", "commercial"],
    required: ["official"],
    notes: "产品主题需要官方参数，用户评价属于体验层。",
  },
  commodity: {
    preferred: ["official", "commercial", "community"],
    required: ["commercial"],
    notes: "商品主题需要可核验的商品/参数页，经验帖不能替代规格。",
  },
  learning_material: {
    preferred: ["official", "documentation", "community"],
    required: [],
    notes: "学习资料以官方课程/文档与学习者反馈交叉。",
  },
  knowledge_map: {
    preferred: ["academic", "documentation", "community"],
    required: [],
    notes: "知识体系以学术/文档为主，社区用于补充争议。",
  },
  academic: {
    preferred: ["academic", "primary", "official"],
    required: ["academic"],
    notes: "学术主题需要论文或一手数据。",
  },
  topic: {
    preferred: ["official", "news", "community", "academic"],
    required: [],
    notes: "通用主题不强制来源类型，但需覆盖不同立场。",
  },
});

export function sourcePlanFor(type = "topic") {
  const plan = SOURCE_PLANS[type] || SOURCE_PLANS.topic;
  return {
    preferred: [...plan.preferred],
    required: [...plan.required],
    notes: plan.notes,
  };
}
