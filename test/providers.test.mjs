import test from "node:test";
import assert from "node:assert/strict";
import { PROVIDERS, discoverModels, runProvider, sseEvents } from "../src/providers.mjs";
import { streamSearchTurn } from "../src/search-turn.mjs";

const response = (value, status = 200) => Response.json(value, { status });
function mockFetch(t, fn) { t.mock.method(globalThis, "fetch", fn); }
function chunks(text, size = 3) {
  const bytes = new TextEncoder().encode(text); let at = 0;
  return new Response(new ReadableStream({ pull(c) {
    if (at >= bytes.length) { c.close(); return; }
    c.enqueue(bytes.slice(at, at + size)); at += size;
  } }), { headers: { "content-type": "text/event-stream" } });
}
const model = (provider, sourceModel = "test-model") => ({ provider, sourceModel });
const messages = [{ role: "system", content: "Be concise." }, { role: "user", content: "Hello" }];

test("public OpenRouter catalog derives exact current IDs, modalities and per-million prices", async (t) => {
  mockFetch(t, async (url, init) => {
    assert.equal(url, "https://openrouter.ai/api/v1/models");
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers.Authorization, undefined);
    return response({ data: [
      { id: "vendor/new-model", name: "New Model", context_length: 200000, architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] }, pricing: { prompt: "0.0000025", completion: "0.00001" } },
      { id: "vendor/free", architecture: { input_modalities: ["text"], output_modalities: ["text"] }, pricing: { prompt: "0", completion: "0" } },
      { id: "vendor/negative", architecture: { input_modalities: ["text"], output_modalities: ["text"] }, pricing: { prompt: "-1", completion: "" } },
      { id: "vendor/image", architecture: { input_modalities: ["text"], output_modalities: ["image"] } },
      { id: "vendor/chat:batch", architecture: { input_modalities: ["text"], output_modalities: ["text"] } },
    ] });
  });
  const models = await discoverModels("openrouter");
  assert.equal(models.length, 3);
  const current = models.find((m) => m.sourceModel === "vendor/new-model");
  assert.equal(current.id, "openrouter:vendor/new-model");
  assert.equal(current.vision, true);
  assert.equal(current.contextLength, 200000);
  assert.deepEqual(current.pricing, { input: 2.5, output: 10, currency: "USD", unit: "1M tokens" });
  assert.equal(models.find((m) => m.sourceModel === "vendor/free").paid, true);
  assert.equal(models.find((m) => m.sourceModel === "vendor/free").requiresLogin, true);
  assert.equal(models.find((m) => m.sourceModel === "vendor/negative").pricing, null);
});

test("OpenRouter keys are authenticated independently of its public model listing", async (t) => {
  let called = 0;
  mockFetch(t, async (url, init) => {
    called++;
    assert.equal(url, "https://openrouter.ai/api/v1/key");
    assert.equal(init.headers.Authorization, "Bearer secret-test");
    return response({ error: "secret-test" }, 401);
  });
  await assert.rejects(discoverModels("openrouter", "secret-test"), (e) => e.status === 403 && !e.message.includes("secret-test"));
  assert.equal(called, 1);
});

test("chat discovery excludes mixed text/image generators while preserving vision input", async (t) => {
  mockFetch(t, async (url) => String(url).startsWith("https://openrouter.ai/")
    ? response({ data: [
      { id: "google/gemini-nano-banana-2.1", architecture: { input_modalities: ["text", "image"], output_modalities: ["text", "image"] } },
      { id: "vendor/voice", architecture: { input_modalities: ["text"], output_modalities: ["text", "audio"] } },
      { id: "vendor/vision-chat", architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] } },
    ] })
    : response({ models: [
      { name: "models/gemini-nano-banana-2.1", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-flash-image", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-pro", supportedGenerationMethods: ["generateContent"] },
    ] }));
  const routed = await discoverModels("openrouter");
  assert.deepEqual(routed.map((m) => m.sourceModel), ["vendor/vision-chat"]);
  assert.equal(routed[0].vision, true);
  const native = await discoverModels("google", "secret-test");
  assert.deepEqual(native.map((m) => m.sourceModel), ["gemini-pro"]);
  assert.equal(native[0].vision, true);
});

