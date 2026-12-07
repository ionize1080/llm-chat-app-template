import { filesIn, requestedFormat, visualFile, promoteInlineGraphic } from "./file-format.mjs";
import { continuePrompt, continuationContext, interruptedAnswer, streamChatReply } from "./chat-continuation.mjs";
import {inlineFigures,commitMessage} from "./inline-visual.mjs";
import {diagramRepair} from "./diagram-repair.mjs";
import {diagramMarkdown} from "./diagram-markdown.mjs";
import { artifactCard, createCanvas, download } from "./artifacts.mjs";
import {missingSlideNotes,requestsNotesOnEverySlide,slides} from "./office.mjs";
import { icon } from "./icons.mjs";
import { confirmRemoval, initGenerationOptions, syncWorkspaceInert } from "./controls.mjs";
import { decorateCode, initCodeActions } from "./code-output.mjs";
import { challenge } from "./challenge-ui.mjs";
import { initModelHub } from "./model-ui.mjs";
import DOMPurify from "dompurify";
import { mathConversation, parseMathMarkdown, renderMathHTML } from "./math-markdown.mjs";
import { MODELS, retiredModels, cleanAnswer, promptTitle } from "./shared.mjs";
import { initResearchClient } from "./research-client.mjs";
import { activeResearch, researchId, resumableResearch } from "./research-config.mjs";
import { researchView } from "./research-view.mjs";
import { researchSourceTitle } from "./research-state.mjs";
import { linkResearchCitations } from "./research-citations.mjs";
import { publicURL, searchIntent } from "./search.mjs";
const $ = (s) => document.querySelector(s);
let user = null,
  models = MODELS,
  mode = "chat",
  messages = [],
  id = crypto.randomUUID(),
  busy = false,
  attachment = null,
  controller = null,
  history = [],
  loadingFile = false;
let useSearch = false, deepResearch = false, submittingResearch = false;
let modelHub, sitekey, guestExpires=0, verifying=false, discoveringSession=true;
const canvas = createCanvas(toast);
const closeGeneration = initGenerationOptions(), closeAdd = initGenerationOptions("#upload","#add-panel");
function closeOptions(){closeGeneration();closeAdd();}
initCodeActions(toast);
let editing = null;
const revisions = new Map();
let pendingSave = Promise.resolve();
const promptText = m => m.display ?? (m.file ? m.content.split('\n\n<uploaded_document')[0] : m.content);
function copyText(text) {
  return navigator.clipboard.writeText(text).then(() => toast("已复制")).catch(() => toast("复制失败，请手动选择文字"));
}
function actionButton(label,symbol,action,withText=false) {
  const button=document.createElement("button");
  button.type="button"; button.title=label; button.setAttribute("aria-label",label);
  button.innerHTML=icon(symbol); if (withText) button.append(label);
  button.onclick=action;
  return button;
}
function historyMessage(m){return m.researchJobId?{role:m.role,content:"",model:m.model,format:m.format,research:true,researchJobId:m.researchJobId}:m;}
function copyForFork(message) {
  if (!message.researchJob && !message.researchJobId) return message;
  const {researchJob,researchJobId,...snapshot} = message;
  return snapshot;
}
function editPrompt(index,body,actions) {
  if (busy || loadingFile) return;
  editing?.cancel();
  const m = messages[index], editor = document.createElement("form");
  editor.className = "prompt-editor";
  const field = document.createElement("textarea");
  field.value=promptText(m); field.maxLength=30000; field.setAttribute("aria-label","编辑提示词");
  const note=document.createElement("small"); note.textContent = user ? "将从这里重新回答，原对话保留在历史记录中。" : "将从这里重新回答，替换后续消息。";
  const buttons=document.createElement("div"), cancel=document.createElement("button"), submit=document.createElement("button");
  cancel.type="button"; cancel.className="secondary"; cancel.textContent="取消";
  submit.type="submit"; submit.className="primary"; submit.textContent="发送修改";
  const stop=()=>{editor.remove(); body.hidden=actions.hidden=false; editing=null;};
  cancel.onclick=()=>{stop();actions.lastElementChild.focus();};
  field.oninput=()=>{submit.disabled=!field.value.trim();};
  field.onkeydown=e=>{if(e.key==="Escape"){e.preventDefault();cancel.click();} if(e.key==="Enter" && (e.ctrlKey||e.metaKey) && !e.isComposing) editor.requestSubmit();};
  editor.onsubmit=e=>{
    e.preventDefault(); const value=field.value.trim();
    if (!value || busy || loadingFile || verifying) return;
    const suffix=m.file && m.content.startsWith(promptText(m)) ? m.content.slice(promptText(m).length) : "";
    stop(); canvas.reset();
    if (user) {id=crypto.randomUUID();chatURL(null);}
    messages=[...messages.slice(0,index).map(copyForFork),{...m,display:value,content:value+suffix}];
    generate(true);
  };
  buttons.append(cancel,submit);editor.append(field,note,buttons);
  body.hidden=actions.hidden=true;body.after(editor);editing={cancel:stop};field.focus();
}
let historyAtStart="";
let authEpoch = 0, historyRequestEpoch = 0, historyListEpoch = 0;
const input = $("#input"),
  send = $("#send"),
  modelSelect = $("#model"),
  scroll = $("#scroll-area");
const researchClient=initResearchClient({api,context:()=>({user,id,messages,busy:busy || !!editing,history}),refreshHistory,notify:toast,
  openSettings:()=>$("#account").click(),repaint:completed=>{
    const anchor=scroll.scrollTop,near=scroll.scrollHeight-anchor-scroll.clientHeight<150;
    const focus=document.activeElement?.dataset.researchAction;
    render(false,completed);enable();
    if(focus)document.querySelector('[data-research-action="'+CSS.escape(focus)+'"]')?.focus({preventScroll:true});
    if(near && historyAtStart!==id)scrollEnd();else scroll.scrollTo({top:anchor,behavior:"instant"});
  }});
