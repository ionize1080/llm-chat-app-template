import { previewHeaders } from "./preview.mjs";

// Only this fixed renderer gets a CSP nonce in the opaque-origin draft frame.
const renderer = `(() => {
  if (parent === window) return;
  const origin = new URL(location.href).origin;
  const channel = new MessageChannel(), parser = new DOMParser();
  const root = document.documentElement, head = document.head, body = document.body;
  const viewport = head.querySelector("meta[name=viewport]");
  function appearance(target, source) {
    for (const name of ["lang","dir","class","id","style"]) {
      if (source.hasAttribute(name)) target.setAttribute(name, source.getAttribute(name));
      else target.removeAttribute(name);
    }
  }
  // Draft links and controls are for reading. The completed file gets its own interactive frame.
  document.addEventListener("click", event => {
    const link = event.target.closest?.("a,area");
    if (link && !(link.getAttribute("href") || "").startsWith("#")) event.preventDefault();
  }, true);
  channel.port1.onmessage = ({data}) => {
    if (!data || typeof data.html !== "string") return;
    const next = parser.parseFromString(data.html,"text/html");
    next.querySelectorAll("script,iframe,frame,object,embed,base,link,meta[http-equiv],noscript").forEach(el => el.remove());
    const visible = next.body.textContent.trim() || next.body.querySelector("svg,img,canvas,table,main,section,article,div,hr,input");
    const x = scrollX, y = scrollY;
    head.replaceChildren(viewport);
    if (visible) {
      appearance(root,next.documentElement); appearance(body,next.body);
      head.append(...next.head.querySelectorAll("style"));
      body.replaceChildren(...Array.from(next.body.childNodes));
    } else {
      root.removeAttribute("style"); body.removeAttribute("style"); body.removeAttribute("class");
      body.style.cssText = "margin:0;padding:28px;font:15px/1.7 system-ui,sans-serif;color:#51473e;background:#fffaf5";
      body.textContent = data.stopped ? "这份草稿只写到了页面样式。可以查看源码，或继续生成正文。" :
        "正在生成页面结构和样式。正文出现后会自动预览，也可以切换到源码。";
    }
    scrollTo({left:x,top:y,behavior:"instant"});
  };
  parent.postMessage("veaix-preview-ready",origin,[channel.port2]);
})();`;

export function draftPreviewShell() {
  const nonce = crypto.randomUUID();
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>' +
    '<script nonce="'+nonce+'">'+renderer+'</script></body></html>';
  return new Response(html, {headers:previewHeaders("'nonce-"+nonce+"'; script-src-attr 'none'")});
}
