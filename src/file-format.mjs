export const formats = ["pptx","docx","html"];
export function namedSourcePath(info) {
  const match = /(?:^|\s)filename=(?:"([^"]+)"|'([^']+)'|([^\s]+))/.exec(info);
  const path = match?.slice(1).find(Boolean);
  return path && path.length <= 200 && path.split("/").every(part =>
    part && !/^\.{1,2}$|[ .]$|[<>:"\\|?*\x00-\x1f]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)) ? path : "";
}
export function fileInstructions(format) {
  const guide = "\nIn a continuation, start with a complete standalone LaTeX expression if the previous message ended inside one. Close each math delimiter within the same reply. Answer the latest user message. Files and format requests in earlier turns are context only. Use plain text or Markdown for ordinary follow-up questions. Only when the current request asks to create or revise a downloadable file, output a complete fenced block, with its type as the fence language. Use veaix-pptx for a presentation, veaix-docx for a Word document, and html for a self-contained web page. For PPT use Markdown: start with # Deck title and use ## Slide title for each slide, with up to five concise bullet points per slide. For Word use # title, ## section headings, paragraphs and bullet lists. For HTML use a complete standalone HTML document with inline styles. Keep all content inside the fence and close it. Cite search sources using their supplied exact URLs inside the file.";
  return guide + (formats.includes(format) ? "\nThe user selected "+format+" as the required deliverable for this turn. Produce that file now." : "");
}
export function requestedFormat(prompt, choice) {
  if (formats.includes(choice)) return choice;
  const text = String(prompt || "").slice(0,3000);
  const intent = /(?:生成|制作|导出|输出|做成|写(?:一[个份篇页])?|做(?:一[个份页])?|创建|整理成|create|generate|export|make|write)\s*(?:[^，。！？\n.!?]{0,45}?)\b(word|docx|pptx?|powerpoint|html)\b/i.exec(text);
  if (!intent || /(?:如何|怎样|怎么|how (?:can|do|to))[^，。！？\n.!?]{0,36}$/i.test(text.slice(0,intent.index))) return "";
  return ({word:"docx",docx:"docx",ppt:"pptx",pptx:"pptx",powerpoint:"pptx",html:"html"})[intent[1].toLowerCase()];
}
export function filesIn(text, includeDraft = false, expected = "") {
  const files = [];
  const fences = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?$/gm;
  let open, hasFence = false;
  const office = expected === "docx" || expected === "pptx";
  function add(end, contentEnd, draft) {
    const raw = text.slice(open.body,contentEnd);
    const content = open.format === "html" ? raw : raw.trim();
    if (!open.format && office && /^(?:text|plaintext|markdown|md)?$/.test(open.label) && /^#\s+\S/.test(content)) open.format = expected;
    if (!formats.includes(open.format)) return;
    if (!content || (open.format === "html" && !/<(?:!doctype\s+html|html)\b/i.test(content))) return;
    const title = (open.format === "html" ? content.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] : content.match(/^#\s+(.+)/m)?.[1]) ||
      ({pptx:"演示文稿",docx:"文档",html:"网页"})[open.format];
    files.push({format:open.format,content,title,start:open.start,end,draft,...(open.filename ? {filename:open.filename} : {})});
  }
  for (const match of text.matchAll(fences)) {
    const marker = match[1], info = match[2].trim(), label = info.split(/\s+/)[0].toLowerCase(), end = match.index + match[0].length;
    if (!open) {
      hasFence = true;
      const format = {"veaix-pptx":"pptx","veaix-docx":"docx",pptx:"pptx",docx:"docx",html:"html"}[label];
      const path = format === "html" ? namedSourcePath(info) : "";
      open = {marker,label,format,filename:/\.html?$/i.test(path) ? path : "",start:match.index,body:end+1};
    } else if (!label && marker[0] === open.marker[0] && marker.length >= open.marker.length) {
      add(end,match.index,false);
      open = null;
    }
  }
  if (open && includeDraft) add(text.length,text.length,true);
  if (office && !hasFence && /^#\s+\S/.test(text.trimStart())) {
    open = {format:expected,start:0,body:0};
    add(text.length,text.length,includeDraft);
  }
  return files;
}
