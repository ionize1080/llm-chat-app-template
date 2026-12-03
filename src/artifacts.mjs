import { visualFile } from "./file-format.mjs";
import { syncWorkspaceInert } from "./controls.mjs";
import { documentFile,forgetWord } from "./office.mjs";
import { workbook } from "./workbook.mjs";
import { officeView } from "./office-view.mjs";
import { pdfFile, forgetPdf } from "./pdf-output.mjs";
import {office,pptxFile} from "./pptx-file.mjs";
export {office};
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
    else blob=await pptxFile(file.content);
    const url=URL.createObjectURL(blob),a=el("a");a.href=url;a.download=file.filename?.split("/").at(-1) || (file.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,"_").slice(0,85)||"VEAIX")+"."+file.format;
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  } catch(e) { notify(e.message || "文件生成失败，请重试。"); }
}
export function artifactCard(file,notify,open) {
  const card = el("section");
  card.className = "artifact-card";
  const description = el("div");
  const draftStatus = file.draft && visualFile(file.format) ? (file.stopped ? "未完成" : "生成中") : "";
  description.append(el("small",[file.format.toUpperCase(),draftStatus].filter(Boolean).join(" · ")),el("strong",file.title));
  card.append(description,button(file.draft && visualFile(file.format) ? "预览草稿" : "预览",open));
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
      const wrap=el("span");wrap.className="select-wrap export-wrap";wrap.append(select);card.append(wrap);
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
  let active = null, latest, painted, timer, handshakeTimer, pendingFrame, draftPort, stopOffice;
  let mode = "preview", interacted = false, openedAutomatically=false;
  const splitter=panel.querySelector(".canvas-resizer"),desktop=matchMedia("(min-width:980px)");
  let preferredWidth=0,drag,opener;
  try{preferredWidth=Number(localStorage.getItem("veaix-canvas-width"))||0;}catch{}
  function sizeCanvas(desired=preferredWidth){
    if(!desktop.matches || panel.hidden || panel.classList.contains("expanded"))return;
    const min=350,sidebar=document.querySelector("#sidebar").getBoundingClientRect().width;
    const max=Math.max(min,Math.min(1200,document.documentElement.clientWidth-sidebar-370));
    const width=Math.round(Math.max(min,Math.min(max,desired||Math.min(850,innerWidth*.38))));
    panel.style.setProperty("--canvas-width",width+"px");
    splitter.setAttribute("aria-valuemin",String(min));splitter.setAttribute("aria-valuemax",String(max));
    splitter.setAttribute("aria-valuenow",String(width));splitter.setAttribute("aria-valuetext",width+" 像素");
    return width;
  }
  function rememberWidth(width){
    preferredWidth=width;
    try{if(width)localStorage.setItem("veaix-canvas-width",String(width));else localStorage.removeItem("veaix-canvas-width");}catch{}
  }
  function finishDrag(commit){
    if(!drag)return;
    const {id}=drag;drag=null;
    document.body.classList.remove("resizing-canvas");
    if(splitter.hasPointerCapture(id))splitter.releasePointerCapture(id);
    if(commit)rememberWidth(Number(splitter.getAttribute("aria-valuenow")));else sizeCanvas();
  }
  splitter.onpointerdown=e=>{
    if(e.button!==0 || !desktop.matches || drag)return;
    drag={id:e.pointerId,x:e.clientX,width:panel.getBoundingClientRect().width};
    splitter.focus({preventScroll:true});splitter.setPointerCapture(e.pointerId);
    document.body.classList.add("resizing-canvas");e.preventDefault();
  };
  splitter.onpointermove=e=>{if(drag?.id===e.pointerId)sizeCanvas(drag.width+drag.x-e.clientX);};
  splitter.onpointerup=e=>{if(drag?.id===e.pointerId)finishDrag(true);};
  splitter.onpointercancel=splitter.onlostpointercapture=()=>finishDrag(false);
  splitter.ondblclick=()=>{rememberWidth(0);sizeCanvas();};
  splitter.onkeydown=e=>{
    const width=Number(splitter.getAttribute("aria-valuenow")),step=e.shiftKey?64:16;
    const next={ArrowLeft:width+step,ArrowRight:width-step,Home:350,End:Number(splitter.getAttribute("aria-valuemax"))}[e.key];
    if(next!==undefined){e.preventDefault();rememberWidth(sizeCanvas(next));}
  };
  function syncOverlay() {
    const modal = !panel.hidden && (!desktop.matches || panel.classList.contains("expanded"));
    if (modal === panel.hasAttribute("aria-modal")) return;
    if (modal) {
      panel.setAttribute("role","dialog");
      panel.setAttribute("aria-modal","true");
    } else {
      panel.removeAttribute("role");
      panel.removeAttribute("aria-modal");
    }
    syncWorkspaceInert();
    if (modal && !panel.contains(document.activeElement) && !document.querySelector("dialog[open]")) closeButton.focus();
  }
  window.addEventListener("resize",()=>{if(!desktop.matches)finishDrag(false);sizeCanvas();syncOverlay();});
  function enlarge(value) {
    finishDrag(false);panel.classList.toggle("expanded",value);sizeCanvas();
    expand.setAttribute("aria-pressed",String(value));
    expand.title = value ? "还原画布" : "放大画布"; expand.setAttribute("aria-label",expand.title);
    syncOverlay();
  }
  function discardFrame() {
    clearTimeout(handshakeTimer);
    pendingFrame = null;
    draftPort?.close(); draftPort = null;
  }
  function close(restore = false) {
    clearTimeout(timer);
    discardFrame();
    stopOffice?.(); stopOffice=null; forgetPdf();forgetWord();
    active = latest = painted = null; openedAutomatically=false;
    panel.hidden = true;
    enlarge(false);
    view.replaceChildren();
    document.body.classList.remove("canvas-open");
    if (restore) (opener?.isConnected ? opener : document.querySelector("#input")).focus();
    opener = null;
  }
  closeButton.onclick = () => { interacted = true; close(true); };
  expand.onclick = () => enlarge(!panel.classList.contains("expanded"));
  save.onclick = () => latest && download(latest,notify);
  copy.onclick = () => latest && navigator.clipboard.writeText(latest.content).then(()=>notify("代码已复制"),()=>notify("复制失败，请手动选择代码。"));
  document.addEventListener("keydown", event => {
    if (event.key === "Tab" && panel.hasAttribute("aria-modal") && !document.querySelector("dialog[open]")) {
      const controls = [...panel.querySelectorAll("button:enabled,a[href],select:enabled,input:enabled,iframe,[tabindex='0']")].filter(el=>el.getClientRects().length);
      const start = controls[0], end = controls.at(-1);
      if (event.shiftKey && document.activeElement === start) { event.preventDefault(); end?.focus(); }
      else if (!event.shiftKey && document.activeElement === end) { event.preventDefault(); start?.focus(); }
    }
    if (event.key === "Escape" && !event.defaultPrevented && active &&
        !document.querySelector("dialog[open], #generation-options[aria-expanded=true], #model-trigger[aria-expanded=true]")) {
      if (panel.classList.contains("expanded")) enlarge(false);
      else { interacted = true; close(true); }
    }
  });
  window.addEventListener("message",event => {
    if (!pendingFrame || event.source !== pendingFrame.contentWindow || event.origin !== "null" ||
        event.data !== "veaix-preview-ready" || event.ports.length !== 1) return;
    clearTimeout(handshakeTimer);
    const isDraft = pendingFrame.dataset.draft === "true";
    pendingFrame = null;
    if (isDraft) {
      draftPort = event.ports[0];
      sendDraft();
    } else {
      event.ports[0].postMessage(visualDocument(latest));
      event.ports[0].close();
    }
  });
  function visualDocument(file) {
    return file.format === "svg" ? '<!doctype html><meta charset="utf-8"><style>html,body{height:100%;margin:0}body>svg{display:block;width:100%;height:100%}</style>' + file.content : file.content;
  }
  function sendDraft() {
    draftPort?.postMessage({html:visualDocument(latest),stopped:!!latest.stopped});
  }
  function openFrame(file) {
    discardFrame();
    const frame = el("iframe"); frame.title = file.title;
    frame.dataset.draft = String(!!file.draft);
    frame.setAttribute("sandbox","allow-scripts"); frame.referrerPolicy = "no-referrer";
    frame.src = "/api/artifact-preview" + (file.draft ? "?draft" : "");
    pendingFrame = frame; view.replaceChildren(frame);
    handshakeTimer = setTimeout(() => {
      discardFrame();
      view.replaceChildren(el("p","预览未能加载。可点击重播，或切换到源码。"));
    },12000);
  }
  function showSource(file) {
    let code = view.querySelector("pre.artifact-source > code");
    const follow = !code || view.scrollHeight - view.scrollTop - view.clientHeight < 24;
    if (!code) {
      discardFrame();
      const pre = el("pre"); pre.className = "artifact-source"; pre.tabIndex = 0;
      code = el("code"); code.append(document.createTextNode("")); pre.append(code); view.replaceChildren(pre);
    }
    const text = code.firstChild;
    if (painted?.mode === "source" && file.content.startsWith(painted.content) && text.length === painted.content.length)
      text.appendData(file.content.slice(painted.content.length));
    else text.data = file.content;
    if (follow && file.draft) view.scrollTop = view.scrollHeight;
  }
  function paint() {
    clearTimeout(timer); timer = null;
    const file = latest;
    if (!file || (painted?.content === file.content && painted?.format === file.format && painted?.draft === file.draft && painted?.stopped === file.stopped && painted?.mode === mode)) return;
    const at = view.scrollTop;
    stopOffice?.(); stopOffice=null;
    if (visualFile(file.format)) {
      const sourceMode = mode === "source";
      preview.setAttribute("aria-pressed",String(!sourceMode)); source.setAttribute("aria-pressed",String(sourceMode));
      replay.disabled = sourceMode;
      if (sourceMode) showSource(file);
      else if (file.draft && painted?.draft && painted.mode === "preview" && (draftPort || pendingFrame)) sendDraft();
      else openFrame(file);
    } else if (file.format === "answer") {
      discardFrame();
      const article = file.body.cloneNode(true);
      article.classList.add("canvas-answer");
      article.querySelectorAll(".artifact-card").forEach(card=>card.remove());
      view.replaceChildren(article);
    } else {
      discardFrame();
      stopOffice=officeView(view,file);
    }
    if (!visualFile(file.format)) view.scrollTop = at;
    painted = {content:file.content,format:file.format,draft:file.draft,stopped:file.stopped,mode};
  }
  preview.onclick = () => { mode = "preview"; paint(); };
  source.onclick = () => { mode = "source"; paint(); };
  replay.onclick = () => { painted = null; paint(); };
  function show(key,file) {
    if (key !== active) {
      clearTimeout(timer); timer = null; discardFrame(); painted = null; mode = "preview"; view.replaceChildren(); view.scrollTop = 0;
    }
    latest = file; active = key;
    panel.hidden = false; document.body.classList.add("canvas-open");sizeCanvas();syncOverlay();
    title.textContent = file.title;
    state.textContent = file.draft ? (file.stopped ? "未完成" : "正在生成…") : (file.format === "answer" ? "代码" : file.format.toUpperCase());
    save.hidden = file.format === "answer"; save.disabled = !!file.draft;
    copy.hidden = !visualFile(file.format); copy.disabled = !!file.draft;
    controls.hidden = !visualFile(file.format);
    if (!painted || !file.draft || file.stopped) paint();
    else if (!timer) timer = setTimeout(paint,mode === "source" ? 90 : 450);
  }
  return {
    show(key,file) {
      if (!panel.contains(document.activeElement)) opener=document.activeElement;
      interacted = true; openedAutomatically=false; show(key,file);
    },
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
