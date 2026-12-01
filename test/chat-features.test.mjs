import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/worker.mjs";
import { manageConnections, resolveConnection, connectionConfig } from "../src/connections.mjs";
import { runProvider } from "../src/providers.mjs";
import { filesIn } from "../src/file-format.mjs";
import { slides,presentation,documentFile } from "../src/office.mjs";

const request=(path,method,body)=>new Request("https://llm.veaix.com"+path,{method,headers:{origin:"https://llm.veaix.com","content-type":"application/json"},body:body?JSON.stringify(body):undefined});
test("paid custom chat, image, gateway discovery and management stop before upstream access for guests",async t=>{
  t.mock.method(globalThis,"fetch",()=>assert.fail("unexpected upstream request"));
  const env={RATE:{limit:()=>({success:true})}};
  for(const [path,method,body,expected] of [
    ["/api/connections","GET",null,401],["/api/connections","PUT",{},401],["/api/connections","DELETE",{},401],
    ["/api/connections/discover","POST",{},401],["/api/image","POST",{prompt:"test"},403],
    ["/api/chat","POST",{model:"custom:example:model",messages:[{role:"user",content:"test"}]},403],
    ["/api/chat","POST",{research:true,messages:[{role:"user",content:"test"}]},403],
    ["/api/chat","POST",{search:true,searchEngine:"exa",messages:[{role:"user",content:"test"}]},403],
  ]) assert.equal((await worker.fetch(request(path,method,body),env)).status,expected);
});
test("OpenRouter Claude sends its discovered limit and chosen effort, normal stop raises no warning",async t=>{
  t.mock.method(globalThis,"fetch",(_url,init)=>{
    const body=JSON.parse(init.body);assert.equal(body.max_tokens,128000);assert.deepEqual(body.reasoning,{effort:"high"});
    return Response.json({choices:[{message:{content:"done"},finish_reason:"stop"}]});
  });
  const r=await runProvider({provider:"openrouter",sourceModel:"anthropic/claude-opus-5.5",maxOutputTokens:128000,supportsReasoning:true},"test-key",[{role:"user",content:"Hi"}],{stream:false,effort:"high"});
  assert.deepEqual(r,{response:"done"});
});
test("custom gateways keep keys bound to destination, page catalogs and use each wire protocol",async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  const env={BYOK_ENCRYPTION_KEY:"ab".repeat(32),DB:{prepare(sql){const stmt=db.prepare(sql);return {run:async()=>stmt.run(),bind:(...args)=>({run:()=>stmt.run(...args),first:()=>stmt.get(...args),all:()=>({results:stmt.all(...args)})})};}}};
  let calls=0;const key="unit-test-only-43210";
  t.mock.method(globalThis,"fetch",(url,init)=>{
    calls++;assert.equal(init.redirect,"manual");assert.equal(new URL(url).hostname,"gateway.example.com");
    if(String(url).includes("/models"))return Response.json(new URL(url).searchParams.has("after_id")?{data:[{id:"other"}]}:{data:[{id:"claude-opus-5.5",max_output_tokens:128000}],has_more:true,last_id:"first"});
    const body=JSON.parse(init.body);
    if(url.endsWith("/messages")){assert.equal(init.headers["x-api-key"],key);assert.equal(body.output_config.effort,"high");assert.equal(body.max_tokens,128000);return Response.json({content:[{type:"text",text:"ok"}]});}
    assert(url.endsWith("/chat/completions"));assert.equal(init.headers.Authorization,"Bearer "+key);assert.equal(body.reasoning_effort,"high");return Response.json({choices:[{message:{content:"ok"}}]});
  });
  const input={name:"Test",endpoint:"https://gateway.example.com",protocol:"anthropic",key,models:"claude-opus-5.5"};
  input.metadata=(await manageConnections(env,"account","discover",input)).models;assert.equal(input.metadata.length,2);
  for (const protocol of ["anthropic","openai"]) {
    const {id}=await manageConnections(env,"account","save",{...input,protocol});
    const list=await manageConnections(env,"account","list",{});assert(!JSON.stringify(list).includes(key));
    const saved=await resolveConnection(env,"account","custom:"+id+":claude-opus-5.5");
    assert.deepEqual(await runProvider(saved.model,saved.key,[{role:"user",content:"Hi"}],{stream:false,effort:"high"}),{response:"ok"});
    await assert.rejects(manageConnections(env,"account","discover",{...input,id,key:"",endpoint:"https://different.example.com"}));
    await assert.rejects(resolveConnection(env,"other","custom:"+id+":claude-opus-5.5"));
    await manageConnections(env,"account","delete",{id});
    await assert.rejects(resolveConnection(env,"account","custom:"+id+":claude-opus-5.5"));
  }
  assert.equal(calls,4);
  for(const endpoint of ["http://api.example.com","https://127.0.0.1","https://[::1]","https://localhost","https://a:b@api.example.com","https://api.example.com/?key=x"])
    assert.throws(()=>connectionConfig({...input,endpoint}));
});
test("closed file blocks round trip into real Office archives with editable Unicode text",async()=>{
  const ctx={Blob,Uint8Array,ArrayBuffer,TextEncoder,TextDecoder,Promise,setTimeout,clearTimeout,setImmediate,console};
  ctx.window=ctx;ctx.self=ctx;vm.createContext(ctx);
  vm.runInContext(await readFile(new URL("../public/office/pptxgen.bundle.js",import.meta.url),"utf8"),ctx);
  const content="# 测试 & 标题\n## 收入\n- Revenue <100\n- 下一步";
  assert.equal(slides(content).length,1);
  const fence=String.fromCharCode(96).repeat(3);
  assert.equal(filesIn(fence+"veaix-pptx\n"+content).length,0);
  assert.equal(filesIn(fence+"veaix-pptx\n"+content+"\n"+fence)[0].title,"测试 & 标题");
  assert.equal(filesIn(fence+"html\n<!doctype html><title>预览</title>\n"+fence)[0].format,"html");
  for(const [blob,path] of [[await documentFile(content,ctx.JSZip),"word/document.xml"],[await presentation(content,ctx.PptxGenJS),"ppt/slides/slide1.xml"]]){
    const zip=await ctx.JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
    assert(zip.file("[Content_Types].xml"));assert(zip.file("_rels/.rels"));assert.match(await zip.file(path).async("string"),/下一步/);
  }
});

