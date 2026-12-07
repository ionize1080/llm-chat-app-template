import {presentationDirection} from "./slide-design.mjs";
import {vectorDirection} from "./slide-vector.mjs";
import {motionDirection} from "./slide-motion.mjs";
export const formats = ["pptx","docx","pdf","md","xlsx","html","svg"];
export const visualFile = format => format === "html" || format === "svg";
export const omitDiagrams = text => /(?:不要|不需要?|无需|不用|别|不想要|不)(?:任何|额外|另外|再|给我|配|绘制|绘|画|加|附|上)*(?:图[片形]?|插图)|只(?:要|用)(?:纯)?文字|(?:text[- ]only|no (?:diagrams?|drawings?|pictures?)|without (?:a |any )?diagram)/i.test(text);
export function requestedDiagram(prompt) {
  const text = String(prompt || "").split("<uploaded_document",1)[0];
  if (omitDiagrams(text)) return "";
  if (/折线图|柱状图|面积图|条形图|饼图|\b(?:bar|line|area|pie) chart\b|(?:输出|给出|编写).{0,12}(?:绘图代码|源代码)|\b(?:mermaid|tikz)\b/i.test(text)) return "";
  const chinese = /(?:请|用|画|绘|配|附|给|加|做|提供|制作|生成|通过|带).{0,38}(?:配图|图示|示意图|概念图|几何图|流程图|关系图|结构图|动态图|静态图|受力图|球棍模型|动画|三维模型|图解)|(?:配图|画图|绘图|补图)|(?:画|绘制|配|附|加|补)(?:上|一|个|张|幅|些|两|几|此|简明|简单|静态|动态|交互|几何|立体){0,8}图|(?:请|用|做|能|让).{0,12}(?:拖动|旋转).{0,24}(?:看|观察|模型|截面|构型)/;
  const english = /\b(?:draw|sketch|illustrate|visuali[sz]e|animate|with|include|use|show|make|provide|create)\b.{0,65}\b(?:diagrams?|drawing|illustration|animated?|animation|schematic|construction|flowchart|concept map|3d model|triangle|circle|projection|geometry|cross[- ]section|molecule)\b/i;
  const namedSubject = /(?:画|绘制|作图|作出|作一个).{0,30}(?:三角形|多边形|四边形|圆|椭圆|球|曲线|抛物线|路径|轨迹|截面|斜面|受力|电路|光路|分子|原子|结构|细胞|反馈|流程|关系)/;
  if (!chinese.test(text) && !english.test(text) && !namedSubject.test(text)) return "";
  if (/(?:不要|不用|无需)(?:动态|动画)|static only|no animation/i.test(text)) return "static";
  if (/动态|动画|滑[块杆]|拖动|可旋转|可以旋转|可交互|能改变|\b(?:animate\w*|animation|interactive|rotat\w*|slider|dragg\w*)\b/i.test(text)) return "dynamic";
  return /静态|\bstatic\b/i.test(text) ? "static" : "diagram";
}
const diagramGuide = String.raw`
In ordinary answers, decide whether a drawing would make an explanation easier to follow. Consider geometry and spatial proofs, conceptual relationships, feedback loops, processes, and scientific or technical schematics. When useful, put a native veaix-diagram fenced JSON block between the relevant paragraphs. When the user explicitly requests a diagram, include the actual figure, or multiple figures where requested. For a requested animation make the relevant quantity visibly change. Respect static-only, text-only, and source-code requests. Use a static figure unless motion or a changing parameter contributes. These diagrams take priority over the generic HTML visual instructions for explanatory drawings. The page supplies transparent paper, theme colours, KaTeX and playback controls. For a data chart or downloadable file follow its own format.
Diagram JSON: {"title":"brief accessible description","viewBox":[0,0,360,200],"elements":[...]}. Coordinates are SVG units, x right, y DOWN; use equal scales for geometry. Elements in drawing order use "type": line (x1,y1,x2,y2), circle (cx,cy,r), ellipse (cx,cy,rx,ry), rect (x,y,width,height), path (d, SVG path data), polygon or polyline (points as [[x,y],...]), point (x,y), label (x,y with tex for math without delimiters or text for prose, anchor start/middle/end, default middle). Label y is its vertical centre. Optional stroke/fill are ink, muted, accent or none; fillOpacity is 0..1, dashed:true for auxiliary lines, arrow:"end"/"start"/"both" for directed paths or lines. For concept maps, use short directly labelled nodes or steps with whitespace, connect them with arrows that stop before the labels, and place relationship labels beside the arrows. Use \n within a text string for two short lines. Keep room for all labels, including at narrow widths. Omit backgrounds and decorative frames.
For dynamics add "parameter":{"label":"z/R","min":0,"max":1,"value":0.5}; t is the actual slider value and label is TeX. Numeric fields accept numbers or arithmetic strings with t, pi, + - * / ^, parentheses, sqrt, abs, sin, cos, tan, min, max, atan2; angles use radians. Optional "vars" defines shared coordinates and derived quantities in order. Use the SAME named centres, radii and derived coordinates for related objects. Within a path d put expressions in braces. Check the construction and label positions at both endpoints and at the initial setting. In equal-height sections, both sections must use the same height and the radii must attain the values stated in the proof. Circular motion example: {"title":"Point P on a circle","viewBox":[0,0,240,200],"parameter":{"label":"\\theta","min":0,"max":6.283185,"value":0.7},"vars":{"R":65,"px":"120+R*cos(t)","py":"100-R*sin(t)"},"elements":[{"type":"circle","cx":120,"cy":100,"r":"R"},{"type":"line","x1":120,"y1":100,"x2":"px","y2":"py","stroke":"accent"},{"type":"point","x":"px","y":"py"},{"type":"label","x":"px+11","y":"py-10","tex":"P"}]}. For a static diagram omit parameter. Use valid JSON with double backslashes for TeX.`;
export function namedSourcePath(info) {
  const match = /(?:^|\s)filename=(?:"([^"]+)"|'([^']+)'|([^\s]+))/.exec(info);
  const path = match?.slice(1).find(Boolean);
  return path && path.length <= 200 && path.split("/").every(part =>
    part && !/^\.{1,2}$|[ .]$|[<>:"\\|?*\x00-\x1f]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)) ? path : "";
}
// Ordinary answers share a short, cacheable prefix. Detailed authoring rules
// are sent only on turns generating a document.
export const answerInstructions = String.raw`
If a displayable thinking summary is available, use the user's language for that summary. Answer in the same language.
Answer the latest question. Start with a useful observation in the user's language, then put the drawing at the step where the reader first needs it. In a derivation define new symbols, reference frame, signs and initial or boundary values before using them. Show the bridge to the result (e.g. the conservation equation, then the integral with its limits). Match figure labels, units and slider to that notation. Give distinct physical points distinct names (e.g. lens centre O, object tip A); use each name consistently in prose and on the diagram. Refer to a specific shape, arrow, branch or point beside the figure and say what to observe and why. Distinguish a schematic from a quantitative plot; numerical positions or curves used as evidence must follow the stated equations.
Decide when a figure helps. Honour explicit diagram, static, animation, multiple-figure, text-only and source-code requests. Prefer one clear construction per idea. Put a fenced veaix-diagram JSON block directly between paragraphs. For Archimedes' equal-height sphere-volume proof use {"construction":"cavalieri","title":"..."}; the app draws a rotatable hemisphere and cone hollowed out of a cylinder with exact shared-height disk/annulus, slider z/R and area labels. Optional "height":0.5 fixes a static slice. Explain R and z in prose.
For other diagrams write title, viewBox, optional parameter/camera/vars BEFORE elements, then the main objects first. Example: {"title":"Tangency","viewBox":[0,0,240,140],"elements":[{"type":"circle","cx":90,"cy":70,"r":45},{"type":"line","x1":135,"y1":10,"x2":135,"y2":130},{"type":"label","x":149,"y":70,"tex":"P"}]}. Coordinates are SVG units, y DOWN. Optional caption is one reading cue in the user's language, with $...$ for math. Use it where it resolves a symbol or links the drawing to the next deduction. No frame or background. Keep text inside the viewBox and give labels room. Use ink, muted, accent, red, blue, gold, violet, green, none for stroke/fill, optional fillOpacity, dashed and arrow (start/end/both). Draw line(x1,y1,x2,y2), circle(cx,cy,r), ellipse(cx,cy,rx,ry), rect(x,y,width,height), point(x,y), polygon/polyline(points:[[x,y],...]), path(d) or label(x,y,tex or text; anchor start/middle/end). Plain labels accept newline; tex has no delimiters. Nodes and connectors should identify what each relation means.
For a graph use plot with numeric origin:[screenX,screenY], scale:[pxPerX,pxPerY], domain:[xmin,xmax], expr:"1-exp(-x)". Label axes and ticks in the same coordinates. Preserve the formula's sign, phase and scale, or state the specific simplification in the caption. Check one plotted value. Put long legends in the caption and leave room between labels and curves. For animation add parameter:{"label":"t","min":0,"max":1,"value":0.4}; t is its actual value. Numeric coordinates/expressions accept t, pi, + - * / ^, sqrt, abs, exp, ln, sin, cos, tan, min, max, atan2 (radians), and shared vars declared in dependency order. A path d embeds expressions in braces. Make the varying geometry and endpoints agree with the text; check initial and limiting cases.
For a live number, a label can append value:"1-t^2", digits:2 after its text/tex prefix. When a marker moves, bind its coordinates to the same t or shared variable as the readout; for a vertical scan line set both x1 and x2 to that expression. For spatial relationships use camera:{"origin":[180,110],"scale":48,"yaw":0.4,"pitch":0.25}; world x right, y up, z towards viewer. line3d(from,to triples), sphere3d(at,r), disk3d(at,r,inner optional,plane xy/xz/yz), polygon3d/polyline3d(points as triples), label3d(at,tex or text, optional dx/dy). Camera yaw/pitch may use t. Labels and restrained colours should make the important relation readable on a phone.
For ordinary data charts use a fenced veaix-chart object with type line/bar/area, title, unit, labels, series:[{"name":"...","values":[1,2]}]; use actual data or identify illustrative values. Custom interactive widgets outside these formats use a self-contained veaix-visual HTML fence with accessible controls and no remote assets. Downloadable files use their typed fences (html, svg, veaix-docx, veaix-pdf, veaix-pptx, veaix-xlsx, veaix-md). Old files are context; only produce a file if requested in this turn. Close all math delimiters and fences.`;
export function fileInstructions(format) {
  const guide = "\nIn a continuation, start with a complete standalone LaTeX expression if the previous message ended inside one. Close each math delimiter within the same reply. Answer the latest user message. Files and format requests in earlier turns are context only. Use plain text or Markdown for ordinary follow-up questions. Only when the current request asks to create or revise a downloadable file, output a complete fenced block, with its type as the fence language. Use veaix-pptx for a presentation, veaix-docx for a Word document, and html for a self-contained web page. For PPT use a four-backtick outer veaix-pptx fence. Start with # Deck title; create the cover explicitly as the first ## heading (use the deck title itself) with one short subtitle, and count it in any requested slide total. Use ## for each following slide, titled with its specific finding. Put the decision first and build a visual argument for this audience. For numerical comparisons and trends use an actual editable native chart INSIDE the relevant slide: a nested triple-backtick veaix-chart JSON block, e.g. {\"type\":\"bar\",\"title\":\"...\",\"unit\":\"%\",\"labels\":[\"A\",\"B\"],\"series\":[{\"name\":\"...\",\"values\":[10,20]}]}. Only chart sourced or explicitly labeled illustrative values. Use one unit per value axis; put independent measures on separate charts or use one as a clearly labeled callout. Do not rescale one series to make incompatible units share an axis. Pair it with one short interpretation. For contrasting arguments use two ### headings, each with a short explanation; use a compact table for exact lookups. Vary compositions with purpose. Keep nuance, dates, definitions and numbered exact source links in > Notes: on the relevant slide. Link evidence visibly where useful. Use one clear takeaway per slide and readable text. Express simple arithmetic in editable Unicode (×, ÷, ≈) and avoid raw LaTeX on slides. A cover needs only the title and a substantive subtitle; reserve delivery specifications and methodology for notes. For Word and PDF use # title, a useful lead, descriptive ## section headings, and a caption next to each exhibit. Set inline mathematics in $...$ and display derivations in $$...$$. Break long derivations at equal signs into meaningful steps; keep code and currency literal. For sourced numerical comparisons embed a nested veaix-chart JSON block with its unit, legend and real data inside a four-backtick document fence. Prefer a real chart or a compact truth table to ASCII bar charts. Use explicit page breaks only at a substantive transition. For HTML use a complete standalone HTML document with inline styles. Keep all content inside the fence and close it. Cite search sources using their supplied exact URLs inside the file.";
  return guide + "\nFor an ordinary answer where an interactive graphic helps, put it between the relevant paragraphs at the point of explanation. For a basic line, grouped bar or area chart you MUST use the native veaix-chart JSON renderer, which supplies hover details, a legend and a data table. Never generate HTML, SVG, scripts or libraries for these basic charts. A complete example is a fenced veaix-chart block containing {\"type\":\"line\",\"title\":\"Visits\",\"unit\":\"people\",\"labels\":[\"Mon\",\"Tue\"],\"series\":[{\"name\":\"Visits\",\"values\":[8,12]}]}. Set type to bar for grouped bars, line for lines or area for a filled trend. Missing values may be null. Use the user\u2019s actual data; clearly mark illustrative data. Use the native veaix-diagram format described below for explanatory drawings, including animations, simulations with a slider, and rotatable 3D. Reserve veaix-visual HTML for custom widgets that require interactions outside the diagram format. Use inline CSS/scripts, native controls, accessible labels, and no remote assets. Keep controls usable at 320 CSS pixels, use pointer-events:none on decorative overlays, let content scroll vertically if necessary, and respect reduced motion. For a requested downloadable HTML/SVG use its normal html/svg fence instead. Keep executable HTML/SVG outside Office document fences. A native veaix-chart inside a PPT slide is supported. For inline interactive HTML design for reading within the answer: show the graphic immediately, label real units, use a warm neutral canvas, one accent for the active control, light rules, clear type and generous spacing. Give diagrams direct labels and intentional motion; inputs should visibly update the result and support keyboard, touch, dark mode and reduced motion. Omit duplicated titles, decorative badges, emoji controls and unnecessary card grids." + "\nUse veaix-pdf for PDF, veaix-md for a downloadable Markdown report, and veaix-xlsx for an editable Excel workbook. For Excel use ## sheet names and Markdown tables with column headers, units, numeric values and exact source URLs. For spreadsheets the first data table starts at A1. Use local A1 references, numeric operations, SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, COUNTIF, SUMIF, IF and ROUND for editable formulas. Put calculation formulas in table data cells. Preserve explicit file names using filename= in the fence info. Our renderer converts these Office/PDF fences into real downloadable files; do not supply Python, placeholder links or instructions to save manually. Use a four-backtick outer fence for a file that itself contains fenced Markdown code examples. If the user requests several formats, supply each requested file in its own typed fence. Write the complete revised file for a requested edit. In Word/PDF use native Markdown tables, numbered steps, headings, emphasis, safe hyperlinks and <!-- pagebreak --> on its own line for an explicit page break. In PPT use ## for each requested slide, ### for subheadings on that same slide. Choose short paragraphs, lists or compact comparison tables appropriate to each slide. When the user asks for speaker notes on every slide, write a distinct speaking cue after EACH slide including the cover. Before closing the fence, count physical slides and their note blocks and supply any missing notes using only the available content and evidence. Otherwise include speaker notes where appropriate. Put each note at the end of its slide as a blockquote beginning 'Notes:' or '讲者备注：'.\nFor a standalone SVG illustration or animation, use a fenced svg document with a viewBox, internal fragment references and self-contained CSS or SMIL animation. For interactive HTML, use inline CSS and JavaScript and embed all assets; network resources are unavailable in the preview." +
    diagramGuide + String.raw`
Use colour sparingly to distinguish meaningful categories (stroke/fill may also be red, blue, gold, violet or green), and identify them with labels. In physics, chemistry and biology choose a diagram when it reveals a force, structure, spatial relationship or mechanism that words alone leave hard to see. When depth matters, the same diagram supports true rotatable orthographic 3D: optional "camera":{"origin":[180,110],"scale":48,"yaw":0.4,"pitch":0.25}. World axes are x right, y up, z toward the viewer; scale is pixels per world unit. yaw and pitch are radians and can use t. Use line3d (from,to as [x,y,z]), sphere3d (at:[x,y,z],r in world units,fill), polygon3d or polyline3d (points as triples), label3d (at,tex or text, optionally dx,dy in screen units). The renderer projects and depth-sorts them; users can drag to rotate. For a rotating animation, also set a parameter and camera.yaw to "t". For example a tetrahedral molecule has a central atom at [0,0,0] and bonds to [1,1,1], [1,-1,-1], [-1,1,-1], [-1,-1,1]. Use smaller directly labelled spheres at the bond ends. Use 2D when depth adds no information.` +
    "\nFor circles, disks and annular sections in 3D always use disk3d with at:[x,y,z], outer radius r, optional inner radius inner, and plane xy/xz/yz (xz is horizontal). This primitive projects exact ellipses and cuts out the hole. Use fill:none for circular wireframes. For Cavalieri use two disk3d elements sharing the height: the hemisphere has r=sqrt(R^2-h^2); the comparison solid has r=R, inner=h. Keep the number of construction lines low so the highlighted sections can be seen."+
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
