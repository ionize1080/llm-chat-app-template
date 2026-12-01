import {test} from "node:test";
import assert from "node:assert/strict";
import {researchEvidence,researchLimit} from "../src/research.mjs";
import {historyRecord} from "../src/history.mjs";
import {filesIn,requestedFormat} from "../src/file-format.mjs";
import {slides} from "../src/office.mjs";
import {workbookSheets} from "../src/workbook.mjs";

const origin="https://llm.veaix.com", options=()=>({origin,signal:new AbortController().signal});
const user=content=>({role:"user",content});
const seed="https://journal.example.org/papers/one";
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
test("research enforces the 100-query and 100-source ceilings while the planner still requests work",async()=>{
  let requested=0;
  const r=await researchEvidence({},[user("Compare independent records")],options(),{
    decide:async()=>({plan:["Check records"],action:"search",query:"query "+(++requested)}),
    lookup:async(_,q,cn,check,engine,o)=>({sources:[{title:o.lookup,url:"https://records.example.org/"+requested,description:"evidence"}]}),
    read:async(_,url)=>({status:200,finalUrl:url,content:"Confirmed public record"})
  });
  assert.equal(r.searches,researchLimit);assert.equal(r.sources.length,100);assert.equal(r.pages,1);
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
test("persisted research retains source relationships, ordinary histories keep their prior cap",()=>{
  const sources=Array.from({length:105},(_,n)=>({url:seed+"?n="+n,title:"S",read:true,via:seed}));
  const record=historyRecord({messages:[{role:"assistant",content:"ok",sources,research:true,researchState:{stage:"research-synthesis",searches:101,pages:2,history:[]}},{role:"assistant",content:"ordinary",sources}]});
  assert.equal(record.messages[0].sources.length,100);assert.equal(record.messages[0].sources[1].via,seed);assert.equal(record.messages[1].sources.length,20);assert.equal(record.messages[0].researchState.searches,100);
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
