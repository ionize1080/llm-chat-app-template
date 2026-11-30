import DOMPurify from "dompurify";
import { slides, blocks, presentation, documentFile } from "./office.mjs";
let loading;
function office() {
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
export function artifactCard(file,notify) {
  const card=el("section");card.className="artifact-card";
  const description=el("div");description.append(el("small",file.format.toUpperCase()),el("strong",file.title));card.append(description);
  const download=async()=>{try{
    let blob;
    if (file.format==="html") blob=new Blob([file.content],{type:"text/html;charset=utf-8"});
    else { await office(); blob=file.format==="pptx"?await presentation(file.content,window.PptxGenJS):await documentFile(file.content,window.JSZip); }
    const url=URL.createObjectURL(blob),a=el("a");a.href=url;a.download=(file.title.replace(/[<>:"/\\|?*\x00-\x1f]/g,"_").slice(0,85)||"VEAIX")+"."+file.format;
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(e){notify(e.message||"文件生成失败，请重试。");}};
  function preview() {
    const dialog=el("dialog");dialog.className="artifact-dialog";dialog.setAttribute("aria-label",file.title);
    const bar=el("header");bar.append(el("strong",file.title),button("下载",download),button("关闭",()=>dialog.close()));
    const view=el("div");view.className="artifact-view";
    if (file.format==="html") { const frame=el("iframe");frame.setAttribute("sandbox","");frame.title=file.title;frame.referrerPolicy="no-referrer";frame.srcdoc=safePage(file.content);view.append(frame); }
    else if(file.format==="pptx") {
      for(const [i,page] of slides(file.content).entries()){const section=el("section");section.className="preview-slide";section.append(el("small",String(i+1)),el("h2",page.title));const list=el("ul");for(const line of page.lines)list.append(el("li",line));section.append(list);view.append(section);}
    }else {const article=el("article");article.className="preview-document";for(const b of blocks(file.content)) article.append(el(b.kind==="title"?"h1":b.kind==="heading"?"h2":"p",(b.kind==="list"?"• ":"")+b.text));view.append(article);}
    dialog.append(bar,view);document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();
  }
  card.append(button("预览",preview),button("下载",download));return card;
}
