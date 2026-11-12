/**
 * 知乎额度监控单元测试。
 * 使用注入的假时钟，不需要真的等 5 分钟。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { createQuotaMonitor, shouldUseZhihu } from "../quota-monitor.js";
import { AppError, ERROR_CODES } from "../providers/errors.js";

function createClock(start = 1_000_000) {
  let current = start;
  return {
    now: () => current,
    advance(ms) {
      current += ms;
    },
  };
}

test("额度大于阈值时允许使用知乎", async () => {
  const clock = createClock();
  const monitor = createQuotaMonitor({
    getQuota: async () => ({ remaining: 51 }),
    now: clock.now,
  });
  assert.equal(await monitor.shouldUseZhihu(), true);
});

test("额度恰好等于阈值时不使用知乎", async () => {
  const clock = createClock();
  const monitor = createQuotaMonitor({
    getQuota: async () => ({ remaining: 50 }),
    now: clock.now,
  });
  assert.equal(await monitor.shouldUseZhihu(), false);
});

test("额度低于阈值时不使用知乎", async () => {
  const clock = createClock();
  const monitor = createQuotaMonitor({
    getQuota: async () => ({ remaining: 3 }),
    now: clock.now,
  });
  assert.equal(await monitor.shouldUseZhihu(), false);
});

test("阈值可以通过参数覆盖", async () => {
  const clock = createClock();
  const monitor = createQuotaMonitor({
    getQuota: async () => ({ remaining: 10 }),
    threshold: 5,
    now: clock.now,
  });
  assert.equal(await monitor.shouldUseZhihu(), true);
});

test("成功查询后缓存 5 分钟，缓存期内不重复查询", async () => {
  const clock = createClock();
  let calls = 0;
  const monitor = createQuotaMonitor({
    getQuota: async () => {
      calls += 1;
      return { remaining: 900 };
    },
    now: clock.now,
  });

  assert.equal(await monitor.shouldUseZhihu(), true);
  clock.advance(299_999);
  assert.equal(await monitor.shouldUseZhihu(), true);
  assert.equal(calls, 1, "缓存有效期内不应再调用额度接口");

  const status = monitor.getStatus();
  assert.equal(status.status, "ok");
  assert.equal(status.remaining, 900);
  assert.equal(status.querying, false);
});

test("缓存过期后会重新查询", async () => {
  const clock = createClock();
  let calls = 0;
  const monitor = createQuotaMonitor({
    getQuota: async () => {
      calls += 1;
      return { remaining: calls === 1 ? 900 : 0 };
    },
    now: clock.now,
  });

  assert.equal(await monitor.shouldUseZhihu(), true);
  clock.advance(5 * 60 * 1000);
  assert.equal(await monitor.shouldUseZhihu(), false, "第二次查询额度为 0，应跳过知乎");
  assert.equal(calls, 2);
});

test("查询失败时按 fail-open 允许尝试，但状态保持未知", async () => {
  const clock = createClock();
  const monitor = createQuotaMonitor({
    getQuota: async () => {
      throw new AppError("额度接口超时", ERROR_CODES.TIMEOUT, { provider: "zhihu" });
    },
    now: clock.now,
  });

  assert.equal(await monitor.shouldUseZhihu(), true);

  const status = monitor.getStatus();
  assert.equal(status.status, "unknown");
  assert.equal(status.remaining, null, "失败时绝不能伪造额度数字");
  assert.equal(status.errorCode, ERROR_CODES.TIMEOUT);
});

test("失败结果短缓存 30 秒，期间不重复请求", async () => {
  const clock = createClock();
  let calls = 0;
  const monitor = createQuotaMonitor({
    getQuota: async () => {
      calls += 1;
      throw new Error("network down");
    },
    now: clock.now,
  });

  assert.equal(await monitor.shouldUseZhihu(), true);
  clock.advance(29_999);
  assert.equal(await monitor.shouldUseZhihu(), true);
  assert.equal(calls, 1, "失败缓存有效期内不应重复查询");

  clock.advance(1);
  assert.equal(await monitor.shouldUseZhihu(), true);
  assert.equal(calls, 2, "失败缓存过期后应重新查询");
});

test("额度字段缺失或非数字视为查询失败，不猜测额度", async () => {
  const clock = createClock();
  for (const quota of [{}, { remaining: null }, { remaining: "abc" }, { remaining: Number.NaN }]) {
    const monitor = createQuotaMonitor({
      getQuota: async () => quota,
      now: clock.now,
    });
    assert.equal(await monitor.shouldUseZhihu(), true);
    const status = monitor.getStatus();
    assert.equal(status.status, "unknown");
    assert.equal(status.remaining, null);
  }
});

test("并发调用共享同一个进行中的查询 Promise", async () => {
  const clock = createClock();
  let calls = 0;
  let resolveQuota;
  const monitor = createQuotaMonitor({
    getQuota: () => {
      calls += 1;
      return new Promise((resolve) => {
        resolveQuota = resolve;
      });
    },
    now: clock.now,
  });

  const first = monitor.shouldUseZhihu();
  const second = monitor.shouldUseZhihu();
  const third = monitor.shouldUseZhihu();
  assert.equal(calls, 1, "并发期间只能发起一次额度查询");

  resolveQuota({ remaining: 120 });
  assert.deepEqual(await Promise.all([first, second, third]), [true, true, true]);
  assert.equal(calls, 1);
});

test("查询进行中时 getStatus 标记 querying", async () => {
  const clock = createClock();
  let resolveQuota;
  const monitor = createQuotaMonitor({
    getQuota: () => new Promise((resolve) => {
      resolveQuota = resolve;
    }),
    now: clock.now,
  });

  const pending = monitor.shouldUseZhihu();
  assert.equal(monitor.getStatus().querying, true);
  resolveQuota({ remaining: 80 });
  await pending;
  assert.equal(monitor.getStatus().querying, false);
});

test("初始状态为未知，未查询时不允许伪造额度", () => {
  const monitor = createQuotaMonitor({ getQuota: async () => ({ remaining: 1 }) });
  const status = monitor.getStatus();
  assert.equal(status.status, "unknown");
  assert.equal(status.remaining, null);
  assert.equal(status.checkedAt, null);
});

test("缺少 getQuota 时创建监控直接失败", () => {
  assert.throws(
    () => createQuotaMonitor({ getQuota: null }),
    (error) => error.code === ERROR_CODES.INTERNAL_ERROR,
  );
});

test("生产环境导出 shouldUseZhihu 函数", () => {
  assert.equal(typeof shouldUseZhihu, "function");
});