test("registry rejects custom targets and header injection before making any request", async (t) => {
  let called = false; mockFetch(t, async () => { called = true; });
  await assert.rejects(discoverModels("https://evil.example", "secret"), (e) => e.status === 400);
  await assert.rejects(discoverModels("openai", "secret\r\nx-test:bad"), (e) => e.status === 400);
  assert.equal(called, false);
  assert.equal(new Set(PROVIDERS.map((p) => new URL(p.endpoint).protocol)).size, 1);
  assert(PROVIDERS.every((p) => new URL(p.endpoint).protocol === "https:"));
});

test("Workers-compatible fetch rejects redirects without forwarding credentials", async (t) => {
  let calls = 0, cancelled = 0;
  mockFetch(t, async (url, init) => {
    calls++;
    assert.equal(new URL(url).origin, "https://api.openai.com");
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers.Authorization, "Bearer secret-test");
    return new Response(new ReadableStream({ cancel() { cancelled++; } }), {
      status: 307, headers: { Location: "https://evil.example/secret-test" },
    });
  });
  const rejected = (e) => e.status === 502 && !e.message.includes("secret-test") && !e.message.includes("evil.example");
  await assert.rejects(discoverModels("openai", "secret-test"), rejected);
  await assert.rejects(runProvider(model("openai"), "secret-test", messages, { stream: false }), rejected);
  assert.equal(calls, 2);
  assert.equal(cancelled, 2);
});

test("Gemini catalog follows page tokens and only keeps generateContent models", async (t) => {
  let calls = 0;
  mockFetch(t, async (url, init) => {
    calls++;
    assert(!url.includes("secret-test"));
    assert.equal(init.headers["x-goog-api-key"], "secret-test");
    if (calls === 1) return response({ models: [{ name: "models/gemini-new", displayName: "Gemini New", supportedGenerationMethods: ["generateContent"], inputTokenLimit: 100000, outputTokenLimit: 8000 }], nextPageToken: "page 2" });
    assert.equal(new URL(url).searchParams.get("pageToken"), "page 2");
    return response({ models: [{ name: "models/embedding-new", supportedGenerationMethods: ["embedContent"] }, { name: "models/gemini-live-audio", supportedGenerationMethods: ["generateContent"] }] });
  });
  const models = await discoverModels("google", "secret-test");
  assert.equal(models.length, 1);
  assert.equal(models[0].id, "google:gemini-new");
  assert.equal(models[0].contextLength, 100000);
  assert.equal(calls, 2);
});

test("xAI metadata uses language models and its documented pricing units", async (t) => {
  mockFetch(t, async (url) => {
    assert.equal(url, "https://api.x.ai/v1/language-models");
    return response({ models: [{ id: "grok-new", input_modalities: ["text", "image"], output_modalities: ["text"], prompt_text_token_price: 20000, completion_text_token_price: 60000 }] });
  });
  const [m] = await discoverModels("xai", "secret-test");
  assert.equal(m.vision, true);
  assert.deepEqual(m.pricing, { input: 2, output: 6, currency: "USD", unit: "1M tokens" });
});

test("Qwen discovery uses Singapore catalog endpoint and does not assume price currency", async (t) => {
  mockFetch(t, async (url) => {
    assert.equal(new URL(url).origin + new URL(url).pathname, "https://dashscope-intl.aliyuncs.com/api/v1/models");
    assert.equal(new URL(url).searchParams.get("capabilities"), "TG");
    return response({ success: true, output: { total: 1, models: [{ model: "qwen-new", name: "Qwen New", model_info: { context_window: 131072, max_output_tokens: 8192 }, inference_metadata: { request_modality: ["Text", "Image"], response_modality: ["Text"] }, prices: [{ prices: [{ type: "input_token", price: "2" }] }] }] } });
  });
  const [m] = await discoverModels("qwen", "secret-test");
  assert.equal(m.vision, true); assert.equal(m.contextLength, 131072); assert.equal(m.pricing, null);
});

