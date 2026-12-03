import {chartSpec,chartDocument} from "./inline-chart.mjs";
import {mountDiagram} from "./inline-diagram.mjs";
import {diagramPrefix,readDiagram} from "./diagram-scene.mjs";
import {icon} from "./icons.mjs";

const pending=new WeakMap();
const make=(tag,cls)=>{const n=document.createElement(tag);if(cls)n.className=cls;return n;};
// Layered defaults give unstyled controls a coherent appearance while letting
// each authored simulation define its own composition, colours and typography.
const visualDefaults=`<style>@layer veaix-controls{
  :root{color-scheme:light dark;--visual-paper:#fffdf9;--visual-ink:#30332f;--visual-rule:#d7d7cc;--visual-accent:#a95037}
  @media(prefers-color-scheme:dark){:root{--visual-paper:#262723;--visual-ink:#f0eee6;--visual-rule:#55574d;--visual-accent:#efab85}}
  body{margin:0;padding:clamp(12px,3vw,24px);color:var(--visual-ink);background:var(--visual-paper);font:14px/1.5 system-ui,"Microsoft YaHei",sans-serif}
  :where(button,select,input,output){font:inherit;color:inherit;accent-color:var(--visual-accent)}
  :where(button,select){min-height:34px;border:1px solid var(--visual-rule);border-radius:7px;background:var(--visual-paper);padding:4px 10px}
  :where(button,select,summary,input):focus-visible{outline:2px solid var(--visual-accent);outline-offset:2px}
  :where(button[aria-pressed=true]){border-color:var(--visual-accent)}
  :where(output){font-variant-numeric:tabular-nums}
  :where(canvas,svg,img){max-width:100%}
}</style>`;
function styleVisual(source){
  const head=source.indexOf("</head>");
  return head>=0?source.slice(0,head)+visualDefaults+source.slice(head):source.replace(/^(?:<!doctype[^>]*>)?/i,match=>match+visualDefaults);
}
function materialize(spec){
  if(spec.kind==="veaix-chart"){
    let data;try{data=chartSpec(JSON.parse(spec.text));}catch{}
    return data?{format:"html",title:data.title,content:chartDocument(data),nativeChart:true}:null;
  }
  const content=spec.text.trim(),svg=/^(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(content)&&/<\/svg>\s*$/i.test(content);
  if(!svg && !/^(?:<!doctype\s+html[\s>]|<(?:html|head|body|main|section|div)[\s>])/i.test(content))return null;
  const name=content.match(/<title\b[^>]*>([^<]{1,140})<\/title>/i)?.[1] || content.match(/<svg\b[^>]*\baria-label=["']([^"']{1,120})["']/i)?.[1];
  return {format:svg?"svg":"html",title:name || "交互图形",content:svg?content:styleVisual(content)};
}
window.addEventListener("message",event=>{
  if(event.origin!=="null")return;
  const height=event.data?.veaixInlineHeight;
  if(!Number.isFinite(height) && (event.data!=="veaix-preview-ready" || event.ports.length!==1))return;
  const frame=[...document.querySelectorAll("iframe.inline-frame")].find(f=>f.contentWindow===event.source);
  if(!frame)return;
  if(Number.isFinite(height)){frame.style.height=Math.max(160,Math.min(1400,Math.ceil(height)))+"px";return;}
  if(!pending.has(frame))return;
  const doc=pending.get(frame);pending.delete(frame);event.ports[0].postMessage({html:doc,autosize:true});event.ports[0].close();
});
export function inlineFigures(body,specs,prefix,{expand,download,generating,drafts}){
  const rendered=new Set();
  body.querySelectorAll("[data-inline-figure]").forEach(slot=>{
    const index=Number(slot.dataset.inlineFigure),spec=specs[index];
    if(!Number.isInteger(index) || !spec || rendered.has(index)){slot.removeAttribute("data-inline-figure");return;}
    rendered.add(index);
    const native=spec.kind==="veaix-diagram" || spec.kind==="veaix-geometry";
    const draft=!spec.complete && generating && native ? diagramPrefix(spec.text) : "";
    if (spec.complete) drafts?.delete(index);
    if(native && (spec.complete || draft)){
      const figure=make("figure","inline-diagram");
      figure.dataset.visualKey=prefix+"/"+index;
      figure.visualSource=spec.complete ? spec.text : draft;
      let scene;
      if (draft) {
        const cached=drafts?.get(index);
        if (cached?.source===draft) scene=cached.scene;
        else { scene=readDiagram(draft);drafts?.set(index,{source:draft,scene}); }
      }
      if(spec.complete || scene?.elements.some(el=>el.type!=="label" && el.type!=="label3d")){
        if(draft) figure.setAttribute("aria-busy","true");
        figure.activateVisual=()=>mountDiagram(figure,scene || spec.text,!!draft);
        slot.replaceWith(figure);
        return;
      }
    }
    if(!spec.complete){slot.className="visual-wait";slot.textContent=generating?"正在生成图形…":"图形代码未完整生成。";return;}
    const file=materialize(spec);
    if(!file){const fallback=make("details","visual-source"),title=make("summary"),pre=make("pre");
      title.textContent="图形格式未识别，查看源内容";pre.textContent=spec.text;fallback.append(title,pre);slot.replaceWith(fallback);return;}
    const fig=make("figure","inline-visual");fig.dataset.visualKey=prefix+"/"+index;fig.visualSource=spec.text;
    const frameBox=make("div","inline-frame-box"),bar=make("figcaption"),label=make("strong");label.textContent=file.title;
    const button=(title,symbol,action)=>{const b=make("button");b.type="button";b.title=title;b.setAttribute("aria-label",title);b.innerHTML=icon(symbol);b.onclick=action;return b;};
    const mount=()=>{const frame=make("iframe","inline-frame");frame.title=file.title;frame.loading="lazy";frame.referrerPolicy="no-referrer";frame.setAttribute("sandbox","allow-scripts");
      const doc=file.format==="svg"?'<html><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%}svg{display:block;width:100%;height:100%}</style>'+file.content+'</html>':file.nativeChart?file.content+"<style>#heading{display:none}</style>":file.content;
      pending.set(frame,doc);frame.src="/api/artifact-preview";frameBox.replaceChildren(frame);};
    fig.activateVisual=mount;
    bar.append(label,button("重播图形","refresh",mount),button("放大查看图形","external",()=>expand(fig.dataset.visualKey,file)),button("下载图形","download",()=>download(file)));
    fig.append(bar,frameBox);slot.replaceWith(fig);
  });
}
function replaceAround(parent, incoming, keep) {
  const retained = new Set(keep.values());
  for (const child of [...parent.childNodes]) if (!retained.has(child)) child.remove();
  let anchor = null;
  for (const child of [...incoming.childNodes].reverse()) {
    const next = keep.get(child) || child;
    if (next.parentNode !== parent || next.nextSibling !== anchor) parent.insertBefore(next,anchor);
    anchor = next;
  }
}

export function commitMessage(root,node,prior){
  const figures="figure.inline-visual,figure.inline-diagram";
  if(prior){
    const old=new Map([...prior.querySelectorAll(figures)].map(f=>[f.dataset.visualKey,f]));
    const buttons=new Map([...prior.querySelectorAll("button[data-preview-key]")].map(b=>[b.dataset.previewKey,b]));
    if(buttons.size && node.querySelector("button[data-preview-key]") && !old.size && !node.querySelector(figures)){
      const body=prior.querySelector(".body"),incoming=node.querySelector(".body"),cards=new Map();
      // Reparenting even a connected button during a pointer gesture can
      // cancel its click. Preserve the button and its ancestors in place.
      for(const next of node.querySelectorAll("button[data-preview-key]")){
        const original=buttons.get(next.dataset.previewKey);
        if(!original)continue;
        original.onclick=next.onclick;
        if(original.textContent!==next.textContent)original.textContent=next.textContent;
        cards.set(next.parentNode,original.parentNode);
        replaceAround(original.parentNode,next.parentNode,new Map([[next,original]]));
      }
      replaceAround(body,incoming,cards);
      replaceAround(prior,node,new Map([[incoming,body]]));
      prior.renderedContent=node.renderedContent;
      return;
    }
    if(old.size){
      prior.before(node);
      for(const next of node.querySelectorAll(figures)){
        const original=old.get(next.dataset.visualKey);
        if(!original || original.className!==next.className || original.visualSource!==next.visualSource || original.ariaBusy!==next.ariaBusy)continue;
        if(typeof Element.prototype.moveBefore==="function"){next.parentNode.moveBefore(original,next);next.remove();}
        else if(original.classList.contains("inline-diagram"))next.replaceWith(original);
      }
      prior.remove();
    }else prior.replaceWith(node);
  }else root.append(node);
  for(const figure of node.querySelectorAll(figures))if(!figure.dataset.mounted && !figure.querySelector("iframe"))figure.activateVisual?.();
}
