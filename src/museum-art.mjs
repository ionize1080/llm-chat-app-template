// Only the museum's own Open Access catalogue can select the image URL.
// JPEG bytes and catalogue metadata travel together so an exported picture
// can be identified even when the presentation is opened offline.
const maxImageBytes=2_000_000;
function dimensions(bytes){
  if(bytes[0]!==0xff || bytes[1]!==0xd8)return null;
  for(let i=2;i+8<bytes.length;){
    if(bytes[i++]!==0xff)return null;
    while(bytes[i]===0xff)i++;
    const marker=bytes[i++],size=bytes[i]*256+bytes[i+1];
    if(size<2 || i+size>bytes.length || marker===0xda)return null;
    if([0xc0,0xc1,0xc2].includes(marker) && size>=8){
      const h=bytes[i+3]*256+bytes[i+4],w=bytes[i+5]*256+bytes[i+6];
      return w && h && w*h<=24_000_000?{w,h}:null;
    }
    i+=size;
  }
  return null;
}
function unavailable(status){return Response.json({error:"馆藏图像暂不可用。"},{status,headers:{"Cache-Control":"no-store"}});}
export async function museumArt(id,{fetcher=fetch,cache,signal,relay}={}){
  if(!/^[1-9]\d{0,7}$/.test(id))return unavailable(404);
  const cacheKey=new Request("https://llm.veaix.com/api/slide-art/met/"+id);
  const hit=await cache?.match(cacheKey);
  if(hit)return hit;
  if(relay){
    const timeout=AbortSignal.timeout(22000);
    const result=await relay(id,signal?AbortSignal.any([signal,timeout]):timeout).catch(()=>null);
    if(result){if(cache)await cache.put(cacheKey,result.clone()).catch(()=>{});return result;}
  }
  const timeout=AbortSignal.timeout(14000);
  const options={redirect:"manual",signal:signal?AbortSignal.any([signal,timeout]):timeout};
  try{
    const catalog=await fetcher("https://collectionapi.metmuseum.org/public/collection/v1/objects/"+id,options);
    if(!catalog.ok)return unavailable(catalog.status===404?404:502);
    const work=await catalog.json();
    if(String(work.objectID)!==id || work.isPublicDomain!==true || !work.primaryImageSmall)return unavailable(404);
    const image=new URL(work.primaryImageSmall);
    if(image.origin!=="https://images.metmuseum.org" || image.username || image.password)return unavailable(404);
    const response=await fetcher(image.href,options);
    if(!response.ok || !/^image\/jpeg(?:;|$)/i.test(response.headers.get("content-type")||"") || Number(response.headers.get("content-length"))>maxImageBytes)return unavailable(502);
    const reader=response.body.getReader(),chunks=[];let length=0;
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      length+=value.byteLength;
      if(length>maxImageBytes){await reader.cancel();return unavailable(502);}
      chunks.push(value);
    }
    const bytes=new Uint8Array(length);let offset=0,raw="";
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    const size=dimensions(bytes);if(!size)return unavailable(502);
    for(let i=0;i<length;i+=0x4000)raw+=String.fromCharCode(...bytes.subarray(i,i+0x4000));
    const result=Response.json({id,...size,title:work.title,artist:work.artistDisplayName,date:work.objectDate,
      accession:work.accessionNumber,data:"data:image/jpeg;base64,"+btoa(raw)},
      {headers:{"Cache-Control":"public, max-age=86400","X-Content-Type-Options":"nosniff"}});
    if(cache)await cache.put(cacheKey,result.clone()).catch(()=>{});
    return result;
  }catch{return unavailable(502);}
}
