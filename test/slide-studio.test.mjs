import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import {slides,presentation,slideGeometry} from "../src/office.mjs";
test("a short standalone table has readable projection type and margins",()=>{
  const page=slides("# 阅读实验\n## 对照表\n|组别|天数|结果|\n|---|---|---|\n|甲|3|通过|\n|乙|5|通过|")[0];
  const box=slideGeometry(page,0).items[0];
  assert.equal(box.fontSize,21);assert(box.w<10);assert(box.h>=1.8);
});
import {museumArt} from "../src/museum-art.mjs";
import {museumObject,withSlideType} from "../src/slide-design.mjs";
import {originAsset} from "../src/slide-origin.mjs";
import {deckFonts} from "../src/slide-fonts.mjs";
import {vectorBackdrop,vectorSpec} from "../src/slide-vector.mjs";
test("binomial probabilities remain legible when TeX operators touch numerical values",()=>{
  const source=String.raw`# 检验
## 检验
$$p=2\sum_{k=7}^{12}\frac{\binom{12}{k}}{2^{12}}=\frac{2\times1586}{4096}\approx0.774$$`;
  const line=slides(source)[0].items[0].text;
  assert.match(line,/Σ.*C\(12,k\).*2¹².*2×1586.*≈0\.774/);
  assert.doesNotMatch(line,/\\|\$\$/);
});
test("film diagrams retain low-key lighting and legible light text on the intended field",()=>{
  const d={ink:"202328",paper:"FFFFFF"};
  const source={caption:"镜头",shapes:[{type:"text",text:"6 s",x:20,y:20,fill:"#EDE6D8"}]};
  assert.equal(vectorBackdrop(vectorSpec(source),d),d.ink);
  assert.equal(vectorBackdrop(vectorSpec({...source,background:"#162536"}),d),"162536");
  source.shapes.unshift({type:"rect",x:0,y:0,w:160,h:100,fill:"#20272E"});
  assert.equal(vectorBackdrop(vectorSpec(source),d),null);
});

