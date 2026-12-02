import {readJSON} from "./shared.mjs";
export const verifyPath="/api/internal/slide-render-ticket";
const origin="https://status.ionacs.com/veaix-slide-assets/v1/render";
const unavailable=(originStatus=503)=>Object.assign(Error("演示稿截图服务暂不可用。"),{status:503,originStatus});
export async function consumeRenderTicket(request,env){
  if(request.method!=="POST")return new Response(null,{status:405});
  const {ticket,digest}=await readJSON(request,400);
  if(!/^[a-f0-9-]{36}$/.test(ticket) || !/^[0-9a-f]{64}$/.test(digest))return new Response(null,{status:403});
  const row=await env.DB.prepare("DELETE FROM slide_render_tickets WHERE id=? AND digest=? AND expires>? RETURNING id").bind(ticket,digest,Date.now()).first();
  return new Response(null,{status:row?204:403,headers:{"Cache-Control":"no-store"}});
}
export async function originSlideImages(env,content,indices,signal,loadArt){
  const versions=Array.isArray(content)?content:[content];
  const unique=new Set(versions.flatMap(s=>Array.from(s.matchAll(/https:\/\/(?:www\.)?metmuseum\.org\/art\/collection\/search\/([1-9]\d{0,7})/g),m=>m[1])));
  const art={};
  for(const id of Array.from(unique).slice(0,12)){
    const response=await loadArt(id);
    if(response?.ok)art[id]=await response.json();
  }
  const body=JSON.stringify({versions,indices,art}),bytes=new TextEncoder().encode(body);
  if(bytes.length>4500000)throw unavailable();
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
  const ticket=crypto.randomUUID();
  // A small Oracle instance renders one batch at a time. Keep the same ticket while it is queued.
  await env.DB.prepare("INSERT INTO slide_render_tickets(id,digest,expires) VALUES(?,?,?)").bind(ticket,digest,Date.now()+480000).run();
  for(let attempt=0;attempt<26;attempt++){
    signal.throwIfAborted();
    const response=await fetch(origin,{method:"POST",headers:{"Content-Type":"application/json","User-Agent":"VEAIX-Slide-Renderer/1.0","X-Slide-Ticket":ticket},body,redirect:"manual",signal});
    if(response.status===429){
      await response.body?.cancel();
      await new Promise(r=>setTimeout(r,Math.min(15000,2500+attempt*2500)+Math.floor(Math.random()*750)));continue;
    }
    if(!response.ok){await response.body?.cancel();throw unavailable(response.status);}
    const images=await response.json();
    if(!Array.isArray(images) || images.length!==versions.length*indices.length || !images.every(v=>typeof v==="string" && v.startsWith("data:image/jpeg;base64,/9j/")))throw unavailable();
    return images;
  }
  throw unavailable();
}
