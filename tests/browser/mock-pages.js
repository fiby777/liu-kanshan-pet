/* 阶段五 mock 知乎页面。仅用于扩展注入与读取逻辑的可重复测试。 */
"use strict";

const QUESTION_PARAGRAPHS = [
  "高效学习的第一步是明确目标。把模糊的愿望改写成可以检查的结果，学习才有方向。",
  "第二步是主动回忆。合上书本，用自己的话复述刚读过的内容，比反复阅读更能发现漏洞。",
  "第三步是间隔练习。把同一个知识点分散到几天里复习，比一次性集中背诵更牢固。",
  "第四步是及时反馈。做完练习后尽快核对答案，把错误原因写下来，避免重复犯错。",
  "最后，保持固定的学习节奏。每天进步一点点，长期积累会带来明显变化。",
];

function questionPage(options = {}) {
  const answers = options.answers === false
    ? '<div class="EmptyState">暂时还没有回答</div>'
    : `<div class="AnswerItem" name="answer-1001" data-answer-id="1001">
  <div class="RichText">
    ${QUESTION_PARAGRAPHS.map((text) => `<p>${text}</p>`).join("\n    ")}
  </div>
</div>`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>如何高效学习？ - 知乎</title></head><body>
<header class="AppHeader"><nav>首页 会员 发现</nav></header>
<div class="QuestionHeader"><h1 class="QuestionHeader-title">如何高效学习？</h1></div>
<div class="QuestionRichText"><p>这是问题描述，用来验证问题页正文读取。它包含足够多的文字，以便达到最小正文长度要求，并确认问题描述可以作为回答缺失时的兜底来源。</p></div>
${answers}
<div class="Comments-container"><p>评论区内容不应进入摘要，这里放一段足够长的评论干扰文本。</p></div>
<footer>知乎页脚</footer>
</body></html>`;
}

function articlePage() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>把学习变成习惯 - 知乎</title></head><body>
<header class="AppHeader"><nav>首页 会员 发现</nav></header>
<article>
  <h1 class="Post-Title">把学习变成习惯</h1>
  <div class="Post-RichText">
    <p>习惯的养成不靠意志力，而靠降低开始的阻力。先把书打开，只读五分钟。</p>
    <p>固定时间和固定地点会让大脑更快进入状态。每天同一时间坐在同一张桌子前。</p>
    <p>记录每次学习的开始与结束，能帮助你发现真正适合自己的节奏。</p>
    <p>遇到中断不要自责。第二天重新开始，比追求完美连续更重要。</p>
  </div>
</article>
<div class="Recommendation"><p>推荐阅读：这是一段不应进入摘要的推荐内容。</p></div>
</body></html>`;
}

