import {presentation} from "./office.mjs";
import {deckFonts} from "./slide-fonts.mjs";
import {slideTypeLabels,withSlideType} from "./slide-design.mjs";
function preferenceKey(content){
  let hash=2166136261;
  for(let i=0;i<content.length;i++)hash=Math.imul(hash^content.charCodeAt(i),16777619);
  return "veaix:ppt-type:"+content.length+":"+(hash>>>0).toString(36);
}
const typeChoices=new Map();
const revisions=new Map();
export function deckDraft(content,replacement){
  const key=preferenceKey(content)+":draft";
  if(replacement!==undefined){
    revisions.set(key,replacement);
    try{if(replacement!==content)localStorage.setItem(key,replacement);else localStorage.removeItem(key);}catch{}
    return replacement;
  }
  try{return revisions.get(key)??localStorage.getItem(key)??content;}catch{return revisions.get(key)??content;}
}
export function deckTypeChoice(content,type){
  const key=preferenceKey(content);
  if(type!==undefined){
    type=Object.hasOwn(slideTypeLabels,type)?type:"";
    typeChoices.set(key,type);
    try{if(type)localStorage.setItem(key,type);else localStorage.removeItem(key);}catch{}
    return type;
  }
  try{return typeChoices.get(key)??localStorage.getItem(key)??"";}catch{return typeChoices.get(key)||"";}
}
let loading;
export function office() {
  if (!loading) loading=new Promise((resolve,reject)=>{
    const script=document.createElement("script"); script.src="/office/pptxgen.bundle.js";
    script.onload=resolve; script.onerror=()=>{ loading=null;script.remove();reject(new Error("文件组件加载失败，请重试。")); };
    document.head.append(script);
  });
  return loading;
}
let current;
let fonts;
function slideFonts(){
  if(!fonts)fonts=new Promise(resolve=>{
    const link=document.createElement("link");link.rel="stylesheet";link.href="/vendor/slide-fonts.css";
    link.onload=resolve;link.onerror=()=>{fonts=undefined;link.remove();resolve();};document.head.append(link);
  });
  return fonts;
}
export function pptxFile(content){
  content=withSlideType(deckDraft(content),deckTypeChoice(content));
  if(current?.content===content)return current.blob;
  const entry={content,blob:office().then(()=>presentation(content,window.PptxGenJS,window.JSZip,undefined,deckFonts))};
  current=entry;
  entry.blob.catch(()=>{if(current===entry)current=undefined;});
  return entry.blob;
}
export async function openDeck(content,host){
  const [{PptxViewer,RECOMMENDED_ZIP_LIMITS},blob]=await Promise.all([import("/vendor/pptx-viewer.mjs"),pptxFile(content),slideFonts()]);
  return PptxViewer.open(await blob.arrayBuffer(),host,{renderMode:"slide",fitMode:"contain",externalMedia:"block",pdfjs:false,zipLimits:RECOMMENDED_ZIP_LIMITS});
}
