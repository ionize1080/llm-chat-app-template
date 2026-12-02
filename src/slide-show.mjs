import {openDeck} from "./pptx-file.mjs";
import {revealStep} from "./slide-motion.mjs";
import {slideWheel} from "./slide-wheel.mjs";

export function startSlideShow(content,pages,start,opener){
  const dialog=document.createElement("dialog"),stage=document.createElement("div"),bar=document.createElement("div");
  dialog.className="slide-show";dialog.setAttribute("aria-label","幻灯片放映");
  stage.className="show-stage";bar.className="show-controls";
  const frame=document.createElement("div");frame.className="show-frame";frame.append(stage);
  const notes=document.createElement("aside");notes.className="show-notes";notes.hidden=true;notes.setAttribute("aria-label","讲者备注");
  const status=document.createElement("span");status.setAttribute("role","status");status.textContent="正在准备放映…";
  function button(label,action){
    const b=document.createElement("button");b.type="button";b.textContent=label;b.addEventListener("click",action);return b;
  }
  const picker=document.createElement("select");picker.setAttribute("aria-label","跳到幻灯片");
  pages.forEach((p,i)=>picker.add(new Option((i+1)+" / "+pages.length+"　"+p.title,String(i))));
  const prev=button("上一步",()=>advance(-1)),next=button("下一步",()=>advance(1));
  const noteButton=button("讲者备注",()=>{notes.hidden=!notes.hidden;noteButton.setAttribute("aria-pressed",String(!notes.hidden));});
  noteButton.setAttribute("aria-pressed","false");
  const exit=button("结束放映",()=>dialog.close());
  bar.append(prev,picker,status,next,noteButton,exit);dialog.append(frame,notes,bar);document.body.append(dialog);
  let viewer,originals,busy=true,closed=false,page=start,beat=0,animation;
  const steps=i=>[0,...new Set((originals?.[i]||[]).map(n=>revealStep(n.name)).filter(Boolean).sort((a,b)=>a-b))];
  function controls(){
    prev.disabled=busy || page===0 && beat===0;
    next.disabled=busy || page===pages.length-1 && beat===steps(page).length-1;
    picker.disabled=busy;picker.value=String(page);
  }
  async function draw(transition=false){
    if(closed)return;
    busy=true;controls();
    try{
      const cues=steps(page),current=cues[beat];
      viewer.presentationData.slides[page].nodes=originals[page].filter(n=>revealStep(n.name)<=current);
      await viewer.renderSlide(page);
      if(closed)return;
      const motion=pages[page].motion?.transition;
      if(transition && motion && motion!=="none" && !matchMedia("(prefers-reduced-motion: reduce)").matches){
        animation?.cancel();
        const from=motion==="push"?{transform:"translateX(5%)",opacity:.35}:motion==="wipe"?{clipPath:"inset(0 100% 0 0)"}:{opacity:.25};
        animation=stage.animate([from,{}],{duration:260,easing:"ease-out"});
      }
      notes.textContent=pages[page].notes.join("\n\n")||"此页没有讲者备注。";
      status.textContent=cues.length>1?"逐步显示 "+beat+" / "+(cues.length-1):"";
    }catch{status.textContent="此页放映失败，可重新选择页面。";}
    finally{busy=false;controls();}
  }
  function advance(direction){
    if(busy || closed)return;
    const target=beat+direction;
    if(target>=0 && target<steps(page).length){beat=target;void draw();return;}
    const dest=page+direction;if(dest<0 || dest>=pages.length)return;
    page=dest;beat=direction>0?0:steps(dest).length-1;void draw(true);
  }
  picker.onchange=()=>{page=Number(picker.value);beat=0;void draw(true);};
  frame.onclick=e=>{if(!e.target.closest("a,button"))advance(1);};
  slideWheel(frame,(_event,direction)=>!(direction<0?prev:next).disabled,advance);
  dialog.onkeydown=e=>{
    if(e.key==="Escape"){e.preventDefault();dialog.close();return;}
    if(e.target===picker || e.target.tagName==="BUTTON" && [" ","Enter"].includes(e.key))return;
    if(["ArrowRight","PageDown"," ","Enter","ArrowLeft","PageUp","Home","End"].includes(e.key)){
      e.preventDefault();e.stopPropagation();if(busy)return;
      if(e.key==="Home" || e.key==="End"){page=e.key==="Home"?0:pages.length-1;beat=e.key==="Home"?0:steps(page).length-1;void draw(true);}
      else advance(["ArrowLeft","PageUp"].includes(e.key)?-1:1);
    }
  };
  function cleanup(){
    if(closed)return;
    closed=true;animation?.cancel();viewer?.destroy();dialog.remove();
    if(opener?.isConnected)opener.focus();
  }
  dialog.addEventListener("close",cleanup,{once:true});
  dialog.showModal();dialog.tabIndex=-1;dialog.focus();controls();
  if(dialog.requestFullscreen)dialog.requestFullscreen().catch(()=>{});
  (async()=>{
    try{
      const result=await openDeck(content,stage);if(closed){result.destroy();return;}
      viewer=result;
      const {materializeAllSlideNodes}=await import("/vendor/pptx-viewer.mjs");
      if(closed)return;
      materializeAllSlideNodes(viewer.presentationData);
      originals=viewer.presentationData.slides.map(slide=>slide.nodes);
      await draw(true);
    }catch{if(!closed)status.textContent="放映加载失败，请关闭后重试。";}
  })();
  return ()=>{if(!closed)dialog.close();};
}