function longPage() {
  const repeated =
    "重复段落用于验证去重与长文截断。学习需要目标、反馈和足够的练习时间。这一段额外说明用于模拟真实长文的展开论述，包含背景、方法、例子和注意事项，确保正文超过八千字符，并检查摘要是否只取开头。";
  const paragraphs = [];
  for (let index = 0; index < 60; index += 1) {
    paragraphs.push(
      `<p>第 ${index + 1} 段。${repeated}这是第 ${index + 1} 段的补充说明，用来增加正文长度并检查摘要是否会只取开头。</p>`
    );
  }
  paragraphs.push(
    '<p>结论：真正有效的学习来自持续反馈，而不是一次性投入大量时间。</p>'
  );
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>长文学习实验 - 知乎</title></head><body>
<article><h1>长文学习实验</h1><div class="Post-RichText">
${paragraphs.join("\n")}
</div></article>
</body></html>`;
}


function chapterArticlePage() {
  const chapters = [
    {
      title: "一、先诊断自己的学习系统",
      lead: "在谈方法之前，先要看清自己当前的学习系统是怎样运转的。",
      points: [
        "记录一周内每一次开始学习的触发条件、持续时间和中断原因，比凭印象判断更可靠。",
        "把学习任务分成理解、练习、复盘三类，分别统计投入时间，才能发现真正的短板。",
        "如果大部分时间都花在重复阅读上，说明输入很多但输出不足，系统缺少检验环节。",
        "诊断阶段不要急着增加新工具，先确认现有工具是否真的被持续使用。",
        "把观察结果写成简短清单，每周回看一次，避免再次凭感觉安排学习。",
      ],
    },
    {
      title: "二、把目标拆成可以验证的动作",
      lead: "模糊的目标无法指导每天的行动，也无法判断是否真的完成。",
      points: [
        "把“学好一门课”改写成“能独立完成十道综合题，并解释每一步的理由”。",
        "为每个动作设定完成标准，例如合上资料后能复述三个核心概念及其关系。",
        "把一周目标拆到每天，但保留一个缓冲时段，用来处理延误和额外练习。",
        "完成标准要能被外部结果检验，而不是只依赖“我感觉已经懂了”。",
        "每周只保留少量关键动作，避免计划表看起来完整却无法执行。",
      ],
    },
    {
      title: "三、用主动回忆替代被动重读",
      lead: "重读会带来熟悉感，但熟悉感不等于能够在需要时提取出来。",
      points: [
        "读完一节后合上资料，用空白纸写下记得的概念、例子和仍然不清楚的地方。",
        "把回忆结果与原文对照，只补写遗漏部分，不要重新从头抄一遍。",
        "把容易混淆的概念放在一起比较，说明它们的区别和适用条件。",
        "间隔一段时间再次回忆，让提取本身成为练习，而不是一次性背完。",
        "记录每次回忆的正确率，用它判断下一步是继续推进还是回头补基础。",
      ],
    },
    {
      title: "四、建立反馈与复盘节奏",
      lead: "没有反馈的练习容易重复错误，复盘则是把经验变成下一轮行动的依据。",
      points: [
        "练习后尽快核对结果，把错误分成概念不清、步骤遗漏和粗心三类。",
        "针对不同错误类型安排不同补救动作，而不是统一要求“再认真一点”。",
        "每周固定一次复盘，回答三个问题：什么有效、什么无效、下周改什么。",
        "复盘记录要短，只保留可执行的调整，避免写成情绪日记。",
        "如果某个方法连续两周没有带来改善，就停止使用，不要因为投入过久而继续坚持。",
      ],
    },
    {
      title: "五、让环境和支持系统发挥作用",
      lead: "长期坚持很少只靠意志力，环境和他人反馈会持续影响行为。",
      points: [
        "把学习资料放在容易拿到的位置，把干扰设备放到需要额外动作才能接触的地方。",
        "固定开始时间和地点，让大脑用环境线索进入状态，减少每次重新决策的成本。",
        "找一个可以定期交流的人，用具体问题讨论进展，而不是只互相打卡。",
        "在状态差的时候准备一个最小行动版本，例如只读一页或只做一道题。",
        "把中断视为需要调整的信号，而不是对自己的人格评价。",
      ],
    },
    {
      title: "六、把复盘结果变成下一轮实验",
      lead: "复盘如果只停留在总结，就不会改变下一周的行为；它需要变成一个小实验。",
      points: [
        "每次只改变一个变量，例如开始时间、任务粒度或反馈方式，其他条件尽量保持不变。",
        "为实验设定两周观察期，记录完成次数、卡住的位置和主观难度，不要只看最终成绩。",
        "如果实验有效，就把它写成固定流程；如果无效，保留记录并恢复原做法。",
        "不要同时引入多个新工具，否则无法判断究竟是哪一个改变带来了差异。",
        "把实验结果告诉一个可信的人，用解释过程检验自己是否真的理解。",
      ],
    },
  ];
  const blocks = chapters
    .map((chapter, chapterIndex) => {
      const paragraphs = chapter.points
        .map(
          (point, pointIndex) =>
            `<p>第 ${chapterIndex + 1} 章第 ${pointIndex + 1} 节。${point}这一段还补充了一个具体场景：当任务比预期更难时，先完成最小步骤，再决定是否继续，避免在开始前就被整体难度吓退。记录下这次调整的结果，下一周再判断它是否值得保留。如果当天状态不好，就把动作缩小到五分钟，并在记录里注明触发困难的原因，避免把一次中断解释成整个计划失败。</p>`
        )
        .join("\n      ");
      const extra =
        chapterIndex === 0
          ? `<h3>诊断清单</h3>
      <ul><li>本周开始学习多少次？</li><li>每次持续多久？</li><li>最常见的打断是什么？</li></ul>`
          : chapterIndex === 1
            ? `<blockquote>目标不是愿望，而是可以被检验的完成标准。</blockquote>`
            : chapterIndex === 2
              ? `<pre><code>回忆 → 对照 → 补漏 → 间隔再试</code></pre>`
              : chapterIndex === 3
                ? `<figure><img alt="复盘循环示意图" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><figcaption>图 ${chapterIndex + 1}：练习、反馈、调整的循环</figcaption></figure>`
                : `<p>最后一个可见公式：<span class="katex">R = f(C, T)</span>，其中只保留页面能读到的文本。</p>`;
      return `<h2>${chapter.title}</h2>
      <p>${chapter.lead}这一章会从一个可观察的现象出发，再给出可以当天执行的动作，最后说明怎样判断它是否有效。</p>
      ${paragraphs}
      ${extra}`;
    })
    .join("\n      ");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>用一年重建学习系统 - 知乎</title></head><body>
<header class="AppHeader"><nav>首页 会员 发现 搜索</nav></header>
<article>
  <h1 class="Post-Title">用一年重建学习系统</h1>
  <div class="Post-Author"><a class="AuthorInfo-name" href="/people/long">长文作者</a></div>
  <div class="Post-Time">编辑于 2025-01-02 09:30</div>
  <div class="Post-RichText">
      <p>这篇长文把一年的学习改进拆成五个阶段：诊断、设定目标、主动练习、反馈复盘和环境调整。每个阶段都给出可执行动作，并说明怎样判断动作是否有效。</p>
      ${blocks}
      <h2>结语</h2>
      <p>真正能持续一年的学习系统，不依赖某一次爆发，而依赖可以重复的最小行动、及时反馈和定期调整。先选一个动作，连续做两周，再根据记录决定下一步。</p>
      <p>如果只能记住一句话，那就是：把每一次学习都变成一个可以观察结果的小实验。实验结果不理想并不说明方法一定错误，它只说明当前条件还不适合；调整条件再试一次，比反复责备自己更有用。长期来看，稳定的记录和少量持续的动作，会比短期的高强度冲刺留下更多可复用的经验。</p>
  </div>
</article>
<aside class="Recommendations"><p>推荐阅读：这段推荐内容不应该进入长文正文。</p></aside>
<div class="Comments-container"><p>评论区内容不应该进入长文正文，这段文字足够长，用来验证长文适配器的过滤规则。</p></div>
<footer>知乎页脚 关于我们</footer>
</body></html>`;
}

