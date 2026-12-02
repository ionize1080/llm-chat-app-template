import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFile} from "node:fs/promises";
import {randomUUID,generateKeyPairSync,sign} from "node:crypto";
import {sqliteD1} from "./sqlite-d1.mjs";
import {newInvestigation} from "../src/research.mjs";
import {filesIn} from "../src/file-format.mjs";
import {pack,createJob,controlJob,jobInput,getJob,jobMinutes,setJobMinutes,hydrateJobs,maintainResearch} from "../src/research-jobs.mjs";
import {researchUnit} from "../src/research-runner.mjs";
import {harnessProof,harnessRequest} from "../src/research-harness.mjs";
const owner="test@example.org";
async function fixture(t){
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());db.exec(await readFile(new URL("../schema.sql",import.meta.url),"utf8"));
  const sent=[],keys=generateKeyPairSync("ed25519"),DB=sqliteD1(db);
  const env={DB,RESEARCH_STATUS_PUBLIC_KEY:keys.publicKey.export({type:"spki",format:"der"}).subarray(-32).toString("base64"),
    RESEARCH:{createBatch:async options=>{sent.push(options.instances[0]);return {created:[],errors:[]};},get:async()=>({terminate:async()=>{},status:async()=>({status:"running"})})}};
  const id=randomUUID(),cid=randomUUID(),messages=[{role:"user",content:"Compare the public records"}],input={model:"fixture",format:"md",messages,origin:"https://veaix.example"};
  const record={title:"Research",messages:[...messages,{role:"assistant",content:"",researchJobId:id}],mode:"chat",model:"fixture"};
  const create=(revision=null)=>createJob(env,owner,cid,id,revision,record,input);
  const request=(action,data={},nonce=randomUUID())=>{
    const now=String(Date.now()),path="/api/internal/research/"+action,proof=sign(null,Buffer.from(harnessProof(now,nonce,path,data)),keys.privateKey).toString("base64");
    return new Request("https://veaix.example"+path,{method:"POST",headers:{"content-type":"application/json","x-research-time":now,"x-research-nonce":nonce,"x-research-signature":proof},body:JSON.stringify(data)});
  };
  return {db,DB,env,id,cid,input,record,create,sent,request,row:()=>getJob(DB,owner,id)};
}
test("create is idempotent, creates the anchor and input atomically; owner, revision and deletion are enforced",async t=>{
  const f=await fixture(t),a=await f.create();
  assert.equal(a.job.researchJob.minutes,60);assert.deepEqual((await f.create()).job,a.job);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM research_jobs").get().n,1);
  assert.deepEqual(await jobInput(f.DB,f.id,"input"),f.input);
  await assert.rejects(getJob(f.DB,"other",f.id),{status:404});
  await assert.rejects(createJob(f.env,owner,f.cid,randomUUID(),a.revision+1,f.record,f.input),{status:409});
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM research_job_data").get().n,1);
  const chat=await hydrateJobs(f.DB,owner,f.cid,structuredClone(f.record));assert.equal(chat.messages.at(-1).researchJob.status,"queued");
  f.db.prepare("DELETE FROM conversations WHERE id=?").run(f.cid);
  assert.equal(await jobInput(f.DB,f.id,"input"),null);await assert.rejects(f.row(),{status:404});
});
test("runtime recovery fences the previous generation, retains work and exhausts a bounded retry budget",async t=>{
  const {recoverRuntime}=await import("../src/research-jobs.mjs");
  const f=await fixture(t);await f.create();const first=await f.row();
  f.db.prepare("UPDATE research_jobs SET answer='saved' WHERE id=?").run(f.id);
  await recoverRuntime(f.env,first);
  const second=await f.row();assert.equal(second.generation,2);assert.equal(second.deadline,first.deadline);assert.equal(second.answer,"saved");
  await recoverRuntime(f.env,first);assert.equal((await f.row()).generation,2);
  await recoverRuntime(f.env,second);const third=await f.row();assert.equal(third.generation,3);
  await recoverRuntime(f.env,third);assert.equal((await f.row()).status,"interrupted");
});
test("Oracle capture tickets bind the payload and can be redeemed once",async t=>{
  const {consumeRenderTicket}=await import("../src/oracle-render.mjs"),f=await fixture(t),ticket=randomUUID(),digest="a".repeat(64);
  f.db.prepare("INSERT INTO slide_render_tickets(id,digest,expires) VALUES(?,?,?)").run(ticket,digest,Date.now()+60000);
  const request=hash=>new Request("https://example.test/api/internal/slide-render-ticket",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({ticket,digest:hash})});
  assert.equal((await consumeRenderTicket(request("b".repeat(64)),f.env)).status,403);
  assert.equal((await consumeRenderTicket(request(digest),f.env)).status,204);
  assert.equal((await consumeRenderTicket(request(digest),f.env)).status,403);
});