function chatURL(value){const url=new URL(location.href);if(value)url.searchParams.set("chat",value);else url.searchParams.delete("chat");window.history.replaceState(null,"",url);}
const escape = (s) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
function toast(s) {
  $("#toast").textContent = s;
  $("#toast").hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($("#toast").hidden = true), 4500);
}
async function api(path, options = {}) {
  const r = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  if (!r.ok) {
    const b = await r
      .json()
      .catch(() => ({ error: "网络连接异常，请稍后重试。" }));
    const error = new Error(b.error || "请求失败");
    error.status = r.status;
    throw error;
  }
  return r;
}
function showNotice(s = "") {
  $("#notice").textContent = s;
  $("#notice").hidden = !s;
}
function waitingForModel() {
  return mode === "chat" && (discoveringSession || modelHub?.restoring || !modelSelect.value);
}
function enable() {
  send.disabled = submittingResearch || !busy && (loadingFile || waitingForModel() || (!input.value.trim() && !attachment));
  send.innerHTML = icon(busy ? "stop" : "send");
  send.setAttribute("aria-label", busy ? "停止生成" : "发送消息");
  $("#upload").disabled = busy || mode === "image" || loadingFile;
  modelSelect.disabled = busy;
  $("#model-trigger").disabled = busy;
  $("#web-search").disabled = busy;
  $("#generation-options").disabled = busy;
  if (busy) closeOptions();
  $("#browse-models").disabled = busy;
  $("#keys-open").disabled = busy;
  document
    .querySelectorAll("[data-mode],#new-chat")
    .forEach((e) => (e.disabled = busy || loadingFile));
}
function scrollEnd() {
  historyAtStart="";
  scroll.scrollTop = scroll.scrollHeight;
}
function sidebar(open) {
  const drawer = $("#sidebar");
  const menu = $("#menu");
  const wasOpen = document.body.classList.contains("sidebar-open");
  const mobile = matchMedia("(max-width:760px)").matches;
  document.body.classList.toggle("sidebar-open", open);
  $("#shade").hidden = !open;
  syncWorkspaceInert();
  menu.setAttribute("aria-expanded", String(open));
  if (open) {
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-modal", "true");
    $("#sidebar-close").focus();
  } else {
    drawer.removeAttribute("role");
    drawer.removeAttribute("aria-modal");
    if (wasOpen && mobile) menu.focus();
  }
}
function setMode(next) {
  if (busy) return;
  mode = next;
  const url = new URL(location.href);
  if (mode === "image") url.searchParams.set("mode", "image");
  else url.searchParams.delete("mode");
  window.history.replaceState(null, "", url);
  document
    .querySelectorAll("[data-mode]")
    .forEach((e) => {e.classList.toggle("active", e.dataset.mode === mode);e.setAttribute("aria-pressed",String(e.dataset.mode === mode));});
  $("#workspace-label").textContent = mode === "chat" ? "自由对话" : "图片创作";
  $(".model-control").hidden = mode === "image";
  $("#image-model").hidden = mode !== "image";
  $("#upload").hidden = mode === "image";
  $(".tool-divider").hidden = mode === "image";
  $("#web-search").hidden = mode === "image";
  $("#generation-options").hidden = mode === "image";
  closeOptions();
  closePicker();
  paintModel();
  input.placeholder =
    mode === "image"
      ? "描述你想看见的画面，英文提示词效果更稳定…"
      : "有什么想一起探索的？";
  $("#welcome h1").innerHTML =
    mode === "image"
      ? "让想象，<span>有一幅模样。</span>"
      : "想法，<span>从这里开始。</span>";
  $("#welcome-description").textContent =
    mode === "image"
      ? "写下光线、色彩与场景，让灵感成为画面。"
      : "输入问题，或上传文件一起讨论。";
  const cards = document.querySelectorAll("[data-prompt]");
  const prompts =
    mode === "image"
      ? [
          "A quiet Japanese garden after rain, soft morning light, film photography, muted green tones",
          "A tiny bookstore floating among clouds, warm lights, detailed watercolor illustration",
          "Minimal abstract poster, sage green and cream, organic geometric shapes, editorial design",
        ]
      : [
          "请帮我把下面的想法整理成清晰、可执行的计划：",
          "请用通俗的语言解释下面这个概念，并给出生活中的例子：",
          "请帮我检查下面的代码，解释问题并给出改进建议：",
        ];
  cards.forEach((c, i) => {
    c.dataset.prompt = prompts[i];
    c.querySelector("strong").textContent = (
      mode === "image"
        ? ["雨后的庭院", "云端书店", "极简海报"]
        : ["梳理一个想法", "学懂一个概念", "一起写点代码"]
    )[i];
    c.querySelector("small").textContent = (
      mode === "image"
        ? [
            "自然光影 · 摄影风格",
            "温暖治愈 · 水彩插画",
            "留白与形状 · 平面设计",
          ]
        : ["拆成目标和步骤", "用例子解释原理", "检查并改进代码"]
    )[i];
  });
  $("#document-card").hidden = mode === "image";
  $("#welcome .welcome-note").hidden = mode !== "image" || !!user;
  enable();
}
function mayLeaveDraft() {
  if (loadingFile) return false;
  if (!input.value.trim() && !attachment) return true;
  return confirmRemoval("放弃当前草稿？", "继续后将清空尚未发送的消息和附件。", "放弃草稿");
}
async function startConversation(next = mode) {
  if (busy || verifying || !await mayLeaveDraft()) return;
  reset(next);
}
function reset(next = mode) {
  if (busy || verifying) return;
  historyRequestEpoch++;
  canvas.reset(); editing?.cancel();
  messages = [];
  id = crypto.randomUUID();chatURL(null);researchClient.watch();
  attachment = null;
  input.value = "";
  renderAttachment();
  showNotice();
  setMode(next);
  if (user && next === "chat") modelHub.restoreDefault();
  paintHistory();
  render();
  sidebar(false);
  input.focus();
}
function renderAttachment() {
  const el = $("#attachments");
  el.replaceChildren();
  if (!attachment) return;
  const chip = document.createElement("div");
  chip.className = "attachment";
  if (attachment.image) {
    const img = document.createElement("img");
    img.src = attachment.image;
    img.alt = "附件预览";
    chip.append(img);
  }
  const text = document.createElement("span");
  text.textContent =
    attachment.name +
    (attachment.text ? " · " + attachment.text.length + " 字" : "");
  const remove = document.createElement("button");
  remove.innerHTML = icon("close");
  remove.ariaLabel = "移除附件";
  remove.onclick = () => {
    attachment = null;
    renderAttachment();
    enable();
  };
  chip.append(text, remove);
  el.append(chip);
}
function render(streaming = false, completed = null) {
  $("#welcome").hidden = messages.length > 0;
  document.body.classList.toggle("has-messages", messages.length > 0);
  const root = $("#messages");
  const expandedSources = new Set([...root.querySelectorAll(".sources[open]")].map(el => el.dataset.message));
  const expandedResearch = new Set([...root.querySelectorAll(".research-progress[open]")].map(el=>el.dataset.message));
  while(root.children.length>messages.length)root.lastElementChild.remove();
  const visibleContent = mathConversation(messages);
  const resumeIndex = !busy && mode === "chat" ? interruptedAnswer(messages) : -1;
  for (const [index, m] of messages.entries()) {
    const prior = root.children[index];
    if (streaming && prior && index !== messages.length - 1 && prior.renderedContent === visibleContent[index]) continue;
    const liveSummary=busy && index===messages.length-1 && !m.content && !m.researchState && !!m.summary;
    const ongoing=liveSummary && streaming && prior?.querySelector(".thinking-summary.is-thinking");
    if (ongoing) { updateThinkingText(ongoing.querySelector(".thinking-stream"),m.summary); continue; }
    let summaryPosition;
    const node = document.createElement("article");
    node.renderedContent = visibleContent[index];
    node.className = "message " + m.role;
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.innerHTML =
      m.role === "user"
        ? "你"
        : `<span class="badge">VEAIX</span> ${escape(m.model || "")}`;
    if (busy && index === messages.length-1 && m.activity === "search") {
      const status=document.createElement("small");status.className="search-activity";status.textContent="正在联网检索";meta.append(status);
    }
    const body = document.createElement("div");
    body.className = "body";
    if (m.role === "user") {
      body.textContent = m.display || m.content;
      if (m.image) {
        const img = document.createElement("img");
        img.src = m.image;
        img.className = "uploaded";
        img.alt = "上传的图片";
        body.prepend(img);
      }
      if (m.file) {
        const file = document.createElement("small");
        file.className = "message-file";
        file.innerHTML = icon("file");
        file.append(m.file);
        body.append(file);
      }
    } else if (m.picture) {
      if (
        /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(m.picture) ||
        /^\/api\/media\/[a-f0-9-]{36}$/.test(m.picture)
      ) {
        const img = document.createElement("img");
        img.src = m.picture;
        img.className = "generated";
        img.alt = "AI 生成的图片";
        img.onerror = () => {
          const status=document.createElement("p");
          status.className="error-text";status.textContent="图片未能加载。";
          status.append(" ",actionButton("重试加载","refresh",()=>{status.replaceWith(img);img.src=m.picture;},true));
          img.replaceWith(status);
        };
        body.append(img);
      }
    } else if (!cleanAnswer(m.content) && busy && index === messages.length - 1) {
      if (m.activity !== "search" && !m.researchState && !liveSummary) {
        const loading = document.createElement("span"), elapsed = document.createElement("span");
        loading.className = "loading"; elapsed.className = "wait-time"; elapsed.ariaHidden = "true";
        const stages = {connecting:"正在连接模型…",waiting:"已连接，等待模型输出…",thinking:"模型正在思考…",model:"模型正在处理…",synthesis:"正在整理检索结果…"};
        loading.textContent = mode === "image" ? "正在创作画面…" : (stages[m.activity] || stages.waiting);
        loading.append(elapsed); body.append(loading); showElapsed(elapsed,m.startedAt);
      }
    } else {
      let content = cleanAnswer(visibleContent[index]);
      const prompt = messages[index-1];
      const expected = m.format || (prompt?.role === "user" ? requestedFormat(promptText(prompt)) : "");
      const jobStatus = m.researchJob?.status;
      const unfinished = jobStatus && jobStatus!=="completed";
      const generating = unfinished || busy && index === messages.length-1;
      let files = filesIn(content, generating || !!m.error || !!m.truncated, expected);
      const inline=promoteInlineGraphic(content,files,prompt?.role==="user"?promptText(prompt):"",expected);
      if(inline!==content){content=inline;files=[];}
      let prose = content;
      for (const file of [...files].reverse()) prose = prose.slice(0,file.start) + prose.slice(file.end);
      // Keep an HTML entry point with its companion source files for batch export.
      const pages = files.filter(f=>visualFile(f.format)).length;
      if (pages > 1 || (pages === 1 && /^ {0,3}(?:`{3,}|~{3,})/m.test(prose))) {
        files = files.filter(f=>!visualFile(f.format));
        prose = content;
        for (const file of [...files].reverse()) prose = prose.slice(0,file.start) + prose.slice(file.end);
      }
      const parsed = parseMathMarkdown(!expected && prompt?.role==="user" ? diagramMarkdown(prose,promptText(prompt)) : prose);
      body.innerHTML = DOMPurify.sanitize(
        parsed.html,
        {
          USE_PROFILES: {html:true},
          FORBID_TAGS: ["img", "iframe", "style", "form", "input", "button", "audio", "video", "source"],
          FORBID_ATTR: ["style", "id", "name"],
        },
      );
      body.querySelectorAll("a").forEach((a) => {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      });
      body.querySelectorAll("[data-veaix-math]").forEach((slot) => {
        const index = Number(slot.getAttribute("data-veaix-math"));
        slot.removeAttribute("data-veaix-math");
        if (!Number.isInteger(index) || index < 0 || !parsed.math[index]) return;
        if (slot.closest("code,pre,textarea,script,style")) {
          slot.textContent = parsed.math[index].tex;
          return;
        }
        try {
          const formula=parsed.math[index],key=(formula.display?"D":"I")+formula.tex;
          const html=prior?.renderedMath?.get(key) ?? renderMathHTML(formula);
          (node.renderedMath??=new Map()).set(key,html);
          slot.innerHTML=html;
        } catch {
          slot.textContent = parsed.math[index].tex;
        }
      });
      if (streaming && prior && generating && content.length>prior.renderedContent.length && !matchMedia("(prefers-reduced-motion:reduce)").matches) {
        const tail=body.lastElementChild;let leaf=tail;
        while(leaf?.lastChild)leaf=leaf.lastChild;
        if(leaf?.nodeType===Node.TEXT_NODE && leaf.length && !leaf.parentElement.closest("pre,code,.katex,a,table")) {
          const count=Math.min(leaf.length,content.length-prior.renderedContent.length,36);
          const end=leaf.splitText(leaf.length-count),span=document.createElement("span");span.className="stream-tail";end.replaceWith(span);span.append(end);
        }
      }
      if(generating && parsed.visuals.length)node.diagramDrafts=prior?.diagramDrafts || new Map();
      inlineFigures(body,parsed.visuals,id+"/"+index+"/visual",{generating,drafts:node.diagramDrafts,expand:(key,file)=>canvas.show(key,file),download:file=>download(file,toast)});
      decorateCode(body,parsed.codeLabels,!(busy && index === messages.length-1) && !m.error && !m.truncated);
      const preferredFormat=m.primaryFormat || (m.research && expected==="md" && prompt?.role==="user"?requestedFormat(promptText(prompt),"")||expected:expected);
      files.sort((a,b)=>Number(b.format===preferredFormat)-Number(a.format===preferredFormat));
      for (const [number,file] of files.entries()) {
        const key = id + "/" + index + "/" + number;
        file.research = m.research;
        if(m.research && file.format==="md")file.content=linkResearchCitations(file.content,m.sources);
        const halted = resumableResearch(jobStatus);
        file.stopped = !!(m.error || m.truncated || halted);
        if (generating && !halted && (unfinished || visualFile(file.format))) file.draft = true;
        const card=artifactCard(file,toast,()=>canvas.show(key,file));
        card.querySelector("button").dataset.previewKey = key;
        body.append(card);
        if(file.format==="pptx" && !generating && !file.stopped && !file.draft && prompt?.role==="user" && requestsNotesOnEverySlide(promptText(prompt))){
          let missing=[];
          try{missing=missingSlideNotes(slides(file.content));}catch{/* Preview reports malformed slides. */}
          if(missing.length){
            const pages="第 "+missing.join("、")+" 页";
            const warning=document.createElement("p");
            warning.textContent=pages+"缺少讲者备注。";
            const fix=actionButton("补充备注","edit",()=>{
              const request="请修订《"+file.title+"》的 PPTX，补充"+pages+"的讲者备注，沿用原始数据及来源。请确认每页均有讲者备注，保留其余内容并返回完整 PPTX。";
              input.value=[input.value.trimEnd(),request].filter(Boolean).join("\n\n");
              input.dispatchEvent(new Event("input"));input.focus();
            },true);
            fix.className="text-btn";warning.append(" ",fix);body.append(warning);
          }
        }
        canvas.update(key,file,completed === m && number === 0 && !file.draft && !file.stopped);
      }
      if (body.querySelector(".code-frame")) canvas.update(id+"/"+index+"/answer", {format:"answer",title:"代码与说明",content,body,draft:generating}, false);
    }
    if (m.researchState) {const key=id+"/"+index,details=researchView(m.researchState,activeResearch(m.researchJob?.status) || busy && index===messages.length-1,expandedResearch.has(key));details.dataset.message=key;body.prepend(details);}
    if(m.researchJob)body.prepend(researchClient.controls(m));
    if(m.role==="assistant" && m.content && m.sources?.length){
      const recent=m.sources.filter(s=>s.currentFinding && publicURL(s.url)).slice(0,2);
      if(recent.length || m.currentCoverage==="limited"){
        const note=document.createElement("aside");note.className="current-evidence";
        note.textContent=recent.length?"进展依据":"本次资料仅能说明部分进展，最新状态仍待核实。";
        for(const s of recent){
          const link=document.createElement("a");link.href=s.url;link.target="_blank";link.rel="noopener noreferrer";
          link.textContent=s.title || new URL(s.url).hostname;note.append(link);
        }
        body.prepend(note);
      }
    }
    if (m.role === "assistant" && m.summary) {
      const section=document.createElement(liveSummary?"section":"details"),title=document.createElement(liveSummary?"div":"summary"),text=document.createElement("div");
      section.className="thinking-summary"+(liveSummary?" is-thinking":"");section.setAttribute("aria-label","思考摘要");
      section.dataset.message=id+"/"+index;
      const previous=prior?.querySelector(".thinking-summary");
      if (!liveSummary && previous?.dataset.message===section.dataset.message) section.open=previous.open===true;
      title.className="thinking-title";title.textContent=liveSummary?"正在思考":"思考摘要";
      if(liveSummary || m.firstTextMs>=1000){
        const timing=document.createElement("small");timing.className=liveSummary?"wait-time":"thinking-duration";
        if(liveSummary)showElapsed(timing,m.startedAt);
        else timing.textContent="等待首段 "+elapsedLabel(m.firstTextMs);
        title.append(timing);
      }
      text.className="thinking-stream";text.dir="auto";text.tabIndex=0;
      text.setAttribute("role","region");text.setAttribute("aria-label","思考摘要全文");text.setAttribute("aria-live","off");
      text.textContent=m.summary;
      const old=previous?.dataset.message===section.dataset.message && previous.querySelector(".thinking-stream");
      summaryPosition=old ? old.scrollTop : 0;
      if (liveSummary)
        if (!old || old.scrollHeight-old.clientHeight-old.scrollTop<3) summaryPosition=Infinity;
      if (!liveSummary && !section.open) summaryPosition=undefined;
      section.append(title,text);body.prepend(section);
    }
    if (m.error) {
      const err = document.createElement("p");
      err.className = "error-text";
      err.textContent = !m.content && m.error === "服务商在生成过程中返回错误，已保留收到的内容，可重新生成。" ?
        "服务商本次没有返回正文，可重试或切换模型。" : m.error;
      body.append(err);
    }
    if (m.truncated && !m.error) {
      const warning = document.createElement("p"); warning.className = "error-text";
      warning.textContent = "本次输出已到上限，草稿已保留。"; body.append(warning);
    }
    node.append(meta, body);
    if (m.role === "user") {
      const actions = document.createElement("div");actions.className="message-actions";
      actions.append(actionButton("复制提示词","copy",()=>copyText(promptText(m))));
      if (!busy) actions.append(actionButton("编辑提示词","edit",()=>editPrompt(index,body,actions)));
      node.append(actions);
    }
    if (m.sources?.length) {
      const sources = document.createElement("details");
      sources.className = "sources";
      sources.dataset.message = id + "/" + index;
      sources.open = expandedSources.has(sources.dataset.message);
      const summary = document.createElement("summary");
      summary.innerHTML = icon("book") + '参考来源 <span class="source-count"></span>' + icon("chevron");
      summary.querySelector(".source-count").textContent = String(m.sources.length);
      sources.append(summary);
      const list = document.createElement("ol");
      for (const [i, source] of m.sources.slice(0, m.research ? 100 : 20).entries()) {
        const url = publicURL(source.url);
        if (!url) continue;
        const link = document.createElement("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        const title = document.createElement("strong"),
          host = document.createElement("small");
        title.textContent = String(m.research?researchSourceTitle(source):source.title).slice(0, 180);
        const number = document.createElement("span");
        number.className = "source-number";
        number.textContent = String(i + 1);
        const engine = { exa: "Exa", linkup: "Linkup", ceramic: "Ceramic",browser:"云端浏览器 · Bing",yahoo:"Yahoo Finance",nea:"新加坡国家环境局",openmeteo:"Open-Meteo",invesco:"Invesco",github:"GitHub",frankfurter:"央行参考汇率",gold:"Gold API",usgs:"USGS",crossref:"Crossref",npm:"npm",pypi:"PyPI" }[source.engine];
        const coverage=source.read?"已读正文":source.unavailable?"仅有摘录，正文未能读取":m.research?"搜索摘要":"";
        const date=source.publishedDate?"发布 "+source.publishedDate:source.lastModifiedDate?"页面更新 "+source.lastModifiedDate:"";
        host.textContent = [new URL(url).hostname,date,coverage,engine].filter(Boolean).join(" · ");
        const text = document.createElement("span");
        text.append(title, host);
        link.append(number, text);
        link.insertAdjacentHTML("beforeend", icon("external"));
        const item = document.createElement("li");
        item.append(link);
        const parent=publicURL(source.via);
        if(parent){const via=document.createElement("a"),n=m.sources.findIndex(s=>s.url===parent);
          via.className="source-parent";via.href=parent;via.target="_blank";via.rel="noopener noreferrer";
          via.textContent="引自 "+(n>=0?"["+String(n+1)+"] "+m.sources[n].title:new URL(parent).hostname);item.append(via);}
        list.append(item);
      }
      sources.append(list);
      node.append(sources);
    }
    if (m.role === "assistant" && (m.content || m.picture || m.error)) {
      const actions = document.createElement("div");
      actions.className = "message-actions";
      if (m.content) {
        const copy = document.createElement("button");
        copy.innerHTML = icon("copy") + "<span>复制</span>";
        copy.onclick = () =>
          navigator.clipboard
            .writeText(cleanAnswer(m.content))
            .then(() => toast("已复制"))
            .catch(() => toast("复制失败，请手动选择文字"));
        actions.append(copy);
        if (body.querySelector(".code-frame")) actions.append(actionButton("在画布中查看","canvas",()=>canvas.show(id+"/"+index+"/answer", {
          format:"answer",title:"代码与说明",content:node.renderedContent,body,draft:busy && index===messages.length-1
        }),true));
      }
      if (m.picture) {
        const download = document.createElement("a");
        download.href = m.picture;
        const ext=/^data:image\/(png|webp);/.exec(m.picture)?.[1] || "jpg";
        download.download = "veaix-" + Date.now() + "."+ext;
        download.innerHTML = icon("download") + "<span>下载图片</span>";
        actions.append(download);
      }
      if (resumeIndex >= 0 && (index === resumeIndex || index === messages.length - 1)) {
        const resume = actionButton("继续生成","send",() => generate(false,true),true);
        resume.className = "resume-answer";
        actions.prepend(resume);
      }
      if (index === messages.length - 1 && !busy && (!m.researchJob || m.researchJob.status==="completed")) {
        const retry = document.createElement("button");
        retry.innerHTML = icon("refresh") + "<span>重新生成</span>";
        retry.onclick = () => generate(true);
        actions.append(retry);
      }
      node.append(actions);
    }
    commitMessage(root,node,prior);
    if (summaryPosition!==undefined) {
      const text=root.children[index].querySelector(".thinking-stream");
      text.scrollTop=Number.isFinite(summaryPosition)?summaryPosition:text.scrollHeight;
    }
  }
}
async function openConversation(h,fromSidebar=false) {
      if (busy) return;
      const owner = user, auth = authEpoch, request = ++historyRequestEpoch;
      try {
        const b = await (await api("/api/history/" + h.id)).json();
        if (!user || owner !== user || auth !== authEpoch || request !== historyRequestEpoch) return;
        const nextModel = retiredModels.get(b.model) || b.model;
        if (!models.some(m=>m.id===nextModel)) await modelHub.refresh();
        if (!user || owner !== user || auth !== authEpoch || request !== historyRequestEpoch || busy) return;
        if (fromSidebar && (input.value.trim() || attachment || loadingFile)) {
          if (!await mayLeaveDraft()) return;
          if (!user || owner !== user || auth !== authEpoch || request !== historyRequestEpoch || busy) return;
        }
        canvas.reset(); editing?.cancel();
        input.value = ""; input.style.height = "auto";
        id = h.id;chatURL(id);
        revisions.set(id,b.revision ?? h.updated);
        messages = b.messages;
        modelHub.selectForConversation(nextModel);
        setMode(b.mode);
        const selectedName = models.find(m=>m.id===modelSelect.value)?.name;
        showNotice(nextModel !== b.model ? "原内置模型已停用，下一条消息将使用 "+selectedName+"。" :
          nextModel !== modelSelect.value ? "原模型当前不可用，下一条消息将使用 "+selectedName+"。" : "");
        attachment = null;
        renderAttachment();
        render();
        paintHistory();
        sidebar(false);
        researchClient.watch();
        historyAtStart=fromSidebar?h.id:"";
        if(fromSidebar)scroll.scrollTo({top:0,behavior:"instant"});else scrollEnd();
      } catch (e) {
        if (owner === user && auth === authEpoch && request === historyRequestEpoch) toast(e.message);
      }
}
function paintHistory() {
  const root = $("#history");
  root.replaceChildren();
  if (!user || !history.length) {
    const empty = document.createElement("div");
    empty.className = "history-empty";
    empty.textContent = user
      ? "还没有保存的对话，开始聊聊吧。"
      : "登录后可在这里查看和继续之前的对话。";
    root.append(empty);
    return;
  }
  const query = $("#history-search").value.trim().toLowerCase();
  const visibleHistory = history.filter(h => !query || String(h.title).toLowerCase().includes(query));
  if (!visibleHistory.length) {
    const empty = document.createElement("div");
    empty.className = "history-empty";
    empty.textContent = "没有找到相关对话，试试其他关键词。";
    root.append(empty);
  }
  for (const h of visibleHistory) {
    const row = document.createElement("div");
    row.className = "history-row" + (h.id === id ? " selected" : "");
    const open = document.createElement("button");
    const title=document.createElement("span");title.className="history-title";title.textContent=h.title;open.append(title);
    open.title = h.title;
    if (h.id===id) open.setAttribute("aria-current","true");
    open.onclick = () => openConversation(h,true);
    if(h.researchStatus){const tag=document.createElement("small");tag.className="history-research";tag.textContent=activeResearch(h.researchStatus)?"研究中":h.researchStatus==="completed"?"报告就绪":h.researchStatus==="awaiting_approval"?"待确认":"可继续";open.setAttribute("aria-label",h.title);open.append(tag);}
    const del = document.createElement("button");
    del.className = "history-delete";
    del.innerHTML = icon("close");
    del.ariaLabel = "删除 " + h.title;
    del.onclick = async () => {
      const auth = authEpoch;
      if (busy || !await confirmRemoval("删除这段对话？", "「" + h.title + "」将从历史记录中永久删除。", "删除对话")) return;
      if (busy || !user || auth !== authEpoch) return;
      await pendingSave;
      try {
        await api("/api/history/" + h.id, { method: "DELETE" });
        if (id === h.id) reset();
        await refreshHistory();
      } catch (e) {
        toast(e.message);
      }
    };
    row.append(open, del);
    root.append(row);
  }
}
async function refreshHistory() {
  const owner = user, auth = authEpoch, request = ++historyListEpoch;
  if (!user) {
    history = [];
    paintHistory();
    return;
  }
  try {
    const incoming = await (await api("/api/history")).json();
    if (!user || owner !== user || auth !== authEpoch || request !== historyListEpoch) return;
    history = incoming;
    paintHistory();
  } catch (e) {
    if (owner === user && auth === authEpoch && request === historyListEpoch) toast(e.message);
  }
}
async function save(model, turns = messages) {
  if (!user || !messages.length) return;
  const conversation=id, epoch=authEpoch;
  const record = {title:promptTitle(promptText(turns[0])), messages:turns, mode, model};
  const snapshot = JSON.stringify(record);
  async function persist() {
    if (epoch!==authEpoch || !user) return;
    const body = JSON.parse(snapshot);
    const write = async (target,revision) => (await api("/api/history/"+target,{
      method:"PUT", body:JSON.stringify({...body,messages:body.messages.map(target===conversation?historyMessage:copyForFork),revision})
    })).json();
    try {
      let target=conversation, result;
      try { result=await write(target,revisions.get(target) ?? null); }
      catch (e) {
        if (e.status!==409) throw e;
        target=crypto.randomUUID();body.messages=body.messages.map(copyForFork);result=await write(target,null);
        if (id===conversation && epoch===authEpoch) {
          id=target;messages=messages.map(copyForFork);chatURL(id);toast("另一窗口已变更原对话，本次回答已另存。");
        }
      }
      revisions.set(target,result.revision);
      if(target===id && epoch===authEpoch)chatURL(id);
      if (epoch===authEpoch) await refreshHistory();
    } catch(e) { if (epoch===authEpoch && id===conversation) showNotice("历史记录未保存："+e.message); }
  }
  pendingSave = pendingSave.then(persist,persist);
  await pendingSave;
}
function account() {
  updateSearchControl();
  $("#welcome .welcome-note").hidden = mode !== "image" || !!user;
  $("#session-status").parentElement.dataset.connected = String(!!user);
  $("#session-status").textContent = user ? "账户已连接" : "临时对话";
  $("#account-label").replaceChildren();
  const label = document.createElement("span");
  label.textContent = user ? "Ionize · 设置" : "登录与设置";
  $("#account-label").append(label);
  $("#user-email").textContent=user || "游客模式";
  $("#settings-login").hidden=!!user;$("#logout").hidden=!user;
  $("#quota-info").textContent=user ? "普通模型使用站点免费额度。BYOK 按服务商账户计费。对话和附件内容会保存至你的历史记录。" : "游客可以使用普通模型。登录后可保存历史、联网搜索和连接自己的模型。";
  $("#privacy-note").textContent = user
    ? "对话自动保存到你的账户。"
    : "游客对话不会保存，刷新即清空。";
}
function updateThinkingText(text,summary) {
  const previous=text.textContent;
  if (previous===summary) return;
  const following=text.scrollHeight-text.clientHeight-text.scrollTop<3;
  if (text.firstChild && summary.startsWith(previous)) text.firstChild.appendData(summary.slice(previous.length));
  else text.textContent=summary;
  if (following) text.scrollTop=text.scrollHeight;
}
function elapsedLabel(ms) {
  const seconds=Math.max(0,Math.floor(ms/1000));
  return seconds < 1 ? "" : seconds < 60 ? seconds+" 秒" : Math.floor(seconds/60)+" 分 "+(seconds%60)+" 秒";
}
function showElapsed(el,started) {
  if (el && started) el.textContent=elapsedLabel(Date.now()-started);
}
async function siteChallenge(action) {
  if (!sitekey) sitekey=(await (await api("/api/me")).json()).turnstileSitekey;
  return challenge(action,sitekey);
}
async function verifyGuest() {
  if (verifying) throw new Error("请先完成验证。");
  verifying=true;
  try {
    const token=await siteChallenge("guest_chat");
    const pass=await (await api("/api/guest/verify",{method:"POST",body:JSON.stringify({turnstileToken:token})})).json();
    guestExpires=pass.expires;
  } finally { verifying=false; }
}
async function launchResearch(response,selected,priorSubmission) {
  busy=submittingResearch=true;enable();render();scrollEnd();
  const jobId=priorSubmission?.jobId || crypto.randomUUID(),owner=user;
  try {
    await pendingSave;
    let target=priorSubmission?.conversationId || id;
    const body={jobId,model:selected.id,format:response.format,composeOnly:response.composeOnly===true,effort:$("#effort").value,searchEngine:$("#search-engine").value};
    const sendJob=async()=>{
      body.conversationId=target;body.revision=revisions.get(target)??null;
      body.record={title:promptTitle(promptText(messages[0])),model:selected.id,mode:"chat",messages:messages.slice(0,-1).map(target===id?historyMessage:copyForFork)};
      response.submission={jobId,conversationId:target};
      const serialized=JSON.stringify(body);
      return (await api("/api/research",{method:"POST",body:serialized,keepalive:new Blob([serialized]).size<60000,signal:AbortSignal.timeout(45000)})).json();
    };
    chatURL(target);
    let result;
    try {result=await sendJob();}
    catch(e){
      if(e.status===409){target=crypto.randomUUID();result=await sendJob();toast("另一窗口已变更原对话，本次研究已另存。");}
      else if(!e.status || e.status>=500){result=await sendJob();}
      else throw e;
    }
    if(user!==owner)return;
    if(id!==result.conversationId)messages=[...messages.slice(0,-1).map(copyForFork),response];
    id=result.conversationId;chatURL(id);revisions.set(id,result.revision);
    delete response.submission;delete response.activity;Object.assign(response,result.job);
    modelHub.remember(selected.id);
  }catch(e){response.error=e.message || "未能确认后台任务，请重试。";}
  finally{busy=submittingResearch=false;enable();render();scrollEnd();researchClient.watch();await refreshHistory();}
}
async function generate(retry = false, resume = false) {
  if (busy || loadingFile || verifying || waitingForModel()) return;
  if (mode === "image" && !user) { $("#login-dialog").showModal(); return; }
  historyRequestEpoch++;
  const text = input.value.trim();
  if (!retry && !resume && !text && !attachment) return;
  if (!user && mode==="chat" && guestExpires < Date.now()+1000) {
    try { await verifyGuest(); } catch(e) { showNotice(e.message); return; }
  }
  editing?.cancel();
  const retryContinuation = retry && !messages.at(-1)?.content && messages.at(-2)?.role === "user" && continuePrompt(messages.at(-2).content);
  const resumeIndex = mode === "chat" && (resume || retryContinuation || !retry && !attachment && continuePrompt(text)) ? interruptedAnswer(messages) : -1;
  const partial = messages[resumeIndex];
  if (resume && !partial) return;
  const earlierTurns = partial ? continuationContext(messages,resumeIndex) : null;
  const savedSources = partial?.sources?.length ? partial.sources :
    partial && messages.slice(resumeIndex + 1).findLast(m => m.role === "assistant" && m.sources?.length)?.sources;
  const partialFormat = partial && (partial.format || filesIn(partial.content,true).at(-1)?.format || requestedFormat(earlierTurns.at(-1)?.content));
  const previousAnswer = (retry || partial) && messages.at(-1)?.role === "assistant" ? messages.pop() : null;
  const priorFormat=previousAnswer?.primaryFormat || (previousAnswer?.research && previousAnswer.format==="md"?requestedFormat(promptText(messages.at(-1))):"") || previousAnswer?.format || "";
  showNotice();
  if (partial && !resume && !retry) {
    input.value = ""; input.style.height = "auto";
  } else if (!partial && !retry) {
    let content = text || "请总结这份文件的内容。";
    const m = { role: "user", content, display: content };
    if (attachment) {
      m.file = attachment.name;
      if (attachment.image) m.image = attachment.image;
      if (attachment.text)
        m.content +=
          '\n\n<uploaded_document name="' +
          attachment.name.replace(/[<>"&]/g, "_") +
          '">\n' +
          attachment.text +
          "\n</uploaded_document>";
    }
    messages.push(m);
    input.value = "";
    input.style.height = "auto";
    attachment = null;
    renderAttachment();
  }
  const selected = models.find((m) => m.id === modelSelect.value) || models[0];
  const research=!partial && mode==="chat" && !!user && (deepResearch || previousAnswer?.research===true && previousAnswer?.researchState?.taskKind!=="slides") && !searchIntent(promptText(messages.at(-1))).optOut;
  const search=partial ? !!partial.search : mode==="chat" && (useSearch || research);
  const response = {
    role: "assistant",
    content: partial?.content || "",
    startedAt:Date.now(),
    activity:"connecting",
    model: mode === "image" ? "FLUX.1 Schnell" : selected.name,
    search,...(research?{research:true}:{}),
    ...(search ? {searched:!!partial?.searched || !!savedSources?.length} : {}),
    ...(savedSources?.length ? {sources:savedSources} : {}),
    ...(partial?.summary ? {summary:partial.summary,firstTextMs:partial.firstTextMs} : {}),
    format: partial ? partialFormat : mode === "chat" ? requestedFormat(promptText(messages.at(-1)), $("#file-format").value || priorFormat, messages.at(-2)?.format) || (research?"md":"") : "",
  };
  if(research)response.primaryFormat=response.format;
  messages.push(response);
  canvas.beginTurn(id + "/" + (messages.length-1) + "/");
  if(!partial && (research || (user && mode==="chat" && response.format==="pptx"))){
    response.composeOnly=!research && (!search || searchIntent(promptText(messages.at(-2))).optOut);
    await launchResearch(response,selected,previousAnswer?.submission);return;
  }
  busy = true;
  controller = new AbortController();
  enable();
  render();
  scrollEnd();
  let timeout, frame=0, nextPaint=0;
  function paint(now){
    if(now<nextPaint){frame=requestAnimationFrame(paint);return;}
    const near=scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<150;
    render(true);if(near)scrollEnd();nextPaint=now+(response.content?40:100);
    frame=0;
  }
  const schedulePaint=()=>{if(!frame)frame=requestAnimationFrame(paint);};
  const waitClock = setInterval(()=>showElapsed($("#messages .message:last-child .wait-time"),response.startedAt),1000);
  const activeController = controller;
  const resetTimeout = duration => { clearTimeout(timeout); timeout = setTimeout(() => activeController.abort("timeout"), duration); };
  resetTimeout(mode === "chat" ? 16*60000 : 180000);
  try {
    if (mode === "image") {
      const r = await api("/api/image", {
        method: "POST",
        body: JSON.stringify({ prompt: messages.at(-2).content }),
        signal: controller.signal,
      });
      const b = await r.json();
      response.picture = b.url;
      if (b.temporary && user)
        showNotice("这张图片较大，只在当前页面保留，请及时下载。");
    } else {
      const context = (earlierTurns || messages.slice(0,-1))
        .filter((m) => !m.picture && m.content)
        .slice(-24);
      while (context.length > 1 && context[0].role !== "user") context.shift();
      if (context.some((m) => m.image) && !selected.vision)
        throw new Error("这段对话包含图片，请选择标有「视觉」的模型。");
      modelHub.remember(selected.id);
      const request = async (draft,diagramInstruction) => {
        const turns = context.map(({role,content,image}) => ({role,content,...(image ? {image} : {})}));
        if (diagramInstruction) turns.push({role:"assistant",content:response.content},{role:"user",content:diagramInstruction});
        if (draft && response.sources?.length && turns.length) {
          const urls = response.sources.flatMap((s,i) => publicURL(s.url) ? ["["+String(i+1)+"] "+s.url] : []);
          turns.at(-1).content += "\n\n本次回答已有的参考链接：\n"+urls.join("\n");
        }
        if (draft) turns.push({role:"assistant",content:draft},{role:"user",content:"继续"});
        const r = await api("/api/chat", {
          method: "POST",
          body: JSON.stringify({
            model: selected.id,
            search:search && !diagramInstruction && !(draft && response.sources?.length), research, continuation:!!draft,
            searchProgress: true,
            conversationId: id,
            searchEngine: $("#search-engine").value,
            effort: $("#effort").value,
            format: response.format,
            messages: turns,
          }),
          signal: controller.signal,
        });
        response.activity = "waiting";
        render(true);
        return r;
      };
      await streamChatReply({request,response,signal:activeController.signal,
        onReconnect:draft => {
          if (!draft) { showNotice("模型服务暂时中断，正在重试一次…"); return; }
          showNotice("连接中断，正在从已收到的正文继续…");
          return save(selected.id,[...messages.slice(0,-1),{...response,error:"连接中断，草稿已保留。"}]);
        },
        onEvent:obj => {
          if (!partial && response.firstTextMs===undefined && response.content.trim()) response.firstTextMs=Date.now()-response.startedAt;
          if (obj.activity) {
            const {stage}=obj.activity;
            if (Array.isArray(obj.activity.sources)) response.sources = obj.activity.sources;
            if (stage==="search" || stage==="synthesis") response.searched=true;
            if (stage !== "waiting" || response.activity === "connecting") response.activity=stage;
          }
          if (typeof obj.summary === "string") response.summary = ((response.summary || "") + obj.summary).slice(0,12000);
          resetTimeout(16*60000);
          if (obj.sources?.length) response.sources = obj.sources;
          if (obj.currentCoverage==="limited") response.currentCoverage="limited";
          if (obj.warning) showNotice(String(obj.warning));
          schedulePaint();
        }
      });
      if (!response.truncated) {
        showNotice();
        if (!research && !response.format) response.content=diagramMarkdown(response.content,promptText(context.at(-1)));
        const repair = !research && !response.format && diagramRepair(response.content,promptText(context.at(-1)));
        if (repair) {
          showNotice("正在补绘示意图…");
          const supplement = {content:""};
          try {
            await streamChatReply({request:draft=>request(draft,repair.instruction),response:supplement,signal:activeController.signal,
              onEvent:()=>resetTimeout(16*60000),onReconnect:()=>{}});
            const repaired = repair.apply(supplement.content);
            if (repaired) { response.content=repaired; showNotice(); }
            else showNotice("模型未能补全所需示意图。");
          } catch (error) {
            if (activeController.signal.aborted) throw error;
            showNotice("示意图补绘未完成。"+error.message);
          }
        }
      }
    }
  } catch (e) {
    if (controller.signal.aborted) {
      response.error =
        controller.signal.reason === "timeout"
          ? "等待超时，请重试或切换模型。"
          : "已停止生成。";
    } else {
      if (e.status===428) guestExpires=0;
      response.error=e.message;
    }
  } finally {
    clearTimeout(timeout);
    clearInterval(waitClock);
    cancelAnimationFrame(frame);
    const anchor=scroll.scrollTop,atEnd=scroll.scrollHeight-anchor-scroll.clientHeight<180;
    busy = false;
    controller = null;
    enable();
    response.content = cleanAnswer(response.content, !!(response.error || response.truncated));
    render(false,response);
    if (atEnd) scrollEnd(); else scroll.scrollTop=anchor;
    delete response.activity;
    await save(selected.id);
  }
}
async function readFile(file) {
  if (!file) return;
  if (busy) return;
  if (file.size > 10 * 1024 * 1024) {
    toast("文件不能超过 10 MB");
    return;
  }
  loadingFile = true;
  enable();
  showNotice("正在读取文件…");
  try {
    const name = file.name;
    const ext = name.split(".").pop().toLowerCase();
    if (["jpg", "jpeg", "png", "webp"].includes(ext)) {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const c = canvas.getContext("2d");
      c.fillStyle = "#fff";
      c.fillRect(0, 0, canvas.width, canvas.height);
      c.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      attachment = { name, image: canvas.toDataURL("image/jpeg", 0.8) };
      if (!models.find((m) => m.id === modelSelect.value)?.vision) {
        modelHub.selectForConversation("@cf/google/gemma-4-26b-a4b-it");
        toast("已切换到 Gemma 4 以读取图片");
      }
    } else {
      let text = "",
        truncated = false;
      if (ext === "pdf") {
        const pdfjs = await import("/vendor/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.mjs";
        const task = pdfjs.getDocument({
          data: await file.arrayBuffer(),
          cMapUrl: "/vendor/cmaps/",
          cMapPacked: true,
          standardFontDataUrl: "/vendor/standard_fonts/",
          useWasm:false,
        });
        try {
          const pdf = await task.promise;
          for (let i = 1; i <= Math.min(pdf.numPages, 40); i++) {
            const page = await pdf.getPage(i);
            const content = await page.getTextContent();
            text +=
              "\n[第 " +
              i +
              " 页]\n" +
              content.items.map((v) => v.str).join(" ");
            if (text.length > 24000) {
              truncated = true;
              break;
            }
          }
          if (pdf.numPages > 40) truncated = true;
        } finally {
          await task.destroy();
        }
        if (text.replace(/\[第 \d+ 页\]/g, "").trim().length < 10)
          throw new Error(
            "这份 PDF 没有可提取的文字。请上传页面截图进行识别。",
          );
      } else if (
        [
          "txt",
          "md",
          "csv",
          "json",
          "js",
          "ts",
          "py",
          "html",
          "htm",
          "svg",
          "css",
          "xml",
          "yaml",
          "yml",
          "log",
        ].includes(ext)
      ) {
        text = await file.text();
        if (text.includes("\u0000"))
          throw new Error("不支持二进制文件，请上传文本或 PDF。");
      } else
        throw new Error("支持图片、PDF、TXT、Markdown、CSV 和常见代码文件。");
      if (text.length > 24000) truncated = true;
      attachment = { name, text: text.slice(0, 24000) };
      if (truncated)
        toast("已截取前 24,000 字／最多 40 页，其余内容不会发送。");
    }
    showNotice();
    renderAttachment();
    input.focus();
  } catch (e) {
    showNotice(e.message);
  } finally {
    loadingFile = false;
    $("#file").value = "";
    enable();
  }
}
$("#file").onchange = (e) => readFile(e.target.files[0]);
$("#attach-file").onclick = () => {closeAdd();$("#file").click();};
$("#research-shortcut").onclick=()=>{closeAdd();setResearch(!deepResearch);};
$("#document-card").onclick = () => $("#file").click();
$("#send").onclick = () => (busy ? controller?.abort() : generate());
function fitInput(){
  if(CSS.supports("field-sizing","content"))return;
  input.style.height="auto";input.style.height=input.scrollHeight+"px";
}
if(!CSS.supports("field-sizing","content")){
  let width=0;
  new ResizeObserver(([entry])=>{if(entry.contentRect.width!==width){width=entry.contentRect.width;fitInput();}}).observe(input);
}
input.oninput = () => {
  fitInput();
  enable();
};
input.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (!busy) generate();
  }
};
document.querySelectorAll("[data-prompt]").forEach(
  (e) =>
    (e.onclick = () => {
      input.value = e.dataset.prompt;
      input.focus();
      enable();
    }),
);
document
  .querySelectorAll("[data-mode]")
  .forEach((e) => (e.onclick = () => startConversation(e.dataset.mode)));
$("#new-chat").onclick = () => startConversation();
$("#menu").onclick = () => sidebar(true);
$("#menu").setAttribute("aria-controls", "sidebar");
$("#sidebar-close").onclick = () => sidebar(false);
$("#shade").onclick = () => sidebar(false);
$("#sidebar").addEventListener("keydown", e => {
  if (e.key !== "Tab" || !document.body.classList.contains("sidebar-open")) return;
  const first = $("#sidebar .brand"), last = $("#account");
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
$("#refresh-history").onclick = refreshHistory;
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "k") {
    e.preventDefault();
    if (!document.querySelector("dialog[open],#canvas-panel[aria-modal=true]")) void startConversation();
  }
  if (e.key === "Escape" && !document.querySelector("dialog[open]")) sidebar(false);
});
document
  .querySelectorAll(".dialog-close")
  .forEach((e) => (e.onclick = () => e.closest("dialog").close()));
$("#account").onclick = () => {
  if (busy) return;
  if (document.body.classList.contains("sidebar-open")) sidebar(false);
  researchClient.settings();$("#account-dialog").showModal();
};
$("#settings-login").onclick=()=>{$("#account-dialog").close();$("#login-dialog").showModal();};
function readingFont(value) {
  document.body.dataset.readingFont = value === "system" ? "system" : "reading";
  $("#reading-font").value=document.body.dataset.readingFont;
}
try { readingFont(localStorage.getItem("veaix-reading-font")); } catch { readingFont(); }
$("#reading-font").onchange=e=>{readingFont(e.target.value);try{localStorage.setItem("veaix-reading-font",e.target.value);}catch{}};
$("#login-form").onsubmit = async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const button = form.querySelector("[type=submit]");
  button.disabled = true;
  $("#login-error").textContent = "";
  const auth = ++authEpoch;
  historyRequestEpoch++;
  historyListEpoch++;
  try {
    const data = Object.fromEntries(new FormData(form));
    data.turnstileToken=await siteChallenge("login");
    const b = await (
      await api("/api/login", { method: "POST", body: JSON.stringify(data) })
    ).json();
    if (auth !== authEpoch) return;
    form.reset();
    $("#login-dialog").close();
    const destination=new URL(location.href).searchParams.get("chat");reset();
    user = b.email;
    discoveringSession = false;
    account();
    await modelHub.authChanged(b.modelPreferences);
    await refreshHistory();
    if(auth===authEpoch && researchId(destination))await openConversation({id:destination});
    researchClient.watch();if (auth === authEpoch) toast("登录成功");
  } catch (err) {
    $("#login-error").textContent = err.message;
  } finally {
    button.disabled = false;
  }
};
$("#logout").onclick = async () => {
  const auth = ++authEpoch;
  historyRequestEpoch++;
  historyListEpoch++;
  try {
    await modelHub.flushWrites();
    await api("/api/logout", { method: "POST", body: "{}" });
    if (auth !== authEpoch) return;
    user = null;
    revisions.clear();
    useSearch = deepResearch = false;
    history = [];
    $("#account-dialog").close();
    reset();
    account();
    paintHistory();
    await modelHub.authChanged();
  } catch (e) {
    toast(e.message);
  }
};
$("#export").onclick = () => {
  if (!messages.length) {
    toast("当前还没有对话");
    return;
  }
  const text = messages
    .map(
      (m) =>
        "## " +
        (m.role === "user" ? "你" : "VEAIX · " + m.model) +
        "\n\n" +
        (m.display || cleanAnswer(m.content)) +
        (m.file ? "\n\n附件：" + m.file : "") +
        (m.picture ? "\n\n[生成的图片请在网页中单独下载]" : ""),
    )
    .join("\n\n---\n\n");
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/markdown;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "veaix-conversation.md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
try {
  document.body.classList.toggle(
    "dark",
    localStorage.getItem("veaix-theme") === "dark",
  );
} catch {}
$("#theme").onclick = () => {
  document.body.classList.toggle("dark");
  try {
    localStorage.setItem(
      "veaix-theme",
      document.body.classList.contains("dark") ? "dark" : "light",
    );
  } catch {}
};
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  e.preventDefault();
  if (mode === "chat") readFile(e.dataTransfer.files[0]);
});
async function init() {
  const auth = authEpoch;
  modelSelect.replaceChildren(...models.map((m) => new Option(m.name, m.id)));
  // Session discovery determines which model catalog to load.
  setMode(
    new URL(location.href).searchParams.get("mode") === "image"
      ? "image"
      : "chat",
  );
  try {
    const b = await (await api("/api/me", {signal:AbortSignal.timeout(10000)})).json();
    if (auth !== authEpoch) return;
    user = b.email;
    sitekey=b.turnstileSitekey; guestExpires=b.guestExpires||0;
    $("#region-note").hidden = !b.restricted;
    await modelHub.authChanged(b.modelPreferences, b.models, modelSelect.value);
  } catch {
    if (auth !== authEpoch) return;
    showNotice("暂时无法连接服务，请刷新重试。");
  } finally {
    discoveringSession = false;
    enable();
  }
  account();
  await refreshHistory();
  const destination=new URL(location.href).searchParams.get("chat");
  if(user && researchId(destination))await openConversation({id:destination});
  researchClient.watch();
}
for (const [selector, name] of [
  ["#new-chat>span", "plus"],
  ["[data-mode=chat]>span", "chat"],
  ["[data-mode=image]>span", "image"],
  ["#menu", "menu"],
  ["#theme", "theme"],
  ["#upload", "plus"],
  ["#refresh-history", "refresh"],
  ["#account .avatar", "user"],
  ["#document-card>span", "file"],
]) {
  document.querySelector(selector).innerHTML = icon(name);
}
document
  .querySelectorAll("[data-prompt]>span")
  .forEach((el, i) => (el.innerHTML = icon(["idea", "book", "code"][i])));

document
  .querySelectorAll("[data-icon]")
  .forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
$("#export").innerHTML = icon("download") + "<span>导出</span>";
modelHub = initModelHub({ api, getUser: () => user, getModels: () => models, setModels: value => { models = value; }, getBusy: () => busy, toast, showNotice, onModelChange: enable, openSidebar: sidebar });
function paintModel() { modelHub?.render(); }
function closePicker(focus = false) { modelHub?.close(focus); }
function updateSearchControl() {
  const toggle = $("#web-search");
  toggle.setAttribute("aria-pressed", String(useSearch));
  toggle.lastElementChild.textContent=deepResearch?"深度研究":"联网";
  toggle.setAttribute("aria-label",deepResearch?"深度研究已开启，点击关闭":"联网搜索");
  $("#research-mode").value=deepResearch?"deep":"";
  $("#research-shortcut").setAttribute("aria-pressed",String(deepResearch));
  toggle.title = !user ? "登录后使用联网搜索" : useSearch ? "关闭按需联网" : "开启按需联网";
  $("#search-engine").disabled = !user || !useSearch;
  $("#search-cost").textContent = deepResearch ? "模型按需检索，最多 100 次，可沿网页引用继续阅读。可关闭页面，回到原对话查看进度和下载报告。" : !user ? "登录后可使用联网搜索。" : useSearch
    ? "按需联网已开启，实际检索时使用站点余额。" : "开启「联网」可选择引擎，实际检索时使用站点余额。";
  if(user && useSearch && $("#search-engine").value==="browser") $("#search-cost").textContent=(deepResearch?"深度研究可沿引用继续阅读。":"")+"云端浏览器按实际运行时长使用 Cloudflare 套餐额度。";
}
$("#search-engine").onchange=updateSearchControl;
function setResearch(enabled){
  if(enabled && !user){updateSearchControl();closeOptions();$("#login-dialog").showModal();return;}
  deepResearch=enabled;if(enabled)useSearch=true;updateSearchControl();
}
$("#research-mode").onchange=()=>setResearch($("#research-mode").value==="deep");
$("#web-search").onclick = () => {
  if (!user) {
    $("#login-dialog").showModal();
    return;
  }
  useSearch = !useSearch; if(!useSearch)deepResearch=false;
  updateSearchControl();
};
matchMedia("(max-width:760px)").addEventListener("change", () =>
  sidebar(false),
);
$("#history-search").oninput = paintHistory;
$("#scroll-bottom").onclick = scrollEnd;
scroll.addEventListener("scroll", () => { if(scroll.scrollTop>2)historyAtStart="";$("#scroll-bottom").hidden = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 180 || !messages.length; }, {passive:true});
sidebar(false);
init();
