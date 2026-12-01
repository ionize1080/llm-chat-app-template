// Only this fixed shell is served over HTTP. The artwork stays in the tab.
// Its srcdoc inherits frame-src 'none' from the shell, including on navigation.
const shell = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block;overflow:hidden}</style>
<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" title="作品内容"></iframe>
<script>
if (parent !== window) {
  const channel = new MessageChannel();
  channel.port1.onmessage = ({data}) => {
    channel.port1.close();
    if (typeof data !== "string") return;
    document.querySelector("iframe").srcdoc = data;
  };
  parent.postMessage("veaix-preview-ready", new URL(location.href).origin, [channel.port2]);
}
</script></html>`;

export function previewShell() {
  return new Response(shell, {headers:{
    "Content-Type":"text/html; charset=utf-8",
    "Content-Security-Policy":"sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; frame-src 'none'; connect-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
    "Referrer-Policy":"no-referrer",
    "X-Content-Type-Options":"nosniff",
    "X-DNS-Prefetch-Control":"off",
    "Permissions-Policy":"camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=(), clipboard-write=(), payment=(), usb=()",
    "Cache-Control":"no-store"
  }});
}
