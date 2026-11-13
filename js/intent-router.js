/**
 * 阶段十二：前端意图路由。
 *
 * 只做三件事：
 * 1. 用本地规则识别意图（必要时由调用方提供模型辅助结果）。
 * 2. 明确的本地功能直接调用已有模块，不经过模型。
 * 3. 需要确认的操作先确认；不明确时只问一个最关键的澄清问题。
 *
 * 本模块不直接操作 DOM、不读写 storage，具体动作由 actions 注入，便于测试。
 */
(function (global) {
  "use strict";

  const LOCAL_INTENTS = new Set([
    "task_create",
    "task_update",
    "task_query",
    "task_delete",
    "pomodoro_start",
    "pomodoro_pause",
    "pomodoro_stop",
    "pomodoro_status",
    "note_save",
    "emotion_checkin",
  ]);

  const CONFIRM_RE = /^(确认|确定|是的|对|可以|执行|删吧|好)$/;
  const CANCEL_RE = /^(取消|算了|不要|别删|不删|停止)$/;
  const READING_HINT =
    "先打开一篇知乎文章，在「页面辅助」里读取后，我才能帮你总结或讨论它。";

  function normalizeText(value) {
    return String(value == null ? "" : value).trim();
  }

  function createIntentRouter(options = {}) {
    const engine = options.engine || global.LiuKanshanIntentEngine;
    const actions = options.actions || {};
    const now = typeof options.now === "function" ? options.now : () => Date.now();
    const confirmTimeoutMs =
      Number.isInteger(options.confirmTimeoutMs) && options.confirmTimeoutMs > 0
        ? options.confirmTimeoutMs
        : 60000;

    let pending = null;

    function handled(reply, petState, intent, extra = {}) {
      return {
        handled: true,
        reply,
        petState: petState || "happy_wave",
        intent: intent || null,
        ...extra,
      };
    }

    function clearPending() {
      pending = null;
    }

    function takePending() {
      if (!pending) return null;
      if (now() - pending.at > confirmTimeoutMs) {
        pending = null;
        return null;
      }
      const current = pending;
      pending = null;
      return current;
    }

    async function runAction(name, payload = {}) {
      const action = actions[name];
      if (typeof action !== "function") {
        return {
          ok: false,
          reply: "这个功能现在还没有接上，我暂时不能执行。",
          petState: "worried_hold",
        };
      }
      try {
        const result = await action(payload);
        if (result && typeof result === "object") {
          return {
            ok: result.ok !== false,
            reply: normalizeText(result.reply) || "已经处理好了。",
            petState: result.petState || "happy_wave",
            data: result.data,
          };
        }
        return { ok: true, reply: normalizeText(result) || "已经处理好了。", petState: "happy_wave" };
      } catch (error) {
        return {
          ok: false,
          reply: "操作没有完成，请稍后再试。",
          petState: "worried_hold",
          error,
        };
      }
    }

    function pendingDeleteReply(payload) {
      const name = payload.targetKeyword
        ? `「${payload.targetKeyword}」`
        : payload.targetIndex
          ? `第 ${payload.targetIndex} 条任务`
          : "这条任务";
      pending = {
        type: "task_delete",
        payload,
        at: now(),
      };
      return handled(
        `要删除${name}吗？回复“确认”执行，回复“取消”放弃。`,
        "worried_hold",
        "task_delete",
        { requiresConfirmation: true }
      );
    }

    async function handleLocal(intent, text, context) {
      const entities = intent.entities || {};
      switch (intent.intent) {
        case "task_create": {
          if (!entities.text) {
            return handled(
              "要创建什么任务？可以这样说：“创建一个任务：复习高数”。",
              "observing",
              intent.intent
            );
          }
          const result = await runAction("addTask", { text: entities.text });
          return handled(result.reply, result.petState, intent.intent, { action: "task_create" });
        }
        case "task_query": {
          const result = await runAction("queryTasks");
          return handled(result.reply, result.petState, intent.intent, { action: "task_query" });
        }
        case "task_update": {
          if (!entities.text) {
            return handled(
              "要把任务改成什么？例如：“把今天的任务改成复习电路”。",
              "observing",
              intent.intent
            );
          }
          const result = await runAction("updateTask", {
            text: entities.text,
            targetIndex: entities.targetIndex,
            targetKeyword: entities.targetKeyword,
          });
          return handled(result.reply, result.petState, intent.intent, { action: "task_update" });
        }
        case "task_delete": {
          if (entities.all) {
            return handled(
              "批量删除风险比较高，请在今日任务列表里逐条删除；我可以帮你删指定的一条。",
              "worried_hold",
              intent.intent
            );
          }
          if (!entities.targetKeyword && !entities.targetIndex) {
            return handled(
              "要删除哪一条任务？可以说任务内容，或“删除第 2 条任务”。",
              "observing",
              intent.intent
            );
          }
          return pendingDeleteReply(entities);
        }
        case "pomodoro_start": {
          const minutes = Number.isInteger(entities.minutes) ? entities.minutes : 25;
          const result = await runAction("startPomodoro", { minutes });
          return handled(result.reply, result.petState, intent.intent, { action: "pomodoro_start" });
        }
        case "pomodoro_pause": {
          const result = await runAction("pausePomodoro");
          return handled(result.reply, result.petState, intent.intent, { action: "pomodoro_pause" });
        }
        case "pomodoro_stop": {
          const result = await runAction("stopPomodoro");
          return handled(result.reply, result.petState, intent.intent, { action: "pomodoro_stop" });
        }
        case "pomodoro_status": {
          const result = await runAction("pomodoroStatus");
          return handled(result.reply, result.petState, intent.intent, { action: "pomodoro_status" });
        }
        case "note_save": {
          if (!entities.text) {
            return handled(
              "要记下什么？可以这样说：“记一张纸条：今天学到的最小必要知识”。",
              "observing",
              intent.intent
            );
          }
          const result = await runAction("saveNote", { text: entities.text });
          return handled(result.reply, result.petState, intent.intent, { action: "note_save" });
        }
        case "emotion_checkin": {
          const result = await runAction("checkinMood", { text });
          return handled(result.reply, result.petState, intent.intent, { action: "emotion_checkin" });
        }
        default:
          return null;
      }
    }

    /**
     * @param {string} text 用户原始输入
     * @param {object} context { hasReading, readingTitle, pomodoroRunning, taskCount, recentTask, mood }
     * @returns {Promise<{handled:boolean, reply?:string, petState?:string, intent?:object, action?:string}>}
     */
    async function route(text, context = {}) {
      const value = normalizeText(text);
      if (!value) return { handled: false };

      // 待确认操作优先处理，避免用户下一句“确认”被当成新意图。
      if (pending) {
        if (CANCEL_RE.test(value)) {
          clearPending();
          return handled("好，已经取消，没有删除。", "idle", null);
        }
        if (CONFIRM_RE.test(value)) {
          const current = takePending();
          if (!current) {
            return handled("这次确认已经过期了；需要删除的话请重新告诉我。", "observing", null);
          }
          const result = await runAction("deleteTask", current.payload);
          return handled(result.reply, result.petState, null, {
            action: "task_delete",
            confirmed: true,
          });
        }
        // 用户说了别的内容：放弃旧确认，按新消息重新识别。
        clearPending();
      }

      if (!engine || typeof engine.recognizeIntent !== "function") {
        return { handled: false };
      }
      const ready = typeof engine.ready === "function" ? await engine.ready() : true;
      if (!ready) return { handled: false };

      const intent = engine.recognizeIntent(value, context);

      if (intent.intent === "unsupported") {
        return handled(
          "这个我暂时做不到；我可以帮你聊天、学习、读文章、管理任务和番茄钟。",
          "observing",
          intent
        );
      }

      if (intent.category === "reading" && context.hasReading !== true) {
        return handled(READING_HINT, "observing", intent);
      }

      if (intent.intent === "ambiguous") {
        return handled(
          "我还不太确定你想做什么：是想聊聊天、问个问题，还是操作今日任务/番茄钟？",
          "observing",
          intent,
          { clarify: true }
        );
      }

      if (LOCAL_INTENTS.has(intent.intent)) {
        if (intent.ambiguous || intent.confidence < 0.55) {
          return handled(
            "我大概听懂了，但还不敢直接操作。可以说得更明确一点吗？比如“创建一个任务：复习高数”。",
            "observing",
            intent,
            { clarify: true }
          );
        }
        const result = await handleLocal(intent, value, context);
        if (result) return result;
      }

      return { handled: false, intent };
    }

    return {
      route,
      getPending: () => (pending ? { ...pending } : null),
      clearPending,
    };
  }

  global.LiuKanshanIntentRouter = { createIntentRouter };
})(window);
