import { marked } from "marked";

export function safeLink(href) {
  try { const url = new URL(href); return ["http:","https:"].includes(url.protocol) ? url.href : undefined; }
  catch { return undefined; }
}
function runs(tokens, style = {}) {
  return (tokens || []).flatMap(t => {
    const options = {...style};
    if (t.type === "strong") options.bold = true;
    if (t.type === "em") options.italic = true;
    if (t.type === "codespan") options.code = true;
    if (t.type === "link") options.link = safeLink(t.href);
    return t.tokens ? runs(t.tokens,options) : [{...options,text:t.type === "br" ? "\n" : t.text || ""}];
  });
}
export const plain = values => values.map(r=>r.text).join("");
export function blocks(content) {
  const result = [];
  let listId = 0;
  function add(kind, values, extra = {}) { result.push({kind,runs:values,text:plain(values),...extra}); }
  function visit(tokens,depth = 0) {
    for (const t of tokens) {
      if (t.type === "table") {
        add("table",[],{rows:[t.header,...t.rows].map(row=>row.map(cell=>runs(cell.tokens)))});
      } else if (t.type === "list") {
        const group = ++listId;
        for (const [i,item] of t.items.entries()) {
          const nested = item.tokens.filter(x=>x.type === "list");
          const values = runs(item.tokens.filter(x=>x.type !== "list"));
          add("list",values,{depth,group,number:t.ordered ? Number(t.start)+i : null});
          visit(nested,depth+1);
        }
      } else if (t.type === "heading") add(t.depth === 1 ? "title" : "heading",runs(t.tokens),{level:t.depth});
      else if (t.type === "blockquote") add("quote",runs(t.tokens));
      else if (t.type === "code") add("code",[{text:t.text,code:true}]);
      else if (t.type === "html" && /^<!--\s*pagebreak\s*-->$/i.test(t.raw.trim())) add("break",[]);
      else if (t.type === "hr") add("rule",[]);
      else if (t.type !== "space") add("paragraph",t.tokens ? runs(t.tokens) : [{text:t.text || t.raw || ""}]);
    }
  }
  visit(marked.lexer(content,{gfm:true})); return result;
}
const lineWidth = text => Array.from(text).reduce((n,c)=>n+(/[\u2e80-\uffff]/u.test(c)?2:1),0);
export function slideItemHeight(b) {
  if (b.kind === "table") {
    const cols = b.rows[0].length;
    return b.rows.reduce((h,row)=>h + Math.max(...row.map(c=>Math.max(1,Math.ceil(lineWidth(plain(c))/(100/cols)))))*.32 + .17,0)+.15;
  }
  return .23 + Math.max(1,Math.ceil(lineWidth(b.text)/79),b.text.split("\n").length)*.4;
}
export function slides(content) {
  const deck = blocks(content), pages = [];
  const firstSlide=deck.findIndex(b=>b.kind==="heading" && b.level===2);
  const intro=firstSlide>0 ? deck.splice(0,firstSlide).filter(b=>b.kind!=="title" && b.text).map(b=>b.text) : [];
  let page, used = 0;
  function start(title) { page = {title,items:[],notes:[]}; pages.push(page); used = 0; }
  function place(item) {
    const height = slideItemHeight(item);
    if (used && used+height > 8.0) start(page.title.replace(/（续）$/,"")+"（续）");
    page.items.push(item); used += height;
  }
  for (const block of deck) {
    if (block.kind === "title" || (block.kind === "heading" && block.level === 2)) { start(block.text); continue; }
    if (block.kind === "break" || block.kind === "rule") continue;
    if (!page) start("演示文稿");
    if (block.kind === "quote" && /^(?:notes?|speaker notes?|讲者备注|演讲备注|备注)\s*[:：]/i.test(block.text)) {
      page.notes.push(block.text.replace(/^[^:：]+[:：]\s*/,"")); continue;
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
  if(pages.length && intro.length) pages[0].notes.unshift(...intro);
  return pages;
}
export function slideGeometry(page,index){
  const cover=index===0 && !page.items.length;
  const scale=Math.min(1,4.82/(page.items.reduce((sum,b)=>sum+slideItemHeight(b),0)||1));
  let y=1.97;
  const items=page.items.map(block=>{
    const table=block.kind==="table",height=slideItemHeight(block)*scale;
    const box={block,x:table ? .72 : .76,y,w:table?11.87:11.78,h:table?Math.min(height-.1,4.72):height-.1,
      fontSize:table?Math.max(10,15*scale):(block.kind==="heading"?23:20)*scale};
    y+=height;return box;
  });
  return {cover,scale,title:{x:.72,y:cover?2.5:.82,w:11.87,h:cover?2:1,fontSize:cover?42:32},items};
}
export async function presentation(content, Library) {
  const doc = new Library(), pages = slides(content);
  doc.layout="LAYOUT_WIDE"; doc.author="VEAIX"; doc.title=blocks(content)[0]?.text || "演示文稿";
  doc.theme={headFontFace:"Microsoft YaHei",bodyFontFace:"Microsoft YaHei",lang:"zh-CN"};
  for (const [index,page] of pages.entries()) {
    const slide=doc.addSlide(), layout=slideGeometry(page,index),{cover,scale}=layout;
    slide.background={color:cover?"263E3A":"FFFCF7"};
    const tx=(text,opts)=>slide.addText(text,{fontFace:"Microsoft YaHei",margin:0,fit:"shrink",color:"263E3A",...opts});
    const rich=rs=>rs.map(r=>({text:r.text,options:{bold:r.bold,italic:r.italic,...(r.link?{hyperlink:{url:r.link}}:{})}}));
    slide.addShape(doc.ShapeType.rect,{x:.72,y:.63,w:.68,h:.065,line:{transparency:100},fill:{color:cover?"E6A877":"AB4D36"}});
    tx(page.title,{...layout.title,bold:true,color:cover?"FFFFFF":"263E3A"});
    for (const {block:b,...box} of layout.items) {
      if (b.kind === "table") {
        const rows=b.rows.map((r,i)=>r.map(c=>({text:rich(c),options:{fill:i===0?"28504A":i%2?"F1F5EF":"FFFFFF",color:i===0?"FFFFFF":"253B37",bold:i===0}})));
        slide.addTable(rows,{...box,colW:rows[0].map(()=>box.w/rows[0].length),fontFace:"Microsoft YaHei",margin:.06*scale,border:{type:"solid",pt:.6,color:"CBD6CE"},autoPage:false});
      } else {
        const prefix=b.kind==="list" ? (b.number ? b.number+". " : "• ") : "";
        tx([...(prefix?[{text:prefix}]:[]),...rich(b.runs)],{...box,bold:b.kind==="heading",valign:"top"});
      }
    }
    tx((index+1)+" / "+pages.length,{x:11.2,y:7.02,w:1.4,h:.24,fontSize:10,align:"right",color:cover?"E8EDE6":"66756C"});
    if (page.notes.length) slide.addNotes(page.notes);
  }
  return doc.write({outputType:"blob",compression:true});
}
export async function documentFile(content) {
  const {buildWord} = await import("./word-export.mjs");
  return buildWord(blocks(content));
}