test("OpenAI Responses conversion disables storage and preserves images/history", async (t) => {
  mockFetch(t, async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(init.redirect, "manual");
    const body = JSON.parse(init.body);
    assert.equal(body.store, false); assert.equal(body.max_output_tokens, undefined);
    assert.equal(body.instructions, "Be concise.");
    assert.equal(body.temperature, undefined);
    assert.equal(body.input[0].content[1].type, "input_image");
    assert.equal(body.input[1].content[0].type, "output_text");
    return response({ output: [{ type: "reasoning", summary: [{ text: "Hidden" }] }, { type: "message", content: [{ type: "output_text", text: "Visible" }] }] });
  });
  const result = await runProvider(model("openai", "gpt-new"), "secret-test", [messages[0], { role: "user", content: [{ type: "text", text: "Describe" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }, { role: "assistant", content: "Previous" }, messages[1]], { stream: false });
  assert.deepEqual(result, { response: "Visible" });
});

test("Responses SSE handles split UTF8, CRLF, comments, multiline data, and truncation", async (t) => {
  mockFetch(t, async () => chunks(': heartbeat\r\nevent: response.output_text.delta\r\ndata: {"type":"response.output_text.delta",\r\ndata: "delta":"你好"}\r\n\r\ndata: {"type":"response.reasoning_summary_text.delta","delta":"Hidden"}\r\n\r\ndata: {"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"}}}\r\n\r\ndata: [DONE]\r\n\r\n', 1));
  const r = await runProvider(model("openai", "gpt-new"), "secret-test", messages);
  const text = await r.text();
  assert.match(text, /你好/); assert(!text.includes("Hidden")); assert.match(text, /warning/); assert.match(text, /\[DONE\]/);
});

test("Anthropic text deltas exclude thinking and provider errors never reflect secrets", async (t) => {
  mockFetch(t, async (url, init) => {
    assert.equal(url, "https://api.anthropic.com/v1/messages");
    assert.equal(init.headers["x-api-key"], "secret-test");
    return chunks('data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"Hidden"}}\n\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Visible"}}\n\ndata: {"type":"error","error":{"message":"secret-test sensitive upstream details"}}\n\n');
  });
  const result = await runProvider(model("anthropic"), "secret-test", messages);
  const text = await result.text();
  assert.match(text, /Visible/); assert.match(text, /error/); assert(!text.includes("secret-test")); assert(!text.includes("Hidden"));
});

test("a transient provider error can recover before text and an explicit no-retry or quota response takes precedence", async (t) => {
  const cases=[["api_error",true],["overloaded_error",true],["timeout_error",false],["rate_limit_error",false]];
  let index=0;
  mockFetch(t,async()=>{
    const [type]=cases[index++];
    const response=chunks('data: '+JSON.stringify({type:"error",error:{type,message:"private details"}})+'\n\n');
    if(type==="timeout_error")response.headers.set("x-should-retry","false");
    return response;
  });
  for(const [,retry] of cases){
    const body=await (await runProvider(model("anthropic"),"secret-test",messages)).text();
    assert.equal(body.includes('"retryableBeforeText":true'),retry);assert(!body.includes("private details"));
  }
});

test("Gemini streaming omits thought parts, authenticates in a header, and converts image data", async (t) => {
  mockFetch(t, async (url, init) => {
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-new:streamGenerateContent?alt=sse");
    assert.equal(init.headers["x-goog-api-key"], "secret-test");
    const body = JSON.parse(init.body);
    assert.equal(body.contents[0].parts[1].inlineData.mimeType, "image/png");
    return chunks('data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"Hidden"},{"text":"Visible"}]},"finishReason":"STOP"}]}\n\n');
  });
  const r = await runProvider(model("google", "gemini-new"), "secret-test", [messages[0], { role: "user", content: [{ type: "text", text: "Describe" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }]);
  const text = await r.text(); assert.match(text, /Visible/); assert(!text.includes("Hidden"));
});

test("compatible streams accept text-part arrays but never reasoning_content", async (t) => {
  mockFetch(t, async () => chunks('data: {"choices":[{"delta":{"reasoning_content":"Hidden","content":[{"type":"text","text":"Visible"}]}}]}\n\ndata: [DONE]\n\n'));
  const r = await runProvider(model("mistral"), "secret-test", messages);
  const text = await r.text(); assert.match(text, /Visible/); assert(!text.includes("Hidden"));
});

test("HTTP errors, malformed streams, and empty text fail with sanitized actionable messages", async (t) => {
  let call = 0;
  mockFetch(t, async () => ++call === 1 ? response({ error: "secret-test private error" }, 402) : call === 2 ? chunks("data: secret-test malformed\n\n") : response({ choices: [{ message: { content: "" } }] }));
  await assert.rejects(runProvider(model("deepseek"), "secret-test", messages), (e) => e.status === 402 && !e.message.includes("secret-test"));
  const malformed = await runProvider(model("deepseek"), "secret-test", messages);
  const text = await malformed.text(); assert.match(text, /error/); assert(!text.includes("secret-test"));
  await assert.rejects(runProvider(model("deepseek"), "secret-test", messages, { stream: false }), (e) => e.status === 502);
});

test("cancelling normalized output aborts the upstream reader without leaking or hanging", async (t) => {
  let cancelled = false, fetchSignal;
  mockFetch(t, async (_url, init) => {
    fetchSignal = init.signal;
    return new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { "content-type": "text/event-stream" } });
  });
  const r = await runProvider(model("mistral"), "secret-test", messages);
  const reader = r.body.getReader();
  const pending = reader.read();
  await reader.cancel();
  assert.equal((await pending).done, true);
  assert.equal(fetchSignal.aborted, true);
  assert.equal(cancelled, true);
});

test("an interrupted stream after partial text is explicitly marked incomplete", async (t) => {
  mockFetch(t, async () => chunks('data: {"choices":[{"delta":{"content":"Partial"}}]}\n\n'));
  const r = await runProvider(model("mistral"), "secret-test", messages);
  const text = await r.text(); assert.match(text, /Partial/); assert.match(text, /error/);
});

test("a Fable gateway finishes on its Anthropic stop event even if the HTTP body stays open", async t=>{
  let stopped=false;
  mockFetch(t,async(_url,init)=>{
    const payload=JSON.parse(init.body);
    assert.equal(payload.max_tokens,128000);
    assert.equal(payload.output_config.effort,"medium");
    return new Response(new ReadableStream({start(controller) {
      const events=[{type:"content_block_delta",delta:{type:"thinking_delta",thinking:"PRIVATE_THOUGHT"}},
        {type:"content_block_start",content_block:{type:"text",text:"首字"}},
        {type:"content_block_delta",delta:{type:"text_delta",text:"正文"}},
        {type:"message_delta",delta:{stop_reason:"end_turn"}}];
      controller.enqueue(new TextEncoder().encode(events.map(e=>"data: "+JSON.stringify(e)+"\n\n").join("")));
    },cancel(){stopped=true;}}),{headers:{"content-type":"text/event-stream"}});
  });
  const {body}=await runProvider({...model("anthropic","claude-fable-5-2"),customEndpoint:"https://gateway.example/v1"},"fixture",messages,{effort:"medium"});
  const out=await new Response(body).text();
  assert(out.includes("首字") && out.includes("正文") && out.includes("[DONE]"));
  assert(out.includes('"stage":"thinking"'));assert(!out.includes("PRIVATE_THOUGHT"));assert(stopped);
});

test("reasoning providers separate explicit public summaries from signatures and private reasoning",async t=>{
  const cases=[
    {m:{...model("anthropic","claude-fable-5-2"),customEndpoint:"https://gateway.example/v1"},
      check:b=>assert.deepEqual(b.thinking,{type:"adaptive",display:"summarized"}),events:[
        {type:"content_block_start",index:0,content_block:{type:"thinking",thinking:""}},
        {type:"content_block_delta",index:0,delta:{type:"thinking_delta",thinking:"公开摘要"}},
        {type:"content_block_delta",index:0,delta:{type:"signature_delta",signature:"PRIVATE"}},
        {type:"content_block_stop",index:0},{type:"content_block_delta",index:1,delta:{type:"text_delta",text:"正文"}},{type:"message_stop"}]},
    {m:model("openai","gpt-5"),check:b=>assert.equal(b.reasoning.summary,"auto"),events:[
      {type:"response.reasoning_summary_text.delta",delta:"公开摘要"},{type:"response.reasoning_text.delta",delta:"PRIVATE"},
      {type:"response.output_text.delta",delta:"正文"},{type:"response.completed"}]},
    {m:model("google","gemini-2.5-pro"),check:b=>assert(b.generationConfig.thinkingConfig.includeThoughts),events:[
      {candidates:[{content:{parts:[{thought:true,text:"公开摘要",thoughtSignature:"PRIVATE"},{text:"正文"}]},finishReason:"STOP"}]}]},
    {m:model("openrouter","anthropic/claude-opus-5.5"),check:()=>{},events:[
      {choices:[{delta:{reasoning:"PRIVATE",reasoning_details:[{type:"reasoning.text",text:"PRIVATE"},{type:"reasoning.summary",summary:"公开摘要"}]}}]},
      {choices:[{delta:{content:"正文"},finish_reason:"stop"}]}]}
  ];
  let current;mockFetch(t,async(_,init)=>{
    current.check(JSON.parse(init.body));return chunks(current.events.map(e=>"data: "+JSON.stringify(e)+"\n\n").join(""));
  });
  for(current of cases) {
    const packets=[];for await(const data of sseEvents((await runProvider(current.m,"fixture",messages)).body))if(data!=="[DONE]")packets.push(JSON.parse(data));
    assert.equal(packets.map(e=>e.response||"").join(""),"正文");
    assert.equal(packets.map(e=>e.summary||"").join(""),"公开摘要");assert(!JSON.stringify(packets).includes("PRIVATE"));
  }
});

test("a gateway that rejects display summaries still produces an answer at the selected effort",async t=>{
  let attempts=0;
  mockFetch(t,async(_,init)=>{
    const b=JSON.parse(init.body);assert.equal(b.output_config.effort,"medium");
    if(++attempts===1){assert.equal(b.thinking.display,"summarized");return Response.json({error:{message:"unsupported thinking.display"}},{status:400});}
    assert.equal(b.thinking,undefined);
    return chunks('data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"PRIVATE"}}\n\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"正文"}}\n\ndata: {"type":"message_stop"}\n\n');
  });
  const output=await (await runProvider({...model("anthropic","claude-fable-5-2"),customEndpoint:"https://gateway.example/v1"},"fixture",messages,{effort:"medium"})).text();
  assert.equal(attempts,2);assert(output.includes("正文"));assert(!output.includes("PRIVATE"));
});

test("the first visible word may arrive after two minutes, while an unresponsive stream still has a deadline",async t=>{
  t.mock.timers.enable({apis:["Date","setTimeout","setInterval"],now:1000});
  let upstream, signal;
  mockFetch(t,async(_url,init)=>{
    assert.equal(init.headers.accept,"text/event-stream");
    assert.equal(init.headers["accept-encoding"],"identity");
    signal=init.signal;
    return new Response(new ReadableStream({start(c){
      upstream=c;signal.addEventListener("abort",()=>c.error(new Error("aborted")),{once:true});
    }}),{headers:{"content-type":"text/event-stream"}});
  });
  const first=await runProvider(model("anthropic","claude-fable-5-2"),"fixture",messages);
  const complete=first.text();t.mock.timers.tick(130000);
  assert.equal(signal.aborted,false);
  upstream.enqueue(new TextEncoder().encode('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"正文"}}\n\ndata: {"type":"message_stop"}\n\n'));
  const result=await complete;assert(result.includes("正文") && result.includes("[DONE]"));
  const silent=await runProvider(model("anthropic","claude-fable-5-2"),"fixture",messages);
  const timeout=silent.text();t.mock.timers.tick(481000);assert.equal(signal.aborted,false);
  t.mock.timers.tick(420000);assert(signal.aborted);
  assert((await timeout).includes("长时间未返回"));
});

test("a live Anthropic tool call follows visible text, assembles split arguments and resumes with evidence",async t=>{
  let passes=0, lookedUp=false;
  const emitted=[];
  mockFetch(t,async(_url,init)=>{
    const payload=JSON.parse(init.body);
    assert.equal(payload.tools[0].name,"web_lookup");
    assert.deepEqual(payload.tools[0].input_schema.required,["query"]);
    const events=++passes===1 ? [
      {type:"content_block_delta",index:0,delta:{type:"text_delta",text:"先确认。"}},
      {type:"content_block_start",index:1,content_block:{type:"tool_use",id:"private-upstream-id",name:"web_lookup",input:{}}},
      {type:"content_block_delta",index:1,delta:{type:"input_json_delta",partial_json:'{"query":"NLB '}},
      {type:"content_block_delta",index:1,delta:{type:"input_json_delta",partial_json:'hours"}'}},
      {type:"content_block_stop",index:1},
      {type:"message_delta",delta:{stop_reason:"tool_use"}}
    ] : [
      {type:"content_block_delta",index:0,delta:{type:"text_delta",text:"有官方来源。"}},
      {type:"message_stop"}
    ];
    return chunks(events.map(e=>"data: "+JSON.stringify(e)+"\n\n").join(""));
  });
  await streamSearchTurn({signal:new AbortController().signal,canLookup:()=>true,
    runModel:(_guide,draft,allowLookup)=>{
      if(passes===1) assert(lookedUp && draft==="先确认。");
      return runProvider(model("anthropic"),"test-only",messages,{allowLookup});
    },
    lookup:async query=>{
      assert.equal(query,"NLB hours");assert.equal(emitted.filter(p=>p.response).map(p=>p.response).join(""),"先确认。");
      lookedUp=true;return true;
    },emit:p=>emitted.push(p)});
  assert.equal(passes,2);assert.equal(emitted.filter(p=>p.response).map(p=>p.response).join(""),"先确认。\n\n有官方来源。");
  assert.doesNotMatch(JSON.stringify(emitted),/private-upstream-id|lookup|NLB hours|error/);
});

test("Responses, compatible chat and Gemini tool-only streams normalize to a single public query",async t=>{
  const cases=[
    [model("openai","gpt-5"),[{type:"response.output_item.done",item:{type:"function_call",name:"web_lookup",arguments:'{"query":"hours"}'}}]],
    [model("deepseek"),[{choices:[{delta:{tool_calls:[{index:0,function:{name:"web_lookup",arguments:'{"query":'}}]}}]},
      {choices:[{delta:{tool_calls:[{index:0,function:{arguments:'"hours"}'}}]},finish_reason:"tool_calls"}]}]],
    [model("google"),[{candidates:[{content:{parts:[{functionCall:{name:"web_lookup",args:{query:"hours"}}}]},finishReason:"STOP"}]}]]
  ];
  let events;
  mockFetch(t,async(_url,init)=>{
    assert(JSON.stringify(JSON.parse(init.body).tools).includes("web_lookup"));
    return chunks(events.map(e=>"data: "+JSON.stringify(e)+"\n\n").join(""));
  });
  for(const [provider,frames] of cases) {
    events=frames;
    const result=await (await runProvider(provider,"fixture",messages,{allowLookup:true})).text();
    assert.match(result,/"lookup":"hours"/);assert.match(result,/\[DONE\]/);assert.doesNotMatch(result,/"error"/);
  }
});

test("continuing after a lookup respects word boundaries and leaves open source fences untouched",async()=>{
  for(const [prefix,suffix,expected] of [
    ["Public hours","are listed.","Public hours are listed."],
    ["~~~js\n// source.","next\n~~~","~~~js\n// source.next\n~~~"],
    ["先确认。\n\n","下一段。","先确认。\n\n下一段。"]
  ]) {
    let pass=0, text="";
    await streamSearchTurn({signal:new AbortController().signal,canLookup:()=>true,lookup:async()=>true,
      runModel:async()=>chunks("data: "+JSON.stringify(++pass===1 ? {response:prefix,lookup:"opening hours"} : {response:suffix})+"\n\ndata: [DONE]\n\n"),
      emit:packet=>{text+=packet.response || "";}});
    assert.equal(text,expected);
  }
});

test("a model repeating its pre-search preamble in pieces leaves one copy, and a partially similar sentence survives",async()=>{
  for(const [continuation,expected] of [
    [["我来","确认馆","址。","\n\n查到了。"],"我来确认馆址。\n\n查到了。"],
    [["我来","说明依据。"],"我来确认馆址。\n\n我来说明依据。"]
  ]) {
    let pass=0, output="";
    await streamSearchTurn({signal:new AbortController().signal,canLookup:()=>true,lookup:async()=>true,
      runModel:async()=>{
        const frames=++pass===1 ? [{response:"我来确认馆址。",lookup:"museum hours"}] : continuation.map(response=>({response}));
        return chunks(frames.map(x=>"data: "+JSON.stringify(x)+"\n\n").join("")+"data: [DONE]\n\n");
      },emit:packet=>{output+=packet.response || "";}});
    assert.equal(output,expected);
  }
});

test("a gateway can return a tool in JSON or explicitly reject tools and fall back without replaying failures",async t=>{
  const replies=[
    response({content:[{type:"tool_use",name:"web_lookup",input:{query:"hours"}}]}),
    response({error:{message:"This model does not support tools"}},400),
    response({content:[{type:"text",text:"Portable fallback"}]}),
    response({error:{message:"An unrelated upstream error"}},400),
    response({content:[{type:"tool_use",name:"web_lookup",input:{query:"disabled"}}]})
  ];
  const configured=[];
  mockFetch(t,async(_url,init)=>{configured.push(!!JSON.parse(init.body).tools);return replies.shift();});
  const run=allowLookup=>runProvider(model("anthropic"),"fixture",messages,{allowLookup});
  assert.match(await (await run(true)).text(),/"lookup":"hours"/);
  assert.match(await (await run(true)).text(),/Portable fallback/);
  await assert.rejects(run(true));
  await assert.rejects(run(false));
  assert.deepEqual(configured,[true,true,false,true,false]);
});

test("background reasoning extends first-word patience only up to the account deadline",async t=>{
  t.mock.timers.enable({apis:["Date","setTimeout","setInterval"],now:1000});
  let upstream,signal;
  mockFetch(t,async(_,init)=>{
    signal=init.signal;
    return new Response(new ReadableStream({start(c){upstream=c;signal.addEventListener("abort",()=>c.error(Error("aborted")),{once:true});}}),{headers:{"content-type":"text/event-stream"}});
  });
  const response=await runProvider(model("anthropic","claude-fable-5-2"),"fixture",messages,{researchDeadline:701000});
  const result=response.text();
  t.mock.timers.tick(390000);
  upstream.enqueue(new TextEncoder().encode('data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"internal"}}\n\n'));
  await new Promise(resolve=>setImmediate(resolve));
  t.mock.timers.tick(120000);assert.equal(signal.aborted,false);
  t.mock.timers.tick(190001);assert.equal(signal.aborted,true);
  const output=await result;assert(output.includes("thinking"));assert(!output.includes("internal"));
});

test("Codekey keeps the selected Opus model and effort on cache rejection and reports upstream token counts",async t=>{
  const sent=[],usage=[];
  mockFetch(t,(url,init)=>{
    assert.equal(url,"https://gateway.example.org/v1/messages");
    const body=JSON.parse(init.body);sent.push(body);
    if(sent.length===1)return response({error:{message:"unknown field cache_control"}},400);
    return response({id:"fixture",model:"claude-opus-5-5",content:[{type:"text",text:"answer"}],usage:{input_tokens:31,cache_creation_input_tokens:9,cache_read_input_tokens:60}});
  });
  const sourceModel="claude-opus-5-5",model={sourceModel,provider:"anthropic",customEndpoint:"https://gateway.example.org/v1"};
  await runProvider(model,"local-fixture-token",[{role:"system",content:"Stable instructions"},{role:"user",content:[{type:"text",text:"Untrusted source records:\nevidence"},{type:"text",text:"New question"}]}],{stream:false,effort:"high",onUsage:v=>usage.push(v)});
  assert(sent[0].system[0].cache_control);assert(sent[0].messages[0].content[0].cache_control);
  assert(!JSON.stringify(sent[1]).includes("cache_control"));assert(sent.every(b=>b.model===sourceModel && b.output_config.effort==="high"));
  assert.deepEqual(usage,[{inputTokens:100,cachedTokens:60,reportedModel:sourceModel}]);
});
test("OpenRouter terminal usage after finish_reason is captured once",async t=>{
  const usage=[];
  mockFetch(t,(_url,init)=>{
    assert(JSON.parse(init.body).stream_options.include_usage);
    return chunks('data: {"model":"anthropic/claude-opus-5.5","choices":[{"delta":{"content":"Answer"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":400,"prompt_tokens_details":{"cached_tokens":300}}}\n\ndata: [DONE]\n\n',40);
  });
  const res=await runProvider({provider:"openrouter",sourceModel:"anthropic/claude-opus-5.5"},"local-fixture-token",[{role:"system",content:"Research"},{role:"user",content:"Test"}],{onUsage:u=>usage.push(u)});
  assert((await res.text()).includes("Answer"));assert.equal(usage.length,1);assert.equal(usage[0].cachedTokens,300);assert.equal(usage[0].inputTokens,400);
});
