import {WorkflowEntrypoint} from "cloudflare:workers";
import worker from "../src/worker.mjs";
import {harnessRequest} from "../src/research-harness.mjs";
import {runResearchWorkflow} from "../src/research-runner.mjs";
const source="https://publisher.example.org/overview",child="https://publisher.example.org/primary";
const services={
  moderate:async()=>true,failure:e=>({message:e.message}),
  decide:async(_,prompt,text)=>{
    const s=JSON.parse(text);if(!s.candidates)return {plan:["检索","阅读原文"],query:"公共资料"};
    const next=s.candidates.find(n=>[source,child].includes(n.url));return next?{action:"read",id:next.id}:{action:"finish"};
  },
  lookup:async()=>({sources:[{url:source,title:"概览",description:"Overview of the study"}]}),
  read:async(_,url)=>({status:200,finalUrl:url,title:url===source?"概览":"原始记录",content:url===source?"Detailed evidence in the [primary study]("+child+").":"Published findings from the original study."}),
  answer:async()=>new Response("data: "+JSON.stringify({response:"# 研究报告\n\n## 发现\n\n见[原始记录]("+child+")。"})+"\n\ndata: [DONE]\n\n")
};
export default {fetch(request,env){
  return new URL(request.url).pathname.startsWith("/api/internal/research/")?harnessRequest(request,env,services):worker.fetch(request,env);
}};
export class DeepResearchWorkflow extends WorkflowEntrypoint {
  run(event,step){return runResearchWorkflow(this.env,event,step,services);}
}
