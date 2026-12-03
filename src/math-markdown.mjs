import {escapedAt,mathToken,protectTablePipes,mathExtensions} from "./math-tokens.mjs";
import { Marked } from "marked";
import katex from "katex";

const htmlEscape = value => value.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
/** Protect LaTeX before Markdown can consume backslashes, underscores or stars.
 * The returned HTML is untrusted Markdown and MUST be sanitized by the caller.
 * Formula contents are kept out of that HTML, in a separate local registry.
 */
export function parseMathMarkdown(source,{captureVisualSource=false}={}) {
  const protectedText = protectTablePipes(String(source));
  const math = [], codeLabels = [], visuals=[];
  let diagrams = 0, otherVisuals = 0;
  let tail = null;
  const renderer = token => {
    if (token.pending) {
      const raw = token.text.replaceAll(protectedText.marker,"|").trimEnd();
      if (raw && source.trimEnd().endsWith(raw)) tail = {raw,left:token.left,right:token.right};
      return `<span class="math-pending">${htmlEscape(raw)}</span>`;
    }
    const index = math.push({tex:token.text.replaceAll(protectedText.marker,"|"),display:token.display}) - 1;
    const tag = token.type === "veaixMathBlock" ? "div" : "span";
    return `<${tag} data-veaix-math="${index}"></${tag}>`;
  };
  const markdown = new Marked({gfm:true});
  markdown.use({renderer:{paragraph(token) {
    // Plain numbered records deliberately occupy one row each in the source.
    if (/(?:^|\n)\d+[ \t][^\n]*\n\d+[ \t][^\n]*\n\d+[ \t]/.test(token.text))
      return '<p class="record-lines">'+this.parser.parseInline(token.tokens)+'</p>\n';
    return false;
  },code(token) {
    const kind=(token.lang||"").trim().split(/\s+/)[0].toLowerCase();
    const diagram = kind==="veaix-diagram" || kind==="veaix-geometry";
    if(diagram && (++diagrams>32 || token.text.length>120000)) return '<p class="visual-wait">示意图超出了单次回答的绘图容量。</p>\n';
    if(diagram || ["veaix-chart","veaix-visual"].includes(kind) && ++otherVisuals<=8 && token.text.length<160000){
      const raw=token.raw.trimEnd(),first=raw.match(/^ {0,3}([`~]{3,})/),last=raw.slice(raw.lastIndexOf("\n")+1).trim();
      const complete=!!first && last.length>=first[1].length && [...last].every(c=>c===first[1][0]);
      const index=visuals.push({kind,text:token.text.replace(/\n$/,"").replaceAll(protectedText.marker,"|"),complete,
        ...(captureVisualSource ? {block:raw.replaceAll(protectedText.marker,"|")} : {})})-1;
      return '<div data-inline-figure="'+index+'"></div>\n';
    }
    const index = codeLabels.push(token.lang || "") - 1;
    const lang = (token.lang || "").split(/\s+/)[0];
    return `<pre data-code-index="${index}"><code${lang ? ' class="language-' + htmlEscape(lang) + '"' : ""}>${htmlEscape(token.text.replace(/\n$/,""))}\n</code></pre>\n`;
  }},extensions:mathExtensions(renderer)});
  return {html:markdown.parse(protectedText.source).replaceAll(protectedText.marker,"|"),math,tail,codeLabels,visuals};
}

// Join only the render view. Copies, exports, history and API messages retain
// their original contents.
export function mathConversation(messages) {
  const views = messages.map(m=>m.content || "");
  for (let i=2;i<messages.length;i++) {
    if (messages[i].role !== "assistant" || messages[i-2].role !== "assistant" || messages[i-1].role !== "user" ||
      !/^(?:请)?(?:继续(?:写|回答|推导|上文)?|接着(?:写|说)|continue|go on)[。.!！\s]*$/i.test(views[i-1].trim())) continue;
    const previous=views[i-2].trimEnd(), current=views[i];
    const head=current.split(/\r?\n[ \t]*\r?\n/,1)[0];
    const startsProse = /^(?:\*\*|#{1,6}\s|[\u3400-\u9fff])/.test(head.trimStart());
    if ((!/(\$\$|\\\]|\\\))/.test(head) && !startsProse) || !previous) continue;
    const tail=parseMathMarkdown(previous).tail;
    if (!tail) continue;
    // The next reply sometimes restarts the same expression in full. Use that
    // exact, closed expression in the prior view only when its prefix matches.
    if (current.startsWith(tail.raw.trimStart())) {
      const restart = mathToken(current,true);
      if (restart && !restart.pending && restart.left === tail.left) {
        views[i-2] = previous.slice(0,-tail.raw.length) + restart.raw;
        views[i] = current.slice(restart.raw.length).trimStart() || current;
        continue;
      }
    }
    let end=head.indexOf(tail.right);
    while (end>=0 && escapedAt(head,end)) end=head.indexOf(tail.right,end+tail.right.length);
    if (end<0 && startsProse) {
      try {
        katex.renderToString(tail.raw.trimStart().slice(tail.left.length),{throwOnError:true,trust:false,maxExpand:1000,maxSize:20,strict:"ignore"});
        views[i-2]=previous+tail.right;
      } catch { /* The original formula itself was cut short. */ }
    }
    if (end<0) continue;
    const fragment=head.slice(0,end);
    if (fragment.includes(tail.left) || (tail.left===tail.right && !fragment.trim() && head.slice(end+tail.right.length).trim())) continue;
    const completed=tail.raw.trimStart().slice(tail.left.length)+fragment;
    try { katex.renderToString(completed,{throwOnError:true,trust:false,maxExpand:1000,maxSize:20,strict:"ignore"}); }
    catch { continue; }
    views[i-2]=previous+fragment+tail.right;
    views[i]=current.slice(end+tail.right.length).trimStart();
  }
  return views;
}

/** Called only after Markdown sanitization; KaTeX itself produces this markup.
 * No user-defined trusted URLs/HTML, shared macros or unbounded expansion.
 */
export function renderMathHTML(formula) {
  if (!formula || typeof formula.tex !== "string") return "";
  return katex.renderToString(formula.tex, {
    displayMode:!!formula.display,
    throwOnError:false,
    trust:false,
    strict:"ignore",
    maxExpand:1000,
    maxSize:20,
    macros:{},
    output:"htmlAndMathml",
  });
}
