"""Bounded, cacheable PowerPoint font subsets and verified Met Open Access JPEGs."""
import base64
import hashlib
import http.server
import io
import json
import logging
import os
import re
import struct
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

HERE = Path(__file__).resolve().parent
FONTS = Path(os.environ.get("SLIDE_FONTS", HERE / "fonts"))
CACHE = Path(os.environ.get("STATE_DIRECTORY", "/var/lib/veaix-slide-assets"))
CATALOG = json.loads((HERE / "slide-fonts.json").read_text())
PREFIX = "/veaix-slide-assets/v1/"
VERSION = "eot-4"
font_slot = threading.BoundedSemaphore(1)
art_slots = threading.BoundedSemaphore(3)
probe_slots = threading.BoundedSemaphore(2)

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

def remote(url, limit):
    req = Request(url, headers={"User-Agent": "VEAIX-Slide-Catalog/1.0", "Accept": "*/*"})
    with build_opener(NoRedirect).open(req, timeout=14) as response:
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError("asset too large")
        return data, response.headers.get_content_type()

def get_art(number):
    from PIL import Image
    record = json.loads(remote("https://collectionapi.metmuseum.org/public/collection/v1/objects/" + number, 250000)[0])
    url = record.get("primaryImageSmall") or ""
    if str(record.get("objectID")) != number or record.get("isPublicDomain") is not True or urlsplit(url).netloc != "images.metmuseum.org" or urlsplit(url).scheme != "https":
        raise FileNotFoundError("no open access image")
    jpeg, kind = remote(url, 2_000_000)
    with Image.open(io.BytesIO(jpeg)) as image:
        w, h = image.size
        if kind != "image/jpeg" or image.format != "JPEG" or w*h > 24_000_000:
            raise ValueError("unsupported image")
        image.verify()
    return json.dumps(dict(id=number, w=w, h=h, title=record["title"], artist=record["artistDisplayName"], date=record["objectDate"], accession=record["accessionNumber"], data="data:image/jpeg;base64," + base64.b64encode(jpeg).decode())).encode()

def eot(ttf, font):
    # W3C EOT v2.0.1, an uncompressed sfnt payload with the PowerPoint font wrapper.
    os2=font["OS/2"]
    os_data=font.getTableData("OS/2")
    head = struct.pack("<III", len(ttf), 0x00020001, 0) + os_data[32:42]
    head += struct.pack("<BBIHH", 1, int(bool(os2.fsSelection & 1)), os2.usWeightClass, os2.fsType, 0x504C)
    head += b"".join(struct.pack("<I",getattr(os2,"ulUnicodeRange"+str(i))) for i in range(1,5))
    head += b"".join(struct.pack("<I",getattr(os2,"ulCodePageRange"+str(i),0)) for i in range(1,3))
    tables = struct.unpack_from(">H", ttf, 4)[0]
    for i in range(tables):
        tag, _, offset, _ = struct.unpack_from(">4sIII", ttf, 12 + 16*i)
        if tag == b"head":
            adjustment = struct.unpack_from(">I", ttf, offset + 8)[0]
            break
    head += struct.pack("<I", adjustment) + bytes(16)
    for number in (1,2,5,4):
        value=(font["name"].getDebugName(number) or "").encode("utf-16le")
        head+=struct.pack("<HH",0,len(value))+value
    head+=bytes(4)
    return struct.pack("<I",4+len(head)+len(ttf))+head+ttf

def get_font(family, weight, points):
    directory, *files=CATALOG[family]
    file=files[-1] if len(files)>1 and weight==700 else files[0]
    with TTFont(FONTS/file, lazy=True, recalcTimestamp=False) as font:
        if font["OS/2"].fsType != 0:
            raise ValueError("embedding rights")
        options=subset.Options()
        options.name_IDs=[0,1,2,3,4,5,6,13,14,16,17]
        options.name_languages=[0x409]
        if family in {"Noto Sans SC","Noto Serif SC","LXGW WenKai TC","Ma Shan Zheng","ZCOOL XiaoWei"}:
            options.drop_tables += ["GSUB","GPOS","GDEF","BASE","vhea","vmtx","VORG"]
        cut=subset.Subsetter(options=options)
        cut.populate(unicodes=points)
        cut.subset(font)
        if "fvar" in font:
            axes={ax.axisTag: weight if ax.axisTag=="wght" else ax.defaultValue for ax in font["fvar"].axes}
            instantiateVariableFont(font, axes, inplace=True)
        effective=weight if len(files)>1 or "[" in file else 400
        style="Bold" if effective==700 else "Regular"
        font["OS/2"].usWeightClass=effective
        font["OS/2"].fsSelection=(font["OS/2"].fsSelection & ~0x60) | (0x20 if effective==700 else 0x40)
        font["head"].macStyle=(font["head"].macStyle & ~1) | int(effective==700)
        names=font["name"]
        for n,s in [(1,family),(2,style),(3,family+" "+style),(4,family+" "+style),(6,re.sub(r"[^a-zA-Z0-9]","",family)+"-"+style),(16,family),(17,style),(13,(FONTS/(directory+"-OFL.txt")).read_text("utf-8"))]:
            names.setName(s,n,3,1,0x409)
        out=io.BytesIO()
        font.save(out)
        return eot(out.getvalue(),font)