test("cumulative timeout excludes paused time and resumes only after the account limit grows",async t=>{
  const f=await fixture(t);assert.equal(await jobMinutes(f.DB,owner),60);
  for(const n of [0,-1,1.5,"60",Infinity])await assert.rejects(setJobMinutes(f.DB,owner,n),{status:400});
  await setJobMinutes(f.DB,owner,1);await f.create();
  const now=Date.now();f.db.prepare("UPDATE research_jobs SET started=?, deadline=?").run(now-65000,now-5000);
  await maintainResearch(f.env);const expired=await f.row();assert.equal(expired.status,"timed_out");assert.equal(expired.spent,60000);
  await assert.rejects(controlJob(f.env,owner,f.id,"resume",1),{status:409});await setJobMinutes(f.DB,owner,2);
  await controlJob(f.env,owner,f.id,"resume",1);const resumed=await f.row();assert.equal(resumed.generation,2);assert.equal(resumed.deadline-resumed.started,60000);
  assert.equal((await controlJob(f.env,owner,f.id,"pause",1)).researchJob.status,"queued");
  await controlJob(f.env,owner,f.id,"pause",2);const paused=await f.row();assert.equal(paused.started,0);assert(paused.spent>=60000 && paused.spent<62000);
});
test("report streaming checkpoints partial output and continuation does not repeat completed web actions",async t=>{
  const f=await fixture(t);await f.create();let searches=0,attempt=0;const src="https://publisher.example.org/study";
  const first="~~~veaix-md\n# Report\n\nPartial findings.",last=" Verified from the original study.\n~~~";
  const stream=str=>new Response(str),packet=o=>"data: "+JSON.stringify(o)+"\n\n";
  const services={failure:err=>({message:err.message}),decide:async(_,p,input)=>JSON.parse(input).plan?{action:"finish"}:{query:"study",plan:["Read study"]},
    lookup:async()=>{searches++;return {sources:[{url:src,title:"Study",description:"Published findings."}]}},
    read:async()=>({status:200,title:"Primary study",content:"Detailed evidence from this study.",finalUrl:src}),
    answer:async(_,input,sources,guide,draft)=>{if(!attempt++){assert.equal(draft,"");return stream(packet({response:first})+packet({error:"Interrupted"}));}
      const active=await f.row();assert.equal(active.status,"running");assert.equal(JSON.parse(active.progress).stage,"research-synthesis");
      assert.equal(draft,first);return stream(packet({response:last})+"data: [DONE]\n\n");}};
  for(let i=0;i<12 && await researchUnit(f.env,f.id,1,i,services);i++){}
  assert.equal(attempt,2);
  assert.equal((await f.row()).generation,1);
  const done=await f.row();assert.equal(done.answer,first+last);assert.equal(done.status,"completed");assert.equal(searches,1);
});
test("a lost Oracle lease transfers the saved plan to Workflows, fences stale work and verifies each signed call once",async t=>{
  const f=await fixture(t);const request=f.request("claim"),saved=request.clone();
  assert.equal((await (await harnessRequest(request,f.env,{})).json()).work,null);
  await assert.rejects(harnessRequest(saved,f.env,{}),{status:403});
  await f.create();assert.equal((await f.row()).executor,"oracle-status");assert.equal(f.sent.length,0);
  const call=async(action,body,svc={})=>(await harnessRequest(f.request(action,body),f.env,svc)).json();
  const {work}=await call("claim");assert(work);assert.equal((await call("claim")).work,null);
  assert.equal((await call("advance",work,{decide:async()=>({query:"study",plan:["Check the study"]})})).more,true);
  const {work:next}=await call("claim");assert.equal(next.step,1);assert((await call("renew",next)).renewed);
  f.db.prepare("UPDATE research_jobs SET lease_until=1,advancing=1 WHERE id=?").run(f.id);
  await maintainResearch(f.env);const transferred=await f.row();assert.equal(transferred.executor,"cloudflare");assert.equal(transferred.generation,2);
  assert.equal((await call("advance",next)).accepted,false);assert.equal(f.sent[0].params.generation,2);
  assert.equal((await jobInput(f.DB,f.id,"cursor")).phase,"act");
  let lookups=0;await researchUnit(f.env,f.id,2,0,{lookup:async()=>{lookups++;return {sources:[]}}});assert.equal(lookups,1);
});

