export const formats = ["pptx","docx","pdf","md","xlsx","html","svg"];
export const visualFile = format => format === "html" || format === "svg";
export function namedSourcePath(info) {
  const match = /(?:^|\s)filename=(?:"([^"]+)"|'([^']+)'|([^\s]+))/.exec(info);
  const path = match?.slice(1).find(Boolean);
  return path && path.length <= 200 && path.split("/").every(part =>
    part && !/^\.{1,2}$|[ .]$|[<>:"\\|?*\x00-\x1f]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)) ? path : "";
}
export function fileInstructions(format) {
  const guide = "\nIn a continuation, start with a complete standalone LaTeX expression if the previous message ended inside one. Close each math delimiter within the same reply. Answer the latest user message. Files and format requests in earlier turns are context only. Use plain text or Markdown for ordinary follow-up questions. Only when the current request asks to create or revise a downloadable file, output a complete fenced block, with its type as the fence language. Use veaix-pptx for a presentation, veaix-docx for a Word document, and html for a self-contained web page. For PPT use Markdown: start with # Deck title and use ## Slide title for each slide, with up to five concise bullet points per slide. For Word use # title, ## section headings, paragraphs and bullet lists. For HTML use a complete standalone HTML document with inline styles. Keep all content inside the fence and close it. Cite search sources using their supplied exact URLs inside the file.";
  return guide + "\nUse veaix-pdf for PDF, veaix-md for a downloadable Markdown report, and veaix-xlsx for an editable Excel workbook. For Excel use ## sheet names and Markdown tables with column headers, units, numeric values and exact source URLs. Preserve explicit file names using filename= in the fence info. Our renderer converts these Office/PDF fences into real downloadable files; do not supply Python, placeholder links or instructions to save manually. Use a four-backtick outer fence for a file that itself contains fenced Markdown code examples. If the user requests several formats, supply each requested file in its own typed fence. Write the complete revised file for a requested edit. In Word/PDF use native Markdown tables, numbered steps, headings, emphasis, safe hyperlinks and <!-- pagebreak --> on its own line for an explicit page break. In PPT use ## for each requested slide, ### for subheadings on that same slide. Choose short paragraphs, lists or compact comparison tables appropriate to each slide. Put optional speaker notes at the end of a slide as a blockquote beginning 'Notes:' or '讲者备注：'.\nFor a standalone SVG illustration or animation, use a fenced svg document with a viewBox, internal fragment references and self-contained CSS or SMIL animation. For interactive HTML, use inline CSS and JavaScript and embed all assets; network resources are unavailable in the preview." +
    (formats.includes(format) ? "\nThe user selected "+format+" as the required deliverable for this turn. Produce this file and any additional formats explicitly requested in this turn." : "");
}
export function requestedFormat(prompt, choice, previous = "") {
  if (formats.includes(choice)) return choice;
  const text = String(prompt || "").slice(0,3000);
  const intent = /(?:生成|制作|导出|输出|转成|转换为|给我一份|做成|画|绘制|写(?:一[个份篇页])?|做(?:一[个份页])?|创建|整理成|create|generate|export|make|draw|animate|write)\s*(?:[^，。！？\n.!?]{0,50}?)(word|docx|pptx?|powerpoint|pdf|html|svg|markdown|md|excel|xlsx|电子表格|演示文稿|幻灯片)(?![a-z])/i.exec(text);
  if (intent && !/(?:如何|怎样|怎么|how (?:can|do|to))[^，。！？\n.!?]{0,36}$/i.test(text.slice(0,intent.index)))
    return ({markdown:"md",md:"md",excel:"xlsx",xlsx:"xlsx",电子表格:"xlsx",word:"docx",docx:"docx",ppt:"pptx",pptx:"pptx",powerpoint:"pptx",演示文稿:"pptx",幻灯片:"pptx",pdf:"pdf",html:"html",svg:"svg"})[intent[1].toLowerCase()];
  if (formats.includes(previous) && !/[?？]|如何|怎么|怎样|解释|告诉我|只(?:需|要|给|回复)|\bhow\b/i.test(text) &&
      /(?:把|将|请|帮我|^)(?:[^。！？\n]{0,30})(?:改为|改成|修改|重写|增添|加上|删掉|增加一|加入一|新增|换成)|\b(?:revise|update|rewrite|add (?:a |an )?(?:slide|section|table))\b/i.test(text)) return previous;
  return "";
}
function markupFormat(content) {
  const root = content.trimStart().replace(/^(?:(?:<\?xml\b[^>]*\?>|<!--[\s\S]*?-->)\s*)+/i,"");
  if (/^(?:<!doctype\s+svg\b[^>]*>\s*)?<svg(?:\s|>)/i.test(root)) return "svg";
  if (/^<(?:!doctype\s+html|html)\b/i.test(root)) return "html";
  return "";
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
    const content = visualFile(open.format) ? raw : raw.trim();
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
  if (office && !files.length && /^#\s+\S/.test(text.trimStart())) {
    open = {format:expected,start:0,body:0};
    add(text.length,text.length,includeDraft);
  }
  return files;
}
