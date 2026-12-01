import {readJSON} from "./shared.mjs";
import {researchId} from "./research-config.mjs";
import {jobError} from "./research-jobs.mjs";
import {researchUnit} from "./research-runner.mjs";

const leaseMs=90000;
const ongoing="executor='oracle-status' AND status IN ('queued','running') AND deadline>?";
const ownership=ongoing+" AND id=? AND generation=? AND step_no=? AND lease=? AND lease_until>?";
const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
const raw=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const deny=()=>jobError("执行服务身份校验失败。",403);
export function harnessProof(time,nonce,path,body){
  return [time,nonce,path,body.id??"",body.generation??"",body.step??"",body.lease??""].join("\n");
}
async function verify(request,env,path){
  const now=Date.now(),stamp=request.headers.get("x-research-time"),nonce=request.headers.get("x-research-nonce"),sig=request.headers.get("x-research-signature");
  if(!env.RESEARCH_STATUS_PUBLIC_KEY || !/^\d{13}$/.test(stamp) || Math.abs(now-Number(stamp))>60000 || !researchId(nonce) || !/^[A-Za-z0-9+/]{86}==$/.test(sig))throw deny();
  const body=await readJSON(request,1200);
  const key=await crypto.subtle.importKey("raw",raw(env.RESEARCH_STATUS_PUBLIC_KEY),{name:"Ed25519"},false,["verify"]);
  if(!await crypto.subtle.verify("Ed25519",key,raw(sig),new TextEncoder().encode(harnessProof(stamp,nonce,path,body))))throw deny();
  const once=await env.DB.prepare("INSERT INTO research_harness_nonces(nonce,expires) VALUES(?,?) ON CONFLICT DO NOTHING").bind(nonce,Number(stamp)+60000).run();
  if(!once.meta.changes)throw deny();
  return body;
}
export async function harnessRequest(request,env,services){
  const path=new URL(request.url).pathname,action=path.split("/").at(-1);
  if(request.method!=="POST" || !["claim","advance","renew"].includes(action))return reply({error:"接口不存在。"},404);
  const body=await verify(request,env,path),now=Date.now(),db=env.DB;
  if(action==="claim"){
    const lease=crypto.randomUUID();
    const [,result]=await db.batch([
      db.prepare("INSERT INTO research_harness(name,seen) VALUES('oracle-status',?) ON CONFLICT(name) DO UPDATE SET seen=excluded.seen WHERE seen<excluded.seen-15000").bind(now),
      db.prepare("UPDATE research_jobs SET lease=?,lease_until=?,advancing=0 WHERE id=(SELECT id FROM research_jobs WHERE "+ongoing+" AND lease='' ORDER BY updated LIMIT 1) RETURNING id,generation,step_no AS step,lease").bind(lease,now+leaseMs,now)
    ]);
    return reply({work:result.results[0]||null});
  }
  if(!researchId(body.id) || !researchId(body.lease) || !Number.isSafeInteger(body.generation) || !Number.isSafeInteger(body.step))throw jobError("任务标识无效。");
  const {id,generation,step,lease}=body,args=[now,id,generation,step,lease,now];
  if(action==="renew"){
    const [r]=await db.batch([db.prepare("UPDATE research_jobs SET lease_until=? WHERE "+ownership).bind(now+leaseMs,...args),db.prepare("UPDATE research_harness SET seen=? WHERE name='oracle-status' AND seen<?").bind(now,now-15000)]);
    return reply({renewed:!!r.meta.changes});
  }
  const locked=await db.prepare("UPDATE research_jobs SET advancing=1,lease_until=? WHERE advancing=0 AND "+ownership).bind(now+leaseMs,...args).run();
  if(!locked.meta.changes)return reply({accepted:false});
  // Flush headers immediately. Model startup can exceed an intermediary's idle
  // timeout; each heartbeat keeps the leased Oracle step connection alive.
  const encoder=new TextEncoder();let closed=false,heartbeat;
  return new Response(new ReadableStream({async start(out){
    const send=s=>{if(!closed)out.enqueue(encoder.encode(s));};
    send("\n");heartbeat=setInterval(()=>send("\n"),12000);
    try{
      const more=await researchUnit(env,id,generation,step,services,"oracle-status");
      await db.prepare("UPDATE research_jobs SET lease='',lease_until=0,advancing=0 WHERE id=? AND generation=? AND lease=?").bind(id,generation,lease).run();
      send(JSON.stringify({accepted:true,more})+"\n");
    }catch{
      // The failed lease expires. Reconciliation moves its last committed step
      // to Workflows and fences this execution before retrying.
      send('{"accepted":false,"retry":true}\n');
    }finally{clearInterval(heartbeat);if(!closed)out.close();}
  },cancel(){closed=true;clearInterval(heartbeat);}}),{headers:{"Content-Type":"application/x-ndjson","Cache-Control":"no-store, no-transform"}});
}
