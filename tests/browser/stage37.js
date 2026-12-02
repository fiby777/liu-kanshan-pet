/* 阶段三十七：知识探索工作台、首次向导与统一入口测试。 */
"use strict";
const path = require("node:path");
const fs = require("node:fs");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const OUT = path.join(__dirname, "results-stage37.json");
const RESULTS = [];
function assert(condition, message) { if (!condition) throw new Error(message); }
async function test(name, fn) {
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try { await fn(); RESULTS.push({ name, status: "PASS", durationMs: Date.now() - started }); console.log("PASS (" + (Date.now() - started) + "ms)"); }
  catch (error) { RESULTS.push({ name, status: "FAIL", durationMs: Date.now() - started, detail: error.message }); console.log("FAIL: " + error.message); }
}
async function clickText(selector, text) {
  const ok = await api.evalPage(`(() => { const item = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.textContent.includes(${JSON.stringify(text)})); if (!item) return false; item.click(); return true; })()`);
  assert(ok, "找不到文本按钮：" + text);
}
async function openWorkspace() {
  await api.click(".lks-pet");
  await api.waitFor('document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"', 3000);
  await api.evalPage('document.querySelector(\'[data-primary="explore"]\').click()');
  await api.waitFor('document.getElementById("lks-view-explore")?.hidden === false', 2000);
  await api.click("#lks-explore-workspace");
  await api.waitFor('document.getElementById("lks-knowledge-workspace")?.hidden === false', 3000);
  await sleep(250);
}

