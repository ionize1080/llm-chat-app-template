import {renderMathHTML} from "./math-markdown.mjs";
import {chartFigure,columnFractions} from "./office-figures.mjs";
import {openDeck,deckTypeChoice,deckDraft} from "./pptx-file.mjs";
import {slideTypeLabels} from "./slide-design.mjs";
import {startSlideShow} from "./slide-show.mjs";
import { blocks, slides, slideGeometry, documentFile, safeLink } from "./office.mjs";
import { calculatedSheets, workbookSheets } from "./workbook.mjs";
import { pdfFile } from "./pdf-output.mjs";
import { wordPages } from "./word-pages.mjs";

const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
function inline(runs) {
  return runs.map(r=>{
    if(r.math){const span=el("span");span.innerHTML=renderMathHTML({tex:r.math,display:r.display});return span;}
    let node=document.createTextNode(r.text);
    for (const tag of [r.code&&"code",r.italic&&"em",r.bold&&"strong",r.link&&"a"].filter(Boolean)) {
      const wrap=el(tag); wrap.append(node);node=wrap;
      if(tag==="a"){wrap.href=r.link;wrap.rel="noopener noreferrer";wrap.target="_blank";}
    }
    return node;
  });
}
function displayBlock(b) {
  if(b.kind==="chart"){const figure=el("figure");figure.append(el("figcaption",b.chart.title));const plot=el("div");plot.innerHTML=chartFigure(b.chart).svg;plot.firstElementChild.style.cssText="width:100%;height:auto";figure.append(plot);return figure;}
  if(b.kind==="table") {
    const table=el("table"),group=el("colgroup");for(const width of columnFractions(b.rows)){const col=el("col");col.style.width=width*100+"%";group.append(col);}table.append(group);
    for(const [i,row] of b.rows.entries()){
      const tr=el("tr");for(const c of row){const cell=el(i===0?"th":"td");cell.append(...inline(c));tr.append(cell);}table.append(tr);
    }
    return table;
  }
  const tag=b.level?"h"+b.level:({quote:"blockquote",code:"pre",break:"hr",rule:"hr"}[b.kind] || "p");
  const n=el(tag);if(b.kind==="list"){n.className="office-list";n.append(b.number===null?"•  ":b.number+". ");n.style.paddingInlineStart=(b.depth+1)+"em";}
  n.append(...inline(b.runs));return n;
}
function pdfLinks(page,viewport,annotations){
  const boxes=[];
  for(const item of annotations){
    const url=item.subtype==="Link" && safeLink(item.url);
    if(!url || !Array.isArray(item.rect) || item.rect.length!==4 || !item.rect.every(Number.isFinite))continue;
    const [x1,y1]=viewport.convertToViewportPoint(item.rect[0],item.rect[1]),[x2,y2]=viewport.convertToViewportPoint(item.rect[2],item.rect[3]);
    const bound=n=>Math.min(100,Math.max(0,n));
    const left=bound(Math.min(x1,x2)/viewport.width*100),right=bound(Math.max(x1,x2)/viewport.width*100);
    const top=bound(Math.min(y1,y2)/viewport.height*100),bottom=bound(Math.max(y1,y2)/viewport.height*100);
    if(left>=right || top>=bottom)continue;
    // Some CJK PDFs store one link rectangle per glyph. Keep one hit target across a line of linked text.
    const prior=boxes.at(-1);
    if(prior && prior.url===url && Math.abs(prior.top-top)<.12 && Math.abs(prior.bottom-bottom)<.12 && left<=prior.right+.25 && right>=prior.left-.25){
      prior.left=Math.min(prior.left,left);prior.right=Math.max(prior.right,right);
    }else boxes.push({url,left,right,top,bottom});
  }
  for(const {url,left,right,top,bottom} of boxes){
    const link=el("a");link.className="pdf-link";link.href=url;link.target="_blank";link.rel="noopener noreferrer";
    link.title=url;link.setAttribute("aria-label","打开引用 "+url);
    Object.assign(link.style,{left:left+"%",top:top+"%",width:(right-left)+"%",height:(bottom-top)+"%"});
    page.append(link);
  }
}
import {slideWheel} from "./slide-wheel.mjs";
export function officeView(view,file) {
  let disposed=false,task,job,observer,fitWord,number=1,total=1;
  const host=el("div"),pageHost=el("div");host.className="office-view";view.replaceChildren(host);
  const nav=el("div");nav.className="office-pages"; const prev=el("button","上一页"), label=el("span"), next=el("button","下一页");
  const reading=el("div");reading.className="office-reading";reading.setAttribute("role","group");reading.setAttribute("aria-label","分页和缩放");
  prev.type=next.type="button";label.setAttribute("aria-live","polite");reading.append(prev,label,next);nav.append(reading);
  const zoom=el("select");zoom.setAttribute("aria-label","预览缩放");
  for(const [value,name] of [["fit","适应宽度"],["1","100%"],["1.25","125%"],["1.5","150%"]])zoom.add(new Option(name,value));
  const zoomWrap=el("div");zoomWrap.className="select-wrap";zoomWrap.append(zoom);reading.append(zoomWrap);
  zoom.onchange=()=>{if(fitWord){fitWord();return;}
    const width={pptx:1280,pdf:794,xlsx:900}[file.format]||794;
    pageHost.style.width=zoom.value==="fit"?"":Math.round(width*Number(zoom.value))+"px";
    host.classList.toggle("zoomed-office",zoom.value!=="fit");};
  host.append(nav,pageHost);
  function state(){prev.disabled=number<=1;next.disabled=number>=total;label.textContent=number+" / "+total;}
  function pager(draw){
    function go(delta){if(number+delta<1||number+delta>total)return;number+=delta;state();draw();view.scrollTop=0;}
    prev.onclick=()=>go(-1);next.onclick=()=>go(1);
    nav.onkeydown=e=>{if(e.target.tagName==="SELECT")return;if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();go(e.key==="ArrowLeft"?-1:1);}};
    state();draw();
  }
  let deckViewer,closeShow;
  if(file.format==="pptx")slideWheel(pageHost,(event,direction)=>zoom.value==="fit" && !!event.target.closest(".positioned-slide") && !(direction<0?prev:next).disabled,
    direction=>(direction<0?prev:next).click());
  if(file.format==="pptx" && !file.draft){
    let deck=slides(deckDraft(file.content));
    const notes=el("details"),loading=el("p","正在读取 PowerPoint 文件…");
    notes.className="slide-notes";
    const type=el("select");type.setAttribute("aria-label","演示稿字体组合");type.title="字体组合将用于预览、放映和下载";
    type.add(new Option("原稿字体",""));
    for(const [id,name] of Object.entries(slideTypeLabels))type.add(new Option(name,id));
    type.value=deckTypeChoice(file.content);
    const play=el("button","放映");play.type="button";play.title="从当前页放映，使用方向键翻页";
    play.onclick=()=>{closeShow?.();closeShow=startSlideShow(file.content,deck,number-1,play);};
    const edit=el("button","校订原稿");edit.type="button";
    edit.onclick=()=>{
      const dialog=el("dialog");dialog.className="deck-editor";dialog.setAttribute("aria-label","校订演示稿");
      const field=el("textarea");field.setAttribute("aria-label","演示稿原稿");field.value=deckDraft(file.content);field.maxLength=240000;
      const apply=el("button","应用到本机"),cancel=el("button","取消"),reset=el("button","还原初稿");
      const controls=el("div");controls.append(reset,cancel,apply);
      dialog.append(el("h2","校订演示稿"),field,controls);document.body.append(dialog);
      reset.onclick=()=>{field.value=file.content;field.focus();};
      cancel.onclick=()=>dialog.close();
      apply.onclick=()=>{
        if(!field.value.trim()){field.setCustomValidity("请保留演示稿内容");field.reportValidity();return;}
        field.setCustomValidity("");deck=slides(deckDraft(file.content,field.value));
        number=Math.min(number,deck.length||1);dialog.close();redraw();
      };
      field.oninput=()=>field.setCustomValidity("");
      dialog.addEventListener("close",()=>{dialog.remove();edit.focus();},{once:true});
      dialog.showModal();field.focus();
    };
    const actions=el("div");actions.className="deck-actions";actions.setAttribute("role","group");actions.setAttribute("aria-label","演示稿工具");
    const typeWrap=el("div");typeWrap.className="select-wrap";typeWrap.append(type);
    play.className="play-deck";actions.append(typeWrap,edit,play);nav.append(actions);
    let loadVersion=0;
    async function display(){
      const version=++loadVersion;
      deckViewer?.destroy();deckViewer=undefined;prev.disabled=next.disabled=play.disabled=true;
      const sheet=el("div");sheet.className="binary-slide positioned-slide";pageHost.replaceChildren(loading,sheet,notes);
      const viewer=await openDeck(file.content,sheet);
      if(disposed || loadVersion!==version){viewer.destroy();return;}
      deckViewer=viewer;total=viewer.slideCount;loading.remove();play.disabled=false;
      let revision=0;
      pager(async()=>{
        const token=++revision;
        await viewer.renderSlide(number-1);
        if(disposed || token!==revision)return;
        const entries=deck[number-1]?.notes||[];notes.hidden=!entries.length;notes.open=false;
        notes.replaceChildren(el("summary","讲者备注"),el("p",entries.join("\n")));
      });
    }
    function redraw(){display().catch(()=>{if(!disposed)loading.textContent="PowerPoint 预览加载失败，可重新打开或下载查看。";});}
    type.onchange=()=>{deckTypeChoice(file.content,type.value);redraw();};
    redraw();
  }else if(file.format==="pptx"){
    const deck=slides(file.content);total=deck.length;
    pager(()=>{
      const page=deck[number-1];if(!page)return;
      const section=el("section"),layout=slideGeometry(page,number-1);
      section.className="preview-slide positioned-slide"+(layout.cover?" slide-cover":"");
      const design=page.design;
      section.style.backgroundColor="#"+(layout.cover?design.cover:design.paper);
      section.style.color=layout.cover?"white":"#"+design.ink;section.style.fontFamily=design.body;
      function place(element,{x,y,w,h,fontSize}){
        Object.assign(element.style,{left:x/13.33333*100+"%",top:y/7.5*100+"%",width:w/13.33333*100+"%",height:h/7.5*100+"%",fontSize:fontSize/9.6+"cqw"});
        section.append(element);return element;
      }
      const title=place(el("h2",page.title),layout.title);title.className="slide-title";title.style.fontFamily=design.head;
      if(layout.milestones){
        const marks=layout.milestones;
        const line=place(el("div"),{x:marks[0].x+.22,y:marks[0].y+.22,w:marks.at(-1).x-marks[0].x,h:.025,fontSize:1});line.style.background="#90aba1";
        for(const mark of marks){const badge=place(el("span",String(mark.number)),{x:mark.x,y:mark.y,w:.46,h:.46,fontSize:16});badge.style.cssText+=";border-radius:50%;display:grid;place-items:center;background:#285a51;color:white;font-weight:bold";}
      }
      for(const {block,milestone,...box} of layout.items){
        const cell=el("div");cell.className="slide-item";cell.append(displayBlock(milestone?{...block,kind:"paragraph"}:block));
        if(block.kind==="table"){cell.style.setProperty("--slide-rows",String(block.rows.length));cell.style.setProperty("--slide-cell-padding",(.45*layout.scale)+"cqw");}
        place(cell,box);
      }
      place(el("small",number+" / "+total),{x:11.2,y:7.02,w:1.4,h:.24,fontSize:10}).className="slide-page";
      pageHost.replaceChildren(section);
      if(page.notes.length){const notes=el("details");notes.className="slide-notes";notes.append(el("summary","讲者备注"),el("p",page.notes.join("\n")));pageHost.append(notes);}
    });
  } else if(file.format==="xlsx"){
    pageHost.append(el("p","正在排版工作簿…"));state();
    function display(sheets){
      if(disposed)return;total=sheets.length;
      pager(()=>{const sheet=sheets[number-1],article=el("article"),table=el("table");article.className="preview-document";
        article.append(el("h2",sheet.name));
        sheet.rows.forEach((row,r)=>{const tr=el("tr");
          row.cells.forEach((runs,c)=>{const cell=el(row.header?"th":"td"),result=sheet.calculated?.get((r+1)+","+(c+1));
            if(result){cell.textContent=String(result.value);cell.title="="+result.formula;cell.className="formula-value";}
            else cell.append(...inline(runs));
            tr.append(cell);
          });table.append(tr);
        });
        article.append(table);pageHost.replaceChildren(article);
      });
    }
    calculatedSheets(file.content).then(display).catch(()=>display(workbookSheets(file.content)));
  } else if(file.format==="docx" && !file.draft){
    const stage=el("div"),styles=el("div"),paper=el("div");stage.className="word-stage";paper.className="word-paper";stage.append(paper);
    pageHost.replaceChildren(el("p","正在排版 Word…"));state();
    (async()=>{
      const [viewer,blob]=await Promise.all([import("/vendor/word-preview.mjs"),documentFile(file.content)]);if(disposed)return;
      await viewer.renderAsync(blob,paper,styles,{className:"veaix-word",inWrapper:false,renderAltChunks:false,renderComments:false,ignoreLastRenderedPageBreak:false,useBase64URL:true});
      if(disposed)return;
      const sections=[...paper.querySelectorAll("section.veaix-word")];if(!sections.length)throw Error("empty Word document");
      for(const a of paper.querySelectorAll("a[href]")){a.target="_blank";a.rel="noopener noreferrer";}
      pageHost.replaceChildren(styles,stage);await document.fonts.ready;if(disposed)return;
      const pages=wordPages(sections);total=pages.length;
      function fit(){const sheet=pages[number-1].sheet;if(disposed || !sheet?.offsetWidth)return;
        const factor=zoom.value==="fit"?Math.min(1,pageHost.clientWidth/sheet.offsetWidth):Number(zoom.value);
        stage.style.width=Math.ceil(sheet.offsetWidth*factor)+"px";
        paper.style.transform="scale("+factor+")";stage.style.height=Math.ceil(sheet.offsetHeight*factor)+"px";}
      fitWord=fit;observer=new ResizeObserver(fit);observer.observe(pageHost);
      pager(()=>{const page=pages[number-1];sections.forEach(s=>{s.style.display=s===page.sheet?"":"none";});
        if(page.frame)page.frame.scrollLeft=page.offset;
        const footer=page.sheet.querySelector("footer p");
        if(footer && /^\s*\d*\s*$/.test(footer.textContent))footer.textContent=String(number);
        fit();
      });
    })().catch(()=>{if(disposed)return;nav.hidden=true;const article=el("article");article.className="preview-document";article.append(...blocks(file.content).map(displayBlock));pageHost.replaceChildren(el("small","当前显示文档内容预览"),article);});
  } else if(file.format==="pdf" && !file.draft){
    pageHost.append(el("p","正在排版 PDF…"));state();
    const fail=()=>{if(!disposed)pageHost.replaceChildren(el("p","PDF 预览加载失败，重新打开作品可重试。"));};
    (async()=>{
      const [pdfjs,blob]=await Promise.all([import("/vendor/pdf.mjs"),pdfFile(file.content)]);
      if(disposed)return;
      pdfjs.GlobalWorkerOptions.workerSrc="/vendor/pdf.worker.mjs";
      const data=await blob.arrayBuffer();if(disposed)return;
      task=pdfjs.getDocument({data,useWasm:false});const pdf=await task.promise;if(disposed)return;
      total=pdf.numPages;
      pager(()=>{const target=number;job?.cancel();
        (async()=>{const page=await pdf.getPage(target);if(disposed||number!==target)return;
          const canvas=el("canvas"),viewport=page.getViewport({scale:1.65});canvas.className="pdf-sheet";canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
          canvas.setAttribute("aria-label","PDF 第 "+target+" 页");canvas.setAttribute("role","img");
          const frame=el("div"),text=el("details");frame.className="pdf-page";text.className="pdf-text";
          frame.append(canvas);text.append(el("summary","查看本页文字"));
          text.ontoggle=async()=>{if(!text.open || text.childElementCount>1)return;
            const copy=el("p","正在读取文字…");text.append(copy);
            try{const content=await page.getTextContent();
              copy.textContent=content.items.filter(i=>typeof i.str==="string").map(i=>i.str+(i.hasEOL?"\n":"")).join("");
            }catch{copy.textContent="本页文字读取失败。";}
          };
          pageHost.replaceChildren(frame,text);job=page.render({canvas,viewport});
          const [,annotations]=await Promise.all([job.promise,page.getAnnotations({intent:"display"}).catch(()=>[])]);
          if(!disposed && frame.isConnected)pdfLinks(frame,viewport,annotations);
        })().catch(e=>{if(e.name!=="RenderingCancelledException" && target===number)fail();});
      });
    })().catch(fail);
  } else {
    nav.hidden=true; const article=el("article");article.className="preview-document";
    article.append(...blocks(file.content).map(displayBlock));pageHost.replaceChildren(article);
  }
  return ()=>{disposed=true;closeShow?.();deckViewer?.destroy();observer?.disconnect();job?.cancel();task?.destroy().catch(()=>{});};
}
