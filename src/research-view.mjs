const element=(tag,content)=>{const node=document.createElement(tag);if(content)node.textContent=content;return node;};
export function researchView(state,running,open){
  const details=element("details");details.className="research-progress";details.open=open;
  const summary=element("summary"),stage={"research-plan":"正在制定研究计划","research-search":"正在检索","research-read":"正在阅读网页","research-approval":"等待检索授权","research-qa":"正在复核报告","research-review":"正在核对证据","research-synthesis":"正在撰写研究报告"};
  summary.append(element("strong",running?stage[state.stage]:"研究记录"),element("span",state.searches+" 次检索 · "+state.pages+" 页已读"));
  details.append(summary);
  if(state.plan.length){
    const list=element("ol");list.className="research-plan";
    for(const step of state.plan)list.append(element("li",step));details.append(list);
  }
  if(state.history.length){
    const list=element("ul");list.className="research-log";
    for(const entry of state.history){const item=element("li");item.append(element("small",entry.stage==="research-read"?"打开":"搜索"),document.createTextNode(entry.detail));list.append(item);}
    details.append(list);
  }
  if(state.items>0)details.append(element("p","已用 "+state.items+" / "+state.allowance+" 项资料"));
  const cache=state.cache;
  if(cache?.reportedCalls || cache?.searchRequests || cache?.pageRequests){
    const results=[];
    if(cache.reportedModel)details.append(element("p","服务商回报模型 · "+cache.reportedModel));
    if(cache.inputTokens)results.push("模型输入 "+Math.round(100*cache.cachedTokens/cache.inputTokens)+"%（"+cache.cachedTokens+" / "+cache.inputTokens+" tokens）");
    if(cache.searchRequests)results.push("搜索 "+cache.searchHits+"/"+cache.searchRequests);
    if(cache.pageRequests)results.push("网页 "+cache.pageHits+"/"+cache.pageRequests);
    if(results.length)details.append(element("small","缓存命中 · "+results.join(" · ")));
  }
  if(state.stage==="research-qa" && state.detail)details.append(element("p",state.detail));
  if(state.stage==="research-synthesis" && state.detail)details.append(element("p",state.detail));
  return details;
}
