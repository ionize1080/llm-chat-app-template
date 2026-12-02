import {mathExtensions,protectTablePipes} from "./math-tokens.mjs";
import { marked, Marked } from "marked";
import {columnFractions} from "./office-figures.mjs";
import {chartSpec} from "./inline-chart.mjs";

export function safeLink(href) {
  try { const url = new URL(href); return ["http:","https:"].includes(url.protocol) ? url.href : undefined; }
  catch { return undefined; }
}
const officeMarkdown=new Marked({gfm:true});
officeMarkdown.use({extensions:mathExtensions()});
function runs(tokens, style = {}, marker = "") {
  return (tokens || []).flatMap(t => {
    const options = {...style};
    if (t.type === "veaixMathInline" || t.type === "veaixMathBlock") {
      if (t.pending) return [{...options,text:t.raw}];
      const tex=marker?t.text.replaceAll(marker,"|"):t.text;
      return [{...options,text:tex,math:tex,display:t.display}];
    }
    if (t.type === "strong") options.bold = true;
    if (t.type === "em") options.italic = true;
    if (t.type === "codespan") options.code = true;
    if (t.type === "link") options.link = safeLink(t.href);
    return t.tokens ? runs(t.tokens,options,marker) : [{...options,text:t.type === "br" ? "\n" : t.text || ""}];
  });
}
export const plain = values => values.map(r=>r.text).join("");
export function blocks(content,forSlides=false) {
  const result = [];
  const input=forSlides || !/[\\$]/.test(content)?{source:content,marker:""}:protectTablePipes(content);
  const inline=tokens=>runs(tokens,{},input.marker);
  let listId = 0;
  function add(kind, values, extra = {}) { result.push({kind,runs:values,text:plain(values),...extra}); }
  function visit(tokens,depth = 0) {
    for (const t of tokens) {
      if (t.type === "table") {
        add("table",[],{rows:[t.header,...t.rows].map(row=>row.map(cell=>inline(cell.tokens)))});
      } else if (t.type === "list") {
        const group = ++listId;
        for (const [i,item] of t.items.entries()) {
          const nested = item.tokens.filter(x=>x.type === "list");
          const values = inline(item.tokens.filter(x=>x.type !== "list"));
          add("list",values,{depth,group,number:t.ordered ? Number(t.start)+i : null});
          visit(nested,depth+1);
        }
      } else if (t.type === "veaixMathBlock") add(t.pending?"paragraph":"equation",inline([t]));
      else if (t.type === "heading") add(t.depth === 1 ? "title" : "heading",inline(t.tokens),{level:t.depth});
      else if (t.type === "blockquote") add("quote",inline(t.tokens));
      else if (t.type === "code" && t.lang?.trim()==="veaix-chart"){
        let chart;try{chart=chartSpec(JSON.parse(t.text));}catch{}
        if(!chart)throw Error("演示文稿中的图表数据不完整，请重新生成该页。");
        add("chart",[],{chart});
      }else if (t.type === "code") add("code",[{text:t.text,code:true}]);
      else if (t.type === "html" && /^<!--\s*pagebreak\s*-->$/i.test(t.raw.trim())) add("break",[]);
      else if (t.type === "hr") add("rule",[]);
      else if (t.type !== "space") add("paragraph",t.tokens ? inline(t.tokens) : [{text:t.text || t.raw || ""}]);
    }
  }
  visit(forSlides ? marked.lexer(content,{gfm:true}) : officeMarkdown.lexer(input.source)); return result;
}
function slideMath(text){
  return text.replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]*\\[a-z]+[^$\n]*)\$/g,(original,...groups)=>{
    let value=groups.slice(0,4).find(v=>typeof v==="string").trim();
    value=value.replace(/\\(?:d?frac)\{([-+\d.,]+)\}\{([-+\d.,]+)\}/g,"$1 / $2")
      .replace(/\\(?:text|mathrm|operatorname)\{([^{}]*)\}/g,"$1")
      .replace(/\\(approx|times|cdot|leq?|geq?|pm|neq|pi|quad|qquad)\b/g,(_,k)=>({approx:"≈",times:"×",cdot:"·",le:"≤",leq:"≤",ge:"≥",geq:"≥",pm:"±",neq:"≠",pi:"π",quad:"  ",qquad:"   "})[k])
      .replace(/\\%/g,"%").replace(/\\[,;:!]/g," ").replace(/\^\{?2\}?/g,"²").replace(/\^\{?3\}?/g,"³");
    return /\\[a-zA-Z]|[{}]/.test(value)?original:value;
  });
}
const lineWidth = text => Array.from(text).reduce((n,c)=>n+(/[\u2e80-\uffff]/u.test(c)?2:1),0);
export function slideItemHeight(b) {
  if (b.kind === "chart") return 4.55;
  if (b.kind === "table") {
    const cols = b.rows[0].length;
    return b.rows.reduce((h,row)=>h + Math.max(...row.map(c=>Math.max(1,Math.ceil(lineWidth(plain(c))/(100/cols)))))*.32 + .17,0)+.15;
  }
  return .23 + Math.max(1,Math.ceil(lineWidth(b.text)/79),b.text.split("\n").length)*.4;
}
// Historical decks often contain a percentage matrix where the author asked
// for a comparison chart. Only infer data when units and every cell agree.
function percentageChart(block,title){
  if(block.kind!=="table" || !/配置|占比|比例|趋势|allocation|share|trend/i.test(title))return;
  const [head,...rows]=block.rows.map(r=>r.map(plain));
  if(rows.length<2 || rows.length>12 || head.length<2 || head.length>5)return;
  const series=head.slice(1).map(name=>({name,values:[]}));
  for(const row of rows){
    if(row.length!==head.length || !row[0])return;
    for(let i=1;i<row.length;i++){
      if(!/^-?\d+(?:\.\d+)?\s*[%％]$/.test(row[i].trim()))return;
      series[i-1].values.push(Number.parseFloat(row[i]));
    }
  }
  return chartSpec({type:"bar",title,unit:"%",labels:rows.map(r=>r[0]),series});
}
function slideNote(block){
  const runs=block.kind==="table"?block.rows.flat(2):block.runs;
  const text=block.kind==="table"?block.rows.map(row=>row.map(plain).join(" | ")).join("\n"):block.text;
  const links=[...new Set(runs.map(run=>run.link).filter(url=>url && !text.includes(url)))];
  return [text,...links].join("\n");
}
const speakerNoteLabel = /^(?:notes?|speaker notes?|讲者备注|演讲备注|备注)\s*[:：]/i;
export function requestsNotesOnEverySlide(prompt) {
  return String(prompt).split(/[。！？；.!?;\n]/).some(sentence=>
    /每(?:一)?[页张]|各[页张]|(?:every|each|all)\s+slides?/i.test(sentence) &&
    /备注|speaker notes?|presenter notes?/i.test(sentence) &&
    !/(?:不必|无需|不需要|不要|省略|without|omit|\bno)\s*(?:任何|添加|加入|写|include|add)?\s*(?:讲者|演讲者?|演示者|讲师|speaker|presenter)?\s*(?:备注|notes?)/i.test(sentence));
}
export function missingSlideNotes(pages) {
  return pages.flatMap((page,index)=>page.notes.some(note=>note.trim())?[]:[index+1]);
}