test("PowerPoint embeds the chart workbook, correct zero-based column axis, slide links and presenter notes",async()=>{
  const ctx={Blob,Uint8Array,ArrayBuffer,TextEncoder,TextDecoder,Promise,setTimeout,clearTimeout,setImmediate,console};
  ctx.window=ctx;ctx.self=ctx;vm.createContext(ctx);
  vm.runInContext(await readFile(new URL("../public/office/pptxgen.bundle.js",import.meta.url),"utf8"),ctx);
  const source='# Sample\n## Sample\nShort subtitle\n## Trend\n```veaix-chart\n{"type":"bar","title":"Trend","unit":"%","labels":["A","B"],"series":[{"name":"Share","values":[82,93]}]}\n```\nChange is $\\frac{93}{82}\\approx 1.13$.\n> Notes: [Record](https://reports.example.org/data)';
  const secondChart='\n```veaix-chart\n{"type":"bar","title":"Orders","unit":"orders","labels":["A","B"],"series":[{"name":"Orders","values":[1000,1500]}]}\n```';
  const multi=source+secondChart+'\nAdditional details from a [publication](https://reports.example.org/other).';
  const pair=await presentation(multi,ctx.PptxGenJS,ctx.JSZip),paired=await ctx.JSZip.loadAsync(new Uint8Array(await pair.arrayBuffer()));
  const pairParts=paired.file(/^ppt\/charts\/chart\d+\.xml$/);assert.equal(pairParts.length,2);
  assert((await Promise.all(pairParts.map(part=>part.async("string")))).some(chart=>chart.includes("<c:v>1500</c:v>")));
  assert((await Promise.all(pairParts.map(part=>part.async("string")))).every(chart=>!chart.includes('<c:showVal val="1"')));
  assert.equal((await paired.file("ppt/slides/slide2.xml").async("string")).match(/<c:chart\b/g).length,2);
  assert((await paired.file("ppt/notesSlides/notesSlide2.xml").async("string")).includes("https://reports.example.org/other"));
  const overflow=slides(multi+secondChart.repeat(4));assert.deepEqual(overflow.map(p=>p.items.filter(b=>b.kind==="chart").length),[0,4,2]);
  const blob=await presentation(source,ctx.PptxGenJS,ctx.JSZip),zip=await ctx.JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  assert(!Object.values(zip.files).some(entry=>entry.dir));const parts=zip.file(/^ppt\/charts\/chart\d+\.xml$/);assert.equal(parts.length,1);assert(Object.keys(zip.files).some(n=>n.startsWith("ppt/embeddings/") && n.endsWith(".xlsx")));
  const chart=await parts[0].async("string");assert.match(chart,/<c:min val="0"/);assert.match(chart,/<c:v>93<\/c:v>/);
  assert.match(chart,/<c:showVal val="1"/);
  for (const n of [1,2]) {
    const xml=await zip.file("ppt/slides/slide"+n+".xml").async("string");
    assert.match(xml,/<p:ph\b[^>]*type="title"/);
  }
  const slide=await zip.file("ppt/slides/slide2.xml").async("string");assert(!slide.includes("\\frac"));assert(slide.includes("93 / 82"));
  assert((await zip.file("ppt/slides/_rels/slide2.xml.rels").async("string")).includes("https://reports.example.org/data"));
  assert((await zip.file("ppt/notesSlides/notesSlide2.xml").async("string")).includes("https://reports.example.org/data"));
});
