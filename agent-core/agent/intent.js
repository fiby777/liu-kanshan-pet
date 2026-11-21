/**
 * 阶段三十八：轻量语义归一化与歧义检测。
 *
 * 不替代模型，也不把系统变成关键词匹配器：
 * - 归一化常见同义表达，减少“换一种说法就换一个工具”；
 * - 只把真正缺少对象/范围的请求标为 ambiguous，交给运行时澄清；
 * - 复杂目标允许一次包含多个动作，由 Planner/Executor 处理。
 */

const REWRITES = [
  [/(?:我)?(?:接下来|最近)?(?:想|要|打算)?系统(?:地)?学习([^，。；;\n]{1,30})/g, "制定学习计划：$1"],
  [/(?:把|将)([^，。；;\n]{1,30})(?:学透|学好|学明白)/g, "制定学习计划：$1"],
  [/(?:帮我|给我)?(?:设计|规划|安排)(?:一个|一份|一套)?(?:循序渐进的?)?学习路线/g, "制定学习计划"],
  [/(?:规划|安排)(?:一下)?未来\s*([一二三四五六七八九十两\d]{1,3})\s*周(?:的)?(?:学习|复习)(?:任务|安排)?/g, (_, weeks) => `制定${({一:"1",二:"2",两:"2",三:"3",四:"4",五:"5",六:"6",七:"7",八:"8",九:"9",十:"10"})[weeks] || weeks}周学习计划`],
  [/(?:帮我|给我)?(?:安排|规划)一下(?:我的)?(?:学习|复习)(?:任务|安排)?/g, "制定学习计划"],
  [/(?:学习|复习)(?:安排|规划)/g, "学习计划"],
  [/(?:查|看|搜)(?:一下)?(?:公开)?(?:网页|互联网|网络|新闻)/g, "搜索公开网页"],
];

export function normalizeIntentText(goal) {
  let text = String(goal || "").trim();
  for (const [pattern, replacement] of REWRITES) text = text.replace(pattern, replacement);
  return text.replace(/\s+/g, " ").trim();
}

export function detectAmbiguity(goal) {
  const text = normalizeIntentText(goal);
  if (/^(?:帮我|给我)?(?:安排|规划|计划)(?:一下|下)?[。！!]?$/.test(text)) {
    return { missing: ["学习目标或要安排的内容", "时间范围"], question: "你想安排什么？请告诉我学习目标和大致时间范围，例如“两周高等数学”。" };
  }
  if (/^(?:开始|继续|停止|暂停)(?:一下)?[。！!]?$/.test(text)) {
    return { missing: ["操作对象"], question: "你想开始、暂停还是停止哪个任务或计时？" };
  }
  return null;
}

export function detectMultiGoal(goal) {
  const text = normalizeIntentText(goal);
  return /(?:同时|并且|另外|以及|顺便|再帮我|还要)/.test(text);
}
