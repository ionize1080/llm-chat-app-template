export const formats = ["pptx","docx","html"];
export function fileInstructions(format) {
  const guide = "\nIn a continuation, start with a complete standalone LaTeX expression if the previous message ended inside one. Close each math delimiter within the same reply. When asked to create a downloadable file, output a complete fenced block, with its type as the fence language. Use veaix-pptx for a presentation, veaix-docx for a Word document, and html for a self-contained web page. For PPT use Markdown: start with # Deck title and use ## Slide title for each slide, with up to five concise bullet points per slide. For Word use # title, ## section headings, paragraphs and bullet lists. For HTML use a complete standalone HTML document with inline styles. Keep all content inside the fence and close it. Cite search sources using their supplied exact URLs inside the file.";
  return guide + (formats.includes(format) ? "\nThe user selected "+format+" as the required deliverable for this turn. Produce that file now." : "");
}
export function filesIn(text) {
  const files = [];
  const pattern = /^(`{3,}|~{3,})(veaix-pptx|veaix-docx|html)[ \t]*\r?\n([\s\S]*?)^\1[ \t]*\r?$/gm;
  for (const match of text.matchAll(pattern)) {
    const format=match[2].replace("veaix-","");
    const content=match[3].trim();
    if (!content || (format==="html" && !/<(?:!doctype\s+html|html)\b/i.test(content))) continue;
    const title=(format==="html" ? content.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] : content.match(/^#\s+(.+)/m)?.[1]) || ({pptx:"演示文稿",docx:"文档",html:"网页"})[format];
    files.push({format,content,title,start:match.index,end:match.index+match[0].length});
  }
  return files;
}