function emptyPage() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>暂无内容 - 知乎</title></head><body>
<header class="AppHeader"><nav>首页 会员 发现</nav></header>
<div class="QuestionHeader"><h1 class="QuestionHeader-title">暂无内容</h1></div>
<div class="EmptyState">这个问题暂时还没有回答。</div>
</body></html>`;
}

function homePage() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>首页 - 知乎</title></head><body>
<header class="AppHeader"><nav>首页 会员 发现</nav></header>
<main class="Topstory">
  <div class="ContentItem"><h2>推荐问题一</h2><p>这是一段推荐流摘要，不属于文章正文。</p></div>
  <div class="ContentItem"><h2>推荐问题二</h2><p>这是另一段推荐流摘要，也不应该被当成正文。</p></div>
</main>
</body></html>`;
}

function structuredArticlePage() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>把阅读变成研究 - 知乎</title></head><body>
<header class="AppHeader"><nav>首页 会员 发现 搜索</nav></header>
<article>
  <h1 class="Post-Title">把阅读变成研究</h1>
  <div class="Post-Author"><a class="AuthorInfo-name" href="/people/lin">林小满</a></div>
  <div class="Post-Time">编辑于 2024-03-01 10:20</div>
  <div class="Post-RichText">
    <p>很多人读了很多书，却说不清自己真正理解了什么。把阅读当作研究，第一步是带着问题进入文本。</p>
    <h2>一、先提出问题</h2>
    <p>在开始阅读之前，先写下三个想从文章里得到答案的问题。问题会改变你注意到的信息。</p>
    <h3>问题的三个层次</h3>
    <ul>
      <li>事实层：作者说了什么？</li>
      <li>方法层：作者是怎么得出结论的？
        <ul><li>先看作者的问题</li></ul>
      </li>
      <li>评价层：这个结论在什么条件下成立？</li>
    </ul>
    <h2>二、记录证据</h2>
    <p>读到关键处时，不要只划线。用自己的话记录作者的主张、证据和可能的反例。</p>
    <blockquote>阅读不是把文字搬进脑子，而是不断和作者对话。</blockquote>
    <h3>一个简单的记录模板</h3>
    <pre><code>主张：
