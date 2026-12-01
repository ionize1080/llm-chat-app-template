import { blocks, slides, slideGeometry, documentFile } from "./office.mjs";
import { calculatedSheets, workbookSheets } from "./workbook.mjs";
import { pdfFile } from "./pdf-output.mjs";
import { wordPages } from "./word-pages.mjs";

const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
function inline(runs) {
  return runs.map(r=>{
    let node=document.createTextNode(r.text);
    for (const tag of [r.code&&"code",r.italic&&"em",r.bold&&"strong",r.link&&"a"].filter(Boolean)) {
      const wrap=el(tag); wrap.append(node);node=wrap;
      if(tag==="a"){wrap.href=r.link;wrap.rel="noopener noreferrer";wrap.target="_blank";}
    }
    return node;
  });
}
function displayBlock(b) {
  if(b.kind==="table") {
    const table=el("table");
    for(const [i,row] of b.rows.entries()){
      const tr=el("tr");for(const c of row){const cell=el(i===0?"th":"td");cell.append(...inline(c));tr.append(cell);}table.append(tr);
    }
    return table;
  }
  const tag=b.level?"h"+b.level:({quote:"blockquote",code:"pre",break:"hr",rule:"hr"}[b.kind] || "p");
  const n=el(tag);if(b.kind==="list"){n.className="office-list";n.append(b.number===null?"•  ":b.number+". ");n.style.paddingInlineStart=(b.depth+1)+"em";}
  n.append(...inline(b.runs));return n;
}
export function officeView(view,file) {
  let disposed=false,task,job,observer,fitWord,number=1,total=1;
  const host=el("div"),pageHost=el("div");host.className="office-view";view.replaceChildren(host);
  const nav=el("div");nav.className="office-pages"; const prev=el("button","上一页"), label=el("span"), next=el("button","下一页");
  prev.type=next.type="button";label.setAttribute("aria-live","polite");nav.append(prev,label,next);
  const zoom=el("select");zoom.setAttribute("aria-label","预览缩放");
  for(const [value,name] of [["fit","适应宽度"],["1","100%"],["1.25","125%"],["1.5","150%"]])zoom.add(new Option(name,value));
  nav.append(zoom);
  zoom.onchange=()=>{if(fitWord){fitWord();return;}
    const width={pptx:1280,pdf:794,xlsx:900}[file.format]||794;
    pageHost.style.width=zoom.value==="fit"?"":Math.round(width*Number(zoom.value))+"px";
    host.classList.toggle("zoomed-office",zoom.value!=="fit");};
  host.append(nav,pageHost);
  function state(){prev.disabled=number<=1;next.disabled=number>=total;label.textContent=number+" / "+total;}
  function pager(draw){
    function go(delta){if(number+delta<1||number+delta>total)return;number+=delta;state();draw();view.scrollTop=0;}
    prev.onclick=()=>go(-1);next.onclick=()=>go(1);
    nav.onkeydown=e=>{if(e.target===zoom)return;if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();go(e.key==="ArrowLeft"?-1:1);}};
    state();draw();
  }
  if(file.format==="pptx"){
    const deck=slides(file.content);total=deck.length;
    pager(()=>{
      const page=deck[number-1];if(!page)return;
      const section=el("section"),layout=slideGeometry(page,number-1);
      section.className="preview-slide positioned-slide"+(layout.cover?" slide-cover":"");
      function place(element,{x,y,w,h,fontSize}){
        Object.assign(element.style,{left:x/13.33333*100+"%",top:y/7.5*100+"%",width:w/13.33333*100+"%",height:h/7.5*100+"%",fontSize:fontSize/9.6+"cqw"});
        section.append(element);return element;
      }
      place(el("h2",page.title),layout.title).className="slide-title";
      for(const {block,...box} of layout.items){const cell=el("div");cell.className="slide-item";cell.append(displayBlock(block));place(cell,box);}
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
          pageHost.replaceChildren(canvas);job=page.render({canvas,viewport});await job.promise;
        })().catch(e=>{if(e.name!=="RenderingCancelledException" && target===number)fail();});
      });
    })().catch(fail);
  } else {
    nav.hidden=true; const article=el("article");article.className="preview-document";
    article.append(...blocks(file.content).map(displayBlock));pageHost.replaceChildren(article);
  }
  return ()=>{disposed=true;observer?.disconnect();job?.cancel();task?.destroy().catch(()=>{});};
}
