import {advanceResearch,newInvestigation,researchFindings,reportGuide,sourceCards} from "./research.mjs";
import {researchState} from "./research-state.mjs";
import {activeResearch} from "./research-config.mjs";
import {jobInput,pack,stopJob} from "./research-jobs.mjs";
import {cleanAnswer,extractText,REFUSAL} from "./shared.mjs";
import {filesIn,visualFile} from "./file-format.mjs";
import {sseEvents} from "./providers.mjs";

const gate="id=? AND generation=? AND step_no=? AND status IN ('queued','running')";
const stopped=()=>Object.assign(new Error("后台任务已暂停。"),{stale:true});
const guard=r=>{if(!r.meta.changes)throw stopped();};
function mergeDraft(base,part){
  if(!base || part.startsWith(base))return part;
  if(base.startsWith(part))return base;
  for(let n=Math.min(2000,base.length,part.length);n>=12;n--)if(base.endsWith(part.slice(0,n)))return base+part.slice(n);
  return base+part;
}
function noteSearchExcerpts(answer,format,question,count){
  const chinese=/[\u3400-\u9fff]/u.test(question);
  const note=chinese?"本报告依据 "+count+" 条搜索结果摘要，未能直接读取网页正文。":"This report uses "+count+" search result "+(count===1?"excerpt.":"excerpts.")+" The source pages could not be read directly.";
  for(const file of filesIn(answer,false,format).reverse()){
    if(visualFile(file.format))continue;
    const insert=file.format==="xlsx"?"| "+(chinese?"证据说明":"Evidence coverage")+" |\n| --- |\n| "+note+" |":note;
    const marker="~".repeat(Math.max(4,...[...file.content.matchAll(/^~+/gm)].map(m=>m[0].length+1)));
    const name=file.filename?' filename="'+file.filename+'"':"";
    const block=marker+"veaix-"+file.format+name+"\n"+file.content+"\n\n"+insert+"\n"+marker;
    answer=answer.slice(0,file.start)+block+answer.slice(file.end);
  }
  return answer;
}
async function writeReport(env,row,input,cursor,signal,services,writeDraft){
  const evidence=researchFindings(cursor);
  if(!evidence.sources.length)throw Error("未取得可核实的来源，可以继续检索。");
  const guide=reportGuide+"\nPlan: "+JSON.stringify(evidence.plan)+(evidence.limitReason?"\nCollection limitation: "+evidence.limitReason:"")+
    (row.answer?"\nContinue from the last character of the existing partial report, including inside an open file fence. Keep its original format.":"");
  let part="",summary=row.summary,ended=false,cut=false,lastWrite=0,changed=false;
  const draft=()=>mergeDraft(row.answer,part);
  const flush=async()=>{if(changed){await writeDraft(draft(),summary);lastWrite=Date.now();changed=false;}};
  try{
    const response=await services.answer(env,input,evidence.sources,guide,row.answer,signal,row.deadline,row.owner);
    for await(const packet of sseEvents(response.body)){
      signal.throwIfAborted();
      if(packet==="[DONE]"){ended=true;break;}
      const data=JSON.parse(packet);if(data.error || data.errors?.length)throw Object.assign(new Error(typeof data.error==="string"?data.error:"模型生成中断。"),{status:502});
      const delta=extractText(data);if(delta){part+=delta;changed=true;}
      if(data.summary && summary.length<12000){summary=(summary+data.summary).slice(0,12000);changed=true;}
      if(data.truncated || data.choices?.[0]?.finish_reason==="length")cut=true;
      if(Date.now()-lastWrite>=2500)await flush();
    }
    await flush();
    if(!ended || cut || !part.trim())throw Error(cut?"报告达到了模型单次输出上限。":"报告输出中断。");
    let answer=cleanAnswer(draft());
    if(answer!==REFUSAL && !filesIn(answer,false,input.format).length){
      if(filesIn(answer,true,input.format).some(f=>f.draft) || visualFile(input.format))throw Error("报告文件尚未生成完整。");
      // Some gateways return a finished report as ordinary prose.
      const marker="~".repeat(Math.max(4,...[...answer.matchAll(/^~+/gm)].map(m=>m[0].length+1)));
      answer=marker+"veaix-"+input.format+"\n"+answer+"\n"+marker;
    }
    if(answer!==REFUSAL && !cursor.pages)answer=noteSearchExcerpts(answer,input.format,input.messages.at(-1).content,evidence.sources.length);
    return {answer,summary};
  }catch(err){await flush();throw err;}
}
export async function researchUnit(env,id,generation,index,services,executor="cloudflare"){
  const db=env.DB,row=await db.prepare("SELECT * FROM research_jobs WHERE id=? AND generation=?").bind(id,generation).first();
  if(!row || row.executor!==executor || !activeResearch(row.status))return false;
  if(row.step_no>index)return true; // A prior invocation committed before its step result was recorded.
  if(row.step_no!==index)throw Error("后台步骤顺序异常。");
  const input=await jobInput(db,id,"input"),cursor=(await jobInput(db,id,"cursor"))||newInvestigation();
  const remaining=row.deadline-Date.now();
  if(remaining<=0){await stopJob(db,row,"timed_out","已达到本次研究时限。");return false;}
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),Math.min(remaining,2147483647));
  const signal=controller.signal,args=[id,generation,index],now=()=>Date.now();
  let progress=JSON.parse(row.progress),sources=JSON.parse(row.sources);
  const expired=new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}));
  const putCursor=async c=>db.prepare("INSERT INTO research_job_data(job_id,name,value) SELECT ?,'cursor',? WHERE EXISTS (SELECT 1 FROM research_jobs WHERE "+gate+") ON CONFLICT(job_id,name) DO UPDATE SET value=excluded.value")
    .bind(id,await pack(c),...args);
  const saveProgress=async a=>{
    progress=researchState(a,progress);
    if(a.sources)sources=a.sources;
    if(["research-plan","research-search","research-read"].includes(a.stage))guard(await db.prepare("UPDATE research_jobs SET status='running',progress=?,updated=max(updated+1,?) WHERE "+gate).bind(JSON.stringify(progress),now(),...args).run());
  };
  try{
    if(cursor.phase==="synthesis"){
      const saveDraft=async(answer,summary)=>guard(await db.prepare("UPDATE research_jobs SET answer=?,summary=?,updated=max(updated+1,?) WHERE "+gate).bind(answer,summary,now(),...args).run());
      if(!cursor.evidence.length && cursor.searches<100){
        cursor.phase="act";cursor.action={action:"search",query:cursor.queries.at(-1)||input.messages.at(-1).content.split("<uploaded_document")[0].slice(0,300)};cursor.inFlight=true;cursor.failures=0;
        guard(await (await putCursor(cursor)).run());
        throw Object.assign(new Error("这次未取得网页证据，已保存计划，可以继续检索。"),{status:503});
      }
      progress={...progress,stage:"research-synthesis",detail:progress.stage==="research-synthesis"?progress.detail:""};
      guard(await db.prepare("UPDATE research_jobs SET status='running',progress=?,updated=max(updated+1,?) WHERE "+gate).bind(JSON.stringify(progress),now(),...args).run());
      const result=await Promise.race([writeReport(env,row,input,cursor,signal,services,saveDraft),expired]);
      signal.throwIfAborted();
      const at=now(),updated=await db.prepare("UPDATE research_jobs SET status='completed',step_no=step_no+1,answer=?,summary=?,error='',spent=spent+max(0,?-started),started=0,updated=max(updated+1,?) WHERE "+gate+" AND deadline>?")
        .bind(result.answer,result.summary,at,at,...args,at).run();
      if(!updated.meta.changes && at>=row.deadline)await stopJob(db,row,"timed_out","已达到本次研究时限。");
      return false;
    }
    await Promise.race([advanceResearch(env,input.messages,{cn:input.cn,checkQuery:services.moderate,engine:input.engine,scope:env.AUTH_HASH && env.AUTH_HASH+":"+row.owner,origin:input.origin,signal,
      reserve:async c=>guard(await (await putCursor(c)).run()),progress:saveProgress},cursor,services),expired]);
    signal.throwIfAborted();
    // A plan-only step already has milestones even before the first search.
    progress={...progress,plan:cursor.plan,searches:cursor.searches,pages:cursor.pages,count:cursor.evidence.length};
    sources=sourceCards(cursor.evidence);
    const result=await db.batch([await putCursor(cursor),
      db.prepare("UPDATE research_jobs SET status='running',step_no=step_no+1,progress=?,sources=?,updated=max(updated+1,?) WHERE "+gate).bind(JSON.stringify(progress),JSON.stringify(sources),now(),...args)]);
    return !!result[1].meta.changes;
  }catch(err){
    if(err.stale)return false;
    if(signal.aborted || now()>=row.deadline){await stopJob(db,row,"timed_out","已达到本次研究时限。");return false;}
    // Storage/runtime failures are retried by Workflows. Provider failures keep
    // their cursor and partial report available for an intentional continuation.
    if(/D1_|SQLITE_|database is locked/i.test(String(err.message)))throw err;
    const error=services.failure(err);
    const message=err.status ? error.message : cursor.phase==="synthesis"?"报告生成中断，可以从已保存的正文继续。":"研究中断，可以从上一个步骤继续。";
    await stopJob(db,row,"interrupted",message);return false;
  }finally{clearTimeout(timer);}
}
export async function runResearchWorkflow(env,event,step,services){
  const {id,generation}=event.payload;
  try{
    const minutes=await step.do("read-runtime-limit",async()=>{const row=await env.DB.prepare("SELECT minutes FROM research_jobs WHERE id=? AND generation=?").bind(id,generation).first();return row?.minutes||60;});
    for(let i=0;;i++){
      const more=await step.do("research-"+i,{retries:{limit:2,delay:"5 seconds",backoff:"exponential"},timeout:minutes+" minutes"},()=>researchUnit(env,id,generation,i,services));
      if(!more)return;
    }
  }catch{
    await step.do("record-interruption",async()=>{await stopJob(env.DB,{id,generation},"interrupted","后台执行中断，已保存的步骤可以继续。");});
  }
}
