import test from "node:test";
import assert from "node:assert/strict";
import {reviewDeckBatch} from "../src/deck-review.mjs";
import {filesIn} from "../src/file-format.mjs";
import {missingSlideNotes,requestsNotesOnEverySlide,slides} from "../src/office.mjs";

const source="# Compare\n\n## Compare\n\nA brief.\n\n## Findings\n\nThe estimate is preliminary.\n\n> Notes: [1](https://source.example.org/data)";
const file=s=>"~~~~veaix-pptx filename=\"Findings.pptx\"\n"+s+"\n~~~~";
const input={format:"pptx",vision:true,messages:[{role:"user",content:"恰好两页。"}]};
const signal=new AbortController().signal;
test("a local correction can preserve a complex page, while ambiguous changes keep the source",async()=>{
  const cursor={evidence:[]};
  const result=await reviewDeckBatch({},{...input,vision:false},cursor,file(source),{decide:async()=>({repairs:[
    {section:1,edits:[{before:"is preliminary",after:"has uncertainty"}]},
    {section:0,edits:[{before:"absent words",after:"wrong"}]}
  ]})},signal);
  assert.match(result.answer,/has uncertainty/);
  assert.doesNotMatch(result.answer,/wrong/);
  assert.equal(cursor.qa.deferred,1);
});
test("explicit per-slide notes requests report the exact missing pages and reject incomplete repairs",async()=>{
  const question="每一页都要有一句台上讲解用的演讲者备注，注明数据来源。";
  assert(requestsNotesOnEverySlide(question));
  assert(requestsNotesOnEverySlide("Add speaker notes to each slide."));
  assert(!requestsNotesOnEverySlide("每页不要演讲者备注。"));
  assert(!requestsNotesOnEverySlide("Only add speaker notes to page 2."));
  assert.deepEqual(missingSlideNotes(slides(source)),[1]);
  const request={format:"pptx",messages:[{role:"user",content:question}]};
  const repaired=source.replace("A brief.","A brief.\n\n> Notes: Introduce the comparison.");
  const result=await reviewDeckBatch({},request,{evidence:[]},file(source),{decide:async(_env,_prompt,raw)=>{
    assert.match(JSON.parse(raw).issue,/slides 1\./);
    return {markdown:repaired};
  }},signal);
  assert(!result.done);
  assert.deepEqual(missingSlideNotes(slides(filesIn(result.answer,false,"pptx")[0].content)),[]);
  await assert.rejects(reviewDeckBatch({},request,{evidence:[]},file(source),{decide:async()=>({markdown:source})},signal),/修订未完成/);
});

test("a cover authored under the deck title keeps its own content, note and review section",async()=>{
  const source=[
    "# 客服响应试点复盘", "是否扩大试点？建议先延长观察。", "> Notes: 展示开场决策。",
    "## 试点前后", "四个测量值。", "> 讲者备注：解释图表。",
    "## 两队降幅", "精确数据", "## 方法局限", "样本量未知", "## 下一步", "再试运行四周"
  ].join("\n\n");
  const deck=slides(source);
  assert.deepEqual(deck.map(page=>page.title),["客服响应试点复盘","试点前后","两队降幅","方法局限","下一步"]);
  assert.equal(deck[0].items[0].text,"是否扩大试点？建议先延长观察。");
  assert.deepEqual(deck.slice(0,2).map(page=>page.notes),[["展示开场决策。"],["解释图表。"]]);
  const reviews=[],cursor={evidence:[]},request={format:"pptx",messages:[{role:"user",content:"严格 5 页"}]};
  const services={decide:async(_env,_prompt,raw)=>{
    reviews.push(...JSON.parse(raw).slides);
    return {repairs:[]};
  }};
  const first=await reviewDeckBatch({},request,cursor,file(source),services,signal);
  const last=await reviewDeckBatch({},request,cursor,first.answer,services,signal);
  assert(last.done);
  assert.deepEqual(reviews.map(s=>s.section),[0,1,2,3,4]);
  assert.match(reviews[0].markdown,/^## 客服响应试点复盘/);
  assert.match(reviews[1].markdown,/^## 试点前后/);
  assert.equal(slides(source.replace("## 试点前后","## 客服响应试点复盘")).length,4);
});

test("only the selected reviewer's affected slide is replaced, then rendered and verified again",async()=>{
  const renders=[],cursor={evidence:[]};
  const calls=[],services={renderSlides:async(_e,versions,ids)=>{renders.push(ids);return [versions].flat().flatMap(v=>ids.map(i=>v.includes("has uncertainty")?"revised-"+i:"original-"+i));},decide:async(_e,_p,raw,_n,_sources,images)=>{
    const r=JSON.parse(raw);if(r.A){const revised=r.A[0].includes("has uncertainty");assert.deepEqual(images,revised?["revised-1","original-1"]:["original-1","revised-1"]);return {winner:revised?"A":"B"};}calls.push(r.pageNumbers);assert.equal(images.length,r.pageNumbers.length);
    return {repairs:r.verification?[]:[{section:1,markdown:"## Findings\n\nThe estimate has uncertainty.\n\n> Notes: [1](https://source.example.org/data)"}]};
  }};
  const original=file(source)+"\n\n~~~~veaix-md\n# Companion\nText\n~~~~";
  const first=await reviewDeckBatch({},input,cursor,original,services,signal);
  assert.equal(first.done,false);assert(first.answer.includes("Companion"));assert(first.answer.includes("Findings.pptx"));
  const second=await reviewDeckBatch({},input,cursor,first.answer,services,signal);assert(!second.done);
  const third=await reviewDeckBatch({},input,cursor,second.answer,services,signal);assert(third.done);assert.equal(cursor.qa.accepted,1);
  assert.deepEqual(renders,[[0,1],[1],[1]]);assert.deepEqual(calls,[[1,2],[2]]);assert.equal(cursor.qa.repaired,1);
});
for(const [name,draft] of [["missing file","~~~~veaix-md\n# Report\nNotes\n~~~~"],["invalid chart",file("# Broken\n## Broken\n```veaix-chart\n{}\n```")],["wrong slide count",file("# One\n## One\nOnly one page.")]]){
  test(name+" is repaired on the same route before visual QA",async()=>{
    const cursor={evidence:[]},calls=[];
    const result=await reviewDeckBatch({},input,cursor,draft,{renderSlides:assert.fail,decide:async(...args)=>{calls.push(args);return {markdown:source};}},signal);
    assert(!result.done);assert.equal(calls.length,1);assert.equal(slides(filesIn(result.answer,false,"pptx").find(f=>f.format==="pptx").content).length,2);
  });
}

test("disagreement or ties in swapped-order comparisons retain the user's original wording",async()=>{
  for(const votes of [["B","B"],["tie","A"],["A","B"]]){
    const cursor={evidence:[],qaOriginal:source,qa:{file:0,next:2,compare:0,repaired:1,reviewed:3,visual:0}};
    const candidate=source.replace("The estimate is preliminary.","A rewritten conclusion.");
    const response=await reviewDeckBatch({},{...input,vision:false},cursor,file(candidate),{decide:async()=>({winner:votes.shift()})},signal);
    assert(response.done);assert(response.answer.includes("The estimate is preliminary."));assert(!response.answer.includes("rewritten conclusion"));assert.equal(cursor.qa.retained,1);
  }
});
