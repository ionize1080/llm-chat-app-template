import test from "node:test";
import assert from "node:assert/strict";
import { webSearch, normalizeSources, searchIntent } from "../src/search.mjs";

const question = "解读一下 Claude 证明黎曼猜想这件事";
const paper = { title: "A formal proof", url: "https://research.example.org/proof", description: "A Riemann hypothesis announcement with Claude." };
const checks = { title: "Independent Lean verification", url: "https://university.example.org/checks", description: "Formal verification of the Riemann hypothesis proof." };
const archive = { title: "Transcripts Archives", url: "https://media.example.org/archives", description: "Interview index" };
const mirrors = ["first", "second", "third"].map(host => ({
  title: "BibTeX bibliography borwein-jonathan-m.bib",
  url: "https://" + host + ".example.org/borwein-jonathan-m.bib"
}));

function environment(search, review, allowance = () => true, plan = {search:true, query:"Claude 黎曼猜想 证明", alternate:"Claude Riemann hypothesis proof independent verification"}) {
  return {
    DB: { prepare: () => ({ bind: () => ({ first: async () => allowance() ? { used: 1 } : null }) }) },
    AI: {
      websearch: search,
      run: async (_, { messages }) => {
        assert(!messages[1].content.includes("SECRET_ATTACHMENT"));
        const input = JSON.parse(messages[1].content);
        return {response:JSON.stringify(input.candidates ? review(input) : plan)};
      }
    }
  };
}

test("the model can answer directly without reserving or calling a search provider",async()=>{
  const env=environment(assert.fail,assert.fail,assert.fail,{search:false});
  assert.deepEqual(await webSearch(env,"润色这段话",false),{searched:false,sources:[]});
});
test("investment research gathers evidence before writing even when requested as a web page",async()=>{
  const brief="做一个美股研究html，主要是QQQ和VOO，多用矢量图绘制";
  assert.equal(searchIntent(brief).fresh,true);
  assert.equal(searchIntent("使用模拟数据制作基金研究样稿").fresh,false);
  const env=environment(async()=>Response.json({items:[paper]}),()=>({ids:[0]}),()=>true,{search:false});
  assert.equal((await webSearch(env,brief,false)).searched,true);
  assert.equal((await webSearch(env,"不要联网。"+brief,false)).searched,false);
});

test("explicit retrieval inside a document-writing request takes precedence and an opt-out makes no call",async()=>{
  let calls=0;
  const env=environment(async()=>{calls++;return Response.json({items:[paper]});},()=>({ids:[0]}),()=>true,{search:false});
  const brief=await webSearch(env,"请查 Cloudflare 官方文档确认令牌有效期，做一份 Word 便签。",false);
  assert(brief.searched);assert.equal(brief.sources.length,1);
  assert.equal((await webSearch(env,"不要联网，请查一下给定段落里的拼写。",false)).searched,false);
  assert.equal(calls,1);
});
test("additional evidence is requested only for a specific gap and retains source numbering", async () => {
  const calls = [];
  const env = environment(async ({ provider, query,limit }) => {
    assert.equal(limit,5);calls.push([provider,query]);
    return Response.json({ items: provider === "exa" ? [archive, paper, ...mirrors] : [checks, { ...paper, url: paper.url + "?utm_source=search" }] });
  }, ({candidates,previousQueries}) => {
    assert(!candidates.some(c => c.title.includes("BibTeX")));
    const first=previousQueries.length===1;
    return {ids:[candidates.find(c=>c.url===(first?paper:checks).url).id], nextQuery:first?"Claude Riemann independent verification":null};
  });
  const found = await webSearch(env, question + "<uploaded_document>SECRET_ATTACHMENT</uploaded_document>", false);
  assert.deepEqual(calls.map(c => c[0]), ["exa","linkup"]);
  assert.match(calls[1][1], /independent/);
  assert(!JSON.stringify(calls).includes("SECRET_ATTACHMENT"));
  assert.deepEqual(found.sources.map(c => c.url), [paper.url, checks.url]);
});

test("first-turn recent news overrides a negative planner and checks an independent publisher", async () => {
  const calls = [];
  const env = environment(async ({provider,query}) => {
    calls.push(query);
    return Response.json({items:[provider === "exa" ? paper : checks]});
  }, ({date,candidates}) => { assert.match(date,/^\d{4}-\d{2}-\d{2}$/); return {ids:candidates.map(c=>c.id)}; },()=>true,{search:false});
  const result = await webSearch(env,"新加坡最近新闻",false);
  assert(result.searched); assert.equal(result.sources.length,2); assert.equal(calls.length,2);
  assert(calls.every(q=>q.includes("新加坡") && q.includes(new Date().toISOString().slice(0,10))));
  for (const question of ["翻译‘新加坡最近新闻’","不要联网，新加坡最近新闻","What does the phrase latest news mean? Translate it.","今天帮我润色这篇新闻"]) {
    assert.equal((await webSearch(env,question,false)).searched,false);
  }
  assert.equal(calls.length,2);
});

