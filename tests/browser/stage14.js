/* 阶段十四测试：情绪/动作设置、AI 情绪联动、本地事件、优先级、降级与持久化。 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { launch, close, sleep } = require("./lib");
const { startMockAgentCore } = require("./mock-agent-core");
const { routes } = require("./mock-pages");

const ORIGIN = "https://www.zhihu.com";
const ONLY = process.env.ONLY || "";
const OUT = path.join(__dirname, "results-stage14.json");
const RESULTS = [];
let api = null;
let mockAgent = null;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function eq(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(
      message + "（期望 " + JSON.stringify(expected) + "，实际 " + JSON.stringify(actual) + "）"
    );
  }
}

async function test(name, fn) {
  if (ONLY && !name.includes(ONLY)) return;
  const started = Date.now();
  process.stdout.write("\n[TEST] " + name + " ... ");
  try {
    await fn();
    RESULTS.push({ name, status: "PASS", durationMs: Date.now() - started, detail: "" });
    console.log("PASS (" + (Date.now() - started) + "ms)");
  } catch (error) {
    RESULTS.push({
      name,
      status: "FAIL",
      durationMs: Date.now() - started,
      detail: error && error.message ? error.message : String(error),
    });
    console.log("FAIL (" + (Date.now() - started) + "ms): " + error.message);
  }
}

async function isPanelOpen() {
  return api.evalPage(
    'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"'
  );
}

async function openPanel() {
  if (!(await isPanelOpen())) {
    await api.click(".lks-pet");
    await api.waitFor(
      'document.querySelector(".lks-panel")?.getAttribute("aria-hidden") === "false"',
      2500
    );
  }
  await sleep(100);
}

async function openTab(tab) {
  await openPanel();
  await api.click("#lks-tab-" + tab);
  await api.waitFor('!document.getElementById("lks-view-' + tab + '").hidden', 2500);
  await sleep(120);
}

async function fresh(pathname = "/question/1002") {
  await api.goto(ORIGIN + pathname + "?case=" + Date.now(), 1500);
  await api.waitForPet();
  await api.storageClear();
  await api.reload(1400);
  await api.waitForPet();
}

async function stateName() {
  return api.evalPage(
    'document.querySelector("#liu-kanshan-pet .lks-state-btn.is-active")?.dataset.state || ""'
  );
}

async function waitState(name, timeoutMs = 2500) {
  await api.waitFor(
    'document.querySelector("#liu-kanshan-pet .lks-state-btn.is-active")?.dataset.state === ' +
      JSON.stringify(name),
    timeoutMs
  );
}

async function animationClass() {
  return api.evalPage(`(() => {
    const node = document.querySelector("#liu-kanshan-pet .lks-pet-float");
    if (!node) return "";
    return Array.from(node.classList).find((name) => name.startsWith("lks-anim-") && name !== "lks-anim-none") || "";
  })()`);
}

async function send(text) {
  const before = await api.evalPage(
    'document.querySelectorAll("#lks-view-chat .lks-msg--pet").length'
  );
  await api.setInput("#lks-view-chat .lks-input", text);
  await api.evalPage('document.querySelector("#lks-view-chat .lks-form").requestSubmit()');
  await api.waitFor(
    'document.querySelectorAll("#lks-view-chat .lks-msg--pet").length > ' + before,
    10000
  );
  await sleep(180);
}

async function setToggle(selector, checked) {
  await api.evalPage(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    if (el.checked !== ${checked}) {
      el.checked = ${checked};
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return true;
  })()`);
  await sleep(180);
}

async function setSelect(selector, value) {
  await api.evalPage(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.value = ${JSON.stringify(value)};
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  await sleep(180);
}

function happyResponse(duration = 1400) {
  return {
    reply: "我听懂了，继续保持这个节奏。",
    pet_state: "happy_wave",
    emotion: { type: "happy", intensity: 0.8, reason: "user_progress" },
    action: { pose: "happy_wave", animation: "wave", duration_ms: duration },
  };
}

async function main() {
  mockAgent = await startMockAgentCore({ mode: "glm", memoryMode: "empty" });
  api = await launch({ extension: path.resolve(__dirname, "../.."), mock: true });
  for (const [key, value] of Object.entries(routes)) api.setRoute(key, value);
  try {
    await test("动作设置：开关、频率、手动姿态、统计与刷新持久化", async () => {
      await fresh("/question/1002");
      await openTab("emotion");
      eq(
        await api.evalPage('document.querySelectorAll(".lks-tabs .lks-tab").length'),
        8,
        "应有 8 个标签"
      );
      for (const id of [
        "lks-emotion-enabled",
        "lks-emotion-ai",
        "lks-emotion-local",
        "lks-emotion-animations",
        "lks-emotion-dnd",
        "lks-emotion-frequency",
        "lks-emotion-pose",
        "lks-emotion-reset",
        "lks-emotion-stats",
      ]) {
        assert(
          await api.evalPage(`!!document.getElementById(${JSON.stringify(id)})`),
          "缺少控件 " + id
        );
      }
      assert(await api.evalPage('document.getElementById("lks-emotion-enabled").checked'), "默认应开启情绪联动");
      assert(
        await api.evalPage('document.getElementById("lks-emotion-animations").checked'),
        "默认应开启动画"
      );
      eq(
        await api.evalPage('document.getElementById("lks-emotion-frequency").value'),
        "normal",
        "默认频率应为 normal"
      );
      await api.screenshot(path.join(__dirname, "shots", "14-emotion-settings.png"));

      await setToggle("#lks-emotion-ai", false);
      await setToggle("#lks-emotion-dnd", true);
      await setSelect("#lks-emotion-frequency", "low");
      const stored = await api.storageGet("emotionSettings");
      assert(stored.emotionSettings, "应写入 emotionSettings");
      eq(stored.emotionSettings.aiEmotion, false, "AI 情绪建议应关闭");
      eq(stored.emotionSettings.dnd, true, "勿扰应开启");
      eq(stored.emotionSettings.frequency, "low", "频率应保存");

      await api.reload(1400);
      await api.waitForPet();
      await openTab("emotion");
      assert(
        !(await api.evalPage('document.getElementById("lks-emotion-ai").checked')),
        "刷新后 AI 开关应保留"
      );
      assert(
        await api.evalPage('document.getElementById("lks-emotion-dnd").checked'),
        "刷新后勿扰应保留"
      );
      eq(
        await api.evalPage('document.getElementById("lks-emotion-frequency").value'),
        "low",
        "刷新后频率应保留"
      );
      assert(
        await api.evalPage('document.getElementById("lks-emotion-pose").disabled === false'),
        "手动姿态应始终可用"
      );

      await api.evalPage('document.getElementById("lks-emotion-reset").click()');
      await sleep(200);
      assert(
        await api.evalPage('document.getElementById("lks-emotion-enabled").checked'),
        "恢复默认后应开启联动"
      );
      assert(
        !(await api.evalPage('document.getElementById("lks-emotion-dnd").checked')),
        "恢复默认后勿扰应关闭"
      );
    });

    await test("AI 联动：happy 建议播放 happy_wave 与 wave，并恢复基础状态", async () => {
      await fresh("/question/1002");
      mockAgent.setChatResponse(happyResponse(1400));
      await openTab("chat");
      await send("我终于把这道题做出来了！");
      await waitState("happy_wave");
      eq(await animationClass(), "lks-anim-wave", "应播放 wave 动画类");
      await api.screenshot(path.join(__dirname, "shots", "14-ai-happy.png"));
      await sleep(2200);
      eq(await stateName(), "observing", "瞬时动作结束后应回到面板基础状态 observing");
      eq(await animationClass(), "", "动画类应清理");
    });

    await test("非法模型建议：未知情绪/姿态回退当前基础状态，聊天仍成功", async () => {
      await fresh("/question/1002");
      mockAgent.setChatResponse({
        reply: "这条回复仍然可用。",
        pet_state: "idle",
        emotion: { type: "rage", intensity: 9 },
        action: { pose: "dance", animation: "spin", duration_ms: 999999 },
      });
      await openTab("chat");
      await sleep(300);
      await send("随便聊聊");
      await waitState("observing");
      eq(await animationClass(), "", "未知动画不应进入前端");
      assert(
        await api.evalPage(
          'Array.from(document.querySelectorAll("#lks-view-chat .lks-msg--pet")).some((el) => el.textContent.includes("这条回复仍然可用"))'
        ),
        "聊天不应因非法动作失败"
      );
    });

    await test("本地事件：完成任务播放 happy_wave，结束后恢复", async () => {
      await fresh("/question/1002");
      mockAgent.setChatResponse(null);
      await openTab("tasks");
      await api.setInput("#lks-view-tasks .lks-task-input", "完成阶段十四测试");
      await api.submit("#lks-view-tasks .lks-task-form");
      await api.waitFor('!!document.querySelector("#lks-view-tasks .lks-task-check")', 2500);
      await api.evalPage('document.querySelector("#lks-view-tasks .lks-task-check").click()');
      await waitState("happy_wave");
      eq(await animationClass(), "lks-anim-wave", "完成任务应有 wave 动画");
      await sleep(3800);
      eq(await stateName(), "observing", "任务反馈结束后应恢复");
    });

    await test("番茄钟优先：focus 基础态不被 AI happy 覆盖，暂停后恢复", async () => {
      await fresh("/question/1002");
      mockAgent.setChatResponse(happyResponse(1400));
      await openTab("pomodoro");
      await api.waitFor(
        '!document.querySelector("#lks-view-pomodoro .lks-btn--primary").disabled',
        3000
      );
      await api.clickByText("#lks-view-pomodoro", "开始");
      await waitState("focus");
      await openTab("chat");
      await send("我做完了一个小目标");
      await sleep(400);
      eq(await stateName(), "focus", "AI happy 不应覆盖番茄钟 focus");
      eq(await animationClass(), "", "focus 期间不应播放 happy 动画");

      await openTab("pomodoro");
      await api.clickByText("#lks-view-pomodoro", "暂停");
      await sleep(300);
      eq(await stateName(), "idle", "暂停番茄钟应释放 focus 基础态");
    });

    await test("知识纸条：触发 note_push 与 note 动画，关闭后恢复", async () => {
      await fresh("/question/1002");
      await openTab("note");
      await api.waitFor(
        'document.querySelector("#lks-view-note .lks-note-card").hidden === false && document.querySelector("#lks-view-note .lks-note-text").textContent.trim().length > 0',
        3000
      );
      await waitState("note_push");
      eq(await animationClass(), "lks-anim-note", "纸条应播放 note 动画");
      await api.screenshot(path.join(__dirname, "shots", "14-local-note.png"));
      await api.evalPage('document.querySelector("#lks-view-note .lks-note-card .lks-note-actions button:last-child").click()');
      await sleep(300);
      eq(await stateName(), "observing", "关闭纸条后应回到基础状态");
    });

    await test("用户控制：手动姿态锁定、勿扰模式与统计", async () => {
      await fresh("/question/1002");
      mockAgent.setChatResponse(happyResponse(1400));
      await openTab("emotion");
      await setSelect("#lks-emotion-pose", "rest");
      await waitState("rest");
      await openTab("chat");
      await send("我今天很开心");
      await sleep(300);
      eq(await stateName(), "rest", "手动姿态应锁定");
      assert(
        await api.evalPage('document.getElementById("lks-emotion-status").textContent.includes("手动")'),
        "状态应说明手动锁定"
      );

      await openTab("emotion");
      await setSelect("#lks-emotion-pose", "");
      await setToggle("#lks-emotion-dnd", true);
      await waitState("rest");
      await openTab("chat");
      await send("再讲一个知识点");
      await sleep(300);
      eq(await stateName(), "rest", "勿扰模式应保持 rest");
      await openTab("emotion");
      assert(
        await api.evalPage('document.getElementById("lks-emotion-stats").textContent.length > 0'),
        "应显示动作统计"
      );
      await setToggle("#lks-emotion-dnd", false);
    });

    await test("关闭联动/动画：不响应 AI 情绪，关闭动画仍可切换姿态", async () => {
      await fresh("/question/1002");
      mockAgent.setChatResponse(happyResponse(1400));
      await openTab("emotion");
      await setToggle("#lks-emotion-enabled", false);
      await openTab("chat");
      await send("夸夸我");
      await sleep(300);
      assert((await stateName()) !== "happy_wave", "关闭联动后不应执行 AI happy");

      await openTab("emotion");
      await setToggle("#lks-emotion-enabled", true);
      await setToggle("#lks-emotion-animations", false);
      await openTab("chat");
      await sleep(350);
      await send("再夸一次");
      await waitState("happy_wave");
      eq(await animationClass(), "", "关闭动画后不应出现动画类");
    });

    await test("安全边界：模型返回超长/越界字段不会破坏页面或设置", async () => {
      await fresh("/question/1002");
      mockAgent.setChatResponse({
        reply: "安全边界测试。",
        pet_state: "unknown_state",
        emotion: { type: "happy", intensity: 100, duration_ms: 99999999 },
        action: { pose: "<script>", animation: "alert(1)", duration_ms: -5 },
      });
      await openTab("chat");
      await send("继续");
      const state = await stateName();
      assert(["idle", "observing", "happy_wave"].includes(state), "应回退到已知姿态，实际 " + state);
      assert(
        await api.evalPage(
          'Array.from(document.querySelectorAll(".lks-pet img")).every((img) => !String(img.getAttribute("src") || "").includes("<"))'
        ),
        "非法姿态不得注入 DOM"
      );
      eq(
        await api.evalPage('document.getElementById("lks-emotion-enabled").checked'),
        true,
        "设置不应被模型字段修改"
      );
    });
  } finally {
    fs.writeFileSync(
      OUT,
      JSON.stringify(
        {
          at: new Date().toISOString(),
          results: RESULTS,
          counts: {
            PASS: RESULTS.filter((item) => item.status === "PASS").length,
            FAIL: RESULTS.filter((item) => item.status === "FAIL").length,
            BLOCKED: RESULTS.filter((item) => item.status === "BLOCKED").length,
          },
        },
        null,
        2
      )
    );
    await close(api);
    await mockAgent.close();
  }

  const failed = RESULTS.filter((item) => item.status !== "PASS");
  console.log("\n================ SUMMARY ================");
  RESULTS.forEach((item) => console.log(item.status + "  " + item.name));
  console.log(
    "PASS=" +
      RESULTS.filter((item) => item.status === "PASS").length +
      " FAIL=" +
      failed.length
  );
  if (failed.length) process.exitCode = 1;
}

main().catch(async (error) => {
  console.error(error);
  try {
    await close(api);
  } catch (_) {}
  try {
    await mockAgent.close();
  } catch (_) {}
  process.exitCode = 1;
});
