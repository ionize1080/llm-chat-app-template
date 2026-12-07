// The two docked panes share a width budget with the chat between them.
export function initPaneWidths(sidebar, canvas) {
  function pane(element, name, direction) {
    const key = "veaix-" + name + "-width";
    let preferred = 0;
    try { preferred = Number(localStorage.getItem(key)); } catch {}
    return {element, key, property:"--" + name + "-width", direction,
      handle:element.querySelector(".pane-resizer"), preferred:Number.isFinite(preferred) && preferred > 0 ? preferred : 0};
  }

  const left = pane(sidebar, "sidebar", 1), right = pane(canvas, "canvas", -1);
  const minChat = 370, minCanvas = 350;
  let drag = null;

  function size(pane, min, max, fallback) {
    const requested = drag?.pane === pane ? drag.current : pane.preferred || fallback;
    const width = Math.round(Math.max(min, Math.min(max, requested)));
    pane.element.style.setProperty(pane.property, width + "px");
    pane.handle.setAttribute("aria-valuemin", String(min));
    pane.handle.setAttribute("aria-valuemax", String(max));
    pane.handle.setAttribute("aria-valuenow", String(width));
    pane.handle.setAttribute("aria-valuetext", width + " 像素");
    return width;
  }

  function layout() {
    const viewport = document.documentElement.clientWidth;
    const docked = viewport >= 980 && !canvas.hidden && !canvas.classList.contains("expanded");
    if (drag && (viewport <= 760 || drag.pane === right && !docked)) finish(false);
    if (viewport <= 760) return;
    const available = viewport - minChat;
    const sideDefault = parseFloat(getComputedStyle(sidebar).getPropertyValue("--sidebar-default-width"));
    const sideWidth = size(left, 184, Math.min(640, available - (docked ? minCanvas : 0)), sideDefault);
    if (docked) size(right, minCanvas, Math.min(1200, available - sideWidth), Math.min(850, viewport * 0.38));
  }

  function remember(pane, width) {
    pane.preferred = width;
    try {
      if (width) localStorage.setItem(pane.key, String(width));
      else localStorage.removeItem(pane.key);
    } catch {}
  }

  function finish(commit) {
    if (!drag) return;
    const {pane, id, start} = drag;
    drag = null;
    const width = Number(pane.handle.getAttribute("aria-valuenow"));
    if (commit && width !== start) remember(pane, width);
    document.body.classList.remove("resizing-panes");
    pane.handle.classList.remove("dragging");
    if (pane.handle.hasPointerCapture(id)) pane.handle.releasePointerCapture(id);
  }

  for (const pane of [left, right]) {
    const {handle, direction} = pane;
    handle.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary || drag) return;
      const width = pane.element.getBoundingClientRect().width;
      drag = {pane, id:event.pointerId, x:event.clientX, start:width, current:width};
      handle.focus({preventScroll:true});
      handle.setPointerCapture(event.pointerId);
      handle.classList.add("dragging");
      document.body.classList.add("resizing-panes");
      event.preventDefault();
    };
    handle.onpointermove = event => {
      if (drag?.pane !== pane || drag.id !== event.pointerId) return;
      drag.current = drag.start + direction * (event.clientX - drag.x);
      layout();
    };
    handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = event => {
      if (drag?.pane !== pane || drag.id !== event.pointerId) return;
      finish(event.type === "pointerup");
      layout();
    };
    handle.ondblclick = () => { remember(pane, 0); layout(); };
    handle.onkeydown = event => {
      const width = Number(handle.getAttribute("aria-valuenow"));
      const min = Number(handle.getAttribute("aria-valuemin")), max = Number(handle.getAttribute("aria-valuemax"));
      const step = direction * (event.shiftKey ? 64 : 16);
      const next = {ArrowLeft:width - step, ArrowRight:width + step, Home:min, End:max}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      remember(pane, Math.max(min, Math.min(max, next)));
      layout();
    };
  }
  layout();
  return layout;
}
