/**
 * 刘看山桌宠 - 本地预设对话（阶段 3）
 *
 * 只使用关键词和简单规则，不调用任何模型或网络接口。
 * 对外入口：window.LiuKanshanReplies.getReply(text, context)
 */
(() => {
  "use strict";

  const MOOD_LABELS = {
    happy: "开心",
    calm: "平静",
    tired: "有点累",
    worried: "有点烦恼",
  };

  const FALLBACK_REPLIES = [
    "我是本地预设对话的桌宠，不是真正的大模型。你可以问我今日任务、番茄钟、知识纸条或情绪签到。",
    "我先记下啦。想聊聊今天的任务，还是先做一次情绪签到？",
    "这个我暂时还不会。可以试试问我“今日任务”或“番茄钟”。",
    "嗯嗯，我在听。要不要从今天最想完成的一件小事开始？",
  ];

  const HELP_REPLY =
    "我现在会：本地对话、今日任务、番茄钟、知识纸条、情绪签到。所有数据只保存在本机浏览器里，不会上传。";

  const RULES = [
    {
      pattern: /你好|您好|嗨|哈喽|hello|hi/i,
      reply: "你好呀！今天准备探索什么新知识？",
    },
    {
      pattern: /你是谁|你叫什么|介绍.*自己|刘看山/,
      reply: "我是刘看山，一只住在知乎的北极狐。很高兴在这里陪你。",
    },
    {
      pattern: /谢谢|感谢|辛苦了/,
      reply: "不客气，能帮上忙就好。",
    },
    {
      pattern: /再见|拜拜|晚安/,
      reply: "下次见，我会一直在这里。",
    },
    {
      pattern: /帮助|功能|怎么用|能做什么|会什么/,
      reply: HELP_REPLY,
      feature: true,
    },
    {
      pattern: /任务|待办|todo|清单/i,
      reply: (context) => replyAboutTasks(context),
      feature: true,
    },
    {
      pattern: /番茄|专注|计时|倒计时/,
      reply: (context) => replyAboutPomodoro(context),
      feature: true,
    },
    {
      pattern: /纸条|便签|小卡片/,
      reply:
        "点开「知识纸条」，会看到一张本地预设的小纸条。可以换一条，也可以关掉。",
      feature: true,
    },
    {
      pattern: /心情|情绪|签到/,
      reply: (context) => replyAboutMood(context),
      feature: true,
    },
    {
      pattern: /学习|读书|看书|复习|效率|建议|怎么学|记不住/,
      reply:
        "试试把学习拆成 25 分钟一段：先定一个小目标，结束后用自己的话复述一遍。",
    },
    {
      pattern: /加油|鼓励|坚持|好难|不会|焦虑|压力/,
      reply:
        "慢慢来，比较快。今天只要完成一件小事，就已经在往前走了。",
    },
    {
      pattern: /无聊|好累|累了|疲惫|困|休息|睡觉/,
      reply: "累了就先停一下。喝口水、伸个懒腰，再回来也不迟。",
    },
  ];

  function replyAboutTasks(context) {
    const total = Number(context && context.totalTasks) || 0;
    const done = Number(context && context.doneTasks) || 0;
    const pending = Number(context && context.pendingTasks) || 0;

    if (total === 0) {
      return "今天还没有任务。点开「今日任务」标签，把最想完成的一件小事写下来吧。";
    }
    if (pending === 0) {
      return "今天的 " + total + " 项任务都完成了，真棒！要不要休息一下？";
    }
    return (
      "今天还有 " +
      pending +
      " 项任务没完成（已完成 " +
      done +
      "/" +
      total +
      "）。点开「今日任务」可以继续勾选。"
    );
  }

  function replyAboutPomodoro(context) {
    const minutes = Number(context && context.focusMinutes) || 25;
    if (context && context.pomodoroRunning) {
      return "番茄钟正在运行。保持专注，结束我会提醒你休息。";
    }
    return (
      "番茄钟默认专注 " +
      minutes +
      " 分钟，休息 5 分钟。点开「番茄钟」就能开始。"
    );
  }

  function replyAboutMood(context) {
    const mood = context && context.mood;
    if (mood && MOOD_LABELS[mood]) {
      return (
        "今天已经签到「" +
        MOOD_LABELS[mood] +
        "」啦。想换一个心情也可以重新选择。"
      );
    }
    return "点开「情绪签到」，选一个今天最接近的心情吧。只是记录，不做心理判断。";
  }

  function hashText(text) {
    let sum = 0;
    for (let index = 0; index < text.length; index += 1) {
      sum += text.charCodeAt(index);
    }
    return sum;
  }

  function getReply(text, context) {
    const input = typeof text === "string" ? text.trim() : "";
    if (!input) {
      return "我在听。";
    }

    for (const rule of RULES) {
      if (!rule.pattern.test(input)) {
        continue;
      }
      return typeof rule.reply === "function"
        ? rule.reply(context || {})
        : rule.reply;
    }

    return FALLBACK_REPLIES[hashText(input) % FALLBACK_REPLIES.length];
  }

  /**
   * 只匹配「本地功能查询」类规则（任务、番茄钟、纸条、情绪、功能帮助）。
   *
   * 这些回答依赖本机浏览器数据，不发给模型；未命中时返回 null，
   * 由 content.js 交给 Agent Core 处理。这样既保留原功能，
   * 又不会把任务/情绪等本地数据塞进模型上下文。
   */
  function getFeatureReply(text, context) {
    const input = typeof text === "string" ? text.trim() : "";
    if (!input) return null;

    for (const rule of RULES) {
      if (!rule.feature || !rule.pattern.test(input)) {
        continue;
      }
      return typeof rule.reply === "function"
        ? rule.reply(context || {})
        : rule.reply;
    }

    return null;
  }

  window.LiuKanshanReplies = {
    getReply,
    getFeatureReply,
  };
})();
