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
  const stopped=await f.row();assert.equal(stopped.status,"interrupted");assert.equal(stopped.answer,first);
  await controlJob(f.env,owner,f.id,"resume",1);
  assert.equal(await researchUnit(f.env,f.id,1,stopped.step_no,services),false);
  assert.equal(await researchUnit(f.env,f.id,2,0,services),false);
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
