/**
 * 阶段十二：细粒度意图引擎测试。
 * 只验证本地规则与白名单，不调用模型。
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  INTENT_CATALOG,
  catalogForPrompt,
  getIntent,
  isValidTargetModule,
  listIntents,
  recognizeIntent,
  sanitizeExternalIntent,
  toLegacyIntent,
} from "../intent-engine.js";

test("意图目录：43 个意图、唯一 id、模块白名单有效", () => {
  const ids = listIntents();
  assert.equal(ids.length, 48);
  assert.equal(new Set(ids).size, 48);
  ids.forEach((id) => {
    const item = getIntent(id);
    assert.equal(typeof item.label, "string");
    assert.equal(isValidTargetModule(item.target_module), true);
    assert.ok(Array.isArray(item.keywords));
  });
  assert.equal(INTENT_CATALOG.version, 1);
});

test("规则识别：问候、任务、番茄钟、阅读与模糊", () => {
  assert.equal(recognizeIntent("你好").intent, "greeting");
  const create = recognizeIntent("帮我创建一个任务：复习高数");
  assert.equal(create.intent, "task_create");
  assert.equal(create.entities.text, "复习高数");
  assert.ok(create.confidence >= 0.9);

  assert.equal(recognizeIntent("今天有什么任务").intent, "task_query");
  assert.equal(recognizeIntent("开始番茄钟").intent, "pomodoro_start");
  assert.equal(recognizeIntent("暂停番茄钟").intent, "pomodoro_pause");
  assert.equal(recognizeIntent("删除所有任务").intent, "task_delete");
  assert.equal(recognizeIntent("删除所有任务").entities.all, true);
  assert.equal(recognizeIntent("帮我处理一下").intent, "ambiguous");
  assert.equal(recognizeIntent("下载视频").intent, "unsupported");
});

test("阅读上下文：有文章才高置信度，无文章时澄清", () => {
  const without = recognizeIntent("总结这篇文章");
  assert.equal(without.intent, "summarize_article");
  assert.equal(without.ambiguous, true);
  assert.ok(without.confidence <= 0.55);

  const withReading = recognizeIntent("总结这篇文章", {
    hasReading: true,
    readingTitle: "如何学习",
  });
  assert.equal(withReading.intent, "summarize_article");
  assert.equal(withReading.ambiguous, false);
  assert.ok(withReading.confidence >= 0.8);
});

test("任务实体：序号、关键词、批量与任务上下文", () => {
  const del = recognizeIntent("删除第 2 条任务", { taskCount: 3 });
  assert.equal(del.intent, "task_delete");
  assert.equal(del.entities.targetIndex, 2);
  assert.equal(del.requires_confirmation, true);

  const update = recognizeIntent("把今天的任务改成复习电路", {
    recentTask: "复习高数",
  });
  assert.equal(update.intent, "task_update");
  assert.equal(update.entities.text, "复习电路");
  assert.ok(update.confidence >= 0.7);
});

test("外部意图清洗：只接受白名单，模块与实体不可注入", () => {
  const safe = sanitizeExternalIntent({
    intent: "task_create",
    confidence: 2,
    target_module: "system.exec",
    entities: { text: "rm -rf" },
  });
  assert.equal(safe.intent, "task_create");
  assert.equal(safe.confidence, 1);
  assert.equal(safe.target_module, "local.tasks");
  assert.deepEqual(safe.entities, {});

  const unknown = sanitizeExternalIntent({ intent: "run_shell" });
  assert.equal(unknown.intent, "unknown");
  assert.equal(unknown.unknown, true);
});

test("旧意图映射：保持七类兼容", () => {
  assert.equal(toLegacyIntent("social"), "chat");
  assert.equal(toLegacyIntent("learning"), "study");
  assert.equal(toLegacyIntent("reading"), "study");
  assert.equal(toLegacyIntent("local_tasks"), "task");
  assert.equal(toLegacyIntent("local_pomodoro"), "timer");
  assert.equal(toLegacyIntent("local_notes"), "knowledge");
  assert.equal(toLegacyIntent("emotion"), "emotion");
  assert.equal(toLegacyIntent("other"), "unknown");
});

test("Prompt 目录只暴露白名单字段", () => {
  const text = catalogForPrompt();
  assert.ok(text.includes("task_create"));
  assert.ok(text.includes("summarize_article"));
  assert.ok(!text.includes("system.exec"));
  assert.ok(getIntent("task_create").requires_model === false);
});
