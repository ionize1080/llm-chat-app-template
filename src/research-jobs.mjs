import { publicError as jobError } from "./public-error.mjs";
import {activeResearch,defaultResearchMinutes,researchId,resumableResearch,validResearchMinutes} from "./research-config.mjs";
import {researchState} from "./research-state.mjs";
export { jobError };
const fields="id,conversation_id,status,executor,generation,step_no,minutes,spent,started,deadline,updated,progress,sources,answer,summary,error";
const availableExecutor="CASE WHEN EXISTS(SELECT 1 FROM research_harness WHERE name='oracle-status' AND seen>?) THEN 'oracle-status' ELSE 'cloudflare' END";
export const workflowId=(id,generation)=>id+"-"+generation;
export const elapsed=(row,now)=>row.spent+(activeResearch(row.status)?Math.max(0,Math.min(now,row.deadline)-row.started):0);

export async function pack(value){
  const stream=new Response(JSON.stringify(value)).body.pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}
async function unpack(bytes){
  return new Response(new Response(new Uint8Array(bytes)).body.pipeThrough(new DecompressionStream("gzip"))).json();
}
export async function jobInput(db,id,name){
  const row=await db.prepare("SELECT value FROM research_job_data WHERE job_id=? AND name=?").bind(id,name).first();
  return row?unpack(row.value):null;
}
export async function jobMinutes(db,owner){
  const row=await db.prepare("SELECT minutes FROM research_preferences WHERE owner=?").bind(owner).first();
  return validResearchMinutes(row?.minutes)?row.minutes:defaultResearchMinutes;
}
export async function setJobMinutes(db,owner,minutes){
  if(!validResearchMinutes(minutes))throw jobError("请输入大于零的整分钟数。");
  await db.prepare("INSERT INTO research_preferences(owner,minutes) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET minutes=excluded.minutes").bind(owner,minutes).run();
  return minutes;
}
export function jobMessage(row){
  const error = /^https?:\/\//i.test(row.error) ? "上次读取的来源暂不可用。继续研究后将尝试其他来源。" : row.error;
  return {role:"assistant",research:true,search:JSON.parse(row.progress).taskKind!=="slides",searched:JSON.parse(row.progress).searches>0,researchJobId:row.id,
    researchJob:{status:row.status,executor:row.executor,generation:row.generation,minutes:row.minutes,spent:row.spent,started:row.started,deadline:row.deadline,updated:row.updated},
    researchState:JSON.parse(row.progress),sources:JSON.parse(row.sources),content:row.answer,summary:row.summary,error};
}
export async function getJob(db,owner,id){
  if(!researchId(id))throw jobError("研究任务不存在。",404);
  const row=await db.prepare("SELECT "+fields+" FROM research_jobs WHERE id=? AND owner=?").bind(id,owner).first();
  if(!row)throw jobError("研究任务不存在。",404);
  return row;
}
export async function hydrateJobs(db,owner,conversation,record){
  if(!record.messages.some(m=>m.researchJobId))return record;
  const rows=await db.prepare("SELECT "+fields+" FROM research_jobs WHERE owner=? AND conversation_id=?").bind(owner,conversation).all();
  const jobs=new Map(rows.results.map(r=>[r.id,r]));
  record.messages=record.messages.map(m=>jobs.has(m.researchJobId)?{...m,...jobMessage(jobs.get(m.researchJobId))}:m);
  return record;
}
export async function dispatchJob(env,row){
  if(row.executor==="oracle-status")return;
  const result=await env.RESEARCH.createBatch({instances:[{id:workflowId(row.id,row.generation),params:{id:row.id,generation:row.generation}}]});
  if((result.errors||[]).some(e=>Number(e.code)!==10405))throw Error("Workflow dispatch failed");
}
async function dispatchOrQueue(env,row){
  try{await dispatchJob(env,row);}catch{console.warn({event:"research_dispatch_deferred"});}
}
export async function recoverRuntime(env,row){
  const now=Date.now(),db=env.DB;
  const next=await db.prepare("UPDATE research_jobs SET status='queued',executor="+availableExecutor+",generation=generation+1,step_no=0,lease='',lease_until=0,advancing=0,progress=json_set(progress,'$.runtimeReplays',coalesce(json_extract(progress,'$.runtimeReplays'),0)+1,'$.detail','正在从已保存的步骤恢复'),updated=max(updated+1,?) WHERE id=? AND generation=? AND status IN ('queued','running') AND deadline>? AND coalesce(json_extract(progress,'$.runtimeReplays'),0)<2 RETURNING id,generation,executor")
    .bind(now-75000,now,row.id,row.generation,now).first();
  if(next){await dispatchOrQueue(env,next);return;}
  await stopJob(db,row,"interrupted","后台执行中断，已保存的步骤可以继续。");
}
export async function createJob(env,owner,conversation,id,revision,record,input){
  if(!researchId(conversation) || !researchId(id) || (revision!==null && !Number.isSafeInteger(revision)))throw jobError("研究任务或对话版本无效。");
  const db=env.DB,loadExisting=async()=>{
    const row=await db.prepare("SELECT "+fields+" FROM research_jobs WHERE id=? AND owner=?").bind(id,owner).first();
    if(!row)return null;
    if(row.conversation_id!==conversation)throw jobError("研究任务已经属于其他对话。",409);
    if(row.status==="queued")await dispatchOrQueue(env,row);
    const chat=await db.prepare("SELECT updated FROM conversations WHERE id=?").bind(conversation).first();
    return {job:jobMessage(row),conversationId:conversation,revision:chat.updated};
  };
  const existing=await loadExisting();if(existing)return existing;
  const minutes=await jobMinutes(db,owner),now=Date.now(), progress=JSON.stringify({...researchState({stage:input.composeOnly?"research-synthesis":"research-plan"}),...(input.composeOnly?{taskKind:"slides"}:{})});
  const data=JSON.stringify(record), stored=await pack(input);
  const chat=revision===null?db.prepare("INSERT INTO conversations(id,title,data,updated) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING").bind(conversation,record.title,data,now):
    db.prepare("UPDATE conversations SET title=?,data=?,updated=max(updated+1,?) WHERE id=? AND updated=?").bind(record.title,data,now,conversation,revision);
  // The transaction writes the anchor, job and immutable input together, only
  // if this is still the conversation revision the user submitted.
  let batch;
  try{batch=await db.batch([chat,
    db.prepare("INSERT INTO research_jobs(id,owner,conversation_id,status,executor,minutes,started,deadline,updated,progress) SELECT ?,?,?,'queued',"+availableExecutor+",?,?,?,?,? WHERE changes()=1")
      .bind(id,owner,conversation,now-75000,minutes,now,now+minutes*60000,now,progress),
    db.prepare("INSERT INTO research_job_data(job_id,name,value) SELECT ?,'input',? WHERE changes()=1").bind(id,stored)
  ]);}catch(err){const duplicate=await loadExisting();if(duplicate)return duplicate;throw err;}
  if(!batch[1].meta.changes){const duplicate=await loadExisting();if(duplicate)return duplicate;throw jobError("其他窗口已修改这段对话。",409);}
  return loadExisting();
}
export async function stopJob(db,row,status,error=""){
  const now=Date.now();
  return db.prepare("UPDATE research_jobs SET status=?,error=?,lease='',lease_until=0,advancing=0,spent=spent+max(0,min(?,deadline)-started),started=0,updated=max(updated+1,?) WHERE id=? AND generation=? AND status IN ('queued','running')")
    .bind(status,error,now,now,row.id,row.generation).run();
}
async function terminate(env,id,generation){try{await (await env.RESEARCH.get(workflowId(id,generation))).terminate();}catch{/* D1 already fences any old writes. */}}
export async function controlJob(env,owner,id,action,expected){
  const db=env.DB,row=await getJob(db,owner,id);
  if(expected!==row.generation)return jobMessage(row);
  if(row.status==="awaiting_approval" && ["approve","finish","expire"].includes(action)){
    const now=Date.now(),grant=action==="approve" && now<row.deadline;
    if(action==="expire" && now<row.deadline)return jobMessage(row);
    const progress=JSON.parse(row.progress),remaining=row.minutes*60000-row.spent;
    if(grant)progress.allowance+=100;
    progress.approvalOutcome=grant?"approved":now>=row.deadline?"expired":"declined";
    progress.stage=grant?"research-review":"research-synthesis";
    progress.detail=grant?"已批准下一批 100 项资料。":now>=row.deadline?"确认已超时，依据现有资料撰写结论。":"按你的选择，依据现有资料撰写结论。";
    const r=await db.prepare("UPDATE research_jobs SET status='queued',progress=?,executor="+availableExecutor+",generation=generation+1,step_no=0,started=?,deadline=?,updated=max(updated+1,?),advancing=0,lease='',lease_until=0 WHERE id=? AND owner=? AND generation=? AND status='awaiting_approval'")
      .bind(JSON.stringify(progress),now-75000,now,now+remaining,now,id,owner,expected).run();
    if(r.meta.changes)await dispatchOrQueue(env,await getJob(db,owner,id));
  }else if(action==="pause" && activeResearch(row.status)){
    const stopped=await stopJob(db,row,"paused");
    if(stopped.meta.changes && row.executor==="cloudflare")await terminate(env,id,row.generation);
  } else if(action==="resume" && resumableResearch(row.status)){
    const minutes=await jobMinutes(db,owner),now=Date.now(),remaining=minutes*60000-row.spent;
    if(remaining<=0)throw jobError("研究已达到时限。请在设置中增加最大运行时长，再继续研究。",409);
    const r=await db.prepare("UPDATE research_jobs SET status='queued',executor="+availableExecutor+",lease='',lease_until=0,advancing=0,generation=generation+1,step_no=0,minutes=?,started=?,deadline=?,updated=max(updated+1,?),error='' WHERE id=? AND owner=? AND generation=? AND status=?")
      .bind(now-75000,minutes,now,now+remaining,now,id,owner,row.generation,row.status).run();
    if(r.meta.changes)await dispatchOrQueue(env,await getJob(db,owner,id));
  }
  return jobMessage(await getJob(db,owner,id));
}
export async function removeResearchInstances(env,rows){
  await Promise.allSettled(rows.filter(row=>row.executor!=="oracle-status").map(row=>terminate(env,row.id,row.generation)));
}
export async function maintainResearch(env){
  const now=Date.now(),db=env.DB;
  await db.batch([db.prepare("DELETE FROM research_harness_nonces WHERE expires<?").bind(now),db.prepare("DELETE FROM slide_render_tickets WHERE expires<?").bind(now)]);
  // A dead process can leave an in-flight step. Fence its generation before
  // replaying the last durable cursor on the alternate executor.
  const waiting=await db.prepare("SELECT id,owner,generation FROM research_jobs WHERE status='awaiting_approval' AND deadline<=? ORDER BY deadline LIMIT 50").bind(now).all();
  for(const row of waiting.results)await controlJob(env,row.owner,row.id,"expire",row.generation);
  const takeover=await db.prepare("UPDATE research_jobs SET executor='cloudflare',lease='',lease_until=0,advancing=0,status='queued',generation=generation+1,step_no=0,updated=max(updated+1,?) WHERE executor='oracle-status' AND status IN ('queued','running') AND deadline>? AND ((lease!='' AND lease_until<=?) OR (lease='' AND NOT EXISTS(SELECT 1 FROM research_harness WHERE name='oracle-status' AND seen>?))) RETURNING id,generation,executor").bind(now,now,now,now-75000).all();
  for(const row of takeover.results)await dispatchOrQueue(env,row);
  const expired=await db.prepare("SELECT id,generation,executor FROM research_jobs WHERE status IN ('queued','running') AND deadline<=? LIMIT 50").bind(now).all();
  for(const row of expired.results){const r=await stopJob(db,row,"timed_out","已达到本次研究时限。");if(r.meta.changes && row.executor==="cloudflare")await terminate(env,row.id,row.generation);}
  const pending=await db.prepare("SELECT id,generation,status,executor FROM research_jobs WHERE executor='cloudflare' AND status IN ('queued','running') AND deadline>? AND updated<? ORDER BY updated LIMIT 30").bind(now,now-60000).all();
  for(const row of pending.results){
    try{
      if(row.status==="queued"){await dispatchJob(env,row);continue;}
      const run=await env.RESEARCH.get(workflowId(row.id,row.generation)),state=await run.status();
      if(["errored","terminated","complete"].includes(state.status))await recoverRuntime(env,row);
    }catch{console.warn({event:"research_reconcile_deferred"});}
  }
}
