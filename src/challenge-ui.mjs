const dialog=document.querySelector("#challenge-dialog"), host=document.querySelector("#challenge-widget");
let loader, active;
function loadWidget() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!loader) loader=new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    const callback="veaixTurnstileLoaded";
    const failed=()=>{
      clearTimeout(timer);delete window[callback];script.remove();loader=null;
      reject(new Error("验证组件加载失败，请检查网络后重试。"));
    };
    const timer=setTimeout(failed,15000);
    window[callback]=()=>{clearTimeout(timer);delete window[callback];resolve(window.turnstile);};
    script.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload="+callback;
    script.async=true;script.onerror=failed;
    document.head.append(script);
  });
  return loader;
}
export function challenge(action,sitekey) {
  if (active) return Promise.reject(new Error("请先完成当前验证。"));
  if (!sitekey) return Promise.reject(new Error("验证服务暂不可用，请刷新后重试。"));
  active=true; host.replaceChildren();dialog.showModal();
  return new Promise((resolve,reject)=>{
    let widget,done=false;
    function finish(token,error) {
      if (done) return;
      done=true;active=false;dialog.removeEventListener("close",closed);
      if (widget!==undefined) window.turnstile.remove(widget);
      if (dialog.open) dialog.close();
      if (error) reject(new Error(error)); else resolve(token);
    }
    const closed=()=>finish(null,"已取消验证。");
    dialog.addEventListener("close",closed);
    dialog.querySelector("button").onclick=()=>dialog.close();
    loadWidget().then(api=>{
      if (done) return;
      widget=api.render(host,{sitekey,action,size:"flexible",theme:"auto",
        callback:token=>finish(token),
        "error-callback":()=>{finish(null,"验证失败，请检查网络后重试。");return true;},
        "expired-callback":()=>finish(null,"验证已过期，请重试。")});
    }).catch(e=>finish(null,e.message));
  });
}
