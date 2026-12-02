import test from "node:test";
import assert from "node:assert/strict";
import {domainEvidence,forecastDateHint} from "../src/domain-evidence.mjs";
import {liveTopic,contextualQuery} from "../src/live-topics.mjs";
import {searchIntent,webSearch} from "../src/search.mjs";
const now=Date.parse("2026-12-01T17:00:00Z");
const quote=(symbol="GC=F",at=now)=>({chart:{result:[{meta:{symbol,currency:"USD",regularMarketTime:at/1000,exchangeTimezoneName:"America/New_York",regularMarketPrice:108},
  timestamp:[at/1000-86400*2,at/1000-86400,at/1000],indicators:{quote:[{close:[100,null,108]}]}}]}});
const environment={DB:{prepare:()=>({bind:()=>({first:async()=>({used:1})})})},AI:{run:assert.fail,websearch:assert.fail}};
const sg=at=>({data:{records:[{updatedTimestamp:at,forecasts:[
  {timestamp:"2026-12-02T00:00:00+08:00",forecast:{summary:"Wrong day"},temperature:{low:21,high:29}},
  {timestamp:"2026-12-03T00:00:00+08:00",forecast:{summary:"Thundery showers"},temperature:{low:24,high:33}},
]}]}});
test("first market and forecast questions require retrieval and a bare retry retains its subject",()=>{
  for(const q of ["近期金价走势分析","新加坡明天的天气怎么样","qqq最新净值和涨幅","price of gold","weather tomorrow in Tokyo"])assert.equal(searchIntent(q).fresh,true,q);
  for(const q of ["翻译‘明天天气’","解释黄金期货的定义","修改下面的文字<uploaded_document>新加坡明天天气"])assert.equal(searchIntent(q).fresh,false,q);
  const history=[{role:"user",text:"新加坡明天的天气怎么样"},{role:"assistant",text:"无法查看"}];
  assert.equal(contextualQuery("联网搜一下",history),history[0].text);
  assert.equal(contextualQuery("搜索一下近期的，补充进去",history),history[0].text);
  assert.equal(searchIntent("不要联网，近期金价走势").optOut,true);
});
test("Singapore forecast matches the city's calendar day across UTC midnight",async()=>{
  const q="新加坡明天的天气怎么样",calls=[];
  const [source]=await domainEvidence(liveTopic(q),q,{now,fetcher:async url=>{calls.push(url);return Response.json(sg("2026-12-02T00:30:00+08:00"));}});
  assert.equal(source.engine,"nea");assert.equal(calls.length,1);
  const data=JSON.parse(source.description);
  assert.deepEqual(data.forecasts,[{date:"2026-12-03",forecast:"Thundery showers",lowC:24,highC:33}]);
});
test("unknown city asks once and the user's reply resolves tomorrow's forecast",async()=>{
  const q="明天天气怎么样";const result=await webSearch(environment,q,false);
  assert.match(result.clarification,/城市/);assert.equal(result.searched,false);
  const history=[{role:"user",content:q},{role:"assistant",content:result.clarification}];
  assert.equal(searchIntent("新加坡",history).fresh,true);
  assert.equal(liveTopic(contextualQuery("新加坡",history.map(m=>({role:m.role,text:m.content})))).city,"Singapore");
});
test("Yahoo trends retain trading dates, null gaps, units, price basis and time",async()=>{
  const q="近期金价走势分析", [source]=await domainEvidence(liveTopic(q),q,{now,fetcher:async(url,opts)=>{assert.equal(new URL(url).hostname,"query1.finance.yahoo.com");assert.equal(opts.redirect,"manual");return Response.json(quote());}});
  const data=JSON.parse(source.description);
  assert.equal(source.engine,"yahoo");assert.equal(data.symbol,"GC=F");assert.equal(data.unit,"USD per troy ounce");
  assert.deepEqual(data.dailyBarsDateAndClose.map(x=>x[1]),[100,108]);assert.equal(data.changeFromFirstToLastClosePercent,8);
});
test("a second follow-up retains the clarified city and uses local dates for the web fallback",()=>{
  const prior=[{role:"user",text:"明天天气怎么样"},{role:"assistant",text:"你想查哪个城市或地区？"},{role:"user",text:"新加坡"},{role:"assistant",text:"24 至 33°C。"}];
  const q=contextualQuery("那后天呢",prior);
  assert.equal(liveTopic(q).city,"Singapore");
  assert.equal(forecastDateHint(liveTopic(q),q,now),"2026-12-04");
  assert.equal(forecastDateHint(liveTopic("新加坡未来三天天气"),"新加坡未来三天天气",now),"2026-12-02 to 2026-12-04");
});
test("year-to-date prices use the requested trading window",async()=>{
  const q="黄金今年以来的走势";
  await domainEvidence(liveTopic(q),q,{now,fetcher:async url=>{assert.equal(new URL(url).searchParams.get("range"),"ytd");return Response.json(quote());}});
});
test("a stale or mismatched quote cannot stand in for current data or retail gold",async()=>{
  for(const data of [quote("SI=F"),quote("GC=F",now-30*86400000)]){
    const q="近期金价走势分析";
    const result=await domainEvidence(liveTopic(q),q,{now,fetcher:async url=>url.includes("yahoo")?Response.json(data):Response.json({price:null})});
    assert.deepEqual(result,[]);
  }
  const q="今天国内金店零售金价多少钱每克";assert.deepEqual(await domainEvidence(liveTopic(q),q,{fetcher:assert.fail}),[]);
});
test("unavailable category API falls back to a subject-specific search, preserving explicit opt-out",async()=>{
  const queries=[];const env={...environment,AI:{websearch:async({query})=>{queries.push(query);return Response.json({items:[{url:"https://www.weather.gov.sg/weather-forecast-4dayoutlook/",title:"Singapore tomorrow forecast",description:"Dated Singapore weather forecast"}]});}}};
  const opts={history:[{role:"user",content:"新加坡明天的天气怎么样"},{role:"assistant",content:"之前没查到"}],decide:()=>({ids:[0]}),fetcher:async()=>new Response(null,{status:503})};
  const r=await webSearch(env,"联网搜一下",false,null,"auto",opts);
  assert.equal(r.sources[0].engine,"exa");assert.match(queries[0],/新加坡.*weather\.gov\.sg/);assert.doesNotMatch(queries[0],/联网搜/);
  assert.equal((await webSearch(env,"不要联网，近期金价",false,null,"auto",{fetcher:assert.fail})).searched,false);
});
test("QQQ issuer NAV and exchange price keep separate dates and labels",async()=>{
  const q="qqq最新净值和涨幅",s=await domainEvidence(liveTopic(q),q,{now,fetcher:async url=>Response.json(url.includes("invesco")?{ticker:"QQQ",currencyCode:"USD",effectiveBusinessDate:"2026-11-30",nav:121.5}:quote("QQQ"))});
  assert.deepEqual(s.map(x=>x.engine),["invesco","yahoo"]);
  assert.equal(JSON.parse(s[0].description).issuerNAV,121.5);assert.equal(JSON.parse(s[1].description).lastTrade,108);
});
test("typed software, paper, earthquake and exchange-rate lookups retain their identifiers",()=>{
  for(const [q,kind] of [["GitHub cloudflare/workers-sdk latest release","release"],["PyPI pandas 最新版本","software"],["10.1000/example 论文作者","papers"],["今天全球地震","quake"],["美元兑新加坡元汇率","fx"],["北京明天下午空气质量","air"]])assert.equal(liveTopic(q).kind,kind,q);
});
test("a cached web fallback yields to a recovered domain API on the very next question",async t=>{
  const entries=new Map(),previous=globalThis.caches;
  globalThis.caches={default:{match:async req=>entries.get(req.url)?.clone(),put:async(req,res)=>entries.set(req.url,res.clone())}};
  t.after(()=>{if(previous)globalThis.caches=previous;else delete globalThis.caches;});
  let recovered=false,webCalls=0;
  const opts={origin:"https://example.com",scope:"account",decide:()=>({ids:[0]}),fetcher:async()=>recovered?
    Response.json({name:"wrangler",version:"4.170.0"}):new Response(null,{status:503})};
  const env={...environment,AI:{websearch:async()=>{webCalls++;return Response.json({items:[{url:"https://www.npmjs.com/package/wrangler",title:"wrangler package",description:"Wrangler 4.170.0"}]});}}};
  const search=()=>webSearch(env,"npm wrangler 最新版本",false,null,"auto",opts);
  assert.equal((await search()).sources[0].engine,"exa");
  recovered=true;
  assert.equal((await search()).sources[0].engine,"npm");
  assert.equal(webCalls,1);
});
