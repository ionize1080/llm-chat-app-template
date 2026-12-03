import {presentationDirection} from "./slide-design.mjs";
import {vectorDirection} from "./slide-vector.mjs";
import {motionDirection} from "./slide-motion.mjs";
export const formats = ["pptx","docx","pdf","md","xlsx","html","svg"];
export const visualFile = format => format === "html" || format === "svg";
export function namedSourcePath(info) {
  const match = /(?:^|\s)filename=(?:"([^"]+)"|'([^']+)'|([^\s]+))/.exec(info);
  const path = match?.slice(1).find(Boolean);
  return path && path.length <= 200 && path.split("/").every(part =>
    part && !/^\.{1,2}$|[ .]$|[<>:"\\|?*\x00-\x1f]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)) ? path : "";
}
export function fileInstructions(format) {
  const guide = "\nIn a continuation, start with a complete standalone LaTeX expression if the previous message ended inside one. Close each math delimiter within the same reply. Answer the latest user message. Files and format requests in earlier turns are context only. Use plain text or Markdown for ordinary follow-up questions. Only when the current request asks to create or revise a downloadable file, output a complete fenced block, with its type as the fence language. Use veaix-pptx for a presentation, veaix-docx for a Word document, and html for a self-contained web page. For PPT use a four-backtick outer veaix-pptx fence. Start with # Deck title; create the cover explicitly as the first ## heading (use the deck title itself) with one short subtitle, and count it in any requested slide total. Use ## for each following slide, titled with its specific finding. Put the decision first and build a visual argument for this audience. For numerical comparisons and trends use an actual editable native chart INSIDE the relevant slide: a nested triple-backtick veaix-chart JSON block, e.g. {\"type\":\"bar\",\"title\":\"...\",\"unit\":\"%\",\"labels\":[\"A\",\"B\"],\"series\":[{\"name\":\"...\",\"values\":[10,20]}]}. Only chart sourced or explicitly labeled illustrative values. Use one unit per value axis; put independent measures on separate charts or use one as a clearly labeled callout. Do not rescale one series to make incompatible units share an axis. Pair it with one short interpretation. For contrasting arguments use two ### headings, each with a short explanation; use a compact table for exact lookups. Vary compositions with purpose. Keep nuance, dates, definitions and numbered exact source links in > Notes: on the relevant slide. Link evidence visibly where useful. Use one clear takeaway per slide and readable text. Express simple arithmetic in editable Unicode (×, ÷, ≈) and avoid raw LaTeX on slides. A cover needs only the title and a substantive subtitle; reserve delivery specifications and methodology for notes. For Word and PDF use # title, a useful lead, descriptive ## section headings, and a caption next to each exhibit. Set inline mathematics in $...$ and display derivations in $$...$$. Break long derivations at equal signs into meaningful steps; keep code and currency literal. For sourced numerical comparisons embed a nested veaix-chart JSON block with its unit, legend and real data inside a four-backtick document fence. Prefer a real chart or a compact truth table to ASCII bar charts. Use explicit page breaks only at a substantive transition. For HTML use a complete standalone HTML document with inline styles. Keep all content inside the fence and close it. Cite search sources using their supplied exact URLs inside the file.";
  return guide + "\nFor an ordinary answer where an interactive graphic helps, put it between the relevant paragraphs at the point of explanation. For a basic line, grouped bar or area chart you MUST use the native veaix-chart JSON renderer, which supplies hover details, a legend and a data table. Never generate HTML, SVG, scripts or libraries for these basic charts. A complete example is a fenced veaix-chart block containing {\"type\":\"line\",\"title\":\"Visits\",\"unit\":\"people\",\"labels\":[\"Mon\",\"Tue\"],\"series\":[{\"name\":\"Visits\",\"values\":[8,12]}]}. Set type to bar for grouped bars, line for lines or area for a filled trend. Missing values may be null. Use the user\u2019s actual data; clearly mark illustrative data. For an interactive diagram, slider, simulation or animated illustration use a veaix-visual fence with a complete standalone responsive HTML document or root SVG. Use inline CSS/scripts, native controls, accessible labels, and no remote assets. Keep controls usable at 320 CSS pixels, use pointer-events:none on decorative overlays, let content scroll vertically if necessary, and respect reduced motion. For a requested downloadable HTML/SVG use its normal html/svg fence instead. Keep executable HTML/SVG outside Office document fences. A native veaix-chart inside a PPT slide is supported. For inline interactive HTML design for reading within the answer: show the graphic immediately, label real units, use a warm neutral canvas, one accent for the active control, light rules, clear type and generous spacing. Give diagrams direct labels and intentional motion; inputs should visibly update the result and support keyboard, touch, dark mode and reduced motion. Omit duplicated titles, decorative badges, emoji controls and unnecessary card grids." + "\nUse veaix-pdf for PDF, veaix-md for a downloadable Markdown report, and veaix-xlsx for an editable Excel workbook. For Excel use ## sheet names and Markdown tables with column headers, units, numeric values and exact source URLs. For spreadsheets the first data table starts at A1. Use local A1 references, numeric operations, SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, COUNTIF, SUMIF, IF and ROUND for editable formulas. Put calculation formulas in table data cells. Preserve explicit file names using filename= in the fence info. Our renderer converts these Office/PDF fences into real downloadable files; do not supply Python, placeholder links or instructions to save manually. Use a four-backtick outer fence for a file that itself contains fenced Markdown code examples. If the user requests several formats, supply each requested file in its own typed fence. Write the complete revised file for a requested edit. In Word/PDF use native Markdown tables, numbered steps, headings, emphasis, safe hyperlinks and <!-- pagebreak --> on its own line for an explicit page break. In PPT use ## for each requested slide, ### for subheadings on that same slide. Choose short paragraphs, lists or compact comparison tables appropriate to each slide. When the user asks for speaker notes on every slide, write a distinct speaking cue after EACH slide including the cover. Before closing the fence, count physical slides and their note blocks and supply any missing notes using only the available content and evidence. Otherwise include speaker notes where appropriate. Put each note at the end of its slide as a blockquote beginning 'Notes:' or '讲者备注：'.\nFor a standalone SVG illustration or animation, use a fenced svg document with a viewBox, internal fragment references and self-contained CSS or SMIL animation. For interactive HTML, use inline CSS and JavaScript and embed all assets; network resources are unavailable in the preview." +
    (formats.includes(format) ? "\nThe fence opening line must itself contain the file type. For Office/PDF/Markdown, put readable Markdown directly inside the fence, including actual newlines. The user selected "+format+" as the required deliverable for this turn. Produce this file and any additional formats explicitly requested in this turn." : "")+
    (format==="html"?"\nFor a standalone HTML page, keep the initial stylesheet compact and put the substantive, readable body and its primary visual early in the document. Make the content visible by default. Add optional motion or interaction after the main content and finish the document within the available output.":"")+
    (format==="pptx"?"\n"+presentationDirection+"\n"+vectorDirection+"\n"+motionDirection:"");
}
export function requestedFormat(prompt, choice, previous = "") {
  if (formats.includes(choice)) return choice;
  const text = String(prompt || "").slice(0,3000);
  const intent = /(?:生成|制作|导出|输出|转成|转换为|给(?:出|我一份)|提供|提交|整理为|格式(?:为|用|选|是)|做成|画|绘制|写(?:一[个份篇页])?|做(?:一[个份页])?|创建|整理成|create|generate|export|make|draw|animate|write)\s*(?:[^，。！？\n.!?]{0,50}?)(word|docx|pptx?|powerpoint|pdf|html|svg|markdown|md|excel|xlsx|电子表格|演示文稿|幻灯片)(?![a-z])/i.exec(text);
  if (intent && !/(?:如何|怎样|怎么|how (?:can|do|to))[^，。！？\n.!?]{0,36}$/i.test(text.slice(0,intent.index)))
    return ({markdown:"md",md:"md",excel:"xlsx",xlsx:"xlsx",电子表格:"xlsx",word:"docx",docx:"docx",ppt:"pptx",pptx:"pptx",powerpoint:"pptx",演示文稿:"pptx",幻灯片:"pptx",pdf:"pdf",html:"html",svg:"svg"})[intent[1].toLowerCase()];
  if (formats.includes(previous) && !/[?？]|如何|怎么|怎样|解释|告诉我|只(?:需|要|给|回复)|\bhow\b/i.test(text) &&
      /(?:把|将|请|帮我|^)(?:[^。！？\n]{0,30})(?:改为|改成|修改|重写|增添|加上|删掉|增加一|加入一|新增|换成)|\b(?:revise|update|rewrite|add (?:a |an )?(?:slide|section|table))\b/i.test(text)) return previous;
  return "";
}
export function promoteInlineGraphic(content,files,prompt,format){
  if(format || files.length!==1 || !visualFile(files[0].format) || files[0].draft || !/(?:回答|对话|正文|解释).{0,10}(?:中|内)|图表|趋势图|曲线图|面积图|柱状图|折线图|可视化|流程图|模拟图|interactive (?:chart|diagram|simulation)|(?:inline|in the (?:answer|chat))/i.test(prompt))return content;
  const f=files[0],marker="~".repeat(Math.max(4,...Array.from(f.content.matchAll(/^~+/gm),m=>m[0].length+1)));
  return content.slice(0,f.start)+marker+"veaix-visual\n"+f.content+"\n"+marker+content.slice(f.end);
}
function markupFormat(content) {
  const root = content.trimStart().replace(/^(?:(?:<\?xml\b[^>]*\?>|<!--[\s\S]*?-->)\s*)+/i,"");
  if (/^(?:<!doctype\s+svg\b[^>]*>\s*)?<svg(?:\s|>)/i.test(root)) return "svg";
  if (/^<(?:!doctype\s+html|html)\b/i.test(root)) return "html";
  return "";
}
function reportPayload(raw,format){
  let content=raw.trim(),filename="";
  const keepName=path=>{if(typeof path==="string" && path.toLowerCase().endsWith("."+format))filename=namedSourcePath('filename="'+path+'"');};
  if(content.startsWith("{") && content.endsWith("}")){
    try{const packet=JSON.parse(content);
      if(packet && (packet.format===format || typeof packet.filename==="string" && packet.filename.toLowerCase().endsWith("."+format)) && typeof packet.content==="string"){
        content=packet.content.trim();keepName(packet.filename);
      }
    }catch{/* Plain text and incomplete streaming JSON are still displayed as written. */}
  }
  const lines=content.split(/\r?\n/),first=lines[0].trim(),opening=first.match(/^(`{3,}|~{3,})(.*)$/),last=lines.at(-1).trim();
  if(opening && last.length>=opening[1].length && [...last].every(c=>c===opening[1][0]) && lines.length>2){
    const label=opening[2].trim(),inner=lines.slice(1,-1).join("\n").trim();
    if(new RegExp("^(?:veaix-)?"+format+"(?:\\s|$)","i").test(label) || /^(?:markdown|md|text)?$/i.test(label) && /^(?:veaix-\w+\b|#\s)/i.test(inner)){
      content=inner;keepName(namedSourcePath(label));
    }
  }
  const misplaced=content.match(/^veaix-(pptx|docx|pdf|xlsx|md)\b([^\n]*)\r?\n/i);
  if(misplaced && misplaced[1].toLowerCase()===format){keepName(namedSourcePath(misplaced[2]));content=content.slice(misplaced[0].length).trim();}
  return {content,filename};
}
export function filesIn(text, includeDraft = false, expected = "") {
  const files = [];
  const fences = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?$/gm;
  let open, hasFence = false;
  const office = ["docx","pptx","pdf","md","xlsx"].includes(expected);
  function add(end, contentEnd, draft) {
    const raw = text.slice(open.body,contentEnd);
    if (!open.format && ["","xml","svg","html","htm"].includes(open.label)) open.format = markupFormat(raw);
    if (visualFile(open.format)) {
      open.format = markupFormat(raw);
      if (!open.format) return;
    }
    const misplaced=raw.trimStart().match(/^veaix-(pptx|docx|pdf|xlsx|md)\b/);if(!open.format && misplaced && !open.label)open.format=misplaced[1];
    let content=visualFile(open.format)?raw:raw.trim();
    if(["pptx","docx","pdf","md","xlsx"].includes(open.format)){
      const payload=reportPayload(content,open.format);content=payload.content;if(!open.filename)open.filename=payload.filename;
    }
    if (!open.format && office && /^(?:text|plaintext|markdown|md)?$/.test(open.label) && /^#\s+\S/.test(content)) open.format = expected;
    if (!formats.includes(open.format)) return;
    if (!content) return;
    const title = (visualFile(open.format) ? content.match(/<title\b[^>]*>([^<]*)<\/title>/i)?.[1] : content.match(/^#\s+(.+)/m)?.[1]) ||
      ({pptx:"演示文稿",docx:"文档",pdf:"PDF 文档",md:"研究报告",xlsx:"工作簿",html:"网页",svg:"SVG 图形"})[open.format];
    files.push({format:open.format,content,title,start:open.start,end,draft,...(open.filename ? {filename:open.filename} : {})});
  }
  for (const match of text.matchAll(fences)) {
    const marker = match[1], info = match[2].trim(), label = info.split(/\s+/)[0].toLowerCase(), end = match.index + match[0].length;
    if (!open) {
      hasFence = true;
      const format = {"veaix-pptx":"pptx","veaix-docx":"docx","veaix-pdf":"pdf","veaix-md":"md","veaix-markdown":"md","veaix-xlsx":"xlsx",xlsx:"xlsx",pptx:"pptx",docx:"docx",pdf:"pdf",html:"html",htm:"html",svg:"svg"}[label];
      const path = namedSourcePath(info);
      const extension = path.split(".").pop()?.toLowerCase();
      open = {marker,label,format,filename:(format === extension || (format === "html" && extension === "htm") || (label === "xml" && extension === "svg")) ? path : "",start:match.index,body:end+1};
    } else if(open.inner){
      if(!label && marker[0]===open.inner[0] && marker.length>=open.inner.length)delete open.inner;
    } else if(open.format==="pptx" && label==="veaix-chart"){
      open.inner=marker;
    } else if (!label && marker[0] === open.marker[0] && marker.length >= open.marker.length) {
      add(end,match.index,false);
      open = null;
    }
  }
  if (open && includeDraft) add(text.length,text.length,true);
  if (!hasFence && markupFormat(text)) {
    const format = markupFormat(text);
    const complete = format === "svg" ? /<\/svg>\s*$/i.test(text) : /<\/html>\s*$/i.test(text);
    if (complete || includeDraft) {
      open = {format,start:0,body:0};
      add(text.length,text.length,!complete);
    }
  }
  if(office && !files.length && !hasFence && text.trimStart().startsWith("{") && reportPayload(text,expected).content!==text.trim()){open={format:expected,start:0,body:0};add(text.length,text.length,includeDraft);}
  if (office && !files.length && /^#\s+\S/.test(text.trimStart())) {
    open = {format:expected,start:0,body:0};
    add(text.length,text.length,includeDraft);
  }
  return files;
}