test("up to four five-result batches, stopping on sufficient or duplicate queries",async()=>{
  let calls=0, stopAt=4;
  const env=environment(async({limit})=>{
    assert.equal(limit,5);
    const round=++calls;
    return Response.json({items:Array.from({length:8},(_,i)=>({url:"https://example.org/"+round+"/"+i,title:"item "+round+" "+i}))});
  },({candidates,previousQueries})=>({ids:candidates.map(c=>c.id),nextQuery:previousQueries.length<stopAt?"topic "+previousQueries.length:null}));
  assert.equal((await webSearch(env,question,false)).sources.length,20);assert.equal(calls,4);
  calls=0;stopAt=1;assert.equal((await webSearch(env,question,false)).sources.length,5);assert.equal(calls,1);
  const repeated=environment(async()=>Response.json({items:[paper]}),({previousQueries})=>({ids:[0],nextQuery:previousQueries[0]}));
  assert.equal((await webSearch(repeated,question,false)).sources.length,1);
});
test("irrelevant candidates yield no citations, explicit bibliography keeps one mirror",async()=>{
  const env=environment(async()=>Response.json({items:[archive,...mirrors]}),()=>({ids:[]}));
  assert.deepEqual((await webSearch(env,question,false)).sources,[]);
  assert.equal(normalizeSources(mirrors,false,"find BibTeX bibliography").length,1);
});
test("provider failures and quota boundaries preserve useful earlier results",async()=>{
  let count=0,reserved=0;
  const env=environment(async({provider})=>{count++;return provider==="exa"?new Response(null,{status:503}):Response.json({items:[checks]});},()=>({ids:[0]}));
  assert.equal((await webSearch(env,question,false)).sources[0].engine,"linkup");assert.equal(count,2);
  const limited=environment(async()=>Response.json({items:[paper]}),()=>({ids:[0],nextQuery:"followup"}),()=>++reserved===1);
  assert.equal((await webSearch(limited,question,false)).sources[0].engine,"exa");
  await assert.rejects(webSearch(limited,question,false),{status:429});
  await assert.rejects(webSearch(env,question,false,undefined,"exa"),{status:503});
});
test("warm evidence skips paid quota, with separate engine, account and freshness boundaries",async t=>{
  const entries=new Map();const saved=globalThis.caches;
  globalThis.caches={default:{
    match:async key=>entries.get(key.url)?.clone(),
    put:async(key,response)=>entries.set(key.url,response),
  }};
  t.after(()=>{if(saved)globalThis.caches=saved;else delete globalThis.caches;});
  let calls=0;
  const env=environment(async()=>{calls++;return Response.json({items:[paper]});},()=>({ids:[0]}));
  const options={origin:"https://llm.veaix.com",scope:"account-A"};
  for(const scope of ["account-A","account-A","account-B"])await webSearch(env,question,false,null,"exa",{...options,scope});
  assert.equal(calls,2);
  await webSearch(env,question,false,null,"linkup",options);assert.equal(calls,3);
  await webSearch(env,"重新搜索 "+question,false,null,"exa",options);assert.equal(calls,4);
  assert([...entries.keys()].every(key=>/\/[0-9a-f]{64}$/.test(key)));
});

test("different selected models review their own search results while reusing the same raw search batch",async t=>{
  const entries=new Map(),previous=globalThis.caches;
  globalThis.caches={default:{match:async req=>entries.get(req.url)?.clone(),put:async(req,res)=>entries.set(req.url,res.clone())}};
  t.after(()=>{if(previous)globalThis.caches=previous;else delete globalThis.caches;});
  let network=0;const decisions=[];
  const env=environment(async()=>{network++;return Response.json({items:[paper]});},assert.fail);
  for(const key of ["opus/high","opus/high","other/high","opus/low"]){
    await webSearch(env,"read the paper",false,null,"exa",{scope:"owner",origin:"https://site.example.org",lookup:"public research",decisionKey:key,decide:()=>{decisions.push(key);return {ids:[0]};}});
  }
  assert.equal(network,1);assert.deepEqual(decisions,["opus/high","other/high","opus/low"]);
});
