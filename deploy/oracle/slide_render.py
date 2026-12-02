"""Render signed presentation jobs with the site's bundled PowerPoint viewer in headless Chromium."""
import base64
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
import mimetypes
from pathlib import Path
import re
import threading
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from playwright.sync_api import sync_playwright

ASSETS = Path("/opt/veaix-slide-render/public")
ORIGIN = "https://llm.veaix.com"
LOCAL = "http://127.0.0.1:8093/veaix-slide-assets/v1/font"
LOCK = threading.BoundedSemaphore(1)
FILES = {"/vendor/slide-fonts.css","/vendor/deck-render.mjs","/vendor/pptx-viewer.mjs","/office/pptxgen.bundle.js","/vendor/pdf-Regular.otf","/vendor/pdf-Bold.otf"}
DOC = '<!doctype html><meta charset=utf-8><style>*{box-sizing:border-box}html,body,#page{margin:0;width:100%;height:100%;overflow:hidden;background:white}</style><div id=page></div>'

def images(payload):
    versions, indices, art = payload["versions"],payload["indices"],payload["art"]
    if not (1<=len(versions)<=2 and all(isinstance(v,str) and len(v)<=240000 for v in versions) and 1<=len(indices)<=12 and all(type(i) is int and 0<=i<1000 for i in indices) and isinstance(art,dict)):
        raise ValueError("invalid slides")
    def route(request_route):
        request = request_route.request
        u = urlsplit(request.url)
        if u.scheme!="https" or u.netloc!="llm.veaix.com":return request_route.abort()
        if u.path=="/render":return request_route.fulfill(content_type="text/html; charset=utf-8",body=DOC)
        if u.path in FILES or re.fullmatch(r"/vendor/slide-serif/noto-serif-sc-[a-z0-9-]+\.woff2",u.path):
            asset=ASSETS/u.path[1:]
            if not asset.is_file():return request_route.abort()
            typ="text/javascript" if asset.suffix in {".js",".mjs"} else (mimetypes.guess_type(asset.name)[0] or "application/octet-stream")
            return request_route.fulfill(path=asset,content_type=typ)
        if u.path=="/api/slide-font" and request.method=="POST":
            try:
                spec=request.post_data.encode()
                with urlopen(Request(LOCAL,data=spec,headers={"Content-Type":"application/json"}),timeout=60) as font:
                    return request_route.fulfill(body=font.read(4000000),content_type="application/vnd.ms-fontobject")
            except OSError:return request_route.fulfill(status=503,body="font unavailable")
        obj=re.fullmatch(r"/api/slide-art/met/([1-9]\d{0,7})",u.path)
        if obj and obj[1] in art:return request_route.fulfill(content_type="application/json",body=json.dumps(art[obj[1]]))
        return request_route.fulfill(status=404,body="")
    result=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(args=["--disable-dev-shm-usage","--disable-gpu","--renderer-process-limit=1"])
        try:
            page=browser.new_page(viewport={"width":1088,"height":612},device_scale_factor=1,service_workers="block")
            page.set_default_timeout(60000)
            page.route("**/*",route)
            page.goto(ORIGIN+"/render",wait_until="domcontentloaded")
            for source in versions:
                page.evaluate("""async source => {
                  const {openDeck}=await import('/vendor/deck-render.mjs');
                  window.deck?.destroy();
                  const host=document.getElementById('page');host.replaceChildren();
                  window.deck=await openDeck(source,host);
                }""",source)
                for index in indices:
                    page.evaluate("""async i => {await window.deck.renderSlide(i); await document.fonts.ready; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));}""",index)
                    result.append("data:image/jpeg;base64,"+base64.b64encode(page.screenshot(type="jpeg",quality=78)).decode("ascii"))
        finally:browser.close()
    return json.dumps(result,separators=(",",":")).encode()

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def reply(self,status,body=b"",kind="application/json"):
        self.send_response(status)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        self.reply(200 if self.path=="/healthz" else 404,b"{}")
    def do_POST(self):
        if self.path!="/render":return self.reply(404)
        length=int(self.headers.get("Content-Length","0"))
        ticket=self.headers.get("X-Slide-Ticket","")
        if not 0<length<=4500000 or not re.fullmatch(r"[a-f0-9-]{36}",ticket):return self.reply(403)
        if not LOCK.acquire(blocking=False):return self.reply(429)
        try:
            body=self.rfile.read(length)
            auth=json.dumps({"ticket":ticket,"digest":hashlib.sha256(body).hexdigest()}).encode()
            req=Request(ORIGIN+"/api/internal/slide-render-ticket",data=auth,headers={"Content-Type":"application/json","User-Agent":"VEAIX-Render/1"})
            try:
                with urlopen(req,timeout=10) as approval:
                    if approval.status!=204:return self.reply(403)
            except HTTPError as error:
                logging.warning("Capture ticket exchange returned HTTP %d",error.code)
                return self.reply(403)
            deck=json.loads(body)
            output=images(deck)
            logging.info("Rendered %d presentation frames",len(deck["indices"])*len(deck["versions"]))
            self.reply(200,output)
        except (BrokenPipeError,ConnectionResetError):pass
        except Exception as error:
            logging.warning("Presentation renderer: %s",type(error).__name__)
            self.reply(503)
        finally:LOCK.release()

if __name__=="__main__":
    logging.basicConfig(level=logging.INFO,format="%(levelname)s %(message)s")
    ThreadingHTTPServer(("127.0.0.1",8094),Handler).serve_forever()
