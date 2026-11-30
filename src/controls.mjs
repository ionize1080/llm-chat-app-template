export function initGenerationOptions() {
  const trigger = document.querySelector("#generation-options");
  const panel = document.querySelector("#generation-panel");
  const native = typeof panel.hidePopover === "function";
  const viewport = window.visualViewport;
  const expanded = () => trigger.getAttribute("aria-expanded") === "true";

  function position() {
    const anchor = trigger.getBoundingClientRect();
    const composer = trigger.closest(".composer").getBoundingClientRect();
    const top = viewport?.offsetTop || 0;
    const bottom = top + (viewport?.height || innerHeight);
    const above = composer.top - top - 20;
    const below = bottom - anchor.bottom - 20;
    const opensAbove = above >= 290 || above >= below;
    panel.style.setProperty("--anchor-x", (anchor.left + anchor.width / 2) + "px");
    panel.style.top = opensAbove ? "auto" : (anchor.bottom + 8) + "px";
    panel.style.bottom = opensAbove ? (innerHeight - composer.top + 8) + "px" : "auto";
    panel.style.maxHeight = Math.max(40, opensAbove ? above : below) + "px";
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