// Some model responses put a complete cover under the deck title instead of
// repeating it as a slide heading. A dedicated speaker note distinguishes that
// cover from the unnumbered prefaces in existing presentations.
export function normalizeSlideCover(source) {
  const header = /^(\s*#[ \t]+[^\r\n]+)\r?\n/.exec(source);
  if (!header || /^\s*##[ \t]+/.test(source.slice(header[0].length))) return source;
  const tokens = marked.lexer(source, {gfm:true});
  const firstSlide = tokens.findIndex(t => t.type === "heading" && t.depth === 2);
  if (firstSlide < 1) return source;
  const title = tokens.find(t => t.type === "heading" && t.depth === 1)?.text;
  const nextTitle = tokens[firstSlide].text;
  if (!title || nextTitle === title || /^(?:cover\b|封面)/i.test(nextTitle)) return source;
  const opening = tokens.slice(0,firstSlide);
  if (!opening.some(t => t.type === "blockquote" && speakerNoteLabel.test(t.text.trim()))) return source;
  return header[0] + "\n## " + title + "\n" + source.slice(header[0].length);
}

export function slides(content) {
  const deck = blocks(normalizeSlideCover(content),true), pages = [], deckTitle=deck.find(b=>b.kind==="title")?.text||"";
  const firstSlide=deck.findIndex(b=>b.kind==="heading" && b.level===2);
  const intro=firstSlide>0 ? deck.splice(0,firstSlide).filter(b=>b.kind!=="title" && b.text).map(b=>b.text) : [];
  let page, used = 0, section=-1;
  function start(title) { page = {title,deckTitle,section:Math.max(0,section),items:[],notes:[]}; pages.push(page); used = 0; }
  function place(item) {
    const height = slideItemHeight(item);
    if(firstSlide<0 && used && used+height>8.0)start(page.title.replace(/（续）$/,"")+"（续）");
    page.items.push(item); used += height;
  }
  for (const block of deck) {
    if (block.kind === "title" || (block.kind === "heading" && block.level === 2)) { section++;start(block.text); continue; }
    if (block.kind === "break" || block.kind === "rule") continue;
    if (!page) start("演示文稿");
    if (block.kind === "quote" && speakerNoteLabel.test(block.text)) {
      const links=[...new Set(block.runs.map(r=>r.link).filter(Boolean))];
      page.notes.push([block.text.replace(/^[^:：]+[:：]\s*/,""),...links.filter(url=>!block.text.includes(url))].join("\n")); continue;
    }
    if (block.kind === "table") {
      const [header,...rows] = block.rows; let part = [header];
      for (const row of rows) {
        if (part.length > 1 && slideItemHeight({...block,rows:[...part,row]}) > 7.8) { place({...block,rows:part}); part=[header]; }
        part.push(row);
      }
      place({...block,rows:part});
    } else if (lineWidth(block.text)>620) {
      // Preserve long passages in editable continuation slides.
      for (const text of block.text.match(/[\s\S]{1,210}/gu) || []) place({...block,text,runs:[{text}]});
    } else place(block);
  }
  for(const [i,page] of pages.entries()){
    for(const b of page.items){
      for(const runs of b.kind==="table"?b.rows.flat():[b.runs])for(const run of runs)run.text=slideMath(run.text);
      if(b.runs.length)b.text=plain(b.runs);
    }
    const figures=page.items.filter(b=>b.kind==="chart");
    if(i===0 && !figures.length && (page.title===page.deckTitle || /^封面|^cover\b/i.test(page.title)) && page.items.length>1){
      page.notes.unshift(...page.items.slice(1).map(slideNote));
      page.items=page.items.slice(0,1);
    }
    if(!figures.length){
      for(const [position,b] of page.items.entries()){
        const chart=percentageChart(b,page.title);
        if(chart){page.notes.push(slideNote(b));page.items[position]={kind:"chart",text:"",runs:[],chart};figures.push(page.items[position]);}
      }
    }
    if(!figures.length)continue;
    const support=page.items.filter(b=>b.kind!=="chart");
    if(figures.length>1 || support.length>3 || support.some(b=>b.kind==="table")){
      const lead=support.filter(b=>["paragraph","list"].includes(b.kind) && b.text.length>12 && !b.runs.every(r=>r.bold)).slice(0,figures.length>1?1:2);
      for(const b of support)if(!lead.includes(b))page.notes.push(slideNote(b));
      page.items=[...figures,...lead];
    }
    if(figures.length>4){
      page.items=page.items.filter(b=>b.kind!=="chart" || figures.indexOf(b)<4);
      const extra=[];
      for(let n=4;n<figures.length;n+=4)extra.push({...page,items:figures.slice(n,n+4),notes:[...page.notes]});
      pages.splice(i+1,0,...extra);
    }
  }
  if(pages.length && intro.length) pages[0].notes.unshift(...intro);
  return pages;
}
const titleFrame = cover => ({x:.77,y:cover?2.05:.65,w:11.75,h:cover?1.92:1.08});
export function slideGeometry(page,index){
  const cover=index===0 && !page.items.some(b=>b.kind==="chart") && (!page.items.length || page.title===page.deckTitle || /^cover\b/i.test(page.title) || page.title.startsWith("封面"));
  const nominal=cover?44:32,needed=lineWidth(page.title)*nominal*.5/72;
  const titleSize=needed>10.9 && needed<15.7?Math.floor(nominal*10.9/needed):nominal;
  const title={...titleFrame(cover),fontSize:titleSize};
  const contentTop=cover?4.18:1.92;
  function column(blocks,x,y,w,h){
    const units=blocks.map(b=>slideItemHeight(b)*(b.kind==="table" || b.kind==="chart"?1:Math.max(1,11.6/w)));
    const sum=units.reduce((a,b)=>a+b,0);
    const scale=Math.min(1,h/(sum||1));
    return blocks.map((block,i)=>{
      const height=units[i]*scale;
      const box={block,x,y,w,h:Math.max(.15,height-.06),fontSize:block.kind==="table"?Math.max(11,15*scale):block.kind==="heading"?23*scale:(cover?23:20)*scale};
      y+=height;return box;
    });
  }
  const figures=page.items.filter(b=>b.kind==="chart"),chart=figures[0];
  if(figures.length>1){
    const lead=page.items.filter(b=>b.kind!=="chart");
    const rows=Math.ceil(figures.length/2),cellHeight=(lead.length?3.45:4.75)/rows;
    const items=figures.map((block,i)=>({block,x:i%2?6.90:.73,y:1.96+Math.floor(i/2)*cellHeight,w:5.73,h:cellHeight-.10,fontSize:15}));
    return {cover:false,title,scale:1,items:[...items,...column(lead,.77,5.64,11.78,1.16)]};
  }
  const headings=page.items.map((b,i)=>b.kind==="heading"?i:-1).filter(i=>i>=0);
  const rest=page.items.filter(b=>b!==chart);
  if(chart && !rest.some(b=>b.kind==="table") && rest.length<=4){
    const side=rest.length>0;
    return {cover:false,title,scale:1,items:[{block:chart,x:.73,y:1.92,w:side?8.0:11.86,h:4.72,fontSize:15},...column(rest,9.05,2.35,3.48,4.1)],divider:side?8.86:0};
  }
  const tableAt=page.items.findIndex(b=>b.kind==="table");
  if(!cover && headings.length===2 && headings[0]===0 && tableAt>headings[1] && page.items.filter(b=>b.kind==="table").length===1){
    const split=headings[1],top=2.02;
    return {cover,title,scale:.9,items:[...column(page.items.slice(0,split),.77,top,5.55,2),
      ...column(page.items.slice(split,tableAt),6.94,top,5.60,2),...column(page.items.slice(tableAt),.77,4.16,11.78,2.64)]};
  }
  const steps=page.items.filter(b=>b.kind==="list" && b.number!==null && b.depth===0);
  if(!cover && steps.length>=3 && steps.length<=4 && page.items.slice(0,steps.length).every((b,i)=>b===steps[i]) && page.items.slice(steps.length).every(b=>b.kind==="paragraph")){
    if(/步骤|计划|行动|路线|流程|时间线|实施|roadmap|timeline|next steps|process/i.test(page.title) && steps.every(b=>lineWidth(b.text)<=75)){
      const width=11.64/steps.length;
      const milestones=steps.map((b,i)=>({x:.88+i*width,y:2.33,number:b.number}));
      const items=steps.map((block,i)=>({block,x:milestones[i].x,y:3.03,w:width-.32,h:2.0,fontSize:18,milestone:true}));
      return {cover,title,scale:1,milestones,items:[...items,...column(page.items.slice(steps.length),.88,5.46,11.45,1.16)]};
    }
    const items=steps.map((block,i)=>({block,x:i%2?6.94:.77,y:i<2?2.08:4.07,w:5.58,h:1.62,fontSize:18}));
    return {cover,title,scale:1,items:[...items,...column(page.items.slice(steps.length),.77,5.97,11.78,.86)]};
  }
  if(!cover && headings.length===2 && headings[0]===0 && !page.items.some(b=>["table","chart"].includes(b.kind))){
    const split=headings[1];
    return {cover,title,scale:1,divider:6.66,items:[...column(page.items.slice(0,split),.77,2.08,5.56,4.68),...column(page.items.slice(split),6.98,2.08,5.56,4.68)]};
  }
  return {cover,title,scale:Math.min(1,4.82/(page.items.reduce((n,b)=>n+slideItemHeight(b),0)||1)),items:column(page.items,.77,contentTop,11.78,cover?2.37:4.82)};
}
export async function presentation(content, Library, ZipLibrary) {
  const doc = new Library(), pages = slides(content);
  doc.layout="LAYOUT_WIDE"; doc.author="VEAIX"; doc.title=pages[0]?.deckTitle || pages[0]?.title || "演示文稿";
  doc.theme={headFontFace:"Microsoft YaHei",bodyFontFace:"Microsoft YaHei",lang:"zh-CN"};
  for (const cover of [true,false]) {
    doc.defineSlideMaster({
      title:cover?"VEAIX Cover":"VEAIX Content",
      background:{color:cover?"263E3A":"FFFCF7"},
      objects:[{placeholder:{options:{name:"slideTitle",type:"title",...titleFrame(cover),
        margin:0,align:"left",valign:"mid",bold:true,fontFace:"Microsoft YaHei",color:cover?"FFFFFF":"263E3A"}}}]
    });
  }
  for (const [index,page] of pages.entries()) {
    const layout=slideGeometry(page,index),{cover,scale}=layout;
    const slide=doc.addSlide({masterName:cover?"VEAIX Cover":"VEAIX Content"});
    const tx=(text,opts)=>slide.addText(text,{isTextBox:true,fontFace:"Microsoft YaHei",margin:0,fit:"shrink",color:"263E3A",...opts});
    const rich=rs=>rs.map(r=>({text:r.text,options:{bold:r.bold,italic:r.italic,...(r.link?{hyperlink:{url:r.link}}:{})}}));
    const rule=(x,y,w,h,color)=>slide.addShape(doc.ShapeType.rect,{x,y,w,h,line:{transparency:100},fill:{color}});
    if(cover)rule(.79,1.70,.70,.065,"E6A877");
    else{
      rule(.77,1.77,11.78,.012,"D6D9D0");
      if(page.deckTitle && page.deckTitle!==page.title)tx(page.deckTitle,{x:.77,y:.23,w:11.78,h:.22,fontSize:10,color:"52655E"});
    }
    if(layout.divider)rule(layout.divider,2,.014,4.54,"D0D9D0");
    if(layout.milestones){
      const marks=layout.milestones;
      rule(marks[0].x+.22,marks[0].y+.22,marks.at(-1).x-marks[0].x,.025,"90ABA1");
      for(const mark of marks){
        slide.addShape(doc.ShapeType.ellipse,{x:mark.x,y:mark.y,w:.46,h:.46,line:{transparency:100},fill:{color:"285A51"}});
        tx(String(mark.number),{x:mark.x,y:mark.y+.005,w:.46,h:.45,color:"FFFFFF",fontSize:16,bold:true,align:"center",valign:"mid"});
      }
    }
    tx(page.title,{placeholder:"slideTitle",fontSize:layout.title.fontSize});
    for (const {block:b,milestone,...box} of layout.items) {
      if(b.kind==="chart"){
        const chart=b.chart;
        const labelBars=chart.type==="bar" && box.w>=7 && chart.labels.length*chart.series.length<=8 &&
          chart.series.every(series=>series.values.every(value=>value===null || String(value).length<=5));
        slide.addChart(doc.ChartType[chart.type],chart.series.map(s=>({name:s.name,labels:chart.labels,values:s.values})),{
          x:box.x,y:box.y,w:box.w,h:box.h,barDir:"col",barGrouping:"clustered",...(chart.type==="bar"?{valAxisMinVal:Math.min(0,...chart.series.flatMap(s=>s.values).filter(Number.isFinite)),...(chart.series.every(s=>s.values.every(n=>n===null || n<=0))?{valAxisMaxVal:0}:{})}:{}),showTitle:true,title:chart.title,titleFontSize:16,titleColor:"263E3A",
          showLegend:chart.series.length>1,legendPos:"b",legendFontSize:11,
          showValue:labelBars,showCatName:false,
          ...(labelBars?{dataLabelPosition:"outEnd",dataLabelColor:"263E3A"}:{}),
          showValAxisTitle:!!chart.unit,valAxisTitle:chart.unit,valAxisTitleFontSize:11,valAxisLabelFontSize:12,catAxisLabelFontSize:12,
          catAxisLabelColor:"41524D",valAxisLabelColor:"41524D",catAxisTitleFontFace:"Microsoft YaHei",catAxisLabelFontFace:"Microsoft YaHei",valAxisLabelFontFace:"Microsoft YaHei",
          valGridLine:{color:"D8DDD6",size:.6},catAxisLineColor:"A9B5AD",valAxisLineShow:false,showMarker:chart.type==="line",lineSize:2,
          chartColors:["32635E","B4563A","76639A","A37A38","4077A4","984D74"],showBorder:false,displayBlanksAs:"gap"
        });
      }else if (b.kind === "table") {
        const rows=b.rows.map((r,i)=>r.map(c=>({text:rich(c),options:{fill:i===0?"28504A":i%2?"F1F5EF":"FFFFFF",color:i===0?"FFFFFF":"253B37",bold:i===0}})));
        slide.addTable(rows,{...box,colW:columnFractions(b.rows).map(f=>box.w*f),fontFace:"Microsoft YaHei",margin:.06*scale,border:{type:"solid",pt:.6,color:"CBD6CE"},autoPage:false});
      } else {
        const prefix=b.kind==="list" && !milestone ? (b.number ? b.number+". " : "• ") : "";
        tx([...(prefix?[{text:prefix}]:[]),...rich(b.runs)],{...box,color:cover?"E5ECE4":"263E3A",bold:b.kind==="heading",valign:"top"});
      }
    }
    const cited=[...new Set(page.notes.flatMap(note=>(note.match(/https?:\/\/[^\s<>)\]。，；]+/g)||[]).map(url=>safeLink(url.replace(/[.,;:]+$/,""))).filter(Boolean)))];
    if(cited.length){
      const label=/[\u3400-\u9fff]/.test(page.deckTitle+page.title)?"来源 ":"Sources ";
      tx([{text:label},...cited.slice(0,8).map((url,i)=>({text:"["+String(i+1)+"] "+(cited.length<=3?new URL(url).hostname.replace(/^www\./,"")+"  ":" "),options:{hyperlink:{url,tooltip:url}}}))],{x:.77,y:6.96,w:10.2,h:.28,fontSize:10,color:cover?"E8EDE6":"53665E"});
    }
    tx((index+1)+" / "+pages.length,{x:11.2,y:7.02,w:1.4,h:.24,fontSize:10,align:"right",color:cover?"E8EDE6":"66756C"});
    if (page.notes.length) slide.addNotes(page.notes);
  }
  const blob=await doc.write({outputType:"blob",compression:!ZipLibrary});
  if(!ZipLibrary)return blob;
  const archive=await ZipLibrary.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  // OPC packages contain parts. Empty directory entries interfere with some co-editing services.
  for(const entry of Object.values(archive.files))if(entry.dir)delete archive.files[entry.name];
  return archive.generateAsync({type:"blob",compression:"DEFLATE"});
}
let lastWord;
export function documentFile(content) {
  if(lastWord?.content===content)return lastWord.promise;
  const promise=import("./word-export.mjs").then(({buildWord})=>buildWord(blocks(content)));
  lastWord={content,promise};
  promise.catch(()=>{if(lastWord?.promise===promise)lastWord=undefined;});
  return promise;
}
export function forgetWord(){lastWord=undefined;}
