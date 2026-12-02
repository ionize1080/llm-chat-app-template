import {readFile,writeFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import vm from "node:vm";
import {presentation} from "../src/office.mjs";
import {deckFonts,subsetBytes} from "../src/slide-fonts.mjs";
import {coveredPoints} from "../src/slide-cmap.mjs";

export async function exportPresentation(source,destination){
  const bundle=await readFile(new URL("../public/office/pptxgen.bundle.js",import.meta.url),"utf8");
  const ctx={Blob,Uint8Array,ArrayBuffer,TextEncoder,TextDecoder,Promise,setTimeout,clearTimeout,setImmediate,console};
  ctx.window=ctx.self=ctx;vm.createContext(ctx);vm.runInContext(bundle,ctx);
  const origin="https://status.ionacs.com/veaix-slide-assets/v1/";
  const art=async id=>{
    const response=await fetch(origin+"met/"+id,{signal:AbortSignal.timeout(45000)});
    return response.ok?response.json():null;
  };
  const font=async spec=>{
    const response=await fetch(origin+"font",{method:"POST",headers:{"Content-Type":"application/json","User-Agent":"VEAIX-PowerPoint-Export/1"},body:JSON.stringify(spec),signal:AbortSignal.timeout(75000)});
    if(!response.ok)throw Error("Font service returned "+response.status);
    const eot=new Uint8Array(await response.arrayBuffer()),ttf=subsetBytes(eot);
    if(!ttf)throw Error("Invalid embedded font");
    return {...spec,eot,coverage:coveredPoints(ttf,spec.points)};
  };
  const blob=await presentation(source,ctx.PptxGenJS,ctx.JSZip,art,(d,s)=>deckFonts(d,s,font));
  await writeFile(destination,new Uint8Array(await blob.arrayBuffer()));
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [source,destination]=process.argv.slice(2);
  if(!source || !destination)throw Error("Usage: node scripts/export-presentation.mjs source.md deck.pptx");
  await exportPresentation(await readFile(source,"utf8"),destination);
}
