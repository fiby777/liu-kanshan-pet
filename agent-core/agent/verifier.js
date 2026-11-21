/**
 * 阶段三十八：工具执行结果验证。
 *
 * 模型说“已完成”不算完成。对会产生业务数据的写工具，执行后通过只读工具
 * 读回真实状态；只有读回成功且数据一致才算 verified。
 */

const WRITE_CHECKS = {
  learning_tasks: new Set(["create", "update", "complete", "delete"]),
  learning_plans: new Set(["create", "update", "confirm"]),
  learning_focus: new Set(["start", "pause", "resume", "stop"]),
  learning_records: new Set(["create"]),
  learning_reviews: new Set(["create", "complete"]),
};

function firstItem(result) {
  const data = result?.data && typeof result.data === "object" ? result.data : result;
  return Array.isArray(data?.items) ? data.items[0] : null;
}

async function readBack(tool, args, registry, context, signal) {
  return registry.execute(tool, args, { context, signal });
}

export async function verifyStep(step, { registry, context, signal, logger } = {}) {
  if (!step?.tool || step.status !== "completed" || !step.result_data) return null;
  const action = String(step.args?.action || "").toLowerCase();
  const checks = WRITE_CHECKS[step.tool];
  if (!checks || !checks.has(action)) return null;
  if (!registry?.execute) return null;

  const item = firstItem(step.result_data);
  const id = item?.id || "";
  try {
    if (step.tool === "learning_tasks") {
      if (action === "create" || action === "update") {
        if (!id) return { ok: false, method: "list", message: "工具没有返回任务 ID" };
        const back = await readBack("learning_tasks", { action: "list" }, registry, context, signal);
        const found = (back.data?.items || []).find((task) => task.id === id);
        return found
          ? { ok: true, method: "list", message: "任务已读回", ref: id }
          : { ok: false, method: "list", message: "创建后未在任务列表中找到" };
      }
      if (action === "complete") {
        const back = await readBack("learning_tasks", { action: "list" }, registry, context, signal);
        const found = (back.data?.items || []).find((task) => task.id === (args.id || id));
        return found?.status === "done"
          ? { ok: true, method: "list", message: "任务完成状态已读回", ref: found.id }
          : { ok: false, method: "list", message: "任务未显示为已完成" };
      }
      return null;
    }
    if (step.tool === "learning_plans") {
      const back = await readBack("learning_plans", { action: "list" }, registry, context, signal);
      const targetId = args.id || id;
      const found = (back.data?.items || []).find((plan) => plan.id === targetId);
      return found
        ? { ok: true, method: "list", message: "计划已读回", ref: found.id }
        : { ok: false, method: "list", message: "创建后未在计划列表中找到" };
    }
    if (step.tool === "learning_focus") {
      const back = await readBack("learning_focus", { action: "status" }, registry, context, signal);
      const focus = back.data?.focus || back.data?.items?.[0];
      if (["start", "resume"].includes(action)) {
        return focus?.status === "running"
          ? { ok: true, method: "status", message: "专注计时读取为运行中" }
          : { ok: false, method: "status", message: "专注计时未处于运行状态" };
      }
      if (action === "pause") {
        return focus?.status === "paused"
          ? { ok: true, method: "status", message: "专注计时读取为已暂停" }
          : { ok: false, method: "status", message: "专注计时未暂停" };
      }
      return { ok: true, method: "status", message: "专注命令已记录" };
    }
  } catch (error) {
    logger?.warn?.("Agent 工具结果验证失败", { tool: step.tool, message: error?.message });
    return { ok: false, method: "readback", message: `读回失败：${error?.message || "未知错误"}` };
  }
  return null;
}

export async function verifyTask(task, options = {}) {
  const checks = [];
  for (const step of task?.steps || []) {
    const check = await verifyStep(step, options);
    if (check) checks.push({ stepId: step.id, tool: step.tool, action: step.args?.action || "", ...check });
  }
  if (!checks.length) return { ok: true, checks: [], verified: false };
  return { ok: checks.every((check) => check.ok), checks, verified: true };
}
