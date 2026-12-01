import { blocks, slides } from "./office.mjs";
import { workbookSheets } from "./workbook.mjs";
import { pdfFile } from "./pdf-output.mjs";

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
  let disposed=false,task,job,number=1,total=1;
  const host=el("div"),pageHost=el("div");host.className="office-view";view.replaceChildren(host);
  const nav=el("div");nav.className="office-pages"; const prev=el("button","上一页"), label=el("span"), next=el("button","下一页");
  prev.type=next.type="button";label.setAttribute("aria-live","polite");nav.append(prev,label,next);
  host.append(nav,pageHost);
  function state(){prev.disabled=number<=1;next.disabled=number>=total;label.textContent=number+" / "+total;}
  function pager(draw){
    function go(delta){if(number+delta<1||number+delta>total)return;number+=delta;state();draw();view.scrollTop=0;}
    prev.onclick=()=>go(-1);next.onclick=()=>go(1);
    nav.onkeydown=e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();go(e.key==="ArrowLeft"?-1:1);}};
    state();draw();
  }
  if(file.format==="pptx"){
    const deck=slides(file.content);total=deck.length;
    pager(()=>{
      const page=deck[number-1];if(!page)return;
      const section=el("section");section.className="preview-slide"+(number===1&&!page.items.length?" slide-cover":"");
      section.append(el("h2",page.title),...page.items.map(displayBlock));pageHost.replaceChildren(section);
      if(page.notes.length){const notes=el("details");notes.className="slide-notes";notes.append(el("summary","讲者备注"),el("p",page.notes.join("\n")));pageHost.append(notes);}
    });
  } else if(file.format==="xlsx"){
    const sheets=workbookSheets(file.content);total=sheets.length;
    pager(()=>{const sheet=sheets[number-1],article=el("article"),table=el("table");article.className="preview-document";
      article.append(el("h2",sheet.name));for(const row of sheet.rows){const tr=el("tr");for(const value of row.cells){const cell=el(row.header?"th":"td");cell.append(...inline(value));tr.append(cell);}table.append(tr);}
      article.append(table);pageHost.replaceChildren(article);});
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
  return ()=>{disposed=true;job?.cancel();task?.destroy().catch(()=>{});};
}