证据：
反例：
我的判断：</code></pre>
    <figure>
      <img alt="学习闭环示意图" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
      <figcaption>图 1：提出问题、记录证据、形成判断的闭环</figcaption>
    </figure>
    <h2>三、形成判断</h2>
    <p>最后，把零散的笔记整理成一段自己的判断，并说明你仍然不确定的地方。</p>
    <p>文章里也有一个公式：<span class="katex">E = mc²</span>，这里只保留页面可见的公式文本。</p>
    <ol>
      <li>复述核心主张</li>
      <li>检查证据是否充分</li>
      <li>写下仍然存疑之处</li>
    </ol>
  </div>
</article>
<aside class="Recommendations"><p>推荐阅读：这段推荐内容不应该进入正文。</p></aside>
<div class="Comments-container"><p>评论区内容不应该进入正文，这段文字足够长，用来验证过滤规则。</p></div>
<footer>知乎页脚 关于我们</footer>
</body></html>`;
}

function pinPage() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>今天的一个小发现 - 知乎</title></head><body>
<header class="AppHeader"><nav>首页 会员 发现</nav></header>
<div class="PinItem">
  <h1 class="Pin-title">今天的一个小发现</h1>
  <div class="AuthorInfo-name">周舟</div>
  <div class="ContentItem-time">昨天 21:05</div>
  <div class="Pin-content">
    <div class="RichText">
      <p>散步时发现，路边的梧桐树是先开花再长叶的。以前一直以为所有树都是先长叶。</p>
      <p>回来查了资料，才知道这叫先花后叶，和植物的越冬策略有关。生活里的小疑问，往往能牵出一段有意思的知识。</p>
    </div>
  </div>
  <div class="Pin-topics"><a href="/topic/123">植物</a><a href="/topic/456">生活观察</a></div>
</div>
<aside class="Recommendations"><a href="/topic/999">推荐话题</a></aside>
<div class="Comments-container"><p>这是一条展开的评论，但默认不应该自动进入想法正文，只有用户主动选择评论区域时才应被处理。</p></div>
</body></html>`;
}

