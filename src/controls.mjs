export function syncWorkspaceInert() {
  const drawer = document.body.classList.contains("sidebar-open");
  const canvas = document.querySelector("#canvas-panel").getAttribute("aria-modal") === "true";
  document.querySelector("main").inert = drawer || canvas;
  document.querySelector(".skip-link").inert = drawer || canvas;
  document.querySelector("#sidebar").inert = canvas || !drawer && matchMedia("(max-width:760px)").matches;
}

export function initGenerationOptions(triggerSelector="#generation-options", panelSelector="#generation-panel") {
  const trigger = document.querySelector(triggerSelector);
  const panel = document.querySelector(panelSelector);
  const native = typeof panel.hidePopover === "function";
  const viewport = window.visualViewport;
  const gap = 6, edge = 12;
  const expanded = () => trigger.getAttribute("aria-expanded") === "true";

  function position() {
    const anchor = trigger.getBoundingClientRect();
    const top = viewport?.offsetTop || 0;
    const bottom = top + (viewport?.height || innerHeight);
    const above = anchor.top - top - edge - gap;
    const below = bottom - anchor.bottom - edge - gap;
    const opensAbove = above >= 290 || above >= below;
    panel.style.setProperty("--anchor-x", (anchor.left + anchor.width / 2) + "px");
    panel.style.top = opensAbove ? "auto" : (anchor.bottom + gap) + "px";
    panel.style.bottom = opensAbove ? (innerHeight - anchor.top + gap) + "px" : "auto";
    panel.style.maxHeight = Math.max(0, opensAbove ? above : below) + "px";
    panel.dataset.side = opensAbove ? "above" : "below";
  }
  function state(open) {
    trigger.setAttribute("aria-expanded", String(open));
    if (open) position();
  }
  function close() {
    if (!expanded()) return;
    if (native) panel.hidePopover();
    else { panel.hidden = true; state(false); }
  }
  if (native) {
    panel.addEventListener("beforetoggle", e => state(e.newState === "open"));
  } else {
    panel.hidden = true;
    trigger.onclick = () => { panel.hidden = expanded(); state(!panel.hidden); };
    document.addEventListener("pointerdown", e => {
      if (!trigger.contains(e.target) && !panel.contains(e.target)) close();
    });
    document.addEventListener("keydown", e => {
      if (expanded() && e.key === "Escape") { close(); trigger.focus(); }
    });
  }
  document.addEventListener("focusin", e => {
    if (!trigger.contains(e.target) && !panel.contains(e.target)) close();
  });
  const reposition = () => { if (expanded()) position(); };
  const resize = new ResizeObserver(reposition);
  resize.observe(trigger.closest(".composer"));
  resize.observe(trigger);
  window.addEventListener("resize", reposition);
  viewport?.addEventListener("resize", reposition);
  viewport?.addEventListener("scroll", reposition);
  return close;
}

export function confirmRemoval(title, description, action) {
  const dialog = document.querySelector("#confirm-dialog");
  if (dialog.open) return Promise.resolve(false);
  dialog.querySelector("h2").textContent = title;
  dialog.querySelector("p").textContent = description;
  dialog.querySelector("[value=confirm]").textContent = action;
  dialog.returnValue = "";
  return new Promise(resolve => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), {once:true});
    dialog.showModal();
  });
}
