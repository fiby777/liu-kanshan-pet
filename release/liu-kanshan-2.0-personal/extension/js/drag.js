/**
 * 刘看山桌宠 - 自由拖动控制器
 *
 * 只负责桌宠最外层容器的 left/top 和位置持久化；
 * 角色呼吸、眨眼、姿态动画仍由内层 .lks-pet-float 负责。
 */
(() => {
  "use strict";

  const DRAG_THRESHOLD = 5;
  const SAFE_MARGIN = 8;
  const CLICK_SUPPRESS_MS = 350;

  function clamp(value, min, max) {
    if (max < min) return min;
    return Math.min(max, Math.max(min, value));
  }

  function create(options = {}) {
    const host = options.host;
    const handle = options.handle;
    if (!host || !handle) {
      throw new Error("拖动控制器缺少 host 或 handle");
    }

    const threshold = Number(options.threshold) || DRAG_THRESHOLD;
    const margin = Number.isFinite(options.margin) ? options.margin : SAFE_MARGIN;
    const loadPosition = options.loadPosition;
    const savePosition = options.savePosition;
    const clearPosition = options.clearPosition;
    const onMove = typeof options.onMove === "function" ? options.onMove : null;
    const onDragStart =
      typeof options.onDragStart === "function" ? options.onDragStart : null;
    const onDragEnd =
      typeof options.onDragEnd === "function" ? options.onDragEnd : null;
    const onResize =
      typeof options.onResize === "function" ? options.onResize : null;

    let custom = false;
    let drag = null;
    let frame = null;
    let pending = null;
    let suppressClick = false;
    let suppressUntil = 0;
    let destroyed = false;

    function viewport() {
      return {
        width: window.innerWidth || document.documentElement.clientWidth || 0,
        height: window.innerHeight || document.documentElement.clientHeight || 0,
      };
    }

    function readRect() {
      const rect = host.getBoundingClientRect();
      return {
        x: rect.left,
        y: rect.top,
        width: rect.width || host.offsetWidth || 128,
        height: rect.height || host.offsetHeight || 128,
      };
    }

    function bounds() {
      const view = viewport();
      const rect = readRect();
      return {
        minX: margin,
        maxX: view.width - rect.width - margin,
        minY: margin,
        maxY: view.height - rect.height - margin,
      };
    }

    function position() {
      return readRect();
    }

    function applyCustom(x, y) {
      const box = bounds();
      const nextX = Math.round(clamp(x, box.minX, box.maxX));
      const nextY = Math.round(clamp(y, box.minY, box.maxY));
      host.style.left = nextX + "px";
      host.style.top = nextY + "px";
      host.style.right = "auto";
      host.style.bottom = "auto";
      custom = true;
      return { x: nextX, y: nextY, custom: true };
    }

    function notifyMove(pos) {
      if (onMove) {
        onMove({
          x: Math.round(pos.x),
          y: Math.round(pos.y),
          custom,
          dragging: Boolean(drag && drag.moved),
        });
      }
    }

    function flush() {
      frame = null;
      if (!pending) return;
      const next = applyCustom(pending.x, pending.y);
      pending = null;
      notifyMove(next);
    }

    function queuePosition(x, y) {
      pending = { x: x, y: y };
      if (frame === null) {
        frame = window.requestAnimationFrame(flush);
      }
    }

    function cancelFrame() {
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
        frame = null;
      }
      pending = null;
    }

    function markClickSuppressed() {
      suppressClick = true;
      suppressUntil = performance.now() + CLICK_SUPPRESS_MS;
    }

    function beginDrag(event) {
      if (destroyed || event.button !== 0 || event.isPrimary === false) return;
      if (drag) return;
      const rect = readRect();
      if (!rect.width || !rect.height) return;
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        left: rect.x,
        top: rect.y,
        lastX: rect.x,
        lastY: rect.y,
        moved: false,
      };
      try {
        handle.setPointerCapture(event.pointerId);
      } catch (error) {
        /* 某些环境不支持 pointer capture，仍可用 window 事件兜底 */
      }
    }

    function moveDrag(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < threshold) return;
        drag.moved = true;
        handle.classList.add("is-dragging");
        markClickSuppressed();
        if (onDragStart) onDragStart();
      }
      if (event.cancelable) event.preventDefault();
      const box = bounds();
      const nextX = clamp(drag.left + dx, box.minX, box.maxX);
      const nextY = clamp(drag.top + dy, box.minY, box.maxY);
      drag.lastX = nextX;
      drag.lastY = nextY;
      queuePosition(nextX, nextY);
    }

    function cleanupDrag() {
      if (!drag) return null;
      const finished = drag;
      drag = null;
      handle.classList.remove("is-dragging");
      try {
        if (handle.hasPointerCapture(finished.pointerId)) {
          handle.releasePointerCapture(finished.pointerId);
        }
      } catch (error) {
        /* ignore */
      }
      return finished;
    }

    function endDrag(event) {
      if (!drag || (event && event.pointerId !== drag.pointerId)) return;
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
        frame = null;
      }
      if (pending) {
        const next = applyCustom(pending.x, pending.y);
        pending = null;
        notifyMove(next);
      }
      const finished = cleanupDrag();
      if (!finished || !finished.moved) return;
      if (event && event.cancelable) event.preventDefault();
      markClickSuppressed();
      if (onDragEnd) onDragEnd(position());
      if (typeof savePosition === "function") {
        const rect = position();
        Promise.resolve(
          savePosition({
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            positionMode: "fixed",
          })
        ).catch(() => {});
      }
    }

    function cancelDrag(event) {
      if (!drag || (event && event.pointerId !== drag.pointerId)) return;
      const wasMoved = drag.moved;
      const startX = drag.left;
      const startY = drag.top;
      cancelFrame();
      cleanupDrag();
      if (wasMoved) {
        const next = applyCustom(startX, startY);
        notifyMove(next);
        markClickSuppressed();
      }
    }

    function onPointerDown(event) {
      beginDrag(event);
    }

    function onPointerMove(event) {
      moveDrag(event);
    }

    function onPointerUp(event) {
      endDrag(event);
    }

    function onPointerCancel(event) {
      cancelDrag(event);
    }

    function onLostPointerCapture(event) {
      if (drag && event.pointerId === drag.pointerId) cancelDrag(event);
    }

    function onClickCapture(event) {
      if (suppressClick || performance.now() < suppressUntil) {
        event.preventDefault();
        event.stopImmediatePropagation();
        suppressClick = false;
        suppressUntil = 0;
      }
    }

    function onWindowBlur() {
      if (drag) cancelDrag();
    }

    function onWindowResize() {
      if (destroyed) return;
      if (!custom) {
        if (onResize) onResize(position());
        return;
      }
      if (drag) return;
      const rect = position();
      const box = bounds();
      const nextX = clamp(rect.x, box.minX, box.maxX);
      const nextY = clamp(rect.y, box.minY, box.maxY);
      if (Math.round(nextX) !== Math.round(rect.x) || Math.round(nextY) !== Math.round(rect.y)) {
        const next = applyCustom(nextX, nextY);
        notifyMove(next);
        if (typeof savePosition === "function") {
          Promise.resolve(
            savePosition({
              x: next.x,
              y: next.y,
              positionMode: "fixed",
            })
          ).catch(() => {});
        }
      } else if (onResize) {
        onResize(rect);
      }
    }

    handle.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerCancel, true);
    handle.addEventListener("click", onClickCapture, true);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("resize", onWindowResize);

    async function init() {
      if (typeof loadPosition !== "function") return;
      try {
        const saved = await loadPosition();
        if (!saved || !Number.isFinite(Number(saved.x)) || !Number.isFinite(Number(saved.y))) {
          return;
        }
        const box = bounds();
        const x = clamp(Number(saved.x), box.minX, box.maxX);
        const y = clamp(Number(saved.y), box.minY, box.maxY);
        const next = applyCustom(x, y);
        if (Math.round(x) !== Math.round(Number(saved.x)) || Math.round(y) !== Math.round(Number(saved.y))) {
          if (typeof savePosition === "function") {
            savePosition({ x: next.x, y: next.y, positionMode: "fixed" }).catch(() => {});
          }
        }
        notifyMove(next);
      } catch (error) {
        /* 位置损坏时继续使用默认右下角 */
      }
    }

    async function reset() {
      cancelFrame();
      cleanupDrag();
      custom = false;
      host.style.left = "";
      host.style.top = "";
      host.style.right = "";
      host.style.bottom = "";
      suppressClick = false;
      suppressUntil = 0;
      if (typeof clearPosition === "function") {
        try {
          await clearPosition();
        } catch (error) {
          /* ignore */
        }
      }
      const rect = position();
      notifyMove(rect);
      if (onResize) onResize(rect);
    }

    function destroy() {
      destroyed = true;
      cancelFrame();
      cleanupDrag();
      handle.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", onPointerCancel, true);
      handle.removeEventListener("click", onClickCapture, true);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("resize", onWindowResize);
    }

    return {
      init,
      reset,
      destroy,
      position,
      isCustom: () => custom,
      isDragging: () => Boolean(drag && drag.moved),
      resetClickSuppression() {
        suppressClick = false;
        suppressUntil = 0;
      },
    };
  }

  window.LiuKanshanDrag = { create };
})();