test("authored curves, theme and click groups survive native PowerPoint export",async()=>{
  const art={caption:"构图研究",shapes:[
    {type:"path",name:"轮廓",d:"M 10 85 C 30 70 80 12 140 26",stroke:"accent"},
    {type:"ellipse",name:"观察点",x:120,y:20,w:8,h:8,step:1}
  ]};
  const content=["# 观察","<!-- veaix-design: folio mulberry book -->","## 观察","导读","## 线条","<!-- veaix-motion: fade by-item -->","~~~veaix-vector",JSON.stringify(art),"~~~","补充观察",""," > Notes: 来源说明"].join("\n");
  const pages=slides(content);assert.equal(pages.length,2);assert.equal(pages[1].design.head,"Noto Serif SC");
  assert.equal(pages[1].items[0].vector.shapes.length,2);assert.deepEqual(pages[1].motion,{transition:"fade",build:true});
  assert.equal(vectorSpec({...art,shapes:[{type:"path",d:"M 1 2 L 999 4"}]}),null);
  const ctx={Blob,Uint8Array,ArrayBuffer,TextEncoder,TextDecoder,Promise,setTimeout,clearTimeout,setImmediate,console};
  ctx.window=ctx.self=ctx;vm.createContext(ctx);vm.runInContext(await readFile(new URL("../public/office/pptxgen.bundle.js",import.meta.url),"utf8"),ctx);
  const fonts=(d,s)=>deckFonts(d,s,async spec=>({...spec,eot:new Uint8Array([1,2,3])}));
  const blob=await presentation(content,ctx.PptxGenJS,ctx.JSZip,undefined,fonts),zip=await ctx.JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  const root=await zip.file("ppt/presentation.xml").async("string");
  assert.equal(root.match(/saveSubsetFonts=/g).length,1);
  assert.equal(root.match(/<p:embeddedFont>/g).length,2);
  assert.equal(Object.keys(zip.files).filter(name=>/\.fntdata$/.test(name)).length,4);
  const changeType=withSlideType(content,"editorial");
  assert.equal(slides(changeType).length,pages.length);assert.equal(slides(changeType)[0].design.body,"Noto Sans SC");
  const xml=await zip.file("ppt/slides/slide2.xml").async("string"),theme=await zip.file("ppt/theme/theme1.xml").async("string");
  assert.match(xml,/<a:cubicBezTo>/);assert.match(xml,/<p:fade\/>/);assert.match(xml,/<p:timing>/);
  const nodes=[...xml.matchAll(/<p:cNvPr id="(\d+)" name="VEAIX reveal (\d+) \|/g)];
  assert.equal(nodes.length,2);for(const n of nodes)assert(xml.includes('<p:spTgt spid="'+n[1]+'"/>'));
  assert.match(theme,/<a:accent1><a:srgbClr val="84345A"/);
  assert.equal(slides("# Old\n## A\nText")[0].design.kind,"classic");
});

test("dense musical notation keeps its native labels and explicit reveal steps without a motion header",()=>{
  const notation={caption:"拍号与重音",shapes:Array.from({length:54},(_,i)=>({type:"text",x:2+(i%12)*12,y:7+Math.floor(i/12)*14,text:String(i%6+1),step:i===2?1:0}))};
  const source=["# 节奏","<!-- veaix-design: folio graphite book -->","## 节奏","入门","## 重音","~~~veaix-vector",JSON.stringify(notation),"~~~"].join("\n");
  const second=slides(source)[1];assert.equal(second.items[0].vector.shapes.length,54);assert.equal(second.motion.build,true);
  assert.equal(second.items[0].vector.shapes[2].step,1);assert(second.items[0].vector.shapes.every(s=>s.w>0 && s.h>0));
});
test("use one coherent CJK headline face and preserve sparse glyph descriptors",async()=>{
  const {coveredPoints,titleTypeface,cssRanges}=await import("../src/slide-cmap.mjs");
  const {subsetBytes}=await import("../src/slide-fonts.mjs");
  const fixture=new Uint8Array(await readFile(new URL("./fixtures/presentation-font.eot",import.meta.url)));
  const cmap=coveredPoints(subsetBytes(fixture),[65,66,0x26000]);assert(cmap instanceof Set);assert(!cmap.has(0x26000));
  assert.equal(cssRanges([65,66,67,100]),"U+41-43,U+64");
  const faces=[{family:"Display",weight:400,coverage:new Set([0x8349])},{family:"Body",weight:700,coverage:new Set([0x8349,0x5e3d])}];
  assert.equal(titleTypeface("草帽",{head:"Display",body:"Body"},faces),"Body");
});
test("director choices survive synthesis and missing optional plans preserve previous decks",async()=>{
  const {applyPlannedStyle}=await import("../src/slide-direction.mjs");
  const source="# 标题\n<!-- veaix-design: report cobalt modern -->\n## 标题\n正文";
  const changed=applyPlannedStyle(source,{family:"gallery",palette:"graphite",pairing:"sketch",coverLayout:"poster"});
  assert.equal(slides(changed)[0].design.head,"Long Cang");assert.equal(slides(changed)[0].coverMode,"poster");
  assert.equal(applyPlannedStyle(source,{}),source);
});

test("resume only matching object bytes after loss, using a strong ETag and byte range",async()=>{
  let calls=0;const source=new Uint8Array([1,2,3,4]);
  const fetcher=async(_url,options)=>{
    assert.equal(options.redirect,"manual");
    if(!calls++){
      return new Response(new Uint8Array([1,2]),{headers:{"Content-Length":"4",ETag:'"revision"'}});
    }
    assert.equal(options.headers.get("Range"),"bytes=2-");assert.equal(options.headers.get("If-Range"),'"revision"');
    return new Response(source.slice(2),{status:206,headers:{"Content-Range":"bytes 2-3/4",ETag:'"revision"'}});
  };
  const data=await originAsset("met/12127",{},10,fetcher);
  assert.deepEqual(new Uint8Array(await data.arrayBuffer()),source);assert.equal(calls,2);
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
