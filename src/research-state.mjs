const stages=new Set(["research-plan","research-search","research-read","research-review","research-synthesis","research-approval","research-qa"]);
const count=v=>Number.isSafeInteger(v) && v>=0?v:0;
const short=(s,n)=>typeof s==="string"?s.slice(0,n):"";
export function researchState(a,previous) {
  if(!a || !stages.has(a.stage))return previous;
  const detail=short(a.detail,300), stage=a.stage;
  const history=previous?.history ? [...previous.history] : [];
  if(detail && (stage==="research-search" || stage==="research-read")) {
    const entry={stage,detail};
    if(history.at(-1)?.stage!==stage || history.at(-1)?.detail!==detail)history.push(entry);
  }
  return {stage,detail,plan:(Array.isArray(a.plan)?a.plan:[]).slice(0,5).map(s=>short(s,100)),searches:count(a.searches),pages:count(a.pages),count:count(a.count),items:count(a.items??a.count),allowance:count(a.allowance)||100,
    ...(a.cache?{cache:{...Object.fromEntries(["searchHits","searchRequests","pageHits","pageRequests","inputTokens","cachedTokens","reportedCalls"].map(k=>[k,count(a.cache[k])])),...(a.cache.reportedModel?{reportedModel:short(a.cache.reportedModel,180)}:{})}}:{}),history:history.slice(-200)};
}
export function savedResearchState(value){
  const state=researchState(value);
  if(!state)return;
  state.history=(Array.isArray(value.history)?value.history:[]).slice(-200).filter(e=>e && ["research-read","research-search"].includes(e.stage)).map(e=>({stage:e.stage,detail:short(e.detail,300)}));
  return state;
}
