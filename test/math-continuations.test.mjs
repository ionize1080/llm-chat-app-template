import test from "node:test";
import assert from "node:assert/strict";
import { mathConversation, parseMathMarkdown,renderMathHTML } from "../src/math-markdown.mjs";
const turns=(a,b,question="继续")=>[{role:"assistant",content:a},{role:"user",content:question},{role:"assistant",content:b}];
test("streamed and reopened replies recover a split exponent without eating following Markdown",()=>{
  const first="推导：\n\n$$\n|x^\\rho| = x";
  const second="^{\\beta}\n$$\n\n**解释：** 模长为 $x^\\beta$。\n\n$$\ny=x^2\n$$\n\n### 下一步";
  const messages=turns(first,second), immutable=JSON.stringify(messages);
  for(let i=0;i<=second.length;i++) {
    const views=mathConversation(turns(first,second.slice(0,i)));
    for(const v of [views[0],views[2]]) assert.doesNotThrow(()=>parseMathMarkdown(v));
  }
  const views=mathConversation(JSON.parse(immutable));
  const previous=parseMathMarkdown(views[0]), next=parseMathMarkdown(views[2]);
  assert.equal(previous.math.at(-1).tex,"|x^\\rho| = x^{\\beta}");
  assert.equal(next.math.length,2);assert.match(next.html,/<strong>解释：<\/strong>/);assert.match(next.html,/<h3>/);
  for(const m of [...previous.math,...next.math])assert.doesNotMatch(renderMathHTML(m),/class="katex-error"/);
  assert.equal(JSON.stringify(messages),immutable);
});
test("restarted equations, unrelated questions and code fences are never spliced",()=>{
  for (const messages of [turns("$$\nx","$$\ny=3\n$$"),turns("$$\nx","^2\n$$","其他问题"),turns("~~~latex\n$$\nx\n~~~","^2\n$$")]){
    assert.deepEqual(mathConversation(messages),messages.map(m=>m.content));
  }
});
test("an exact restart completes the historical equation and preserves the following explanation",()=>{
  const views=mathConversation(turns("先计算：\n\n$$\na=\\frac{","$$\na=\\frac{1}{2}\n$$\n\n所以成立。"));
  assert.equal(parseMathMarkdown(views[0]).tail,null);
  assert.equal(parseMathMarkdown(views[0]).math.at(-1).tex,"a=\\frac{1}{2}");
  assert.equal(views[2],"所以成立。");
});
test("orphan delimiter cannot swallow an explanation and the next display",()=>{
  const parsed=parseMathMarkdown("^{b}\n$$\n\n**解释：** 使用 $x$。\n\n$$\ny^2\n$$");
  assert.match(parsed.html,/<strong>解释：<\/strong>/);assert.deepEqual(parsed.math.map(m=>m.tex),["x","y^2"]);
});
