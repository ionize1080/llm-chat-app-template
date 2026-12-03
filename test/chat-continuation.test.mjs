import { test } from "node:test";
import assert from "node:assert/strict";
import { continuationContext, interruptedAnswer, streamChatReply } from "../src/chat-continuation.mjs";
import { filesIn } from "../src/file-format.mjs";

const prompt = {role:"user",content:"做一个月相 HTML"};
const prefix = "月相示意\n~~~html\n<!doctype html><html><head><style>main{border-radi";
const suffix = "us:1rem}</style></head><body>月相</body></html>\n~~~";
const partial = {role:"assistant",format:"html",content:prefix,error:"连接提前结束"};
const packet = event => "data: " + (typeof event === "string" ? event : JSON.stringify(event)) + "\n\n";
function fixture(content, batches) {
  const drafts=[], response={content,format:"html"};
  const read = () => streamChatReply({response,signal:new AbortController().signal,onEvent(){},onReconnect(){},
    request:async draft => { drafts.push(draft); return new Response(batches.shift().map(packet).join("")); }});
  return {drafts,response,read};
}

test("transport loss resumes once from the exact CSS boundary into a single downloadable file", async () => {
  for (const error of [[],[{error:"服务商连接提前结束",interrupted:true}]]) {
    const {read,drafts,response}=fixture("",[[{response:prefix},...error],[{response:suffix},"[DONE]"]]);
    await read();assert.deepEqual(drafts,["",prefix]);assert.equal(response.content,prefix+suffix);
    const files=filesIn(response.content,false,"html");assert.equal(files.length,1);assert.match(files[0].content,/border-radius:1rem/);
  }
});
test("recover previously saved failures only across explicit empty continuation attempts", () => {
  const legacy=[prompt,partial,{role:"user",content:"继续"},{role:"assistant",content:"",error:"模型没有返回有效内容"}];
  assert.equal(interruptedAnswer(legacy),1);
  const chain=[...legacy,{role:"user",content:"继续"},{...partial,format:"",content:prefix+"us:"}];
  assert.deepEqual(continuationContext(chain,5),[prompt]);
  assert.equal(interruptedAnswer([...legacy.slice(0,2),{role:"user",content:"另一个问题"},legacy[3]]),-1);
  assert.equal(interruptedAnswer([prompt,{...partial,research:true}]),-1);
});
test("a second disconnect, an output limit or a provider error never starts a further paid attempt", async () => {
  const lost=fixture("",[[{response:prefix}],[{response:"us:"}]]);
  await assert.rejects(lost.read,/连接提前结束/);assert.equal(lost.response.content,prefix+"us:");assert.equal(lost.drafts.length,2);
  const capped=fixture("",[[{response:prefix},{truncated:true},"[DONE]"]]);
  await capped.read();assert.equal(capped.response.truncated,true);assert.equal(capped.drafts.length,1);
  const denied=fixture(prefix,[[{error:"额度已用尽"}]]);
  await assert.rejects(denied.read,/额度/);assert.deepEqual(denied.drafts,[prefix]);assert.equal(denied.response.content,prefix);
  const resumed=fixture(prefix,[[{error:"服务商暂时中断",interrupted:true}],[{response:suffix},"[DONE]"]]);
  await resumed.read();assert.deepEqual(resumed.drafts,[prefix,prefix]);assert.equal(resumed.response.content,prefix+suffix);
  const early=fixture("",[[{error:"服务商暂时中断",interrupted:true,retryableBeforeText:true}],[{response:prefix+suffix},"[DONE]"]]);
  await early.read();assert.deepEqual(early.drafts,["",""]);
  const empty=fixture(prefix,[["[DONE]"]]);await assert.rejects(empty.read,/没有收到新的正文/);assert.equal(empty.response.content,prefix);
});
test("a complete replacement HTML document, repeated boundary, and unclosed second file retain their boundaries", async () => {
  const complete="<!doctype html><html><body>完整</body></html>";
  const replacement=fixture(prefix,[[{response:complete},"[DONE]"]]);await replacement.read();
  assert.equal(filesIn(replacement.response.content,false,"html")[0].content.trim(),complete);
  const echo=fixture(prefix,[[{response:prefix.slice(-17)+suffix},"[DONE]"]]);await echo.read();assert.equal(echo.response.content,prefix+suffix);
  const wrapped=fixture(prefix,[[{response:"```html\n"+suffix.replace(/~~~$/,"```")},"[DONE]"]]);await wrapped.read();assert.equal(wrapped.response.content,prefix+suffix);
  const open=fixture("",[[{response:prefix+suffix+"\n\n~~~html\n<!doctype html><html>"},"[DONE]"]]);
  await assert.rejects(open.read,/尚未写完/);
});
