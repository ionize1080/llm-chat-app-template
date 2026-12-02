import {acquireBrowser} from "./render-slides.mjs";
const origin="https://print.veaix.invalid";
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="/katex.css"><link rel="stylesheet" href="/document-print.css"><body></body></html>';
export async function printDocument(env,source,signal) {
  const browser=await acquireBrowser(env.SLIDES_BROWSER,signal);
  const close=()=>browser.close().catch(()=>{});
  signal.addEventListener("abort",close,{once:true});
  try{
    signal.throwIfAborted();
    const page=await browser.newPage();
    await page.setRequestInterception(true);
    page.on("request",async req=>{
      try{
        const url=new URL(req.url());
        if(url.origin!==origin)return await req.abort();
        if(url.pathname==="/")return await req.respond({status:200,contentType:"text/html; charset=utf-8",body:html});
        if(!/^\/(?:vendor\/(?:document-print\.mjs|pdf-(?:Regular|Bold)\.otf)|(?:document-print|katex)\.css|fonts\/KaTeX_[a-zA-Z0-9_-]+\.woff2)$/.test(url.pathname))return await req.abort();
        const r=await env.ASSETS.fetch(new Request("https://llm.veaix.com"+url.pathname));
        await req.respond({status:r.status,contentType:r.headers.get("content-type")||"application/octet-stream",body:new Uint8Array(await r.arrayBuffer())});
      }catch{await req.abort().catch(()=>{});}
    });
    await page.goto(origin+"/",{waitUntil:"load"});
    await page.emulateMediaType("print");
    await page.evaluate(async (text,entry)=>{const {typeset}=await import(entry);await typeset(text);},source,"/vendor/document-print.mjs");
    const pdf=await page.pdf({format:"A4",printBackground:true,displayHeaderFooter:true,headerTemplate:"<span></span>",
      footerTemplate:'<div style="width:100%;text-align:right;padding:0 17mm;font:9px Arial;color:#53685f"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      margin:{top:"17mm",right:"17mm",bottom:"19mm",left:"17mm"}});
    return new Response(pdf,{headers:{"content-type":"application/pdf","cache-control":"private, no-store"}});
  }finally{signal.removeEventListener("abort",close);await close();}
}
