import {columnFractions} from "./office-figures.mjs";
import { blocks } from "./office.mjs";

let engine, cached;
function pdfEngine() {
  if (!engine) engine = new Promise((resolve,reject)=>{
    const tag=document.createElement("script");tag.src="/vendor/pdfmake.min.js";
    tag.onload=()=>{
      const pdf=window.pdfMake, prefix=location.origin+"/vendor/pdf-";
      const regular=prefix+"Regular.otf",bold=prefix+"Bold.otf";
      pdf.setUrlAccessPolicy(url=>url===regular || url===bold);
      pdf.setFonts({Noto:{normal:regular,bold,italics:regular,bolditalics:bold}});
      resolve(pdf);
    };
    tag.onerror=()=>{engine=null;tag.remove();reject(new Error("PDF 组件加载失败，请重试。"));};
    document.head.append(tag);
  });
  return engine;
}
function pdfDefinition(documentBlocks) {
  const content=[]; let pageBreak;
  const inline = rs=>rs.map(r=>({text:r.text,bold:r.bold,italics:r.italic,...(r.link ? {link:r.link,color:"#26635a",decoration:"underline"} : {})}));
  for (const b of documentBlocks) {
    if (b.kind==="break") { if(content.length) pageBreak="before"; continue; }
    if (b.kind==="rule") {content.push({canvas:[{type:"line",x1:0,y1:0,x2:475,y2:0,lineColor:"#ccd6ce",lineWidth:.6}],margin:[0,5,0,5]});continue;}
    let node;
    if (b.kind==="table") {
      const body=b.rows.map((r,i)=>r.map(c=>({text:inline(c),bold:i===0,fillColor:i===0?"#dce9e2":i%2?"#ffffff":"#f2f5f2",margin:[3,4]})));
      node={table:{headerRows:1,widths:columnFractions(b.rows).map(f=>(f*100)+"%"),body},layout:"lightHorizontalLines"};
    } else {
      node={text:inline(b.runs)};
      if(b.level) Object.assign(node,{fontSize:b.level===1?22:b.level===2?15:13,bold:true,headlineLevel:b.level});
      if(b.kind==="list") {node.text.unshift({text:b.number===null?"•  ":b.number+".  "});node.margin=[12+b.depth*12,0,0,5];}
      if(b.kind==="quote") {node.color="#486459";node.margin=[14,2,0,7];}
    }
    node.margin ??= b.level ? [0,9,0,5] : [0,2,0,7];
    if(pageBreak) node.pageBreak = pageBreak;
    pageBreak=undefined;content.push(node);
  }
  return {pageSize:"A4",pageMargins:[48,45,48,52],defaultStyle:{font:"Noto",fontSize:10.5,lineHeight:1.32,color:"#243a34"},content,
    info:{title:documentBlocks.find(b=>b.level===1)?.text || "VEAIX",author:"VEAIX"},
    footer:(n,total)=>({text:n+" / "+total,alignment:"right",fontSize:8,color:"#64736c",margin:[0,14,48,0]}),
    pageBreakBefore:(node,ctx)=>!!node.headlineLevel && ctx.getFollowingNodesOnPage().length===0 && ctx.getNodesOnNextPage().length>0};
}
async function typesetPdf(source) {
  const options={method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({source})};
  for(let attempt=0;;attempt++){
    let response;
    try{response=await fetch("/api/documents/pdf",options);}
    catch(error){if(attempt || error.name==="AbortError")throw error;}
    if(response?.ok && response.headers.get("content-type")?.startsWith("application/pdf"))return response.blob();
    if(attempt || (response && ![502,503,504].includes(response.status)))
      throw Error((await response?.json().catch(()=>({})))?.error || "PDF 排版暂不可用，请稍后重试。");
    await response?.body?.cancel();
    await new Promise(resolve=>setTimeout(resolve,750));
  }
}
export function pdfFile(content) {
  if (cached?.content === content) return cached.promise;
  const documentBlocks=blocks(content);
  const hasMath=runs=>runs.some(r=>r.math);
  const rich=documentBlocks.some(b=>b.kind==="chart" || hasMath(b.runs) || b.rows?.some(row=>row.some(hasMath)));
  const promise=rich ? typesetPdf(content) : pdfEngine().then(pdf=>pdf.createPdf(pdfDefinition(documentBlocks)).getBlob());
  cached={content,promise};
  promise.catch(()=>{if(cached?.promise===promise)cached=null;});
  return promise;
}
export function forgetPdf() { cached=null; }
