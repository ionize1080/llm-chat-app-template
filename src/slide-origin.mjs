import {slideFontFamilies} from "./slide-design.mjs";
const origin="https://status.ionacs.com/veaix-slide-assets/v1/";
const netFailures=new Set([408,429,500,502,503,504,520,522,524,530]);
// Both operations are content reads. A retry repeats the same request after a lost body.
export async function originAsset(path,options,limit,fetcher=fetch){
  let parts=[],offset=0,etag="",total=0;
  const resumable=!options.method || options.method==="GET";
  for(let attempt=0;attempt<3;attempt++){
    options.signal?.throwIfAborted();
    try {
      const headers=new Headers(options.headers);
      headers.set("User-Agent","VEAIX-Slide-Renderer/1.0");
      if(resumable)headers.set("Accept-Encoding","identity");
      if(resumable && offset && etag){headers.set("Range","bytes="+offset+"-");headers.set("If-Range",etag);}
      const response=await fetcher(origin+path,{...options,headers,redirect:"manual"});
      if(!netFailures.has(response.status)){
        if(!response.ok)return new Response(null,{status:response.status});
        if(response.status===206){
          const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("Content-Range")||"");
          if(!range || Number(range[1])!==offset || Number(range[3])!==total || response.headers.get("ETag")!==etag){
            parts=[];offset=0;etag="";total=0;await response.body?.cancel();continue;
          }
        }else{
          parts=[];offset=0;
          total=response.headers.get("Content-Encoding")?0:Number(response.headers.get("Content-Length"))||0;
          etag=resumable && total?response.headers.get("ETag")||"":"";
        }
        if(total>limit){await response.body?.cancel();return new Response(null,{status:502});}
        const reader=response.body.getReader();
        try{
          for(;;){
            const {value,done}=await reader.read();if(done)break;
            offset+=value.byteLength;
            if(offset>limit){await reader.cancel();return new Response(null,{status:502});}
            parts.push(value);
          }
        }finally{reader.releaseLock();}
        if(total && offset!==total)throw Error("Incomplete slide asset");
        return new Response(new Blob(parts),{headers:{"Content-Type":response.headers.get("Content-Type")||"application/octet-stream"}});
      }
      await response.body?.cancel();
    }catch(error){if(options.signal?.aborted)throw error;}
    if(attempt<2)await new Promise(r=>setTimeout(r,250*2**attempt));
  }
  return new Response(null,{status:503});
}
export async function slideFont(spec,signal,cache,onMiss){
  const {family,weight,points}=spec||{};
  if(!slideFontFamilies.has(family)||![400,700].includes(weight)||!Array.isArray(points)||!points.length||points.length>5000||
    points.some(n=>!Number.isInteger(n)||n<32||n>0x10ffff||(n>=0xd800&&n<=0xdfff)))return new Response(null,{status:400});
  const body=JSON.stringify({family,weight,points:[...new Set(points)].sort((a,b)=>a-b)});
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(body));
  const key=new Request("https://llm.veaix.com/internal/font-v4/"+Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join(""));
  const cached=await cache?.match(key);if(cached)return cached;
  if(onMiss)await onMiss();
  const result=await originAsset("font",{method:"POST",headers:{"Content-Type":"application/json"},body,signal},4_000_000);
  if(result.ok){
    result.headers.set("Cache-Control","public, max-age=86400");
    result.headers.set("X-Content-Type-Options","nosniff");
    if(cache)await cache.put(key,result.clone()).catch(()=>{});
  }
  return result;
}
export async function tunnelArtwork(id,signal){
  const response=await originAsset("met/"+id,{signal},2_800_000);
  if(!response.ok)return null;
  const work=await response.json();
  if(work.id!==id || !Number.isInteger(work.w) || !Number.isInteger(work.h) || work.w<=0 || work.h<=0 || work.w*work.h>24_000_000 || typeof work.data!=="string" || !work.data.startsWith("data:image/jpeg;base64,/9j/"))return null;
  return Response.json(work,{headers:{"Cache-Control":"public, max-age=86400","X-Content-Type-Options":"nosniff"}});
}
