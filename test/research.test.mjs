import {test} from "node:test";
import assert from "node:assert/strict";
import {researchEvidence,researchLimit,advanceResearch,newInvestigation,researchFindings,sourceCards} from "../src/research.mjs";
import {historyRecord} from "../src/history.mjs";
import {researchState} from "../src/research-state.mjs";
import {linkResearchCitations} from "../src/research-citations.mjs";
import {filesIn,requestedFormat} from "../src/file-format.mjs";
import {slides} from "../src/office.mjs";
import {workbookSheets} from "../src/workbook.mjs";

const origin="https://llm.veaix.com", options=()=>({origin,signal:new AbortController().signal});
const user=content=>({role:"user",content});
const seed="https://journal.example.org/papers/one";
test("Markdown research downloads resolve source cues without relinking code, arrays or authored links",()=>{
  const sources=[{url:seed},{url:seed+"?second=true"},{url:"javascript:void(0)"}];
  const protectedLines=[
    "data[1] = [2]; 数组[1]，资料[9]、资料[3]。",
    "See [1](https://other.example.org); ![2](https://img.example.org/p.png).",
    "Use "+String.fromCharCode(96)+"正文[1]"+String.fromCharCode(96)+" inline.",
    "~~~js\n// 来源[1]\n~~~",
    "[link][1]\n\n[1]: https://reference.example.org"
  ];
  for(const sample of protectedLines)assert.equal(linkResearchCitations(sample,sources),sample);
  const sample="> Notes: 规范正文[1]；说明文档（[1]/[2]）；出版社站点[2]。";
  const expected="> Notes: 规范正文[1]("+seed+")；说明文档（[1]("+seed+")/[2]("+sources[1].url+")）；出版社站点[2]("+sources[1].url+")。";
  assert.equal(linkResearchCitations(sample,sources),expected);
  assert.equal(linkResearchCitations(expected,sources),expected);
});
test("complete research milestones survive planning, progress events and saved history",async()=>{
  const full="核对原文与资料：".repeat(15)+"Understanding Contrast (Minimum) 的适用范围。";
  const cursor=newInvestigation(),events=[];
  const progress=a=>events.push(researchState(a));
  await advanceResearch({},[user("Study contrast thresholds")],{...options(),progress},cursor,{
    decide:async()=>({plan:[full],query:"W3C contrast thresholds"})
  });
  await advanceResearch({},[user("Study contrast thresholds")],{...options(),progress},cursor,{
    lookup:async()=>({sources:[]})
  });
  assert.deepEqual(cursor.plan,[full]);
  assert.deepEqual(events.at(-1).plan,[full]);
  const saved=historyRecord({messages:[{role:"assistant",content:"ok",research:true,researchState:events.at(-1)}]});
  assert.deepEqual(saved.messages[0].researchState.plan,[full]);
  const oversized=researchState({stage:"research-plan",plan:["x".repeat(2046)+"😀end"]}).plan[0];
  assert.equal(oversized,"x".repeat(2046)+"…");
});
test("research follows relative citations, keeps their parent, stops on sufficient evidence and excludes uploaded text from search",async()=>{
  const actions=[],calls=[],stages=[],questions=[];
  const result=await researchEvidence({},[user("Prior public subject\n<uploaded_document>attachment secret"),{role:"assistant",content:"private assistant summary"},user("Review the study and its data")],{...options(),progress:e=>stages.push(e.stage)},{
    decide:async(_,p,input)=>{questions.push(input);const o=JSON.parse(input);
      if(!o.candidates)return {plan:["Locate the study","Verify its data"],query:"public study"};
      const candidate=o.candidates.find(s=>s.url===(calls.length ? "https://journal.example.org/data/sample" : seed));
      return candidate?{action:"read",id:candidate.id}:{action:"finish"};
    },
    lookup:async(_,q,cn,check,engine,o)=>{actions.push(o.lookup);return {sources:[{url:seed,title:"Study",description:"Abstract of the study",engine:"exa"}]};},
    read:async(_,url)=>{calls.push(url);return {status:200,finalUrl:url,title:calls.length===1?"Study":"Dataset",content:calls.length===1?"Primary evidence for the question. [Accompanying data](../data/sample)":"Dataset findings from the published appendices."};}
  });
  assert.equal(result.searches,1);assert.equal(result.pages,2);assert.equal(result.sources[1].via,seed);
  assert.deepEqual(calls,[seed,"https://journal.example.org/data/sample"]);assert.deepEqual(actions,["public study"]);assert.equal(stages.at(-1),"research-synthesis");
  assert(!questions.join("").includes("attachment secret"));assert(!questions.join("").includes("private assistant summary"));
});
test("research without an approval channel stops collection after the first 100 unique sources",async()=>{
  let requested=0;
  const r=await researchEvidence({},[user("Compare independent records")],options(),{
    decide:async()=>({plan:["Check records"],action:"search",query:"query "+(++requested)}),
    lookup:async(_,q,cn,check,engine,o)=>({sources:[{title:o.lookup,url:"https://records.example.org/"+requested,description:"evidence"}]}),
    read:async(_,url)=>({status:200,finalUrl:url,content:"Confirmed public record"})
  });
  assert.equal(r.searches,researchLimit);assert.equal(r.sources.length,100);assert.equal(r.pages,0);
});
test("a stopped research turn does not open the next page; unread / failed pages never count as read",async()=>{
  const c=new AbortController(),steps=[];
  await assert.rejects(researchEvidence({},[user("Read")],{origin,signal:c.signal},{
    decide:async(_,p,input)=>JSON.parse(input).candidates ? {action:"read",id:0} : {query:"public"},
    lookup:async()=>({sources:[{title:"Study",url:seed}]}),
    read:async()=>{steps.push("read");c.abort();throw c.signal.reason;}
  }),{name:"AbortError"});assert.deepEqual(steps,["read"]);
  const r=await researchEvidence({},[user("Read")],options(),{
    decide:async()=>({query:"study",action:"finish"}),lookup:async()=>({sources:[{title:"Study",url:seed}]}),
    read:async()=>({status:404,content:"unavailable"})
  });assert.equal(r.pages,0);assert(!r.sources[0].read);
});
test("strict research continues past a publisher HTTP error and reads the next source",async()=>{
  const second="https://archive.example.org/observations";
  const c=newInvestigation(),seen=[];
  const services={strict:true,
    lookup:async()=>({sources:[{url:seed,title:"Index",description:"Index excerpt"},{url:second,title:"Observations",description:"Record excerpt"}]}),
    read:async(_,url)=>{seen.push(url);if(url===seed)throw Object.assign(Error("Publisher detail"),{status:403});
      return {status:200,title:"Observations",finalUrl:url,content:"Verified observations from the published record."};},
    decide:async(_,instruction,data)=>{
      const input=JSON.parse(data);
      if(input.passages)return {ids:[input.passages[0].id]};
      if(!input.candidates)return {plan:["核对记录"],query:"Observations"};
      return input.candidates.length?{action:"read",id:input.candidates[0].id}:{action:"finish"};
    }};
  for(let i=0;i<12 && c.phase!=="synthesis";i++)await advanceResearch({},[user("Compare records")],options(),c,services);
  assert.equal(c.phase,"synthesis");assert.deepEqual(seen,[seed,second]);assert.equal(c.pages,1);
  const [unavailable,verified]=researchFindings(c).sources;
  assert.equal(unavailable.unavailable,true);assert.equal(unavailable.read,false);assert.equal(verified.read,true);
  assert(!JSON.stringify(c).includes("Publisher detail"));

  Object.assign(c,{phase:"act",inFlight:true,action:{action:"read",id:1}});
  await assert.rejects(advanceResearch({},[user("Compare records")],options(),c,{...services,
    decide:async()=>{throw Object.assign(Error("model unavailable"),{status:403});}}),/model unavailable/);
});
test("coverage can read an existing primary source and synthesis distinguishes snippets from inspected passages",async()=>{
  const cursor=newInvestigation();
  const primary={id:0,title:"Section B",url:seed+"/section-b"};
  const wrong={title:"A title from the wrong section",url:seed+"/section-a",description:"Search excerpt",unavailable:true};
  const read={title:"Overview",url:seed,description:"Actual passages",read:true};
  Object.assign(cursor,{phase:"decide",pages:1,evidence:[wrong,read],candidates:[primary]});
  await advanceResearch({},[user("Verify the publication")],options(),cursor,{strict:true,decide:async(_,instruction,payload)=>{
    const snapshot=JSON.parse(payload);
    assert.equal(snapshot.evidence.find(s=>s.url===wrong.url).unavailable,true);
    return instruction.startsWith("Audit coverage")?{readId:primary.id,gap:"Check the primary section"}:{action:"finish"};
  }});
  assert.deepEqual(cursor.action,{action:"read",id:0,reason:"Check the primary section"});
  const [unverified,verified]=researchFindings(cursor).sources;
  assert.equal(unverified.title,wrong.url);
  assert.equal(unverified.evidenceType,"search_excerpt");
  assert.equal(unverified.read,false);
  assert.equal(verified.evidenceType,"page_passages");
  assert.equal(verified.title,read.title);
  assert.equal(sourceCards(cursor.evidence)[0].title,wrong.url);
});
test("persisted research retains source relationships, ordinary histories keep their prior cap",()=>{
  const sources=Array.from({length:105},(_,n)=>({url:seed+"?n="+n,title:"S",read:true,via:seed}));
  const record=historyRecord({messages:[{role:"assistant",content:"ok",sources,research:true,researchState:{stage:"research-synthesis",searches:101,pages:2,history:[]}},{role:"assistant",content:"ordinary",sources}]});
  assert.equal(record.messages[0].sources.length,100);assert.equal(record.messages[0].sources[1].via,seed);assert.equal(record.messages[1].sources.length,20);assert.equal(record.messages[0].researchState.searches,101);
});
test("export formats preserve slide counts, worksheet names, numbers and ordinary Markdown responses",()=>{
  const slidesInput="# Deck\nPreface\n\n## One\nShort\n\n## Two\nFinal";
  const deck=slides(slidesInput);assert.equal(deck.length,2);assert.deepEqual(deck[0].notes,["Preface"]);
  const workbook="# Plan\n\n## Budget\n\n|Item|Value|\n|---|---|\n|Books|1250|\n\n## Budget\n\n|Rate|Share|\n|---|---|\n|A|25%|";
  const sheets=workbookSheets(workbook);assert.deepEqual(sheets.map(s=>s.name),["Budget","Budget (2)"]);assert.equal(sheets[0].rows[1].cells[1][0].text,"1250");
  const refs=workbookSheets("# 报告\n\n## 证据\n\n[综述](https://docs.example.org/overview)和[原文](https://docs.example.org/study)。");
  assert.equal(refs[1].name,"引用来源");assert.deepEqual(refs[1].rows.slice(1).map(r=>r.cells[1][0].link),["https://docs.example.org/overview","https://docs.example.org/study"]);
  assert.equal(sheets[0].tables[0].headers[1],"Value");
  assert.equal(requestedFormat("生成一个Excel表格"),"xlsx");assert.equal(requestedFormat("制作 Markdown 报告"),"md");
  assert.equal(filesIn("# Ordinary answer").length,0);assert.equal(filesIn("# Report",false,"md")[0].format,"md");
});

