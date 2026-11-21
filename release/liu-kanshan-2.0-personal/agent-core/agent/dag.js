/**
 * Agent DAG 能力：依赖归一、校验与 ready/blocked 计算。
 *
 * 这里只做确定性的结构计算，不执行工具。Runtime 负责执行与持久化。
 * 旧计划没有 depends_on 时，由调用方选择顺序链；本模块不自动并行化旧任务。
 */

const TERMINAL_BLOCKING = new Set(["failed", "cancelled", "skipped", "blocked"]);

export function normalizeDependsOn(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const result = [];
  for (const item of value) {
    const id = String(item || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function cycleNodes(steps) {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const state = new Map();
  const stack = [];
  const cycle = [];

  function visit(id) {
    if (cycle.length) return true;
    const current = state.get(id) || 0;
    if (current === 1) {
      const start = stack.indexOf(id);
      cycle.push(...stack.slice(Math.max(0, start)), id);
      return true;
    }
    if (current === 2) return false;
    state.set(id, 1);
    stack.push(id);
    for (const dep of byId.get(id)?.depends_on || []) {
      if (byId.has(dep) && visit(dep)) return true;
    }
    stack.pop();
    state.set(id, 2);
    return false;
  }

  for (const step of steps) {
    if (visit(step.id)) break;
  }
  return cycle;
}

export function validateDag(steps) {
  if (!Array.isArray(steps) || steps.length === 0) {
    return { ok: false, error: { code: "DAG_EMPTY", message: "执行计划没有步骤" } };
  }
  const ids = new Set();
  for (const step of steps) {
    if (!step || typeof step.id !== "string" || !step.id.trim()) {
      return { ok: false, error: { code: "DAG_STEP_ID", message: "步骤缺少稳定 ID" } };
    }
    if (ids.has(step.id)) {
      return { ok: false, error: { code: "DAG_DUPLICATE_ID", message: `步骤 ID 重复：${step.id}` } };
    }
    ids.add(step.id);
  }
  for (const step of steps) {
    const deps = normalizeDependsOn(step.depends_on);
    for (const dep of deps) {
      if (dep === step.id) {
        return { ok: false, error: { code: "DAG_SELF_DEPENDENCY", message: `步骤 ${step.id} 依赖自身` } };
      }
      if (!ids.has(dep)) {
        return { ok: false, error: { code: "DAG_UNKNOWN_DEPENDENCY", message: `步骤 ${step.id} 依赖不存在的 ${dep}` } };
      }
    }
  }
  const cycle = cycleNodes(steps.map((step) => ({ ...step, depends_on: normalizeDependsOn(step.depends_on) })));
  if (cycle.length) {
    return { ok: false, error: { code: "DAG_CYCLE", message: `存在循环依赖：${cycle.join(" → ")}` } };
  }
  return { ok: true, error: null };
}

/**
 * 保守依赖：按原计划顺序串行。用于旧任务 / 没有显式依赖的模型计划。
 * 最终整理步骤显式依赖全部工具步骤，而非只依赖前一个。
 */
export function sequentialDependencies(steps) {
  const normalized = steps.map((step, index) => ({
    ...step,
    depends_on: normalizeDependsOn(step.depends_on),
    __index: index,
  }));
  // 旧计划没有依赖信息：按原计划顺序建立单链，保持旧版“前一步失败即停止”的语义。
  // 显式依赖由 Plan/Planner 提供；这里不擅自并行化，也不改变显式 DAG。
  const hasExplicit = normalized.some((step) => step.depends_on.length > 0);
  if (!hasExplicit) {
    let previous = null;
    for (const step of normalized) {
      step.depends_on = previous ? [previous.id] : [];
      previous = step;
    }
  }
  const tools = normalized.filter((step) => step.tool);
  const finals = normalized.filter((step) => !step.tool);
  const toolIds = tools.map((step) => step.id);
  for (const final of finals) {
    if (!final.depends_on.length && toolIds.length) final.depends_on = [...toolIds];
  }
  return normalized.map(({ __index, ...step }) => step);
}

export function initialStatus(step) {
  return normalizeDependsOn(step.depends_on).length ? "blocked" : "ready";
}

function dependencyFailure(steps, step) {
  const byId = new Map(steps.map((item) => [item.id, item]));
  for (const depId of normalizeDependsOn(step.depends_on)) {
    const dep = byId.get(depId);
    if (dep && TERMINAL_BLOCKING.has(dep.status)) return dep;
  }
  return null;
}

/**
 * 重新计算 pending/ready/blocked 节点状态。
 * 返回副本，调用方负责持久化变化。
 */
export function computeDagStates(steps) {
  const normalized = steps.map((step) => ({
    ...step,
    depends_on: normalizeDependsOn(step.depends_on),
    status: String(step.status || "pending"),
  }));
  const byId = new Map(normalized.map((step) => [step.id, step]));
  for (const step of normalized) {
    if (!["pending", "ready", "blocked"].includes(step.status)) continue;
    const failedDep = dependencyFailure(normalized, step);
    if (failedDep) {
      step.status = "blocked";
      step.blocked_reason = `依赖步骤${failedDep.id}未完成（${failedDep.status}）`;
      step.error = step.error || step.blocked_reason;
      continue;
    }
    const allDone = step.depends_on.every((id) => byId.get(id)?.status === "completed");
    if (allDone) {
      step.status = "ready";
      step.blocked_reason = "";
    } else {
      step.status = "blocked";
      step.blocked_reason = step.depends_on.filter((id) => byId.get(id)?.status !== "completed")
        .map((id) => `${id}:${byId.get(id)?.status || "missing"}`)
        .join("，");
    }
  }
  return normalized;
}

export function readySteps(steps) {
  return computeDagStates(steps).filter((step) => step.status === "ready");
}

export function summarizeDag(steps) {
  const states = computeDagStates(steps);
  const counts = {};
  for (const step of states) counts[step.status] = (counts[step.status] || 0) + 1;
  return {
    counts,
    ready: states.filter((step) => step.status === "ready").map((step) => step.id),
    blocked: states.filter((step) => step.status === "blocked").map((step) => step.id),
    nodes: states.map((step) => ({
      id: step.id,
      title: step.title,
      tool: step.tool,
      status: step.status,
      depends_on: step.depends_on,
      blocked_reason: step.blocked_reason || "",
    })),
  };
}

export function cancelRemainingSteps(steps) {
  return steps.map((step) => {
    if (["completed", "failed", "cancelled", "skipped"].includes(step.status)) return step;
    if (step.status === "running") {
      return { ...step, status: "cancelled", error: "任务已取消，当前工具执行被中断" };
    }
    return { ...step, status: "cancelled", error: "任务已取消，未执行" };
  });
}
