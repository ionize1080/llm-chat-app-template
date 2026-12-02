import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import {slides,presentation} from "../src/office.mjs";
import {museumArt} from "../src/museum-art.mjs";
import {museumObject} from "../src/slide-design.mjs";
import {vectorSpec} from "../src/slide-vector.mjs";

test("authored curves, theme and click groups survive native PowerPoint export",async()=>{
  const art={caption:"构图研究",shapes:[
    {type:"path",name:"轮廓",d:"M 10 85 C 30 70 80 12 140 26",stroke:"accent"},
    {type:"ellipse",name:"观察点",x:120,y:20,w:8,h:8,step:1}
  ]};
  const content=["# 观察","<!-- veaix-design: folio mulberry book -->","## 观察","导读","## 线条","<!-- veaix-motion: fade by-item -->","~~~veaix-vector",JSON.stringify(art),"~~~","补充观察",""," > Notes: 来源说明"].join("\n");
  const pages=slides(content);assert.equal(pages.length,2);assert.equal(pages[1].design.head,"SimSun");
  assert.equal(pages[1].items[0].vector.shapes.length,2);assert.deepEqual(pages[1].motion,{transition:"fade",build:true});
  assert.equal(vectorSpec({...art,shapes:[{type:"path",d:"M 1 2 L 999 4"}]}),null);
  const ctx={Blob,Uint8Array,ArrayBuffer,TextEncoder,TextDecoder,Promise,setTimeout,clearTimeout,setImmediate,console};
  ctx.window=ctx.self=ctx;vm.createContext(ctx);vm.runInContext(await readFile(new URL("../public/office/pptxgen.bundle.js",import.meta.url),"utf8"),ctx);
  const blob=await presentation(content,ctx.PptxGenJS,ctx.JSZip),zip=await ctx.JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  const xml=await zip.file("ppt/slides/slide2.xml").async("string"),theme=await zip.file("ppt/theme/theme1.xml").async("string");
  assert.match(xml,/<a:cubicBezTo>/);assert.match(xml,/<p:fade\/>/);assert.match(xml,/<p:timing>/);
  const nodes=[...xml.matchAll(/<p:cNvPr id="(\d+)" name="VEAIX reveal (\d+) \|/g)];
  assert.equal(nodes.length,2);for(const n of nodes)assert(xml.includes('<p:spTgt spid="'+n[1]+'"/>'));
  assert.match(theme,/<a:accent1><a:srgbClr val="84345A"/);
  assert.equal(slides("# Old\n## A\nText")[0].design.kind,"classic");
});

test("museum image resolution requires the exact public-domain catalogue object and its official image",async()=>{
  assert.equal(museumObject("https://www.metmuseum.org/art/collection/search/12127"),"12127");
  assert.equal(museumObject("https://example.org/art/collection/search/12127"),null);
  const requests=[];
  const fetcher=async url=>{requests.push(url);return Response.json({objectID:12127,isPublicDomain:false,primaryImageSmall:"https://images.metmuseum.org/example.jpg"});};
  assert.equal((await museumArt("12127",{fetcher})).status,404);assert.equal(requests.length,1);
  const invalidHost=async()=>Response.json({objectID:12127,isPublicDomain:true,primaryImageSmall:"https://example.org/a.jpg"});
  assert.equal((await museumArt("12127",{fetcher:invalidHost})).status,404);
});