let api;
let mockAgent;
(async () => {
  mockAgent = await startMockAgentCore();
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    await api.goto("https://www.zhihu.com/question/1001?stage37=" + Date.now(), 1400);
    await api.waitForPet();
    await api.storageClear();
    await api.storageSet({ lks_workspace_onboarded_v1: true });
    await api.reload(1500);
    await api.waitForPet();

    await test("探索页入口打开工作台，六个导航可用", async () => {
      await openWorkspace();
      assert(await api.evalPage('document.getElementById("lks-knowledge-workspace")?.hidden === false'), "工作台未打开");
      const tabs = await api.evalPage('[...document.querySelectorAll("#lks-knowledge-workspace .lks-ws-nav-btn")].map((node) => node.dataset.tab)');
      assert(JSON.stringify(tabs) === JSON.stringify(["home", "discover", "reports", "agent", "kb", "settings"]), "导航不正确：" + JSON.stringify(tabs));
      assert(await api.evalPage('document.querySelector(\'[data-panel="home"]\')?.hidden === false'), "默认不在工作台");
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-home.png"));
    });

    await test("工作台可关闭并重新打开", async () => {
      await api.click("#lks-knowledge-workspace .lks-ws-close");
      await api.waitFor('document.getElementById("lks-knowledge-workspace")?.hidden === true', 2000);
      await api.evalPage('document.querySelector(\'[data-primary="explore"]\').click()');
      await api.click("#lks-explore-workspace");
      await api.waitFor('document.getElementById("lks-knowledge-workspace")?.hidden === false', 3000);
    });

    await test("首次启动向导：跳过、无效 Key 不保存、有效 Key 继续", async () => {
      await api.click("#lks-knowledge-workspace .lks-ws-close");
      await api.storageSet({ lks_workspace_onboarded_v1: false });
      await api.reload(1400);
      await api.waitForPet();
      await openWorkspace();
      await api.waitFor('document.getElementById("lks-ws-onboarding")?.hidden === false', 10000);
      assert(await api.evalPage('document.getElementById("lks-ws-onboarding-card")?.innerText.includes("认识刘看山")'), "欢迎页未显示");
      await sleep(300);
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-onboarding.png"));
      await clickText("#lks-ws-onboarding-card button", "开始配置");
      await api.waitFor('document.getElementById("lks-ws-onboard-key")', 2000);
      await api.evalPage('(() => { const el = document.getElementById("lks-ws-onboard-key"); el.value = "short"; el.dispatchEvent(new Event("input", { bubbles: true })); })()');
      await clickText("#lks-ws-onboarding-card button", "验证并保存");
      await api.waitFor('document.getElementById("lks-ws-onboarding-card")?.innerText.includes("请填写有效的 API Key")', 2000);
      await api.evalPage('(() => { const el = document.getElementById("lks-ws-onboard-key"); el.value = "sk-mock-stage37-key"; el.dispatchEvent(new Event("input", { bubbles: true })); })()');
      await clickText("#lks-ws-onboarding-card button", "验证并保存");
      await api.waitFor('document.getElementById("lks-ws-onboarding-card")?.innerText.includes("知乎能力")', 3000);
      await clickText("#lks-ws-onboarding-card button", "继续");
      await api.waitFor('document.getElementById("lks-ws-onboarding-card")?.innerText.includes("准备就绪")', 2000);
      await clickText("#lks-ws-onboarding-card button", "进入工作台");
      await api.waitFor('document.getElementById("lks-ws-onboarding")?.hidden === true', 3000);
      assert(await api.evalPage('document.getElementById("lks-ws-header-status")?.textContent.includes("已连接")'), "状态未更新");
      await api.waitFor('document.getElementById("lks-ws-header-status")?.textContent.includes("模型就绪")', 3000);
    });

    await test("工作台提交研究并显示真实任务时间线", async () => {
      await api.evalPage('document.querySelector(\'[data-tab="home"]\').click()');
      await api.evalPage('document.getElementById("lks-ws-research-input").value = "AI Agent 的技术路线与主要争议"');
      await api.click("#lks-ws-start-research");
      await api.waitFor('document.getElementById("lks-ws-active-section")?.hidden === false', 5000);
      await api.waitFor('document.getElementById("lks-ws-active-card")?.innerText.includes("research_mock")', 5000);
      await api.waitFor('document.getElementById("lks-ws-recent-list")?.innerText.includes("AI Agent")', 5000);
      assert(await api.evalPage('document.getElementById("lks-ws-recent-list")?.innerText.includes("AI Agent")'), "最近研究未显示");
      assert(await api.evalPage(`(() => {
        window.dispatchEvent(new CustomEvent("lks-workspace-task-status", { detail: { taskId: "research_mock", status: "analyzing", progress: 40, title: "测试研究问题" } }));
        const chip = document.getElementById("lks-research-chip");
        return chip && !chip.hidden && chip.textContent.includes("研究中");
      })()`), "桌宠研究状态未同步");
      await api.evalPage('window.dispatchEvent(new CustomEvent("lks-workspace-task-status", { detail: { taskId: "research_mock", status: "completed", title: "测试研究问题" } }))');
      assert(await api.evalPage('document.getElementById("lks-research-chip")?.textContent === "研究完成"'), "完成状态未同步");
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-research.png"));
    });

    await test("知识发现搜索与详情", async () => {
      await api.evalPage('document.querySelector(\'[data-tab="discover"]\').click()');
      await api.evalPage('document.getElementById("lks-ws-discover-query").value = "AI Agent"');
      await api.click("#lks-ws-discover-search");
      await api.waitFor('document.querySelectorAll("#lks-ws-discover-results .lks-ws-result").length >= 1', 3000);
      await api.evalPage('document.querySelector(".lks-ws-filter[data-filter=\\"article\\"]").click()');
      await api.waitFor('document.querySelectorAll("#lks-ws-discover-results .lks-ws-result").length === 1', 2000);
      assert(await api.evalPage('document.querySelector("#lks-ws-discover-results")?.innerText.includes("构建可持续的阅读系统")'), "文章筛选结果不正确");
      await api.evalPage('document.querySelector(".lks-ws-filter[data-filter=\\"all\\"]").click()');
      await api.waitFor('document.querySelectorAll("#lks-ws-discover-results .lks-ws-result").length >= 2', 2000);
      await api.evalPage('document.querySelector("#lks-ws-discover-results .lks-ws-result").click()');
      await api.waitFor('document.getElementById("lks-ws-discover-detail")?.hidden === false', 2000);
      assert(await api.evalPage('document.getElementById("lks-ws-discover-detail")?.innerText.includes("如何看待 AI Agent")'), "详情未显示标题");
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-discover.png"));
    });

    await test("研究报告列表、引用与删除入口", async () => {
      await api.evalPage("document.querySelector('[data-tab=\"reports\"]').click()");
      await api.waitFor('document.querySelector("#lks-ws-report-list .lks-ws-report-row")', 3000);
      await api.evalPage('document.querySelector("#lks-ws-report-list .lks-ws-report-row").click()');
      await api.waitFor('document.getElementById("lks-ws-report-detail")?.hidden === false', 3000);
      assert(await api.evalPage('document.getElementById("lks-ws-report-detail")?.innerText.includes("引用")'), "报告缺少引用区");
      assert(await api.evalPage('document.getElementById("lks-ws-report-detail")?.innerText.includes("测试研究报告")'), "报告标题未显示");
      assert(await api.evalPage('document.getElementById("lks-ws-report-detail")?.innerText.includes("多观点对比（3 条）")'), "报告缺少多观点");
      assert(!(await api.evalPage('document.getElementById("lks-ws-report-detail")?.innerText.includes("非完整 JSON")')), "解析失败文本被当成报告证据");
      assert(await api.evalPage('document.getElementById("lks-ws-report-detail")?.innerText.includes("无摘录")'), "空摘录未标记无摘录");
      for (const label of ["内容完整度", "证据可信度", "主题覆盖度", "启发式，不是概率"]) {
        assert(await api.evalPage(`document.getElementById("lks-ws-report-detail")?.innerText.includes(${JSON.stringify(label)})`), "缺少质量维度：" + label);
      }
      await api.evalPage('document.querySelector(".lks-ws-quality")?.scrollIntoView({ block: "center" })');
      await sleep(200);
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-quality.png"));
      await api.evalPage('document.querySelector(".lks-ws-filter[data-vp-filter=\\"fact\\"]").click()');
      await api.waitFor('document.querySelectorAll("#lks-ws-report-detail .lks-ws-viewpoint").length === 1', 2000);
      assert(await api.evalPage('document.querySelector("#lks-ws-report-detail")?.innerText.includes("模型能力仍在快速提升")'), "事实筛选未生效");
      await api.evalPage('document.querySelector(".lks-ws-filter[data-vp-filter=\\"all\\"]").click()');
      await api.waitFor('document.querySelectorAll("#lks-ws-report-detail .lks-ws-viewpoint").length === 3', 2000);
            await api.evalPage('[...document.querySelectorAll("#lks-ws-report-detail h4")].find((node) => node.textContent.includes("多观点"))?.scrollIntoView({ block: "center" })');
      await sleep(200);
      // 阶段四十三：次要关系（补充/前提/范围）默认折叠，断言前先展开。
      await api.evalPage('document.querySelectorAll("#lks-ws-report-detail details.lks-ws-viewpoint-more").forEach((node) => { node.open = true; })');
      await sleep(120);
      const viewpointText = await api.evalPage('document.getElementById("lks-ws-report-detail")?.innerText || ""');
      for (const label of ["规则推断", "证据 1 条"]) assert(viewpointText.includes(label), "缺少关系 provenance：" + label);
      // P1-2：稳定 claimId、结构化论据、论证风险、冲突解释与 nuance
      for (const label of ["观点 clm_0123456789ab", "论据 2 条", "证据强度 62/100", "过度概括：存疑", "选择性取材：确认", "条件性分歧"]) {
        assert(viewpointText.includes(label), "多观点论证信息缺少：" + label);
      }
      await api.evalPage('Array.from(document.querySelectorAll("#lks-ws-report-detail h4")).find((node) => node.textContent === "冲突解释")?.scrollIntoView({ block: "center" })');
      await sleep(200);
      const conflictText = await api.evalPage('document.querySelector("#lks-ws-report-detail")?.innerText || ""');
      for (const label of ["冲突解释", "范围差异（确认）", "事实冲突", "属于范围差异"]) {
        assert(conflictText.includes(label), "冲突解释缺少：" + label);
      }
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-arguments.png"));
      // P1-3：结论-证据追溯、章节完整性、质量 V3、部分完成原因
      await api.evalPage('Array.from(document.querySelectorAll("#lks-ws-report-detail h4")).find((node) => node.textContent === "结论与证据")?.scrollIntoView({ block: "center" })');
      await sleep(200);
      const traceText = await api.evalPage('document.getElementById("lks-ws-report-detail")?.innerText || ""');
      for (const label of ["结论与证据", "有证据", "证据不足", "证据 01234567", "仅存在模型推断的相近证据"]) {
        assert(traceText.includes(label), "结论追溯缺少：" + label);
      }
      for (const label of ["章节完整性 13/14", "支持与反对关系", "资料不足：没有识别到相互支持或反对的关系。"]) {
        assert(traceText.includes(label), "章节完整性缺少：" + label);
      }
      for (const label of ["质量评价 V3", "基本可用", "完整度 62", "证据可信度 55", "分析深度 60", "来源覆盖 50", "部分完成原因", "1 条来源只有部分正文或摘要。"]) {
        assert(traceText.includes(label), "质量 V3 缺少：" + label);
      }
      // P1.6-B3：内容形态与“未进入证据分析”的原因必须显示，且历史缺字段时不冒充已评估
      for (const label of ["百科词条样本", "· 百科", "未进入证据分析：主题相关性偏低", "测试来源 · 仅摘要 · 文章"]) {
        assert(traceText.includes(label), "来源形态标记缺少：" + label);
      }
      await api.evalPage('Array.from(document.querySelectorAll("#lks-ws-report-detail h4")).find((node) => node.textContent.includes("逐篇观点与证据"))?.scrollIntoView({ block: "start" })');
      await sleep(200);
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-source-kind.png"));
      await api.evalPage('Array.from(document.querySelectorAll("#lks-ws-report-detail h4")).find((node) => node.textContent.includes("质量评价 V3"))?.scrollIntoView({ block: "center" })');
      await sleep(200);
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-quality-v3.png"));
      await api.evalPage('document.querySelector(".lks-ws-relation-why")?.setAttribute("open", "")');
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-exploration.png"));
      await api.evalPage('[...document.querySelectorAll("#lks-ws-report-detail h4")].find((node) => node.textContent.includes("证据链"))?.scrollIntoView({ block: "center" })');
      await sleep(200);
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-evidence.png"));
      await api.evalPage('[...document.querySelectorAll("#lks-ws-report-detail h4")].find((node) => node.textContent.includes("自适应探索轮次"))?.scrollIntoView({ block: "center" })');
      await sleep(200);
      const adaptiveText = await api.evalPage('document.getElementById("lks-ws-report-detail")?.innerText || ""');
      for (const label of ["知乎搜索 1", "Web 搜索 1", "[Web]", "未解决的知识缺口"]) assert(adaptiveText.includes(label), "缺少跨来源统计：" + label);
      // P1-4：轮次账本必须显示真实收益、质量变化、缺口消解与失败原因。
      for (const label of ["新增独立来源 1", "新证据 2", "质量 40→47", "变化 +7", "边际收益 62%", "消解缺口 1", "剩余缺口 2", "本轮失败：请求超时"]) {
        assert(adaptiveText.includes(label), "轮次账本缺少：" + label);
      }
      // P1.5-C：展示自适应正向收益判定与配额阻断。
      for (const label of ["增量：正向（六条判据全部满足）", "增量：未满足 没有新来源或新证据、没有缺口被消解", "配额：有相关结果被来源上限拦下"]) {
        assert(adaptiveText.includes(label), "轮次收益展示缺少：" + label);
      }
      // 缺口必须带类型、置信度与“观测到/规则推测”依据。
      for (const label of ["仅单一来源", "置信度 80%", "观测到", "缺少价格信息", "置信度 50%", "规则推测", "依据："]) {
        assert(adaptiveText.includes(label), "缺口详情缺少：" + label);
      }
      assert(adaptiveText.includes("停止原因：新搜索无价值"), "停止原因未使用 P1-4 文案");
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-rounds-p1-4.png"));
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-source-routing.png"));
      await api.evalPage('[...document.querySelectorAll("#lks-ws-report-detail h4")].find((node) => node.textContent.includes("来源与引用"))?.scrollIntoView({ block: "center" })');
      await sleep(200);
      assert(await api.evalPage('document.querySelector("#lks-ws-report-detail")?.innerText.includes("无摘录")'), "引用区未标记无摘录");
      assert(await api.evalPage('document.querySelector("#lks-ws-report-detail")?.innerText.includes("未通过")'), "引用区未统计未通过");
      // 统一验证：同一 evidenceId 在引用行显示同一短码，历史空摘录的 verified 必须被重判。
      const citationText = await api.evalPage('document.querySelector("#lks-ws-references")?.innerText || document.querySelector("#lks-ws-report-detail")?.innerText || ""');
      assert(citationText.includes("证据 01234567"), "引用行缺少统一 evidenceId：" + citationText.slice(0, 300));
      assert(citationText.includes("历史标记 verified"), "历史 verified 未提示已重判");
      assert(citationText.includes("已验证 1"), "引用区未统计统一核验通过数");
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-citations.png"));
await api.screenshot(path.join(__dirname, "shots", "37-workspace-report.png"));
      await api.evalPage('Array.from(document.querySelectorAll("#lks-ws-report-detail h4")).find((node) => node.textContent.includes("多观点"))?.scrollIntoView({ block: "center" })');
      await sleep(200);
      await api.evalPage('Array.from(document.querySelectorAll("#lks-ws-report-detail h4")).find((node) => node.textContent === "来源评估")?.scrollIntoView({ block: "center" })');
      await sleep(200);
      const assessmentText = await api.evalPage('document.getElementById("lks-ws-report-detail")?.innerText || ""');
      for (const label of ["来源评估", "独立 2", "已评估 1", "无法评估 1", "作者未知", "发布时间未知", "覆盖度", "缺少必需来源类型"]) {
        assert(assessmentText.includes(label), "来源评估缺少：" + label);
      }
      assert(assessmentText.includes("来源 01234567"), "来源评估缺少来源身份：" + assessmentText);
      assert(assessmentText.includes("深链 https://www.zhihu.com/question/1/answer/1"), "来源评估缺少深链标记");
      // Stage 41 第七阶段：引用许可与“是否相关”分开显示，受限来源必须标出原因。
      assert(assessmentText.includes("仅作背景：仅搜索摘要"), "来源评估应标注仅摘要来源不可逐字引用：" + assessmentText);
      assert(assessmentText.includes("可逐字引用"), "来源评估应标注可逐字引用来源");
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-citation-policy.png"));
      await api.evalPage('Array.from(document.querySelectorAll("#lks-ws-report-detail h4")).find((node) => node.textContent === "检索统计")?.scrollIntoView({ block: "center" })');
      await sleep(200);
      const statsText = (await api.evalPage('document.querySelector("#lks-ws-report-detail .lks-ws-stats")?.innerText || ""')).replace(/\s+/g, " ");
      assert(statsText.includes("初始搜索 2"), "检索统计缺少初始搜索：" + statsText);
      assert(statsText.includes("自适应搜索 3"), "检索统计缺少自适应搜索：" + statsText);
      assert(statsText.includes("搜索总数 5"), "检索统计缺少搜索总数：" + statsText);
      assert(statsText.includes("相关性拒绝 2"), "检索统计缺少相关性拒绝：" + statsText);
      assert(statsText.includes("配额拦截 4"), "检索统计缺少配额拦截：" + statsText);
      assert(statsText.includes("查询不可用 0"), "检索统计缺少查询不可用：" + statsText);
      assert(statsText.includes("来源接受 2"), "检索统计缺少来源接受：" + statsText);
      assert(statsText.includes("来源降级 1") && statsText.includes("来源拒绝 1"), "检索统计缺少降级/拒绝：" + statsText);
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-search-stats.png"));
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-source-assessment.png"));
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-viewpoints.png"));

      await api.evalPage('Array.from(document.querySelectorAll("#lks-ws-report-detail .lks-ws-actions button")).find((b) => b.textContent === "收藏").click()');
      await api.waitFor('document.getElementById("lks-ws-report-detail")?.innerText.includes("取消收藏")', 3000);
      await api.waitFor('document.querySelector("#lks-ws-report-list .lks-ws-favorite-badge")?.textContent.includes("已收藏")', 3000);
      await api.evalPage('document.getElementById("lks-ws-report-list")?.scrollIntoView({ block: "start" })');
      await sleep(150);
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-report-favorite.png"));
      await api.evalPage('Array.from(document.querySelectorAll("#lks-ws-report-detail .lks-ws-actions button")).find((b) => b.textContent === "归入专题").click()');
      await api.waitFor('document.getElementById("lks-ws-topic-name")', 3000);
      await api.evalPage('document.getElementById("lks-ws-topic-name").value = "测试专题"');
      await api.evalPage('Array.from(document.querySelectorAll("#lks-ws-report-detail .lks-ws-inline-edit button")).find((b) => b.textContent === "新建并归入").click()');
      try {
        await api.waitFor('document.querySelector("#lks-ws-report-detail")?.innerText.includes("专题：测试专题")', 4000);
      } catch (error) {
        const debug = await api.evalPage('JSON.stringify({ toast: document.querySelector(".lks-ws-toast")?.innerText || "", detail: (document.querySelector("#lks-ws-report-detail")?.innerText || "").slice(-600), options: [...document.querySelectorAll("#lks-ws-topic-select option")].map((o) => o.textContent) })');
        throw new Error("专题归入失败：" + debug);
      }
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-report-topic.png"));
      await api.evalPage('Array.from(document.querySelectorAll("#lks-ws-report-detail .lks-ws-actions button")).find((b) => b.textContent === "重命名").click()');
      await api.waitFor('document.querySelector("#lks-ws-report-detail .lks-ws-inline-edit input")', 2000);
      await api.evalPage('document.querySelector("#lks-ws-report-detail .lks-ws-inline-edit input").value = "已重命名的报告"');
      await api.evalPage('Array.from(document.querySelectorAll("#lks-ws-report-detail .lks-ws-inline-edit button")).find((b) => b.textContent === "保存").click()');
      await api.waitFor('document.querySelector("#lks-ws-report-detail h2")?.textContent === "已重命名的报告"', 3000);
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-report-meta.png"));
      await api.evalPage("document.querySelector('[data-tab=\"kb\"]').click()");
      await api.evalPage("document.querySelector('[data-tab=\"reports\"]').click()");
      await api.waitFor('document.querySelector("#lks-ws-report-list .lks-ws-favorite-badge")?.textContent.includes("已收藏")', 3000);
      assert(await api.evalPage('document.querySelector("#lks-ws-report-list")?.innerText.includes("专题：测试专题")'), "切页后专题标记丢失");
    });

    await test("工作台「查看研究报告」直接定位到报告正文", async () => {
      // 报告详情挂在长长的报告列表下方；从工作台跳转必须自动滚到正文，而不是让用户手动往下翻。
      await api.evalPage('document.querySelector("[data-tab=\\"home\\"]").click()');
      await api.waitFor('document.querySelector("#lks-ws-active-card .lks-ws-primary")?.textContent === "查看研究报告"', 4000);
      await api.evalPage('document.querySelector("#lks-ws-report-detail").hidden = true');
      await api.evalPage('document.querySelector("#lks-ws-active-card .lks-ws-primary").click()');
      await api.waitFor('document.querySelector("[data-tab=\\"reports\\"]").classList.contains("is-active")', 4000);
      await api.waitFor(`(() => {
        const main = document.querySelector(".lks-ws-main");
        const detail = document.getElementById("lks-ws-report-detail");
        if (!main || !detail || detail.hidden) return false;
        const offset = detail.getBoundingClientRect().top - main.getBoundingClientRect().top;
        return offset >= -4 && offset < 60;
      })()`, 4000);
      const state = await api.evalPage(`(() => {
        const main = document.querySelector(".lks-ws-main");
        const detail = document.getElementById("lks-ws-report-detail");
        return {
          hidden: detail.hidden,
          offset: Math.round(detail.getBoundingClientRect().top - main.getBoundingClientRect().top),
          scrollTop: Math.round(main.scrollTop),
          activeRow: document.querySelector("#lks-ws-report-list .lks-ws-report-row.is-active")?.dataset.reportId || "",
          detailId: detail.dataset.reportId || "",
        };
      })()`);
      assert(state.hidden === false, "跳转后报告详情未展开");
      assert(state.scrollTop > 0, "报告详情没有滚动到可视区：" + JSON.stringify(state));
      assert(state.activeRow && state.activeRow === state.detailId, "跳转后列表未高亮同一条报告：" + JSON.stringify(state));
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-report-jump.png"));
    });

    await test("最近研究点击报告行也直达报告正文", async () => {
      await api.evalPage('document.querySelector("[data-tab=\\"home\\"]").click()');
      await api.waitFor('document.querySelectorAll("#lks-ws-recent-list .lks-ws-task-row").length >= 1', 4000);
      await api.evalPage('document.querySelector("#lks-ws-report-detail").hidden = true');
      await api.evalPage('document.querySelector("#lks-ws-recent-list .lks-ws-task-row").click()');
      await api.waitFor('document.querySelector("[data-tab=\\"reports\\"]").classList.contains("is-active")', 4000);
      await api.waitFor(`(() => {
        const main = document.querySelector(".lks-ws-main");
        const detail = document.getElementById("lks-ws-report-detail");
        if (!main || !detail || detail.hidden) return false;
        const offset = detail.getBoundingClientRect().top - main.getBoundingClientRect().top;
        return offset >= -4 && offset < 60;
      })()`, 4000);
      const state = await api.evalPage(`(() => {
        const main = document.querySelector(".lks-ws-main");
        const detail = document.getElementById("lks-ws-report-detail");
        return {
          text: detail.innerText.slice(0, 40),
          offset: Math.round(detail.getBoundingClientRect().top - main.getBoundingClientRect().top),
          scrollTop: Math.round(main.scrollTop),
          activeRow: document.querySelector("#lks-ws-report-list .lks-ws-report-row.is-active")?.dataset.reportId || "",
          detailId: detail.dataset.reportId || "",
        };
      })()`);
      assert(state.activeRow && state.activeRow === state.detailId, "最近研究跳转后列表未高亮同一条报告：" + JSON.stringify(state));
      assert(state.scrollTop > 0, "最近研究跳转后没有滚动到正文：" + JSON.stringify(state));
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-recent-jump.png"));
    });

    await test("最近研究点击无报告的任务回到执行记录", async () => {
      // 暂停/中断的任务没有报告：点它应回到工作台时间线（可继续/取消），而不是停在“还没有报告”。
      mockAgent.seedResearchTasks([{
        taskId: "research_paused_mock",
        title: "尚未开始的研究问题",
        topic: "尚未开始的研究问题",
        status: "paused",
        updatedAt: new Date().toISOString(),
      }]);
      await api.evalPage('document.querySelector("[data-tab=\\"reports\\"]").click()');
      await api.evalPage('document.querySelector("[data-tab=\\"home\\"]").click()');
      await api.waitFor(`[...document.querySelectorAll("#lks-ws-recent-list .lks-ws-task-row")]
        .some((node) => node.innerText.includes("尚未开始的研究问题"))`, 5000);
      await api.evalPage('document.querySelector("#lks-ws-report-detail").hidden = true');
      const clicked = await api.evalPage(`(() => {
        const row = [...document.querySelectorAll("#lks-ws-recent-list .lks-ws-task-row")]
          .find((node) => node.innerText.includes("尚未开始的研究问题"));
        if (!row) return "no-row";
        row.click();
        return "clicked";
      })()`);
      await sleep(600);
      const view = await api.evalPage(`(() => ({
        click: ${JSON.stringify("")},
        activeTabs: [...document.querySelectorAll("#lks-knowledge-workspace .lks-ws-nav-btn.is-active")].map((n) => n.dataset.tab),
        card: document.getElementById("lks-ws-active-card")?.innerText || "",
        reportHidden: document.getElementById("lks-ws-report-detail")?.hidden !== false,
        recent: [...document.querySelectorAll("#lks-ws-recent-list .lks-ws-task-row")].map((n) => n.innerText.replace(/\\n/g, " | ")),
        formStatus: document.getElementById("lks-ws-form-status")?.innerText || "",
      }))()`);
      const detail = JSON.stringify({ clicked, ...view });
      assert(view.activeTabs.includes("home"), "无报告任务应停留在工作台：" + detail);
      assert(view.reportHidden, "无报告任务不应打开报告详情：" + detail);
      assert(view.card.includes("尚未开始的研究问题"), "工作台未展示该任务执行记录：" + detail);
      assert(view.card.includes("暂停"), "执行记录未标明任务已暂停：" + detail);
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-recent-timeline.png"));
    });

    await test("报告列表每行可直接删除，不必打开详情", async () => {
      await api.evalPage("document.querySelector('[data-tab=\"reports\"]').click()");
      await api.waitFor('document.querySelectorAll("#lks-ws-report-list .lks-ws-report-row").length >= 1', 3000);
      const before = await api.evalPage('document.querySelectorAll("#lks-ws-report-list .lks-ws-report-row").length');
      const deleteButtons = await api.evalPage('document.querySelectorAll("#lks-ws-report-list .lks-ws-report-row .lks-ws-report-delete").length');
      assert(deleteButtons === before, "每条报告都应有行内删除按钮：" + deleteButtons + "/" + before);
      await api.evalPage('document.getElementById("lks-ws-report-list")?.scrollIntoView({ block: "start" })');
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-report-row-delete.png"));
      // 内容脚本运行在隔离世界，改写主世界的 window.confirm 无效；确认框必须在 CDP 层自动接受。
      api.cdp.on("Page.javascriptDialogOpening", () => {
        api.cdp.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
      });
      await api.evalPage('document.querySelector("#lks-ws-report-list .lks-ws-report-row .lks-ws-report-delete").click()');
      await api.waitFor(`document.querySelectorAll("#lks-ws-report-list .lks-ws-report-row").length === ${before - 1}`, 4000);
      assert(await api.evalPage('document.getElementById("lks-ws-report-detail")?.hidden !== false'), "行内删除后应立即收起详情");
      // 点击行内删除按钮不应冒泡成“打开报告”。
      assert(await api.evalPage('document.getElementById("lks-ws-report-detail")?.hidden === true'), "删除按钮冒泡打开了详情");
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-report-deleted.png"));
    });

    await test("知识库与设置页使用真实状态", async () => {
      await api.evalPage("document.querySelector('[data-tab=\"kb\"]').click()");
      await api.waitFor('document.getElementById("lks-ws-kb-stats")?.innerText.length > 0', 3000);
      await api.evalPage('document.querySelector(\'[data-tab="settings"]\').click()');
      await api.waitFor('document.getElementById("lks-ws-settings-status")?.innerText.includes("模型")', 3000);
      await api.evalPage('document.getElementById("lks-ws-glm-key").value = "short"');
      await api.click("#lks-ws-glm-save");
      await api.waitFor('document.querySelector(".lks-ws-toast")?.innerText.includes("有效的 GLM API Key")', 2000);
    });

    await api.cdp.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 640, deviceScaleFactor: 1, mobile: false });
    await test("360 宽工作台不横向溢出", async () => {
      const layout = await api.evalPage(`(() => { const shell = document.querySelector("#lks-knowledge-workspace .lks-workspace-shell"); return { right: shell.getBoundingClientRect().right, width: innerWidth, overflow: shell.scrollWidth - shell.clientWidth }; })()`);
      assert(layout.right <= layout.width + 1, "工作台超出视口：" + JSON.stringify(layout));
      assert(layout.overflow <= 1, "工作台横向溢出：" + layout.overflow);
      await api.screenshot(path.join(__dirname, "shots", "37-workspace-small.png"));
    });
    await api.cdp.send("Emulation.clearDeviceMetricsOverride");

    const failed = RESULTS.filter((item) => item.status === "FAIL");
    fs.writeFileSync(OUT, JSON.stringify({ results: RESULTS, consoleErrors: api.consoleErrors, exceptions: api.exceptions }, null, 2));
    console.log("\n================ SUMMARY ================");
    RESULTS.forEach((item) => console.log(`${item.status}  ${item.name}${item.detail ? " — " + item.detail : ""}`));
    console.log("PASS=" + (RESULTS.length - failed.length) + " FAIL=" + failed.length);
    await close(api);
    if (mockAgent) await mockAgent.close();
    process.exit(failed.length ? 1 : 0);
  } catch (error) {
    console.error("[FATAL]", error);
    fs.writeFileSync(OUT, JSON.stringify({ results: RESULTS, fatal: error.message }, null, 2));
    if (api) await close(api);
    if (mockAgent) await mockAgent.close();
    process.exit(1);
  }
})();
