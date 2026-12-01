const element=(tag,content)=>{const node=document.createElement(tag);if(content)node.textContent=content;return node;};
export function researchView(state,running,open){
  const details=element("details");details.className="research-progress";details.open=open;
  const summary=element("summary"),stage={"research-plan":"正在制定研究计划","research-search":"正在检索","research-read":"正在阅读网页","research-review":"正在核对证据","research-synthesis":"正在撰写研究报告"};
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
  if(state.stage==="research-synthesis" && state.detail)details.append(element("p",state.detail));
  return details;
}
