export const formats = ["pptx","docx","html"];
export function fileInstructions(format) {
  const guide = "\nIn a continuation, start with a complete standalone LaTeX expression if the previous message ended inside one. Close each math delimiter within the same reply. When asked to create a downloadable file, output a complete fenced block, with its type as the fence language. Use veaix-pptx for a presentation, veaix-docx for a Word document, and html for a self-contained web page. For PPT use Markdown: start with # Deck title and use ## Slide title for each slide, with up to five concise bullet points per slide. For Word use # title, ## section headings, paragraphs and bullet lists. For HTML use a complete standalone HTML document with inline styles. Keep all content inside the fence and close it. Cite search sources using their supplied exact URLs inside the file.";
  return guide + (formats.includes(format) ? "\nThe user selected "+format+" as the required deliverable for this turn. Produce that file now." : "");
}
export function filesIn(text, includeDraft = false) {
  const files = [];
  const fences = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?$/gm;
  let open;
  function add(end, contentEnd, draft) {
    if (!formats.includes(open.format)) return;
    const content = text.slice(open.body,contentEnd).trim();
    if (!content || (open.format === "html" && !/<(?:!doctype\s+html|html)\b/i.test(content))) return;
    const title = (open.format === "html" ? content.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] : content.match(/^#\s+(.+)/m)?.[1]) ||
      ({pptx:"演示文稿",docx:"文档",html:"网页"})[open.format];
    files.push({format:open.format,content,title,start:open.start,end,draft});
  }
  for (const match of text.matchAll(fences)) {
    const marker = match[1], label = match[2].trim().toLowerCase(), end = match.index + match[0].length;
    if (!open) {
      const format = {"veaix-pptx":"pptx","veaix-docx":"docx",html:"html"}[label];
      open = {marker,format,start:match.index,body:end+1};
    } else if (!label && marker[0] === open.marker[0] && marker.length >= open.marker.length) {
      add(end,match.index,false);
      open = null;
    }
  }
  if (open && includeDraft) add(text.length,text.length,true);
  return files;
}