function videoPage(options = {}) {
  const transcript = options.transcript
    ? `<div class="VideoTranscript">文字稿：今天我们来聊一聊如何用十分钟整理一天的笔记。先写下三件完成的事，再写下一件明天最重要的事，最后留一句给自己的提醒。</div>`
    : "";
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>十分钟整理笔记 - 知乎</title></head><body>
<header class="AppHeader"><nav>首页 会员 发现</nav></header>
<div class="ZVideo">
  <h1 class="ZVideo-title">十分钟整理笔记</h1>
  <div class="AuthorInfo-name">视频作者小林</div>
  <div class="ZVideo-description">这个视频介绍一个简单的每日笔记整理方法，适合在睡前用十分钟完成。</div>
  ${transcript}
</div>
<div class="Comments-container"><p>视频评论区内容不应进入总结。</p></div>
</body></html>`;
}

function multiAnswerPage() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>怎样坚持晨跑？ - 知乎</title></head><body>
<div class="QuestionHeader"><h1 class="QuestionHeader-title">怎样坚持晨跑？</h1></div>
<div class="QuestionRichText"><p>这是问题描述，说明想了解长期坚持晨跑的方法，并希望得到可以执行的建议。</p></div>
<div class="AnswerItem" name="answer-2001" data-answer-id="2001">
  <div class="AuthorInfo-name">回答者甲</div>
  <div class="RichText"><p>第一，<a href="#note">把跑鞋放在床边</a>，降低开始阻力。第二，从十分钟开始，不要一上来就追求距离。</p></div>
</div>
<div class="AnswerItem" name="answer-2002" data-answer-id="2002">
  <div class="AuthorInfo-name">回答者乙</div>
  <div class="RichText"><p>找一个固定的跑友，互相提醒。把晨跑和早餐绑定，形成稳定的生活节奏。</p></div>
</div>
</body></html>`;
}

function genericArticlePage() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>如何建立可持续的阅读系统</title>
<meta name="author" content="长文作者">
<meta property="article:published_time" content="2025-02-03T08:30:00+08:00">
</head><body>
<nav>首页 会员 发现</nav>
<article>
  <h1>如何建立可持续的阅读系统</h1>
  <p>阅读系统不是收藏更多文章，而是让信息在需要时重新出现。</p>
  <p>本文从输入、整理、回顾三个环节说明一套可执行的阅读方法。</p>
  <h2>一、控制输入</h2>
  <p>先明确阅读目的，再决定是否保存。每天只保留少量真正重要的材料。</p>
  <ul><li>带着问题阅读</li><li>限制同时进行的主题</li></ul>
  <h2>二、整理结构</h2>
  <p>读完后用自己的话写出主题、关键论据和仍未解决的问题。</p>
  <blockquote>整理的目标不是归档，而是下一次能够直接使用。</blockquote>
  <table><thead><tr><th>环节</th><th>动作</th></tr></thead><tbody>
    <tr><td>输入</td><td>筛选</td></tr><tr><td>整理</td><td>复述</td></tr>
  </tbody></table>
  <h2>三、定期回顾</h2>
  <p>每周回顾一次本周留下的材料，删除已经失去价值的条目。</p>
  <p>坚持四周后，再根据实际使用情况调整流程。</p>
</article>
<aside>相关推荐 广告</aside>
<section class="comments"><p>评论区内容不应进入正文。</p></section>
<footer>版权所有</footer>
</body></html>`;
}

function modernAnswerPage() {
  const paragraphs = [
    "大约在2002年，我开始自学C语言。那时没有系统的课程，只能抱着书逐行敲示例。",
    "真正让我进步的不是看懂语法，而是把每个例子改一遍，再观察程序行为发生了什么变化。",
    "后来我给自己定了一个规则：每天只解决一个具体的小问题，并写下一句话总结。",
    "这个习惯保持了半年，回头再看，最早那些零散的知识点已经连成了一条线。",
  ];
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>自学编程的经历 - 知乎</title></head><body>
<header class="AppHeader"><nav>首页 会员 发现</nav></header>
<div class="QuestionHeader"><h1 class="QuestionHeader-title">自学编程的经历</h1></div>
<div class="QuestionRichText"><p>你有哪些自学编程的经历？</p></div>
<div data-za-detail-view-path-module="AnswerItem" data-answer-id="2094742471548860161">
  <div class="AuthorInfo"><span class="AuthorInfo-name">回答者</span></div>
  <div class="NewAnswerBody">
    ${paragraphs.map((text) => `<p>${text}</p>`).join("\n    ")}
  </div>
</div>
<div class="Reward"><button>赞赏</button></div>
<div class="Comments-container"><p>评论区的干扰文字不应该被当成回答正文。</p></div>
<footer>知乎页脚</footer>
</body></html>`;
}