test("search-only coverage stays inside each downloadable file, including a workbook",async t=>{
  const f=await fixture(t);await f.create();
  const cursor={...newInvestigation(),phase:"synthesis",searches:1,evidence:[{url:"https://publisher.example.org/study",title:"Record",description:"Search excerpt"}]};
  f.db.prepare("INSERT INTO research_job_data VALUES(?,'cursor',?)").run(f.id,new Uint8Array(await pack(cursor)));
  const content="~~~veaix-docx\n"+JSON.stringify({format:"docx",filename:"Study.docx",content:"# Study\n\nA finding."})+"\n~~~\n\n~~~veaix-xlsx\n# Data\n\n## Counts\n\n| X |\n| --- |\n| 1 |\n~~~";
  const services={failure:err=>({message:err.message}),answer:async()=>new Response("data: "+JSON.stringify({response:content})+"\n\ndata: [DONE]\n\n")};
  await researchUnit(f.env,f.id,1,0,services);const row=await f.row();assert.equal(row.status,"completed");
  const files=filesIn(row.answer,false,"md");assert.deepEqual(files.map(x=>x.format),["docx","xlsx"]);
  assert.equal(files[0].filename,"Study.docx");assert(files[0].content.startsWith("# Study\n"));
  for(const file of files)assert.match(file.content,/source pages could not be read directly/);
});

async function atBoundary(f,allowance=100){
  await f.create();
  const c=newInvestigation();
  c.phase="act";c.action={action:"search",query:"Unresolved primary source",reason:"核实官方记录"};c.allowance=allowance;c.items=allowance;
  c.evidence=[{title:"Existing source",url:"https://reports.example.org/one",description:"Existing evidence",read:true}];c.pages=1;
  f.db.prepare("INSERT INTO research_job_data VALUES(?,'cursor',?)").run(f.id,new Uint8Array(await pack(c)));
  let lookups=0;
  const more=await researchUnit(f.env,f.id,1,0,{lookup:async()=>{lookups++;return {sources:[]};}});
  assert.equal(more,false);assert.equal(lookups,0);
  const row=await f.row();assert.equal(row.status,"awaiting_approval");assert.equal(JSON.parse(row.progress).allowance,allowance);
  assert(row.deadline-Date.now()<=600000 && row.deadline-Date.now()>590000);assert.equal(row.started,0);
}
test("each approval is fenced, costs exactly one batch and permits another request after 200",async t=>{
  const f=await fixture(t);await atBoundary(f);
  await assert.rejects(controlJob(f.env,"other",f.id,"approve",1),{status:404});
  await Promise.all([controlJob(f.env,owner,f.id,"approve",1),controlJob(f.env,owner,f.id,"approve",1)]);
  const approved=await f.row();assert.equal(approved.generation,2);assert.equal(JSON.parse(approved.progress).allowance,200);
  let limit=0;
  await researchUnit(f.env,f.id,2,0,{lookup:async(_e,_q,_c,_m,_eng,o)=>{limit=o.limit;return {sources:[{url:"https://reports.example.org/two",title:"two"}]};}});
  assert.equal(limit,5);const cursor=await jobInput(f.DB,f.id,"cursor");assert.equal(cursor.items,101);assert.equal(cursor.allowance,200);
  cursor.items=200;cursor.phase="act";cursor.action={action:"search",query:"more records"};
  f.db.prepare("UPDATE research_job_data SET value=? WHERE job_id=? AND name='cursor'").run(new Uint8Array(await pack(cursor)),f.id);
  assert.equal(await researchUnit(f.env,f.id,2,1,{}),false);
  assert.equal((await controlJob(f.env,owner,f.id,"approve",1)).researchJob.status,"awaiting_approval");
  const next=await controlJob(f.env,owner,f.id,"approve",2);assert.equal(next.researchState.allowance,300);assert.equal(next.researchJob.generation,3);
});
for(const decision of ["finish","late-approve","cron"]){
  test(decision+" concludes from existing evidence without another search, excluding confirmation wait from active time",async t=>{
    const f=await fixture(t);await atBoundary(f);const before=await f.row();
    if(decision!=="finish")f.db.prepare("UPDATE research_jobs SET deadline=? WHERE id=?").run(Date.now()-1,f.id);
    if(decision==="cron")await maintainResearch(f.env);
    else await controlJob(f.env,owner,f.id,decision==="finish"?"finish":"approve",1);
    const after=await f.row();assert.equal(after.status,"queued");assert.equal(after.generation,2);assert.equal(after.spent,before.spent);assert.equal(JSON.parse(after.progress).allowance,100);
    let queried=0;
    const services={failure:e=>({message:e.message}),lookup:async()=>{queried++;},answer:async(_e,_i,sources,guide)=>{
      assert.equal(sources[0].title,"Existing source");assert.match(guide,/现有资料/);
      return new Response("data: "+JSON.stringify({response:"~~~veaix-md\n# Conclusion\nThe existing source is sufficient.\n~~~"})+"\n\ndata: [DONE]\n\n");
    }};
    await researchUnit(f.env,f.id,2,0,services);
    assert.equal(queried,0);assert.equal((await f.row()).status,"completed");
  });
}
