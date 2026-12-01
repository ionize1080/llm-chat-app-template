import { visualFile } from "./file-format.mjs";
import { presentation, documentFile } from "./office.mjs";
import { workbook } from "./workbook.mjs";
import { officeView } from "./office-view.mjs";
import { pdfFile, forgetPdf } from "./pdf-output.mjs";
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
export async function download(file,notify) {
  try {
    let blob;
    if (visualFile(file.format)) blob=new Blob([file.content],{type:file.format === "svg" ? "image/svg+xml;charset=utf-8" : "text/html;charset=utf-8"});
    else if(file.format === "md") blob=new Blob([file.content],{type:"text/markdown;charset=utf-8"});
    else if(file.format === "xlsx") { await office(); blob=await workbook(file.content,window.JSZip); }
    else if(file.format === "pdf") blob=await pdfFile(file.content);
    else if(file.format === "docx") blob=await documentFile(file.content);
    else { await office(); blob=await presentation(file.content,window.PptxGenJS); }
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
  if (visualFile(file.format) && !file.draft) card.append(button("复制代码",() =>
    navigator.clipboard.writeText(file.content).then(()=>notify("代码已复制"),()=>notify("复制失败，请手动选择代码。"))));
  if (!file.draft) {
    card.append(button("下载",()=>download(file,notify)));
    if (file.research && !visualFile(file.format)) {
      const select=el("select");select.className="report-export";select.ariaLabel="研究报告另存格式";
      const placeholder=el("option","另存为…");placeholder.value="";select.append(placeholder);
      for(const [value,label] of Object.entries({md:"Markdown",docx:"Word",pdf:"PDF",pptx:"PowerPoint",xlsx:"Excel"})){
        if(value===file.format)continue;const option=el("option",label);option.value=value;select.append(option);
      }
      select.onchange=()=>{const format=select.value;select.value="";if(format)download({...file,format,filename:""},notify);};
      card.append(select);
    }
  }
  return card;
}

export function createCanvas(notify) {
  const panel = document.querySelector("#canvas-panel"), view = panel.querySelector(".artifact-view");
  const title = panel.querySelector("h2"), state = panel.querySelector("small");
  const save = panel.querySelector(".canvas-save"), closeButton = panel.querySelector(".canvas-close");
  const copy = panel.querySelector(".canvas-copy");
  const controls = panel.querySelector(".canvas-controls"), preview = controls.querySelector(".canvas-preview");
  const source = controls.querySelector(".canvas-source"), replay = controls.querySelector(".canvas-replay");
  const expand = panel.querySelector(".canvas-expand");
  let active = null, latest, painted, timer, handshakeTimer, pendingFrame, stopOffice;
  let mode = "preview", interacted = false, openedAutomatically=false;
  function enlarge(value) {
    panel.classList.toggle("expanded",value);
    expand.setAttribute("aria-pressed",String(value));
    expand.title = value ? "还原画布" : "放大画布"; expand.setAttribute("aria-label",expand.title);
  }
  function discardFrame() {
    clearTimeout(handshakeTimer);
    pendingFrame = null;
  }
  function close(restore = false) {
    clearTimeout(timer);
    discardFrame();
    stopOffice?.(); stopOffice=null; forgetPdf();
    active = latest = painted = null; openedAutomatically=false;
    enlarge(false);
    panel.hidden = true;
    view.replaceChildren();
    document.body.classList.remove("canvas-open");
    if (restore) document.querySelector("#input").focus();
  }
  closeButton.onclick = () => { interacted = true; close(true); };
  expand.onclick = () => enlarge(!panel.classList.contains("expanded"));
  save.onclick = () => latest && download(latest,notify);
  copy.onclick = () => latest && navigator.clipboard.writeText(latest.content).then(()=>notify("代码已复制"),()=>notify("复制失败，请手动选择代码。"));
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.defaultPrevented && active &&
        !document.querySelector("dialog[open], #generation-options[aria-expanded=true], #model-trigger[aria-expanded=true]")) {
      if (panel.classList.contains("expanded")) enlarge(false);
      else { interacted = true; close(true); }
    }
  });
  window.addEventListener("message",event => {
    if (!pendingFrame || event.source !== pendingFrame.contentWindow || event.origin !== "null" ||
        event.data !== "veaix-preview-ready" || event.ports.length !== 1) return;
    discardFrame();
    const doc = latest.format === "svg" ? '<!doctype html><meta charset="utf-8"><style>html,body{height:100%;margin:0}body>svg{display:block;width:100%;height:100%}</style>' + latest.content : latest.content;
    event.ports[0].postMessage(doc);
    event.ports[0].close();
  });
  function paint() {
    clearTimeout(timer); timer = null;
    const file = latest;
    if (!file || (painted?.content === file.content && painted?.format === file.format && painted?.draft === file.draft && painted?.mode === mode)) return;
    const at = view.scrollTop;
    discardFrame();
    stopOffice?.(); stopOffice=null;
    if (visualFile(file.format)) {
      const showSource = mode === "source" || !!file.draft;
      preview.setAttribute("aria-pressed",String(!showSource)); source.setAttribute("aria-pressed",String(showSource));
      preview.disabled = !!file.draft; replay.disabled = showSource;
      if (showSource) {
        const pre = el("pre"); pre.className = "artifact-source"; pre.tabIndex = 0;
        pre.append(el("code",file.content)); view.replaceChildren(pre);
      } else {
        const frame = el("iframe"); frame.title = file.title;
        frame.setAttribute("sandbox","allow-scripts"); frame.referrerPolicy = "no-referrer";
        frame.src = "/api/artifact-preview"; pendingFrame = frame; view.replaceChildren(frame);
        handshakeTimer = setTimeout(() => {
          discardFrame();
          view.replaceChildren(el("p","预览未能加载。可点击重播，或切换到源码。"));
        },12000);
      }
    } else if (file.format === "answer") {
      const article = file.body.cloneNode(true);
      article.classList.add("canvas-answer");
      article.querySelectorAll(".artifact-card").forEach(card=>card.remove());
      view.replaceChildren(article);
    } else {
      stopOffice=officeView(view,file);
    }
    view.scrollTop = at;
    painted = {content:file.content,format:file.format,draft:file.draft,mode};
  }
  preview.onclick = () => { mode = "preview"; paint(); };
  source.onclick = () => { mode = "source"; paint(); };
  replay.onclick = () => { painted = null; paint(); };
  function show(key,file) {
    if (key !== active) {
      clearTimeout(timer); timer = null; painted = null; mode = "preview"; view.replaceChildren(); view.scrollTop = 0;
    }
    latest = file; active = key;
    panel.hidden = false; document.body.classList.add("canvas-open");
    title.textContent = file.title;
    state.textContent = file.draft ? (file.stopped ? "未完成" : "正在生成…") : (file.format === "answer" ? "代码" : file.format.toUpperCase());
    save.hidden = file.format === "answer"; save.disabled = !!file.draft;
    copy.hidden = !visualFile(file.format); copy.disabled = !!file.draft;
    controls.hidden = !visualFile(file.format);
    if (!painted || !file.draft) paint();
    else if (!timer) timer = setTimeout(paint,300);
  }
  return {
    show(key,file) { interacted = true; openedAutomatically=false; show(key,file); },
    beginTurn(keyPrefix) {
      if (openedAutomatically || active?.startsWith(keyPrefix)) close();
      interacted = false;
    },
    update(key,file,auto) {
      if(active===key)show(key,file);
      else if(auto && !interacted && matchMedia("(min-width:980px)").matches){openedAutomatically=true;show(key,file);}
    },
    reset() { close(); interacted = false; }
  };
}
