import { Marked } from "marked";
import katex from "katex";

const htmlEscape = value => value.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
function escapedAt(text, index) {
  let count = 0;
  while (index > 0 && text[--index] === "\\") count++;
  return count % 2 === 1;
}

function mathToken(source, block = false) {
  const indent = block ? (source.match(/^ {0,3}/)?.[0].length || 0) : 0;
  const text = source.slice(indent);
  let left, right, display;
  if (text.startsWith("$$")) { left = right = "$$"; display = true; }
  else if (text.startsWith("\\[")) { left = "\\["; right = "\\]"; display = true; }
  else if (!block && text.startsWith("\\(")) { left = "\\("; right = "\\)"; display = false; }
  else if (!block && text.startsWith("$") && !/\s|\$/.test(text[1] || " ")) { left = right = "$"; display = false; }
  else return;

  let closing = text.indexOf(right, left.length);
  while (closing >= 0 && escapedAt(text, closing)) closing = text.indexOf(right, closing + right.length);
  if (left === "$") {
    // A single dollar is also a currency sign. Never cross lines or consume a
    // later formula past an invalid first closing dollar (e.g. "$5 and $10").
    if (closing < 0 || /[\r\n]/.test(text.slice(1, closing)) ||
        /\s/.test(text[closing - 1]) || /[\d$]/.test(text[closing + 1] || "")) return;
  }
  // A dangling closer must never consume later Markdown paragraphs.
  const candidate = text.slice(left.length, closing < 0 ? undefined : closing);
  const boundary = /\r?\n[ \t]*\r?\n(?=\s*(?:\*\*|#{1,6}\s|[-*>]\s|[\u3400-\u9fff]))/.exec(candidate);
  if (left !== "$" && boundary) {
    const raw = source.slice(0, indent + left.length + boundary.index);
    return {type:block ? "veaixMathBlock" : "veaixMathInline", raw, text:raw, pending:true, display, left, right};
  }
  if (closing < 0) {
    // Keep explicit, unfinished math literal during streaming. The full source
    // is re-lexed on every paint, so the final delimiter completes it normally.
    return {type: block ? "veaixMathBlock" : "veaixMathInline", raw: source,
      text: source, pending: true, display, left, right};
  }
  const raw = source.slice(0, indent + closing + right.length);
  const tex = text.slice(left.length, closing);
  if (!tex.trim()) return;
  return {type:block ? "veaixMathBlock" : "veaixMathInline", raw, text:tex.trim(), display, left, right};
}

function protectTablePipes(source) {
  // GFM splits table cells before running inline extensions. Hide only pipes
  // inside complete math spans until the inline math tokenizer can own them.
  let marker = "\uE000VEAIX_PIPE\uE001";
  while (source.includes(marker)) marker += "\uE001";
  const pieces = [];
  let cursor = 0, plain = 0;
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === "`") {
      const run = /^`+/.exec(source.slice(cursor))[0];
      let end = source.indexOf(run, cursor + run.length);
      while (end >= 0 && (source[end - 1] === "`" || source[end + run.length] === "`"))
        end = source.indexOf(run, end + run.length);
      if (end >= 0) { cursor = end + run.length; continue; }
    }
    if (char === "<") {
      const tag = /^<(code|pre|script|style|textarea)\b[^>]*>/i.exec(source.slice(cursor));
      if (tag) {
        const end = new RegExp(`</${tag[1]}\\s*>`,"i").exec(source.slice(cursor + tag[0].length));
        cursor = end ? cursor + tag[0].length + end.index + end[0].length : source.length;
        continue;
      }
    }
    if ((char === "$" || char === "\\") && !escapedAt(source,cursor)) {
      const token = mathToken(source.slice(cursor));
      if (token && !token.pending) {
        if (token.raw.includes("|")) {
          pieces.push(source.slice(plain,cursor),token.raw.replaceAll("|",marker));
          plain = cursor + token.raw.length;
        }
        cursor += token.raw.length;
        continue;
      }
    }
    cursor++;
  }
  pieces.push(source.slice(plain));
  return {source:pieces.join(""),marker};
}

/** Protect LaTeX before Markdown can consume backslashes, underscores or stars.
 * The returned HTML is untrusted Markdown and MUST be sanitized by the caller.
 * Formula contents are kept out of that HTML, in a separate local registry.
 */
export function parseMathMarkdown(source) {
  const protectedText = protectTablePipes(String(source));
  const math = [], codeLabels = [], visuals=[];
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
  markdown.use({renderer:{code(token) {
    const kind=(token.lang||"").trim().split(/\s+/)[0].toLowerCase();
    if(["veaix-chart","veaix-visual"].includes(kind) && visuals.length<8 && token.text.length<160000){
      const raw=token.raw.trimEnd(),first=raw.match(/^ {0,3}([`~]{3,})/),last=raw.slice(raw.lastIndexOf("\n")+1).trim();
      const complete=!!first && last.length>=first[1].length && [...last].every(c=>c===first[1][0]);
      const index=visuals.push({kind,text:token.text.replaceAll(protectedText.marker,"|"),complete})-1;
      return '<div data-inline-figure="'+index+'"></div>\n';
    }
    const index = codeLabels.push(token.lang || "") - 1;
    const lang = (token.lang || "").split(/\s+/)[0];
    return `<pre data-code-index="${index}"><code${lang ? ' class="language-' + htmlEscape(lang) + '"' : ""}>${htmlEscape(token.text.replace(/\n$/,""))}\n</code></pre>\n`;
  }},extensions:[
    {name:"veaixMathBlock",level:"block",start(src) { const match = /(?:^|\n) {0,3}(?:\$\$|\\\[)/.exec(src); return match?.index; },
      tokenizer(src) {return mathToken(src,true);},renderer},
    {name:"veaixMathInline",level:"inline",start(src) { const match = /\$|\\[([]/.exec(src); return match?.index; },
      tokenizer(src) {if (!this.lexer.state.inRawBlock) return mathToken(src,false);},renderer},
  ]});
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
