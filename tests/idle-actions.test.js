/* 阶段十九：自然待机调度器单元测试（Node，无 DOM）。 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const idle = require("../js/idle-actions.js");
const animationApi = require("../js/animation-controller.js");

function makeHarness(options = {}) {
  let now = options.now || 0;
  const timers = [];
  let nextTimerId = 1;
  const calls = [];
  const animation = {
    play(item) {
      calls.push(item);
      return { accepted: options.accept !== false, blocked: options.accept === false ? "test" : "" };
    },
    getBase() {
      return options.base || { pose: "idle", priority: 10 };
    },
  };
  const manager = idle.create({
    animation,
    settings: options.settings,
    now: () => now,
    random: options.random || (() => 0.5),
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.push({ id, fn, ms, at: now + ms });
      return id;
    },
    clearTimeout(id) {
      const index = timers.findIndex((timer) => timer.id === id);
      if (index >= 0) timers.splice(index, 1);
    },
    reducedMotion: options.reducedMotion || (() => false),
  });
  return {
    manager,
    animation,
    calls,
    timers,
    advance(ms) {
      now += ms;
    },
    now: () => now,
  };
}

test("注册表包含唯一 ID、合法动画与完整调度字段", () => {
  const ids = new Set();
  const allowed = new Set(animationApi.ANIMATIONS);
  assert.ok(idle.ACTIONS.length >= 6);
  for (const action of idle.ACTIONS) {
    assert.ok(!ids.has(action.actionId), "重复 actionId: " + action.actionId);
    ids.add(action.actionId);
    assert.ok(allowed.has(action.animation), "未知动画: " + action.animation);
    assert.ok(action.duration >= 800 && action.duration <= 6000);
    assert.ok(action.cooldown >= 0);
    assert.ok(action.weight > 0);
    assert.ok(Array.isArray(action.scenes) && action.scenes.length > 0);
    assert.equal(typeof action.interruptible, "boolean");
  }
});

test("设置归一化：非法值回退默认，随机动作可关闭", () => {
  assert.deepEqual(idle.normalizeSettings({ enabled: false, frequency: "x" }), {
    enabled: false,
    randomEnabled: true,
    intensity: "standard",
    frequency: "normal",
  });
  assert.equal(idle.normalizeSettings({ randomEnabled: false }).randomEnabled, false);
});

test("调度器只使用单一计时器，并执行一次注册动作", () => {
  const h = makeHarness();
  h.manager.start();
  assert.equal(h.timers.length, 1, "start 应只创建一个计时器");
  const result = h.manager.runNext();
  assert.equal(result.played, true);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].source, "idle");
  assert.ok(h.calls[0].animation !== "none");
  assert.equal(h.manager.getSnapshot().stats.played, 1);
  h.manager.stop();
});

test("专注/休息场景不调度，随机开关关闭也不调度", () => {
  const focus = makeHarness({ base: { pose: "focus", priority: 70 } });
  assert.equal(focus.manager.isActive(), false);
  assert.equal(focus.manager.runNext().played, false);
  focus.manager.stop();

  const off = makeHarness({ settings: { randomEnabled: false } });
  off.manager.start();
  assert.equal(off.manager.runNext().played, false);
  off.manager.stop();

  const manual = makeHarness();
  manual.manager.setScene("rest");
  assert.equal(manual.manager.runNext().played, false);
  manual.manager.stop();
});

test("点击反馈有节流，并优先于普通待机", () => {
  const h = makeHarness({ now: 1000 });
  h.manager.start();
  const first = h.manager.reactToClick({});
  assert.equal(first.accepted, true);
  const second = h.manager.reactToClick({});
  assert.equal(second.accepted, false);
  assert.equal(second.reason, "throttled");
  h.advance(1000);
  const third = h.manager.reactToClick({});
  assert.equal(third.accepted, true);
  assert.equal(h.calls.length, 2);
  h.manager.stop();
});

test("频率/强度只影响调度间隔并允许运行中更新", () => {
  const low = makeHarness({ settings: { frequency: "low", intensity: "low" } });
  low.manager.start();
  const lowDelay = low.manager.getSnapshot().nextInMs;
  low.manager.stop();

  const high = makeHarness({ settings: { frequency: "high", intensity: "high" } });
  high.manager.start();
  const highDelay = high.manager.getSnapshot().nextInMs;
  high.manager.stop();

  assert.ok(highDelay < lowDelay, "高频/高强度应缩短间隔");
  const updated = high.manager.configure({ frequency: "low" });
  assert.equal(updated.frequency, "low");
  high.manager.destroy();
});
