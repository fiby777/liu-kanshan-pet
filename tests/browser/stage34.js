const assert = require("node:assert/strict");
const path = require("node:path");
const { launch, close } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

(async () => {
  const mock = await startMockAgentCore({ mode: "glm" });
  const api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    await api.goto("https://www.zhihu.com/question/1001");
    await api.waitForPet();
    await api.click(".lks-pet");
    await api.waitFor('document.getElementById("lks-tab-chat")', 10000);
    await api.click("#lks-tab-chat");
    await api.waitFor('document.getElementById("lks-research-open")', 5000);
    await api.click("#lks-research-open");
    await api.waitFor('document.getElementById("lks-research") && !document.getElementById("lks-research").hidden', 5000);
    await api.setInput("#lks-research .lks-research-goal", "研究 AI Agent 的技术路线和主要争议");
    await api.click("#lks-research .lks-research-create");
    await api.waitFor('document.querySelector("#lks-research .lks-research-card")', 5000);
    assert.match(await api.evalPage('document.querySelector("#lks-research .lks-research-card")?.innerText || ""'), /已创建/);
    assert.match(await api.evalPage('document.querySelector("#lks-research .lks-research-card")?.innerText || ""'), /1 个子问题/);

    await api.click("#lks-research .lks-research-action");
    await api.waitFor('document.querySelector("#lks-research .lks-research-card")?.textContent.includes("已拆解")', 5000);
    await api.click("#lks-research .lks-research-action");
    await api.waitFor('document.querySelector("#lks-research .lks-research-card")?.textContent.includes("待确认计划")', 5000);
    assert.match(await api.evalPage('document.querySelector("#lks-research .lks-research-steps")?.innerText || ""'), /检索技术路线/);

    await api.click("#lks-research .lks-research-action.is-primary");
    await api.waitFor('document.querySelector("#lks-research .lks-research-card")?.textContent.includes("已完成")', 5000);
    const text = await api.evalPage('document.getElementById("lks-research")?.innerText || ""');
    assert.match(text, /测试研究报告摘要/);
    assert.match(text, /综合质量：/);
    assert.match(text, /72\/100/);
    assert.match(text, /内容完整度：/);
    assert.match(text, /证据可信度：/);
    assert.match(text, /测试来源/);
    assert.match(text, /仅摘要/);
    assert.match(text, /测试结论/);
    console.log("PASS 研究任务：创建、拆解、计划、执行与报告展示");
    await api.clickByText("#lks-research", "存入知识库");
    await api.waitFor('document.querySelector("#lks-research .lks-research-status")?.innerText.includes("存入知识库")', 4000);
    console.log("PASS 研究成果沉淀：写入知识库");

    await api.evalPage(`(() => { const sections = document.querySelectorAll("#lks-research .lks-research-section"); sections[sections.length - 1]?.scrollIntoView({ block: "start" }); })()`);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await api.screenshot(path.join(__dirname, "shots", "34-research.png"));

    // 错误态不能伪装成空结果
    mock.setResearchMode("error");
    await api.click("#lks-research .lks-research-close");
    await api.click("#lks-research-open");
    await api.waitFor('document.getElementById("lks-research") && !document.getElementById("lks-research").hidden', 5000);
    await api.setInput("#lks-research .lks-research-goal", "研究另一个主题");
    await api.click("#lks-research .lks-research-create");
    await api.waitFor('document.querySelector("#lks-research .lks-research-status")?.textContent.length > 0', 5000);
    assert.match(await api.evalPage('document.querySelector("#lks-research .lks-research-status")?.innerText || ""'), /不可用|失败|研究/);
    console.log("PASS 研究错误态明确提示");
  } finally {
    await close(api);
    await mock.close();
  }
})().catch((error) => {
  console.error("FAIL", error);
  process.exitCode = 1;
});
