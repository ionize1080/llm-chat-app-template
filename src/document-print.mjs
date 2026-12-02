import {blocks} from "./office.mjs";
import {renderMathHTML} from "./math-markdown.mjs";
import {chartFigure,columnFractions} from "./office-figures.mjs";

const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
function inline(runs) {
  return runs.map(r=>{
    if(r.math){const span=el("span");span.innerHTML=renderMathHTML({tex:r.math,display:r.display});return span;}
    let node=document.createTextNode(r.text);
    for(const tag of [r.code&&"code",r.italic&&"em",r.bold&&"strong",r.link&&"a"].filter(Boolean)){
      const outer=el(tag);outer.append(node);if(tag==="a")outer.href=r.link;node=outer;
    }
    return node;
  });
}
export async function typeset(source) {
  const article=el("article");
  for(const b of blocks(source)){
    let node;
    if(b.kind==="break"){node=el("div");node.className="page-break";}
    else if(b.kind==="rule")node=el("hr");
    else if(b.kind==="chart"){
      node=el("figure");node.append(el("figcaption",b.chart.title));
      const drawing=el("div");drawing.innerHTML=chartFigure(b.chart).svg;node.append(drawing);
    }else if(b.kind==="table"){
      node=el("table");const group=el("colgroup");for(const f of columnFractions(b.rows)){const col=el("col");col.style.width=f*100+"%";group.append(col);}node.append(group);
      const head=el("thead"),body=el("tbody");node.append(head,body);
      for(const [i,row] of b.rows.entries()){const tr=el("tr");for(const cell of row){const td=el(i===0?"th":"td");td.append(...inline(cell));tr.append(td);}(i===0?head:body).append(tr);}
    }else{
      node=el(b.level?"h"+b.level:({code:"pre",quote:"blockquote"}[b.kind]||"p"));
      if(b.kind==="equation")node.className="equation";
      if(b.kind==="list"){node.style.paddingLeft=4+b.depth*4+"mm";node.append(b.number===null?"•  ":b.number+".  ");}
      node.append(...inline(b.runs));
    }
    article.append(node);
  }
  document.body.replaceChildren(article);
  document.title=article.querySelector("h1")?.textContent || "VEAIX";
  await document.fonts.ready;
  for(const equation of article.querySelectorAll(".katex-display")){
    const contents=equation.querySelector(".katex-html");
    if(contents && contents.getBoundingClientRect().width>equation.clientWidth && equation.clientWidth>0)
      equation.style.fontSize=equation.clientWidth/contents.getBoundingClientRect().width+"em";
  }
  await document.fonts.ready;
}
