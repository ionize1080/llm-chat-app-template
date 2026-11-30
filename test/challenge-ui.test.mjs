import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
test("lazy Turnstile loading renders via the explicit SDK callback and discards the used widget",async()=>{
  const listeners=new Map(),host={replaceChildren(){}},button={};
  const dialog={open:false,showModal(){this.open=true;},close(){this.open=false;listeners.get("close")?.();},
    addEventListener:(n,f)=>listeners.set(n,f),removeEventListener:n=>listeners.delete(n),querySelector:()=>button};
  let removed=false,renderCount=0;
  const window={};
  const document={querySelector:s=>s==="#challenge-dialog"?dialog:host,createElement:()=>({}),
    head:{append(script){
      const url=new URL(script.src);
      assert.equal(url.origin,"https://challenges.cloudflare.com");
      assert.equal(url.searchParams.get("render"),"explicit");
      assert.equal(script.async,true);
      window.turnstile={render(container,config){assert.equal(container,host);assert.equal(config.action,"guest_chat");renderCount++;queueMicrotask(()=>config.callback("proof"));return "widget";},
        remove(id){assert.equal(id,"widget");removed=true;}};
      window[url.searchParams.get("onload")]();
    }}};
  const code=await readFile(new URL("../src/challenge-ui.mjs",import.meta.url),"utf8");
  const context=vm.createContext({document,window,setTimeout,clearTimeout});
  const challenge=vm.runInContext(code.replace("export function challenge","function challenge")+"\nchallenge",context);
  assert.equal(await challenge("guest_chat","public-widget"),"proof");
  assert.equal(renderCount,1);assert.equal(removed,true);assert.equal(dialog.open,false);
});
