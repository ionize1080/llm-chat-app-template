// Only this fixed shell is served over HTTP. The artwork stays in the tab.
// Its srcdoc inherits frame-src 'none' from the shell, including on navigation.
// Skip pointer capture by decorative, rotated or overlapping boxes in generated diagrams.
const decorative = '<style>:where([aria-hidden="true"]:not(a,button,input,select,textarea,canvas,[tabindex],[role],[contenteditable],[onclick]):not(:has(a,button,input,select,textarea,canvas,[tabindex],[role],[contenteditable],[onclick]))){pointer-events:none}</style>';
const measure=decorative+`<script>(()=>{
  let last=0, frame=0;
  function update(){
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>{
      const body=document.body, root=document.documentElement;
      const overflow=root.scrollHeight>innerHeight+1?root.scrollHeight:0;
      const height=Math.ceil(Math.max(overflow,body.scrollHeight+body.offsetTop,body.getBoundingClientRect().bottom+scrollY));
      if(height===last)return;
      last=height;parent.postMessage({veaixHeight:height},"*");
    });
  }
  new ResizeObserver(update).observe(document.body);
  addEventListener("load",update);document.fonts?.ready.then(update);update();
})();</script>`;
const shell = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>html{color-scheme:light dark}html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block;overflow:hidden}</style>
<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="作品内容"></iframe>
<script>
if (parent !== window) {
  const channel = new MessageChannel();
  channel.port1.onmessage = ({data}) => {
    channel.port1.close();
    const frame=document.querySelector("iframe");
    if(typeof data==="string"){frame.srcdoc=data;return;}
    if(!data || data.autosize!==true || typeof data.html!=="string")return;
    addEventListener("message",e=>{
      if(e.source!==frame.contentWindow || e.origin!=="null" || !Number.isFinite(e.data?.veaixHeight))return;
      parent.postMessage({veaixInlineHeight:Math.max(160,Math.min(1400,Math.ceil(e.data.veaixHeight)))},new URL(location.href).origin);
    });
    frame.srcdoc=data.html+${JSON.stringify(measure).replaceAll("<","\\u003c")};
  };
  parent.postMessage("veaix-preview-ready", new URL(location.href).origin, [channel.port2]);
}
</script></html>`;

export function previewHeaders(scripts) {
  return {
    "Content-Type":"text/html; charset=utf-8",
    "Content-Security-Policy":"sandbox allow-scripts; default-src 'none'; script-src "+scripts+"; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; frame-src 'none'; connect-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
    "Referrer-Policy":"no-referrer",
    "X-Content-Type-Options":"nosniff",
    "X-DNS-Prefetch-Control":"off",
    "Permissions-Policy":"camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=(), clipboard-write=(), payment=(), usb=()",
    "Cache-Control":"no-store"
  };
}
export function previewShell() {
  return new Response(shell, {headers:previewHeaders("'unsafe-inline'")});
}
