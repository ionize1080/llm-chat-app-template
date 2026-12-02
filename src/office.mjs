import {mathExtensions,protectTablePipes} from "./math-tokens.mjs";
import { marked, Marked } from "marked";
import {columnFractions} from "./office-figures.mjs";
import {chartSpec} from "./inline-chart.mjs";
import {classicDesign,museumObject,objectLink,readSlideDesign} from "./slide-design.mjs";
import {embedSlideFonts} from "./slide-fonts.mjs";
import {titleTypeface} from "./slide-cmap.mjs";
import {coverComposition,coverFeature,coverFrames,drawCoverFeature} from "./slide-cover.mjs";
import {drawSlideVector,vectorSpec} from "./slide-vector.mjs";
import {applySlideMotion,readMotion,stepName} from "./slide-motion.mjs";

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
      else if (t.type === "blockquote") add("quote",forSlides?t.tokens.filter(v=>v.type!=="space").flatMap((v,i)=>[...(i?[{text:"\n"}]:[]),...inline([v])]):inline(t.tokens));
      else if(forSlides && t.type==="paragraph" && t.tokens?.length===1 && t.tokens[0].type==="image"){
        const image=t.tokens[0],id=museumObject(image.href);
        if(id)add("art",[{text:image.text||"The Metropolitan Museum of Art",link:objectLink(id)}],{id});
        else add("paragraph",[{text:image.text||image.href,link:safeLink(image.href)}]);
      }else if(forSlides && t.type==="code" && ["veaix-vector","veaix-stat"].includes(t.lang?.trim())){
        let data;try{data=JSON.parse(t.text);}catch{}
        if(t.lang.trim()==="veaix-vector"){
          const vector=vectorSpec(data);
          if(vector)add("vector",[{text:vector.caption}],{vector});
          else add("paragraph",[{text:(data?.caption?String(data.caption)+" · ":"")+"矢量图需要修订"}]);
        }else if(data && ["string","number"].includes(typeof data.value) && typeof data.label==="string" && String(data.value).length<=30 && data.label.trim()){
          add("stat",[{text:String(data.value)+" "+data.label}],{value:String(data.value),label:data.label.trim().slice(0,160)});
        }else add("paragraph",[{text:[data?.value,data?.label].filter(v=>typeof v==="string"||typeof v==="number").join(" ")}]);
      }
      else if (t.type === "code" && t.lang?.trim()==="veaix-chart"){
        let chart;try{chart=chartSpec(JSON.parse(t.text));}catch{}
        if(!chart)throw Error("演示文稿中的图表数据不完整，请重新生成该页。");
        add("chart",[],{chart});
      }else if (t.type === "code") add("code",[{text:t.text,code:true}]);
      else if (forSlides && t.type==="html" && readMotion(t.raw)) add("motion",[],{motion:readMotion(t.raw)});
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
    value=value.replace(/\\(?:d?binom)\{([^{}]+)\}\{([^{}]+)\}/g,"C($1,$2)")
      .replace(/\\sum_\{([^{}]+)\}\^\{([^{}]+)\}/g,"Σ($1…$2) ")
      .replace(/\^\{([\d+-]+)\}/g,"^$1");
    for(let n=0;n<3;n++){
      const simpler=value.replace(/\\(?:d?frac)\{([^{}]+)\}\{([^{}]+)\}/g,(_,a,b)=>/^[\d.,+-]+$/.test(a) && /^[\d.,+-]+$/.test(b)?a+" / "+b:"("+a+")/("+b+")");
      if(simpler===value)break;value=simpler;
    }
    value=value
      .replace(/\\(?:text|mathrm|operatorname)\{([^{}]*)\}/g,"$1")
      .replace(/\\(approx|times|cdot|leq?|geq?|pm|neq|pi|quad|qquad)(?![a-zA-Z])/g,(_,k)=>({approx:"≈",times:"×",cdot:"·",le:"≤",leq:"≤",ge:"≥",geq:"≥",pm:"±",neq:"≠",pi:"π",quad:"  ",qquad:"   "})[k])
      .replace(/\\%/g,"%").replace(/\\[,;:!]/g," ").replace(/\^([+-]?\d+)/g,(_,n)=>Array.from(n,c=>"⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(c)] || (c==="-"?"⁻":"⁺")).join(""));
    return /\\[a-zA-Z]|[{}]/.test(value)?original:value;
  });
}
const lineWidth = text => Array.from(text).reduce((n,c)=>n+(/[\u2e80-\uffff]/u.test(c)?2:1),0);
export function slideItemHeight(b) {
  if(["art","vector"].includes(b.kind))return 4.5;
  if(b.kind==="stat")return 2;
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
  const {source,design}=readSlideDesign(content);
  const coverMode=/^<!--[ \t]*veaix-cover:[ \t]*(spread|panorama|poster)[ \t]*-->[ \t]*$/im.exec(source)?.[1]?.toLowerCase();
  const deck = blocks(normalizeSlideCover(source),true), pages = [], deckTitle=deck.find(b=>b.kind==="title")?.text||"";
  const firstSlide=deck.findIndex(b=>b.kind==="heading" && b.level===2);
  const intro=firstSlide>0 ? deck.splice(0,firstSlide).filter(b=>b.kind!=="title" && b.text).map(b=>b.text) : [];
  let page, used = 0, section=-1;
  function start(title) { page = {title,deckTitle,design,section:Math.max(0,section),items:[],notes:[]}; pages.push(page); used = 0; }
  function place(item) {
    const height = slideItemHeight(item);
    if(firstSlide<0 && used && used+height>8.0)start(page.title.replace(/（续）$/,"")+"（续）");
    page.items.push(item); used += height;
  }
  for (const block of deck) {
    if (block.kind === "title" || (block.kind === "heading" && block.level === 2)) { section++;start(block.text); continue; }
    if (block.kind === "break" || block.kind === "rule") continue;
    if (!page) start("演示文稿");
    if(block.kind==="motion"){page.motion=block.motion;continue;}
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
    if(!page.motion && page.items.some(b=>b.kind==="vector" && b.vector.shapes.some(s=>s.step)))page.motion={transition:"none",build:true};
    if(i>0 && design.kind!=="classic" && page.items.some(b=>b.kind==="vector") && page.items.some(b=>["table","stat"].includes(b.kind))){
      const main=page.items.filter(b=>["vector","table","stat"].includes(b.kind));
      const prose=page.items.filter(b=>!main.includes(b));
      const keep=prose.find(b=>!b.runs.every(r=>r.italic) && lineWidth(b.text)<=150);
      page.notes.push(...prose.filter(b=>b!==keep).map(slideNote));
      page.items=[...main,...(keep?[keep]:[])];
    }
    if(i>0 && design.kind!=="classic" && page.items.some(b=>b.kind==="art") && page.items.every(b=>["art","paragraph","list","quote","heading"].includes(b.kind))){
      const copy=page.items.filter(b=>b.kind!=="art");
      // A plate caption already credits the artwork. Keep two observations large enough to read.
      const catalogue=b=>/馆藏号|入藏编号|accession\s+(?:no|number)/i.test(b.text);
      const chosen=copy.filter(b=>!catalogue(b)).slice(0,2);
      if(!chosen.length && copy.length)chosen.push(copy[0]);
      page.items=page.items.filter(b=>{
        if(b.kind==="art" || chosen.includes(b))return true;
        page.notes.push(slideNote(b));return false;
      });
      for(const b of chosen){
        if(lineWidth(b.text)<=160)continue;
        const sentence=b.text.match(/^.{8,90}?[。！？.!?](?:\s|$|(?=[\u3400-\u9fff]))/u)?.[0]?.trim();
        if(sentence && sentence.length<b.text.length){
          page.notes.push(slideNote(b));
          let remaining=sentence.length;
          b.runs=b.runs.flatMap(run=>{
            if(remaining<=0)return [];
            const text=run.text.slice(0,remaining);remaining-=text.length;return [{...run,text}];
          });
          b.text=sentence;
        }
      }
    }
    const figures=page.items.filter(b=>b.kind==="chart");
    if(i===0 && !figures.length && (page.title===page.deckTitle || /^封面|^cover\b/i.test(page.title)) && page.items.length>1){
      const visual=page.items.find(b=>["art","vector"].includes(b.kind)),subtitle=page.items.find(b=>b!==visual);
      const keep=page.items.filter(b=>b===visual || b===subtitle);
      page.notes.unshift(...page.items.filter(b=>!keep.includes(b)).map(slideNote));
      page.items=keep;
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
  if(pages.length){pages[0].coverFeature=coverFeature(pages);pages[0].coverMode=coverMode;}
  return pages;
}
const titleFrame = cover => ({x:.77,y:cover?2.05:.65,w:11.75,h:cover?1.92:1.08});
export function slideGeometry(page,index){
  const design=page.design||classicDesign;
  const cover=index===0 && !page.items.some(b=>b.kind==="chart") && (!page.items.length || page.title===page.deckTitle || /^cover\b/i.test(page.title) || page.title.startsWith("封面"));
  const nominal=cover?44:32,needed=lineWidth(page.title)*nominal*.5/72;
  const titleSize=needed>10.9 && needed<15.7?Math.floor(nominal*10.9/needed):nominal;
  const title={...titleFrame(cover),fontSize:titleSize};
  const contentTop=cover?4.18:1.92;
  function column(blocks,x,y,w,h){
    const readingColumn=design.kind!=="classic" && w<8 && blocks.every(b=>["paragraph","list","heading","quote"].includes(b.kind));
    const bodySize=cover?23:20;
    const units=blocks.map(b=>{
      if(!readingColumn)return slideItemHeight(b)*(b.kind==="table" || b.kind==="chart"?1:Math.max(1,11.6/w));
      const size=b.kind==="heading"?23:bodySize;
      const halfEm=w*72/size*1.9;
      const lines=b.text.split("\n").reduce((n,line)=>n+Math.max(1,Math.ceil(lineWidth(line)/halfEm)),0);
      return .22+lines*size/72*1.38;
    });
    const sum=units.reduce((a,b)=>a+b,0);
    const scale=Math.min(1,h/(sum||1));
    return blocks.map((block,i)=>{
      const height=units[i]*scale;
      const size=block.kind==="heading"?23:bodySize;
      const fontSize=block.kind==="table"?Math.max(11,15*scale):readingColumn?Math.max(16,size*scale):size*scale;
      const box={block,x,y,w,h:Math.max(.15,height-.06),fontSize};
      y+=height;return box;
    });
  }
  if(cover && page.coverFeature && !page.items.some(b=>b.kind==="table")){
    const feature=page.coverFeature;
    const frames=coverFrames(coverComposition(feature,design.kind,page.coverMode)),{copy,panel}=frames;
    const rest=page.items.filter(b=>b!==feature && !(feature.kind==="letterpress" && b.text===feature.text));
    return {cover,...frames,scale:1,feature,items:[...column(rest,copy.x,copy.y,copy.w,copy.h),...(feature.kind==="vector"?[{block:feature,x:panel.x+.34,y:panel.y+.28,w:panel.w-.68,h:panel.h-.98,fontSize:18}]:[])]};
  }
  const visual=page.items.filter(b=>b.kind==="art" || b.kind==="vector");
  const sideData=page.items.find(b=>b.kind==="table" || b.kind==="stat");
  if(!cover && visual.length===1 && sideData && !page.items.some(b=>b.kind==="chart")){
    const prose=page.items.filter(b=>b!==visual[0] && b!==sideData);
    const table=sideData.kind==="table";
    return {cover:false,title,scale:1,items:[{block:visual[0],x:.76,y:1.68,w:6.82,h:4.96,fontSize:16},
      {block:sideData,x:7.90,y:table?2.20:2.12,w:4.62,h:table?2.72:2.1,fontSize:table?14:40},...column(prose,7.92,table?5.10:4.54,4.61,1.42)]};
  }
  if(visual.length && visual.length<=2 && !page.items.some(b=>["chart","table"].includes(b.kind))){
    const rest=page.items.filter(b=>!visual.includes(b));
    if(cover && visual.length===1){
      const frame={x:.77,y:1.34,w:5.08,h:2.38,fontSize:38};
      return {cover,title:frame,scale:1,items:[...column(rest,.80,3.96,4.94,2.05),
        {block:visual[0],x:6.1,y:.35,w:6.84,h:6.38,fontSize:16}]};
    }
    if(visual.length===2){
      return {cover:false,title,scale:1,items:[...visual.map((block,i)=>({block,x:.76+6.04*i,y:1.62,w:5.72,h:rest.length?3.80:4.95,fontSize:15})),
        ...column(rest,.78,5.54,11.78,1.23)]};
    }
    const hasText=rest.length>0,visualLeft=design.kind!=="folio" || index%2===0;
    return {cover:false,title,scale:1,items:[{block:visual[0],x:(!hasText || visualLeft) ? .76 : 5.38,y:1.66,w:hasText?7.19:11.80,h:5.03,fontSize:16},
      ...column(rest,visualLeft?8.36:.77,2.05,4.19,4.48)]};
  }
  if(cover && design.kind!=="classic"){
    const frame=design.kind==="folio"?{x:1.15,y:1.47,w:10.97,h:2.15,fontSize:46}
      :design.kind==="gallery"?{x:.82,y:2.38,w:11.35,h:1.80,fontSize:42}
      :{x:.77,y:1.58,w:11.46,h:2.12,fontSize:43};
    return {cover,title:frame,scale:1,items:column(page.items,frame.x,frame.y+frame.h+.22,Math.min(10,frame.w),1.70)};
  }
  const focal=page.items.find(b=>b.kind==="stat")||page.items.find(b=>b.kind==="quote" && design.kind!=="classic");
  if(!cover && focal && !page.items.some(b=>["art","chart","table","vector"].includes(b.kind))){
    const rest=page.items.filter(b=>b!==focal),wide=rest.length===0;
    return {cover,title,scale:1,items:[{block:focal,x:.87,y:2.02,w:wide?11.49:6.14,h:4.05,fontSize:focal.kind==="stat"?44:31,focal:true},
      ...column(rest,7.55,2.22,4.94,4.31)]};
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
  if(!cover && tableAt===0 && page.items.length===1){
    const block=page.items[0],columns=block.rows[0].length;
    if(block.rows.length<=6 && columns<=4 && block.rows.flat().every(cell=>lineWidth(plain(cell))<=32)){
      return {cover,title,scale:1,items:[{block,x:.77,y:2.10,w:Math.min(11.75,2.5+columns*1.95),h:block.rows.length*.64,fontSize:21}]};
    }
  }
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
async function fetchArtwork(id){
  const response=await fetch("/api/slide-art/met/"+id,{signal:AbortSignal.timeout(45000)});
  if(!response.ok)return null;
  const work=await response.json();
  return work.id===id && work.w>0 && work.h>0 && work.data?.startsWith("data:image/jpeg;base64,")?work:null;
}
async function deckArtwork(pages,load){
  const ids=[...new Set(pages.flatMap(page=>page.items.filter(b=>b.kind==="art").map(b=>b.id)))],works=new Map();
  for(let i=0;i<ids.length;i+=3){
    await Promise.all(ids.slice(i,i+3).map(async id=>{try{works.set(id,await load(id));}catch{works.set(id,null);}}));
  }
  return works;
}
function stampTheme(xml,d){
  const slots={dk2:d.ink,lt2:d.tint,accent1:d.accent,accent2:d.secondary,accent3:"62718C",accent4:"887044",accent5:"3D7771",accent6:"995778",hlink:d.accent};
  for(const [slot,color] of Object.entries(slots))xml=xml.replace(new RegExp("(<a:"+slot+"><a:srgbClr val=\")[A-Fa-f0-9]{6}"),"$1"+color);
  return xml.replace(/(<a:majorFont>[\s\S]*?<a:font script="Hans" typeface=")[^"]*/, "$1"+d.head)
    .replace(/(<a:minorFont>[\s\S]*?<a:font script="Hans" typeface=")[^"]*/, "$1"+d.body);
}
export async function presentation(content, Library, ZipLibrary,loadArtwork=fetchArtwork,loadFonts) {
  const doc = new Library(), pages = slides(content);
  const d=pages[0]?.design||classicDesign,classic=d.kind==="classic";
  const works=await deckArtwork(pages,loadArtwork);
  const faces=loadFonts && !classic?await loadFonts(d,content+" "+Array.from(works.values()).filter(Boolean).map(w=>[w.artist,w.title,w.date].join(" ")).join(" ")):[];
  doc.layout="LAYOUT_WIDE"; doc.author="VEAIX"; doc.title=pages[0]?.deckTitle || pages[0]?.title || "演示文稿";
  doc.theme={headFontFace:d.head,bodyFontFace:d.body,lang:"zh-CN"};
  for (const cover of [true,false]) {
    const frame=cover && pages[0] && slideGeometry(pages[0],0).cover?slideGeometry(pages[0],0).title:titleFrame(cover);
    doc.defineSlideMaster({
      title:cover?"VEAIX Cover":"VEAIX Content",
      background:{color:cover?d.cover:d.paper},
      objects:[{placeholder:{options:{name:"slideTitle",type:"title",...frame,
        margin:0,align:"left",valign:"mid",bold:true,fontFace:d.head,color:cover?"FFFFFF":d.ink}}}]
    });
  }
  for (const [index,page] of pages.entries()) {
    const layout=slideGeometry(page,index),{cover,scale}=layout;
    const slide=doc.addSlide({masterName:cover?"VEAIX Cover":"VEAIX Content"});
    let step=0;
    const notes=[...page.notes];
    if(layout.feature)drawCoverFeature(slide,doc,layout.feature,d,works,notes,layout.panel);
    const tx=(text,opts)=>slide.addText(text,{isTextBox:true,fontFace:d.body,margin:0,fit:"shrink",color:d.ink,...opts,objectName:stepName(step,opts.objectName||"Text")});
    const rich=rs=>rs.map(r=>({text:r.text,options:{bold:r.bold,italic:r.italic,...(r.link?{hyperlink:{url:r.link}}:{})}}));
    const titleFont=titleTypeface(page.title,d,faces);
    const titleRuns=classic?page.title:page.title.split(/([A-Za-z][A-Za-z0-9 .’'-]*[A-Za-z0-9]|[A-Z])/g).filter(Boolean).map(t=>({text:t,options:{fontFace:/^[A-Za-z]/.test(t)?d.latin:titleFont}}));
    const rule=(x,y,w,h,color)=>slide.addShape(doc.ShapeType.rect,{x,y,w,h,line:{transparency:100},fill:{color}});
    if(cover){if(classic)rule(.79,1.70,.70,.065,"E6A877");}
    else{
      if(classic)rule(.77,1.77,11.78,.012,"D6D9D0");
      if(page.deckTitle && page.deckTitle!==page.title)tx(page.deckTitle,{x:.77,y:.23,w:11.78,h:.22,fontSize:10,color:"52655E"});
    }
    if(layout.divider)rule(layout.divider,2,.014,4.54,classic?"D0D9D0":d.tint);
    if(layout.milestones){
      const marks=layout.milestones;
      rule(marks[0].x+.22,marks[0].y+.22,marks.at(-1).x-marks[0].x,.025,classic?"90ABA1":d.accent);
      for(const mark of marks){
        slide.addShape(doc.ShapeType.ellipse,{x:mark.x,y:mark.y,w:.46,h:.46,line:{transparency:100},fill:{color:classic?"285A51":d.accent}});
        tx(String(mark.number),{x:mark.x,y:mark.y+.005,w:.46,h:.45,color:"FFFFFF",fontSize:16,bold:true,align:"center",valign:"mid"});
      }
    }
    tx(titleRuns,{placeholder:"slideTitle",fontFace:titleFont,fontSize:layout.title.fontSize});
    let nextStep=0;
    for (const {block:b,milestone,focal,...box} of layout.items) {
      step=page.motion?.build?nextStep:0;
      nextStep+=1+(page.motion?.build && b.kind==="vector"?Math.max(0,...b.vector.shapes.map(s=>s.step)):0);
      if(b.kind==="art"){
        const work=works.get(b.id),href=objectLink(b.id),labelColor=cover?"FFFFFF":d.ink;
        const frame={x:box.x,y:box.y,w:box.w,h:Math.max(.2,box.h-.60)};
        if(work){
          const factor=Math.min(frame.w/work.w,frame.h/work.h),w=factor*work.w,h=factor*work.h;
          slide.addImage({data:work.data,x:frame.x+(frame.w-w)/2,y:frame.y+(frame.h-h)/2,w,h,altText:work.title,objectName:stepName(step,work.title)});
          tx([ {text:b.text+"   "},{text:[work.artist,work.date].filter(Boolean).join(", "),options:{hyperlink:{url:href}}} ],
            {x:frame.x,y:frame.y+frame.h+.08,w:frame.w,h:.43,fontSize:12,align:"center",color:labelColor});
          notes.push([work.title,work.artist,work.date,"The Metropolitan Museum of Art",work.accession,"Public Domain",href].filter(Boolean).join(" · "));
        }else{
          tx([{text:b.text,options:{bold:true}},{text:"\n打开馆藏记录查看原作",options:{hyperlink:{url:href}}}],{...frame,fontFace:d.head,fontSize:22,color:labelColor,valign:"mid",align:"center"});
          notes.push("馆藏图像未载入。"+href);
        }
      }else if(b.kind==="vector"){
        const imageHeight=Math.max(.3,box.h-.57);
        drawSlideVector(slide,doc,b.vector,{...box,h:imageHeight},d,s=>stepName(page.motion?.build?step+s.step:0,s.name),cover?d.tint:d.paper);
        tx(b.vector.caption,{x:box.x,y:box.y+imageHeight+.10,w:box.w,h:.40,fontSize:13,color:d.ink,align:"center"});
      }else if(b.kind==="stat"){
        const numberHeight=Math.min(1.28,box.h*.53);
        tx(b.value,{x:box.x,y:box.y,w:box.w,h:numberHeight,fontFace:d.latin,fontSize:Math.min(66,box.fontSize*1.5),bold:true,color:d.accent});
        tx(b.label,{x:box.x,y:box.y+numberHeight+.06,w:box.w,h:Math.max(.32,box.h-numberHeight-.1),fontSize:20,valign:"top"});
      }else if(b.kind==="quote" && focal){
        const face=/[\u3400-\u9fff]/.test(b.text)?d.head:d.latin;
        tx(rich(b.runs),{...box,fontFace:face,color:d.accent,valign:"mid",fontSize:box.fontSize});
      }else if(b.kind==="chart"){
        const chart=b.chart;
        const labelBars=chart.type==="bar" && box.w>=7 && chart.labels.length*chart.series.length<=8 &&
          chart.series.every(series=>series.values.every(value=>value===null || String(value).length<=5));
        slide.addChart(doc.ChartType[chart.type],chart.series.map(s=>({name:s.name,labels:chart.labels,values:s.values})),{
          objectName:stepName(step,chart.title),
          x:box.x,y:box.y,w:box.w,h:box.h,barDir:"col",barGrouping:"clustered",...(chart.type==="bar"?{valAxisMinVal:Math.min(0,...chart.series.flatMap(s=>s.values).filter(Number.isFinite)),...(chart.series.every(s=>s.values.every(n=>n===null || n<=0))?{valAxisMaxVal:0}:{})}:{}),showTitle:true,title:chart.title,titleFontSize:16,titleColor:d.ink,titleFontFace:d.head,legendFontFace:d.body,
          showLegend:chart.series.length>1,legendPos:"b",legendFontSize:11,
          showValue:labelBars,showCatName:false,
          ...(labelBars?{dataLabelPosition:"outEnd",dataLabelColor:d.ink,dataLabelFormatCode:chart.unit==="%"?'0.##"%"':undefined}:{}),
          showValAxisTitle:!!chart.unit,valAxisTitle:chart.unit,valAxisTitleFontSize:11,valAxisLabelFontSize:12,catAxisLabelFontSize:12,
          catAxisLabelColor:d.ink,valAxisLabelColor:d.ink,catAxisTitleFontFace:d.body,catAxisLabelFontFace:d.body,valAxisLabelFontFace:d.body,valAxisTitleFontFace:d.body,
          valGridLine:{color:"D8DDD6",size:.6},catAxisLineColor:"A9B5AD",valAxisLineShow:false,showMarker:chart.type==="line",lineSize:2,
          chartColors:[classic?"32635E":d.accent,d.secondary,"76639A","A37A38","4077A4","984D74"],showBorder:false,displayBlanksAs:"gap"
        });
      }else if (b.kind === "table") {
        const numeric=b.rows[0].map((_,j)=>j>0 && b.rows.slice(1).every(r=>/^[\s$€¥(+−–—\d.%-]/.test(plain(r[j]||[]))));
        const hairline={type:"solid",pt:.55,color:"B6C1C0"},hide={type:"none"};
        const rows=b.rows.map((row,i)=>row.map((cell,j)=>{
          const header=i===0,subtotal=!header && /^(合计|总计|总额|总收入|total|net sales)$/i.test(plain(row[0]).trim());
          const numericCell=!header && numeric[j] && /^[\x20-\x7E−–—€¥％]+$/.test(plain(cell));
          return {text:rich(cell),options:{
            fill:header?d.tint:d.paper,color:header||subtotal?d.accent:d.ink,bold:header||subtotal,
            align:numeric[j]?"right":"left",fontFace:numericCell?d.latin:d.body,
            border:[subtotal?hairline:hide,hide,header?{type:"solid",pt:1.15,color:d.accent}:hairline,hide]
          }};
        }));
        slide.addTable(rows,{...box,objectName:stepName(step,"Table"),colW:columnFractions(b.rows).map(f=>box.w*f),fontFace:d.body,margin:[.07*scale,.10*scale,.07*scale,.10*scale],border:hide,autoPage:false});
      } else {
        const prefix=b.kind==="list" && !milestone ? (b.number ? b.number+". " : "• ") : "";
        tx([...(prefix?[{text:prefix}]:[]),...rich(b.runs)],{...box,fontFace:b.kind==="heading"?d.head:d.body,color:cover?"F1F3F4":d.ink,bold:b.kind==="heading",valign:"top"});
      }
    }
    step=0;
    const cited=[...new Set(notes.flatMap(note=>(note.match(/https?:\/\/[^\s<>)\]。，；]+/g)||[]).map(url=>safeLink(url.replace(/[.,;:]+$/,""))).filter(Boolean)))];
    if(cited.length){
      const label=/[\u3400-\u9fff]/.test(page.deckTitle+page.title)?"来源 ":"Sources ";
      tx([{text:label},...cited.slice(0,8).map((url,i)=>({text:"["+String(i+1)+"] "+(cited.length<=3?new URL(url).hostname.replace(/^www\./,"")+"  ":" "),options:{hyperlink:{url,tooltip:url}}}))],{x:.77,y:6.96,w:10.2,h:.28,fontSize:10,color:cover && layout.sourcesColor!=="ink"?"E8EDE6":"53665E"});
    }
    tx((index+1)+" / "+pages.length,{x:11.2,y:7.02,w:1.4,h:.24,fontSize:10,align:"right",color:cover && layout.pageColor!=="ink"?"E8EDE6":"66756C"});
    if (notes.length) slide.addNotes(notes);
  }
  const blob=await doc.write({outputType:"blob",compression:!ZipLibrary});
  if(!ZipLibrary)return blob;
  const archive=await ZipLibrary.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  for(const [i,page] of pages.entries()){
    if(!page.motion)continue;
    const part=archive.file("ppt/slides/slide"+(i+1)+".xml");
    archive.file(part.name,applySlideMotion(await part.async("string"),page.motion));
  }
  if(!classic){
    const theme=archive.file("ppt/theme/theme1.xml");
    if(theme)archive.file(theme.name,stampTheme(await theme.async("string"),d));
    await embedSlideFonts(archive,faces);
  }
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
