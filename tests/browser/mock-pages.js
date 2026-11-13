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
  "/p/5001": structuredArticlePage(),
  "/p/8001": restrictedPage(),
  "zhuanlan.zhihu.com/p/5001": structuredArticlePage(),
  "zhuanlan.zhihu.com/p/8001": restrictedPage(),
  "/pin/6001": pinPage(),
  "/zvideo/7001": videoPage(),
  "/zvideo/7002": videoPage({ transcript: true }),
  "/": homePage(),
  "/search": homePage(),
};

module.exports = {
  routes,
  questionPage,
  articlePage,
  longPage,
  emptyPage,
  homePage,
  structuredArticlePage,
  pinPage,
  videoPage,
  multiAnswerPage,
  restrictedPage,
};