test("three unsuccessful reads try an available source on a different publisher before synthesis",async()=>{
  const records=Array.from({length:3},(_,n)=>({url:"https://primary.example.org/p"+n,title:"Primary "+n}));
  const alternative="https://archive.example.org/published-copy";records.push({url:alternative,title:"Published archive"});
  const visits=[];
  const result=await researchEvidence({},[user("Verify the public document")],options(),{
    decide:async(_,p,input)=>{const s=JSON.parse(input);if(!s.candidates)return {query:"public research"};
      if(s.evidence.some(x=>x.read))return {action:"finish"};const primary=s.candidates.find(n=>n.url.includes("primary.example.org"));
      return primary?{action:"read",id:primary.id}:{action:"finish"};},
    lookup:async()=>({sources:records}),
    read:async(_,url)=>{visits.push(url);return url===alternative?{status:200,content:"Archived public findings of the original study.",finalUrl:url}:{status:404};}
  });
  assert.equal(visits.length,4);assert.equal(visits.at(-1),alternative);assert.equal(result.pages,1);
});

test("99 sources leaves one slot for a batch, reading a known URL is free and linked new sources are gated",async()=>{
  const c=newInvestigation(),opts={...options(),approvals:true};c.items=99;c.phase="act";c.action={action:"search",query:"last source"};
  const target="https://records.example.org/document",extra="https://records.example.org/linked";
  await advanceResearch({},[user("Investigate")],opts,c,{lookup:async(_e,_q,_cn,_m,_eng,o)=>{
    assert.equal(o.limit,1);return {sources:[{url:target,title:"Last"}, {url:"https://records.example.org/excess",title:"Unexpected upstream extra"}]};}});
  assert.equal(c.items,100);assert.equal(c.evidence.length,1);
  c.phase="act";c.action={action:"read",id:0};
  await advanceResearch({},[user("Investigate")],opts,c,{read:async()=>({status:200,content:"Consult the [linked publication]("+extra+") for the source data."})});
  assert.equal(c.items,100);assert.equal(c.pages,1);c.phase="act";c.action={action:"read",id:c.candidates.find(x=>x.url===extra).id};
  await advanceResearch({},[user("Investigate")],opts,c,{read:assert.fail});assert.equal(c.phase,"approval");
});
test("PPT format recognises natural Chinese requests and includes every slide when a model nests equal fences",()=>{
  assert.equal(requestedFormat("请对数据做深入研究，给出中文研究报告（PPT）"),"pptx");
  assert.equal(requestedFormat("怎样制作PPT？"),"");
  const code='```veaix-pptx\n# 研究报告\n## 研究报告\n简介\n## 增长\n```veaix-chart\n{"type":"bar","labels":["甲","乙"],"series":[{"name":"示例","values":[0,-2]}]}\n```\n> Notes: 这是示例。\n## 结论\n结论文字\n```';
  const files=filesIn(code,false,"pptx");assert.equal(files.length,1);assert.equal(files[0].end,code.length);
  const deck=slides(files[0].content);assert.equal(deck.length,3);assert.equal(deck[1].items[0].chart.series[0].values[1],-2);assert.deepEqual(deck[1].notes,["这是示例。"]);
});

test("page cache shares raw pages only within scope and freshness, explicit refresh rereads",async t=>{
  const memo=new Map(),original=globalThis.caches;
  globalThis.caches={default:{match:async req=>memo.get(req.url)?.clone(),put:async(req,res)=>memo.set(req.url,res.clone())}};
  t.after(()=>{if(original)globalThis.caches=original;else delete globalThis.caches;});
  let read=0;const results=[];
  for(const [q,scope] of [["Research A","A"],["Research B","A"],["Research A","B"],["最新资料","A"],["重新搜索资料","A"]]){
    const c=newInvestigation();c.candidates=[{id:0,title:"Document",url:seed,depth:0}];c.action={action:"read",id:0};c.phase="act";
    await advanceResearch({},[user(q)],{...options(),scope},c,{read:async()=>{read++;return {status:200,content:"An independently verified paragraph from a public source."};}});
    results.push(c.cache.pageHits);
  }
  assert.equal(read,4);assert.deepEqual(results,[0,1,0,0,0]);
});
