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
