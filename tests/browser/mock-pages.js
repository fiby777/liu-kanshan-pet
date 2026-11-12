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

const routes = {
  "/question/1001": questionPage(),
  "/question/1001/answer/1001": questionPage(),
  "/question/1002": questionPage({ answers: false }),
  "/question/1003": emptyPage(),
  "/p/2001": articlePage(),
  "/p/3001": longPage(),
  "/": homePage(),
  "/search": homePage(),
};

module.exports = { routes, questionPage, articlePage, longPage, emptyPage, homePage };
