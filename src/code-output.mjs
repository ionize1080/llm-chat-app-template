import { icon } from "./icons.mjs";
import { office } from "./artifacts.mjs";

const extensions = {javascript:"js",typescript:"ts",python:"py",bash:"sh",shell:"sh",powershell:"ps1",ruby:"rb",rust:"rs",csharp:"cs",cpp:"cpp",kotlin:"kt",markdown:"md",yaml:"yaml",text:"txt",plaintext:"txt"};
function fileName(label, index, used) {
  const lang = (label.trim().split(/\s+/)[0] || "text").toLowerCase();
  const proposed = /(?:^|\s)filename=(?:"([^"]+)"|'([^']+)'|([^\s]+))/.exec(label);
  const path = proposed?.slice(1).find(Boolean);
  const safe = path && path.length <= 200 && path.split("/").every(part =>
    part && !/^\.{1,2}$|[ .]$|[<>:"\\|?*\x00-\x1f]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part));
  const ext = extensions[lang] || (/^[a-z\d]{1,10}$/.test(lang) ? lang : "txt");
  let name = safe ? path : "code-" + (index+1) + "." + ext;
  const split = /^(.*?)(\.[^./]+)?$/.exec(name);
  let suffix = 2;
  while (used.has(name.toLowerCase())) name = split[1] + "-" + suffix++ + (split[2] || "");
  used.add(name.toLowerCase());
  return {name,label:safe ? name : lang};
}
function control(action, label, symbol) {
  const button = document.createElement("button");
  button.type = "button"; button.dataset.codeAction = action; button.title = label;
  button.innerHTML = icon(symbol); button.append(label);
  return button;
}
export function decorateCode(body, labels, ready) {
  const used = new Set(), blocks = [...body.querySelectorAll("pre")].filter(pre => pre.querySelector(":scope > code"));
  for (const [index,pre] of blocks.entries()) {
    const {name,label} = fileName(labels[pre.dataset.codeIndex] || "",index,used);
    const frame = document.createElement("section"), bar = document.createElement("div"), title = document.createElement("span");
    frame.className = "code-frame"; frame.dataset.filename = name;
    bar.className = "code-toolbar"; title.className = "code-label"; title.textContent = label;
    const copy = control("copy","复制代码","copy"), save = control("save","下载","download");
    save.disabled = !ready;
    bar.append(title,copy,save); pre.before(frame); frame.append(bar,pre);
  }
  if (blocks.length > 1 && ready) {
    const actions = document.createElement("div"); actions.className = "code-bundle";
    actions.append(control("copy-all","复制全部代码","copy"),control("zip","下载全部 (.zip)","download"));
    body.append(actions);
  }
}
function saveBlob(blob,name) {
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export function initCodeActions(notify) {
  // Delegation also serves the cloned answer in the canvas.
  document.addEventListener("click",async event => {
    const button = event.target.closest("button[data-code-action]");
    if (!button || button.disabled) return;
    const {codeAction:action} = button.dataset;
    const group = button.closest(".body");
    if (!group) return;
    const frames = action === "copy-all" || action === "zip" ? [...group.querySelectorAll(".code-frame")] : [button.closest(".code-frame")];
    const files = frames.map(f => ({name:f.dataset.filename,code:f.querySelector("pre > code").textContent}));
    try {
      if (action === "save") saveBlob(new Blob([files[0].code],{type:"text/plain;charset=utf-8"}),files[0].name.split("/").at(-1));
      else if (action === "zip") {
        await office();
        const zip = new window.JSZip();
        for (const file of files) zip.file(file.name,file.code);
        saveBlob(await zip.generateAsync({type:"blob"}),"veaix-code.zip");
      } else {
        await navigator.clipboard.writeText(files.length === 1 ? files[0].code : files.map(f=>f.name+"\n"+f.code).join("\n"));
        const previous = button.innerHTML;
        button.disabled = true; button.innerHTML = icon("check") + "已复制";
        setTimeout(()=>{button.disabled=false;button.innerHTML=previous;},1200);
      }
    } catch { notify(action.startsWith("copy") ? "复制失败，请手动选择代码。" : "下载失败，请重试。"); }
  });
}
