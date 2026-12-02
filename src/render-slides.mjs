import puppeteer from "@cloudflare/puppeteer";

export async function acquireBrowser(binding,signal){
  for(let attempt=0;;attempt++){
    signal.throwIfAborted();
    try{return await puppeteer.launch(binding);}
    catch(error){
      if(attempt>=3 || !/429.*(?:rate limit|too many|concurrent)/i.test(String(error.message)))throw error;
      // The browser-session API exposes the status in its error message, without Retry-After.
      // Allow the documented 20-second acquisition window to elapse before retrying.
      await new Promise((resolve,reject)=>{
        const abort=()=>{clearTimeout(timer);reject(signal.reason);};
        const timer=setTimeout(()=>{signal.removeEventListener("abort",abort);resolve();},Math.min(60000,21000*2**attempt));
        signal.addEventListener("abort",abort,{once:true});
        if(signal.aborted)abort();
      });
    }
  }
}

// The browser only sees our packaged renderer and the current report. Resolve
// assets from this exact Worker version, even on a preview deployment.
export async function renderSlides(env,content,indices,signal){
  signal.throwIfAborted();
  const browser=await acquireBrowser(env.SLIDES_BROWSER,signal);
  const close=()=>browser.close().catch(()=>{});
  signal.addEventListener("abort",close,{once:true});
  try{
    signal.throwIfAborted();
    const page=await browser.newPage();
    await page.setViewport({width:1088,height:612,deviceScaleFactor:1});
    const origin="https://slides.veaix.invalid",entry=origin+"/render";
    const assets=new Set(["/vendor/pptx-viewer.mjs","/vendor/deck-render.mjs","/office/pptxgen.bundle.js"]);
    await page.setRequestInterception(true);
    page.on("request",async request=>{
      try{
        const url=new URL(request.url());
        if(request.url()===entry)return await request.respond({status:200,contentType:"text/html; charset=utf-8",body:'<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}html,body,#page{width:100%;height:100%;margin:0;overflow:hidden;background:white}</style><div id="page"></div>'});
        if(url.origin!==origin || !assets.has(url.pathname))return await request.abort();
        const result=await env.ASSETS.fetch(new Request("https://llm.veaix.com"+url.pathname));
        await request.respond({status:result.status,contentType:"text/javascript",body:new Uint8Array(await result.arrayBuffer())});
      }catch{await request.abort().catch(()=>{});}
    });
    await page.goto(entry,{waitUntil:"domcontentloaded"});
    const images=[];
    for(const version of Array.isArray(content)?content:[content]){
      signal.throwIfAborted();
      await page.evaluate(async (source,moduleURL)=>{
        const {openDeck}=await import(moduleURL);
        window.deck?.destroy?.();
        const host=document.getElementById("page");host.replaceChildren();
        window.deck=await openDeck(source,host);
      },version,"/vendor/deck-render.mjs");
      for(const i of indices){
        signal.throwIfAborted();
        await page.evaluate(async n=>{
          await window.deck.renderSlide(n);await document.fonts.ready;
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        },i);
        images.push("data:image/jpeg;base64,"+await page.screenshot({type:"jpeg",quality:80,encoding:"base64"}));
      }
    }
    return images;
  }finally{signal.removeEventListener("abort",close);await close();}
}
