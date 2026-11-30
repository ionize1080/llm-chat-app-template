import DOMPurify from "dompurify";
import { slides, blocks, presentation, documentFile } from "./office.mjs";
let loading;
export function office() {
  if (!loading) loading=new Promise((resolve,reject)=>{
    const script=document.createElement("script"); script.src="/office/pptxgen.bundle.js";
    script.onload=resolve; script.onerror=()=>{ loading=null;script.remove();reject(new Error("文件组件加载失败，请重试。")); };
    document.head.append(script);
  });
  return loading;
}
const el=(tag,text)=>{const n=document.createElement(tag);if (text!==undefined) n.textContent=text;return n;};
function button(label,action) { const b=el("button",label); b.type="button"; b.onclick=action; return b; }
function safePage(html) {
  // Display only inert content. Strip navigation and embedded contexts and apply
  // the policy before any user markup is parsed by the preview frame.
  const cleaned=DOMPurify.sanitize(html,{WHOLE_DOCUMENT:true,FORBID_TAGS:["meta","base","link","iframe","frame","object","embed","form","script","video","audio","source"],FORBID_ATTR:["href","action","formaction","srcset","target","ping"]});
  return '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'">'+cleaned;
}
async function download(file,notify) {
  try {
    let blob;
    if (file.format==="html") blob=new Blob([file.content],{type:"text/html;charset=utf-8"});
    else { await office(); blob=file.format==="pptx"?await presentation(file.content,window.PptxGenJS):await documentFile(file.content,window.JSZip); }
    const url=URL.createObjectURL(blob),a=el("a");a.href=url;a.download=file.filename?.split("/").at(-1) || (file.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,"_").slice(0,85)||"VEAIX")+"."+file.format;
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  } catch(e) { notify(e.message || "文件生成失败，请重试。"); }
}
export function artifactCard(file,notify,open) {
  const card = el("section");
  card.className = "artifact-card";
  const description = el("div");
  description.append(el("small",file.format.toUpperCase()),el("strong",file.title));
  card.append(description,button("预览",open));
  if (file.format === "html" && !file.draft) card.append(button("复制代码",() =>
    navigator.clipboard.writeText(file.content).then(()=>notify("代码已复制"),()=>notify("复制失败，请手动选择代码。"))));
  if (!file.draft) card.append(button("下载",()=>download(file,notify)));
  return card;
}

export function createCanvas(notify) {
  const panel = document.querySelector("#canvas-panel"), view = panel.querySelector(".artifact-view");
  const title = panel.querySelector("h2"), state = panel.querySelector("small");
  const save = panel.querySelector(".canvas-save"), closeButton = panel.querySelector(".canvas-close");
  const copy = panel.querySelector(".canvas-copy");
  let active = null, dismissed = null, timer, latest, painted;
  function close(restore = false) {
    clearTimeout(timer);
    dismissed = active;
    active = latest = painted = null;
    panel.hidden = true;
    view.replaceChildren();
    document.body.classList.remove("canvas-open");
    if (restore) document.querySelector("#input").focus();
  }
  closeButton.onclick = () => close(true);
  save.onclick = () => latest && download(latest,notify);
  copy.onclick = () => latest && navigator.clipboard.writeText(latest.content).then(()=>notify("代码已复制"),()=>notify("复制失败，请手动选择代码。"));
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.defaultPrevented && active &&
        !document.querySelector("dialog[open], #generation-options[aria-expanded=true], #model-trigger[aria-expanded=true]")) close(true);
  });
  function paint() {
    clearTimeout(timer); timer = null;
    const file = latest;
    if (!file || (painted?.content === file.content && painted?.format === file.format)) return;
    const at = view.scrollTop;
    if (file.format === "html") {
      let frame = view.querySelector("iframe");
      if (!frame) {
        frame = el("iframe"); frame.setAttribute("sandbox",""); frame.referrerPolicy = "no-referrer";
        view.replaceChildren(frame);
      }
      frame.title = file.title; frame.srcdoc = safePage(file.content);
    } else if (file.format === "pptx") {
      view.replaceChildren(...slides(file.content).map((page,i) => {
        const section = el("section"), list = el("ul");
        section.className = "preview-slide";
        list.append(...page.lines.map(line => el("li",line)));
        section.append(el("small",String(i+1)),el("h2",page.title),list);
        return section;
      }));
    } else if (file.format === "answer") {
      const article = file.body.cloneNode(true);
      article.classList.add("canvas-answer");
      article.querySelectorAll(".artifact-card").forEach(card=>card.remove());
      view.replaceChildren(article);
    } else {
      const article=el("article"); article.className="preview-document";
      for (const b of blocks(file.content)) article.append(el(b.kind==="title"?"h1":b.kind==="heading"?"h2":"p",(b.kind==="list"?"• ":"")+b.text));
      view.replaceChildren(article);
    }
    view.scrollTop = at;
    painted = {content:file.content,format:file.format};
  }
  function show(key,file) {
    if (key !== active) {
      clearTimeout(timer); timer = null; painted = null; view.replaceChildren(); view.scrollTop = 0;
    }
    latest = file; active = key; dismissed = null;
    panel.hidden = false; document.body.classList.add("canvas-open");
    title.textContent = file.title;
    state.textContent = file.draft ? (file.stopped ? "未完成" : "正在生成…") : "预览";
    save.hidden = file.format === "answer"; save.disabled = !!file.draft;
    copy.hidden = file.format !== "html"; copy.disabled = !!file.draft;
    if (!painted || !file.draft) paint();
    else if (!timer) timer = setTimeout(paint,300);
  }
  return {
    show, close,
    update(key,file,auto) {
      if (active === key || (auto && !active && !dismissed && matchMedia("(min-width:980px)").matches)) show(key,file);
    },
    reset() { close(); dismissed = null; }
  };
}