def cached(key, ttl, build, slot):
    path=CACHE/key
    if path.exists() and time.time()-path.stat().st_mtime<ttl:
        return path.read_bytes()
    if not slot.acquire(timeout=32):
        raise TimeoutError()
    try:
        if path.exists() and time.time()-path.stat().st_mtime<ttl:
            return path.read_bytes()
        data=build()
        temp=CACHE/(key+"."+str(threading.get_ident())+".part")
        temp.write_bytes(data)
        os.replace(temp,path)
        files=sorted((f for f in CACHE.iterdir() if f.is_file() and not f.name.endswith(".part")),key=lambda f:f.stat().st_mtime,reverse=True)
        total=0
        for f in files:
            try:
                total+=f.stat().st_size
                if total>280_000_000:
                    f.unlink(missing_ok=True)
            except FileNotFoundError:
                pass
        return data
    finally:
        slot.release()

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def log_message(self,*args):
        pass
    def reply(self,status,kind,data,headers=None):
        self.send_response(status)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","no-store, no-transform")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.send_header("X-Content-Type-Options","nosniff")
        self.end_headers()
        self.wfile.write(data)
    def art_response(self, data):
        tag = '"' + hashlib.sha256(data).hexdigest() + '"'
        headers = {"ETag":tag,"Accept-Ranges":"bytes"}
        span = re.fullmatch(r"bytes=(\d+)-(\d*)",self.headers.get("Range",""))
        if span and self.headers.get("If-Range",tag)==tag:
            start = int(span[1])
            end = min(len(data)-1,int(span[2])) if span[2] else len(data)-1
            if start>end:
                return self.reply(416,"text/plain",b"",{"Content-Range":"bytes */"+str(len(data))})
            headers["Content-Range"] = f"bytes {start}-{end}/{len(data)}"
            return self.reply(206,"application/json",data[start:end+1],headers)
        self.reply(200,"application/json",data,headers)
    def heartbeat_probe(self):
        if not probe_slots.acquire(blocking=False):
            return self.reply(429,"text/plain",b"probe busy")
        try:
            self.send_response(200)
            self.send_header("Content-Type","text/event-stream")
            self.send_header("Cache-Control","no-store, no-transform")
            self.send_header("Transfer-Encoding","chunked")
            self.end_headers()
            for sequence in range(46):
                if sequence:
                    time.sleep(12)
                data=f"id: {sequence}\ndata: {sequence*12}\n\n".encode()
                self.wfile.write(f"{len(data):X}\r\n".encode()+data+b"\r\n")
                self.wfile.flush()
            self.wfile.write(b"0\r\n\r\n")
        except (BrokenPipeError,ConnectionResetError):
            pass
        finally:
            probe_slots.release()
    def do_GET(self):
        if self.path==PREFIX+"health/stream":
            return self.heartbeat_probe()
        if self.path==PREFIX+"health":
            return self.reply(200,"application/json",json.dumps({"families":len(CATALOG),"version":VERSION}).encode())
        item=re.fullmatch(re.escape(PREFIX)+r"met/([1-9][0-9]{0,7})",self.path)
        if not item:
            return self.reply(404,"text/plain",b"unknown asset")
        try:
            data=cached("met-"+item[1],86400,lambda:get_art(item[1]),art_slots)
            self.art_response(data)
        except FileNotFoundError:
            self.reply(404,"text/plain",b"unavailable")
        except (ConnectionError,BrokenPipeError):
            return
        except Exception as exc:
            logging.warning("art retrieval %s",type(exc).__name__)
            self.reply(503,"text/plain",b"temporarily unavailable")
    def do_POST(self):
        if self.path==PREFIX+"render":
            import http.client
            length=int(self.headers.get("content-length",0))
            ticket=self.headers.get("X-Slide-Ticket","")
            if not 0<length<=4500000 or not re.fullmatch(r"[a-f0-9-]{36}",ticket):
                logging.info("slide capture missing body length or ticket")
                return self.reply(403,"text/plain",b"invalid ticket")
            upstream=http.client.HTTPConnection("127.0.0.1",8094,timeout=110)
            try:
                upstream.request("POST","/render",self.rfile.read(length),{"X-Slide-Ticket":ticket,"Content-Type":"application/json"})
                response=upstream.getresponse()
                logging.info("slide capture upstream HTTP %d",response.status)
                data=response.read(12000000)
                self.send_response(response.status)
                self.send_header("Content-Type","application/json")
                self.send_header("Cache-Control","no-store")
                self.send_header("Content-Length",str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            except (BrokenPipeError,ConnectionResetError):pass
            except OSError:self.reply(503,"text/plain",b"renderer unavailable")
            finally:upstream.close()
            return
        if self.path!=PREFIX+"font":
            return self.reply(404,"text/plain",b"unknown asset")
        try:
            length=int(self.headers.get("content-length",0))
            if not 0<length<=40000:
                return self.reply(413,"text/plain",b"invalid size")
            spec=json.loads(self.rfile.read(length))
            family,weight,points=spec["family"],spec["weight"],spec["points"]
            if family not in CATALOG or weight not in (400,700) or not isinstance(points,list) or not 1<=len(points)<=5000 or any(type(n) is not int or not 32<=n<=0x10ffff or 0xd800<=n<=0xdfff for n in points):
                raise ValueError()
            points=sorted(set(points))
            digest=hashlib.sha256(json.dumps([VERSION,family,weight,points]).encode()).hexdigest()
            data=cached("font-"+digest,30*86400,lambda:get_font(family,weight,points),font_slot)
            self.reply(200,"application/vnd.ms-fontobject",data)
        except (KeyError,TypeError,ValueError):
            self.reply(400,"text/plain",b"invalid font request")
        except (BrokenPipeError,ConnectionResetError):
            return
        except Exception as exc:
            logging.warning("font subset %s",type(exc).__name__)
            self.reply(503,"text/plain",b"temporarily unavailable")

if __name__=="__main__":
    logging.basicConfig(level=logging.INFO,format="%(levelname)s %(message)s")
    CACHE.mkdir(parents=True,exist_ok=True)
    http.server.ThreadingHTTPServer(("127.0.0.1",8093),Handler).serve_forever()