function modernArticlePage() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>一篇新版专栏文章 - 知乎</title></head><body>
<header class="AppHeader"><nav>首页 会员 发现</nav></header>
<main role="main">
  <article data-za-detail-view-path-module="ArticleItem">
    <h1>一篇新版专栏文章</h1>
    <div class="AuthorInfo"><span class="AuthorInfo-name">新版作者</span></div>
    <div class="NewArticleBody">
      <p>新版文章把正文放在新的容器里，但文字仍然直接展示在页面上。</p>
      <p>读取器不应该依赖已经失效的旧类名，也不应该把推荐区或评论区混入正文。</p>
      <h2>第一节</h2>
      <p>这是第一节的正文，用来验证标题层级和段落提取仍然有效。</p>
      <h2>第二节</h2>
      <p>这是第二节的正文，包含一个列表和一段引用，结构关系应当保留。</p>
      <ul><li>第一项</li><li>第二项</li></ul>
      <blockquote>这是一段引用内容。</blockquote>
    </div>
  </article>
</main>
<div class="Reward"><button>赞赏</button></div>
<aside>相关推荐</aside>
<section class="comments"><p>评论区内容不应进入正文。</p></section>
<footer>知乎页脚</footer>
</body></html>`;
}

function restrictedPage() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>受限文章 - 知乎</title></head><body>
<article><h1 class="Post-Title">受限文章</h1><div class="Post-RichText"><p>这段正文在登录后才能完整查看，目前只是部分预览内容。</p></div></article>
<div class="SignFlow"><p>登录后继续阅读</p></div>
</body></html>`;
}

const routes = {
  "/question/1001": questionPage(),
  "/question/1001/answer/1001": questionPage(),
  "/question/1002": questionPage({ answers: false }),
  "/question/1003": emptyPage(),
  "/question/1004": multiAnswerPage(),
  "/p/2001": articlePage(),
  "/p/3001": longPage(),
  "/p/9001": chapterArticlePage(),
  "zhuanlan.zhihu.com/p/9001": chapterArticlePage(),
  "/p/5001": structuredArticlePage(),
  "/p/8001": restrictedPage(),
  "zhuanlan.zhihu.com/p/5001": structuredArticlePage(),
  "zhuanlan.zhihu.com/p/8001": restrictedPage(),
  "/pin/6001": pinPage(),
  "/zvideo/7001": videoPage(),
  "/zvideo/7002": videoPage({ transcript: true }),
  "/": homePage(),
  "/search": homePage(),
  "/web/article": genericArticlePage(),
  "example.com/web/article": genericArticlePage(),
  "www.zhihu.com/web/article": genericArticlePage(),
  "www.zhihu.com/question/2094390233919926767/answer/2094742471548860161": modernAnswerPage(),
  "/question/2094390233919926767/answer/2094742471548860161": modernAnswerPage(),
  "zhuanlan.zhihu.com/p/1989396900957406499": modernArticlePage(),
  "/p/1989396900957406499": modernArticlePage(),
};

module.exports = {
  routes,
  questionPage,
  articlePage,
  longPage,
  emptyPage,
  homePage,
  structuredArticlePage,
  chapterArticlePage,
  pinPage,
  videoPage,
  multiAnswerPage,
  genericArticlePage,
  restrictedPage,
};
