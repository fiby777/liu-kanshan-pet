/* 阶段三十五浏览器测试：知识空间入口、资产、检索、专题/标签与图谱。 */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage35.json");
const RESULTS = [];
function assert(condition, message) { if (!condition) throw new Error(message); }
async function test(name, fn) {
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try { await fn(); RESULTS.push({ name, status: "PASS", durationMs: Date.now() - started }); console.log("PASS (" + (Date.now() - started) + "ms)"); }
  catch (error) { RESULTS.push({ name, status: "FAIL", durationMs: Date.now() - started, detail: error.message }); console.log("FAIL: " + error.message); }
}

let api; let mockAgent;
(async () => {
  mockAgent = await startMockAgentCore();
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    await api.goto("https://www.zhihu.com/question/1001?case=" + Date.now(), 1600);
    await api.waitForPet();
    await api.storageClear();
    await api.reload(1200);
    await api.waitForPet();
    await api.click(".lks-pet");
    await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 3000);

    await test("知识分析入口可打开个人知识空间", async () => {
      await api.click("#lks-knowledge-open");
      await api.waitFor('document.getElementById("lks-knowledge")?.hidden === false', 2500);
      await api.click("#lks-knowledge-library");
      await api.waitFor('document.getElementById("lks-knowledge-space")?.hidden === false', 3000);
      try { await api.waitFor('document.getElementById("lks-knowledge-space")?.innerText.includes("资产")', 25000); } catch (error) { await api.screenshot(path.join(__dirname, "shots", "tmp35-first-fail.png")); console.log("DEBUG", await api.evalPage('document.getElementById("lks-knowledge-space")?.innerText || ""'), api.consoleErrors, api.exceptions); throw error; }
      const text = await api.evalPage('document.getElementById("lks-knowledge-space")?.innerText || ""');
      assert(text.includes("个人知识空间"), "缺少知识空间标题");
      assert(text.includes("资产"), "缺少统计");
    });

    await test("保存知识资产后立即出现在列表并可查看详情", async () => {
      await api.setInput("#lks-knowledge-space .lks-kb-create input:nth-of-type(1)", "Agent 架构笔记");
      await api.setInput("#lks-knowledge-space .lks-kb-create input:nth-of-type(2)", "分层与工具调用");
      await api.setInput("#lks-knowledge-space .lks-kb-create textarea", "Agent 分为理解、规划、执行与评估四层。");
      await api.click("#lks-knowledge-space .lks-kb-create .lks-kb-primary");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-asset")?.innerText.includes("Agent 架构笔记")', 5000);
      await api.click("#lks-knowledge-space .lks-kb-asset");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-detail")?.innerText.includes("Agent 架构笔记")', 4000);
      const detail = await api.evalPage('document.querySelector("#lks-knowledge-space .lks-kb-detail")?.innerText || ""');
      assert(detail.includes("Agent 分为理解"), "详情缺少正文");
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="home"]');
      await api.setInput("#lks-knowledge-space .lks-kb-create input:nth-of-type(1)", "知识图谱笔记");
      await api.setInput("#lks-knowledge-space .lks-kb-create input:nth-of-type(2)", "关系与专题");
      await api.setInput("#lks-knowledge-space .lks-kb-create textarea", "知识图谱把资产与关系组织成网络。");
      await api.click("#lks-knowledge-space .lks-kb-create .lks-kb-primary");
      await api.waitFor('document.querySelectorAll("#lks-knowledge-space .lks-kb-asset").length >= 2', 5000);
      await api.screenshot(path.join(__dirname, "shots", "35-knowledge-home.png"));
    });

    await test("知识检索与无结果状态", async () => {
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="assets"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-search input")', 4000);
      await api.setInput("#lks-knowledge-space .lks-kb-search input", "Agent");
      await api.click("#lks-knowledge-space .lks-kb-search .lks-kb-secondary");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-status")?.innerText.includes("找到")', 3000);
      await api.setInput("#lks-knowledge-space .lks-kb-search input", "不存在的知识词");
      await api.click("#lks-knowledge-space .lks-kb-search .lks-kb-secondary");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-content")?.innerText.includes("没有匹配")', 3000);
    });

    await test("专题、标签与图谱关系可用", async () => {
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="topics"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-topics")?.innerText.includes("新建专题")', 2000);
      await api.setInput("#lks-knowledge-space .lks-kb-topics .lks-kb-actions input", "AI Agent");
      await api.click("#lks-knowledge-space .lks-kb-topics .lks-kb-actions .lks-kb-primary");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-topics")?.innerText.includes("AI Agent")', 3000);
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="tags"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-tags")?.innerText.includes("新建标签")', 2000);
      await api.setInput("#lks-knowledge-space .lks-kb-tags .lks-kb-actions input", "架构");
      await api.click("#lks-knowledge-space .lks-kb-tags .lks-kb-actions .lks-kb-primary");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-tags")?.innerText.includes("架构")', 3000);
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="assets"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-asset")', 4000);
      await api.click("#lks-knowledge-space .lks-kb-asset");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-relate")', 3000);
      await api.click("#lks-knowledge-space .lks-kb-relate .lks-kb-secondary");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-status")?.innerText.includes("关联已建立")', 3000);
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="graph"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-map")', 3000);
      const nodes = await api.evalPage('document.querySelectorAll("#lks-knowledge-space .lks-kb-node").length');
      const edges = await api.evalPage('document.querySelectorAll("#lks-knowledge-space .lks-kb-edge").length');
      assert(nodes >= 2, "图谱节点不足");
      assert(edges >= 1, "图谱缺少关系连线");
      await api.screenshot(path.join(__dirname, "shots", "35-knowledge-space.png"));
    });

    await test("知识可编辑并加入专题与标签", async () => {
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="assets"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-asset")', 4000);
      await api.click("#lks-knowledge-space .lks-kb-asset");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-detail")', 10000);
      await api.clickByText("#lks-knowledge-space .lks-kb-detail", "编辑");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-edit")', 3000);
      await api.setInput("#lks-knowledge-space .lks-kb-edit input", "Agent 架构笔记（已编辑）");
      await api.clickByText("#lks-knowledge-space .lks-kb-edit", "保存修改");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-detail h3")?.innerText.includes("已编辑")', 4000);
      const selects = await api.evalPage('document.querySelectorAll("#lks-knowledge-space .lks-kb-detail select").length');
      assert(selects >= 4, "缺少专题/标签/关联选择器");
      await api.clickByText("#lks-knowledge-space .lks-kb-detail", "加入专题");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-status")?.innerText.includes("已加入专题")', 3000);
      await api.clickByText("#lks-knowledge-space .lks-kb-detail", "添加标签");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-status")?.innerText.includes("已添加标签")', 3000);
      await api.screenshot(path.join(__dirname, "shots", "35-knowledge-detail.png"));
    });

    await test("删除专题内知识后概览专题计数立即更新", async () => {
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="topics"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-topics")?.innerText.includes("1 条知识")', 3000);
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="assets"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-asset")', 4000);
      await api.click("#lks-knowledge-space .lks-kb-asset");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-detail")', 10000);
      await api.cdp.send("Page.enable");
      api.cdp.on("Page.javascriptDialogOpening", () => api.cdp.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {}));
      await api.clickByText("#lks-knowledge-space .lks-kb-detail", "删除");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-status")?.innerText.includes("知识已删除")', 3000);
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="topics"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-topics")?.innerText.includes("0 条知识")', 3000);
      await api.screenshot(path.join(__dirname, "shots", "35-topic-count-after-delete.png"));
    });

    await test("研究报告详情可展开证据链并区分验证状态", async () => {
      mockAgent.seedKb([{ id: "kb_report_chain", type: "research_report", title: "证据链研究报告", summary: "报告→观点→证据→来源", content: "研究报告正文" }]);
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="assets"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-assets")?.innerText.includes("证据链研究报告")', 5000);
      await api.evalPage(`(() => { const list = [...document.querySelectorAll("#lks-knowledge-space .lks-kb-asset")]; const target = list.find((node) => node.innerText.includes("证据链研究报告")); if (!target) throw new Error("找不到研究报告卡片"); target.click(); return true; })()`);
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-detail")?.innerText.includes("证据链研究报告")', 5000);
      await api.clickByText("#lks-knowledge-space .lks-kb-chain", "展开证据链");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-chain")?.innerText.includes("已验证")', 6000);
      const chain = await api.evalPage('document.querySelector("#lks-knowledge-space .lks-kb-chain")?.innerText || ""');
      assert(chain.includes("观点 1"), "证据链缺少观点统计：" + chain.slice(0, 120));
      assert(chain.includes("证据 1"), "证据链缺少证据统计");
      assert(chain.includes("来源 1"), "证据链缺少来源统计");
      assert(chain.includes("成本会持续下降"), "证据链缺少观点标题");
      assert(chain.includes("已验证"), "证据链未区分验证状态");
      assert(chain.includes("规则推断"), "证据链未展示推断方法");
      assert(chain.includes("来源样例"), "证据链缺少来源标题");
      assert(!chain.includes("模型成本在两年内下降了一个数量级。模型成本"), "证据链疑似复制正文");
      await api.evalPage('document.querySelector("#lks-knowledge-space .lks-kb-chain")?.scrollIntoView({ block: "center" })');
      await sleep(250);
      await api.screenshot(path.join(__dirname, "shots", "35-evidence-chain.png"));
    });

    await test("跨报告关系展示来源方法与时效标记", async () => {
      mockAgent.seedKb([
        {
          id: "kb_report_a", type: "research_report", title: "Agent 成本研究 A", summary: "A 报告", content: "A",
          metadata: { freshness: { status: "current", ageDays: 3, thresholdDays: 548, basis: ["测试数据"] } },
        },
        { id: "kb_report_b", type: "research_report", title: "Agent 成本研究 B", summary: "B 报告", content: "B" },
      ], [
        {
          id: "rel_cross_1", fromId: "kb_report_a", toId: "kb_report_b", type: "related_to",
          description: "两份报告引用了同一份证据", method: "rule", status: "verified",
          confidence: "high", confidenceScore: 0.9, evidenceIds: ["ev_aaaaaaaaaaaaaaaa"],
          explanation: "共同证据 1 条：ev_aaaaaaaaaaaaaaaa",
        },
      ]);
      await api.click('#lks-knowledge-space .lks-kb-tab[data-tab="assets"]');
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-assets")?.innerText.includes("Agent 成本研究 A")', 5000);
      await api.evalPage(`(() => { const list = [...document.querySelectorAll("#lks-knowledge-space .lks-kb-asset")]; const target = list.find((node) => node.innerText.includes("Agent 成本研究 A")); if (!target) throw new Error("找不到 A 报告卡片"); target.click(); return true; })()`);
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-detail")?.innerText.includes("Agent 成本研究 A")', 5000);
      const detail = await api.evalPage('document.querySelector("#lks-knowledge-space .lks-kb-detail")?.innerText || ""');
      assert(detail.includes("信息较新"), "详情未显示时效标记：" + detail.slice(0, 160));
      assert(detail.includes("仅跨报告（1）"), "关系筛选未统计跨报告关系");
      assert(detail.includes("规则推断"), "关系未展示推断方法");
      assert(detail.includes("证据 1 条"), "关系未展示证据数量");
      assert(detail.includes("依据：共同证据 1 条"), "关系未展示依据");
      await api.clickByText("#lks-knowledge-space .lks-kb-links", "计算跨报告关联");
      await api.waitFor('document.querySelector("#lks-knowledge-space .lks-kb-links")?.innerText.includes("共同证据 1 条")', 6000);
      const links = await api.evalPage('document.querySelector("#lks-knowledge-space .lks-kb-links")?.innerText || ""');
      assert(links.includes("跨报告相关"), "跨报告关联未展示关系类型：" + links.slice(0, 160));
      assert(links.includes("Agent 成本研究 B"), "跨报告关联未展示另一份报告");
      await api.evalPage('document.querySelector("#lks-knowledge-space .lks-kb-links")?.scrollIntoView({ block: "center" })');
      await sleep(250);
      await api.screenshot(path.join(__dirname, "shots", "35-cross-report-links.png"));
    });
  } catch (error) {
    RESULTS.push({ name: "fatal", status: "FAIL", detail: error.message });
    console.error(error);
  } finally {
    fs.writeFileSync(OUT, JSON.stringify(RESULTS, null, 2));
    await close(api); await mockAgent.close();
    const pass = RESULTS.filter((item) => item.status === "PASS").length;
    console.log(`\nPASS=${pass} FAIL=${RESULTS.length - pass}`);
    process.exitCode = pass === RESULTS.length ? 0 : 1;
  }
})();
