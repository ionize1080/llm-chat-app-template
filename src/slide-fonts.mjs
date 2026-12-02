import {coveredPoints,cssRanges} from "./slide-cmap.mjs";
const pending=new Map();
const browserFaces=new Map();
export function subsetBytes(eot){
  if(!(eot instanceof Uint8Array)||eot.length<90)return null;
  const header=new DataView(eot.buffer,eot.byteOffset,eot.byteLength);
  const size=header.getUint32(4,true);
  if(header.getUint32(0,true)!==eot.length || header.getUint16(34,true)!==0x504c || size<12 || size>eot.length-80)return null;
  const font=eot.slice(eot.length-size);
  return font[0]===0 && font[1]===1 && font[2]===0 && font[3]===0?font:null;
}
async function fontRequest(spec){
  const key=JSON.stringify(spec);
  if(!pending.has(key)){
    const task=(async()=>{
      const response=await fetch("/api/slide-font",{method:"POST",headers:{"Content-Type":"application/json"},body:key,signal:AbortSignal.timeout(65000)});
      if(!response.ok)throw Error("字体暂不可用");
      const eot=new Uint8Array(await response.arrayBuffer()),sfnt=subsetBytes(eot);
      if(!sfnt)throw Error("字体数据不完整");
      const coverage=coveredPoints(sfnt,spec.points);
      if(typeof FontFace!=="undefined" && document.fonts && !browserFaces.has(key)){
        const descriptors={weight:String(spec.weight),...(coverage?.size?{unicodeRange:cssRanges(coverage)}:{})};
        const face=await new FontFace(spec.family,sfnt,descriptors).load().catch(()=>null);
        if(!face)return {...spec,eot,coverage};
        document.fonts.add(face);browserFaces.set(key,face);
        if(browserFaces.size>32){const oldest=browserFaces.keys().next().value;document.fonts.delete(browserFaces.get(oldest));browserFaces.delete(oldest);}
      }
      return {...spec,eot,coverage};
    })();
    pending.set(key,task);
    task.catch(()=>pending.delete(key));
    if(pending.size>32)pending.delete(pending.keys().next().value);
  }
  return pending.get(key);
}
export async function deckFonts(design,content,request=fontRequest){
  const ascii=Array.from({length:95},(_,i)=>32+i);
  const values=[...new Set([...ascii,...Array.from(content+"来源打开馆藏记录查看原作，。；：—·•",c=>c.codePointAt(0)).filter(n=>n>=32 && !(n>=0xd800 && n<=0xdfff))])].sort((a,b)=>a-b);
  // Avoid claiming to cover a deck whose entire character set cannot be represented.
  if(values.length>5000)throw Error("这份演示稿超过单一字体子集的字符上限。请分卷或减少长篇附录。");
  const latin=values.filter(n=>n<0x2e80 || (n>=0x1d400 && n<=0x1d7ff));
  const specs=[];
  for(const family of new Set([design.head,design.body,design.latin])){
    const weights=["Ma Shan Zheng","ZCOOL XiaoWei","ZCOOL QingKe HuangYou","ZCOOL KuaiLe","Long Cang"].includes(family)?[400]:[400,700];
    for(const weight of weights)specs.push({family,weight,points:family===design.latin?latin:values});
  }
  const result=[];
  for(let i=0;i<specs.length;i+=2){
    const batch=await Promise.allSettled(specs.slice(i,i+2).map(request));
    for(const [j,item] of batch.entries()){
      if(item.status==="fulfilled" && item.value){result.push(item.value);continue;}
      // Retry only the missing subset; an incomplete archive can silently mix CJK glyphs.
      await new Promise(resolve=>setTimeout(resolve,650));
      const face=await request(specs[i+j]);
      if(!face)throw Error("演示稿字体仍在准备，请重新打开预览。");
      result.push(face);
    }
  }
  return result;
}
export async function embedSlideFonts(zip,faces){
  if(!faces.length)return;
  const get=path=>zip.file(path).async("string");
  const [pres,rels,types]=await Promise.all([get("ppt/presentation.xml"),get("ppt/_rels/presentation.xml.rels"),get("[Content_Types].xml")]);
  const grouped=new Map();let relationships="";
  for(const {family,weight,eot} of faces){
    const number=Array.from(grouped.values()).reduce((sum,items)=>sum+items.length,0)+1;
    const id="veaixFont"+number,path="fonts/typeface"+number+".fntdata";
    zip.file("ppt/"+path,eot);
    relationships+='<Relationship Id="'+id+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="'+path+'"/>';
    if(!grouped.has(family))grouped.set(family,[]);
    grouped.get(family).push('<p:'+(weight===700?'bold':'regular')+' r:id="'+id+'"/>');
  }
  const embedded="<p:embeddedFontLst>"+Array.from(grouped,([family,variants])=>'<p:embeddedFont><p:font typeface="'+family+'"/>'+variants.join("")+"</p:embeddedFont>").join("")+"</p:embeddedFontLst>";
  const withFlags=pres.replace(/<p:presentation\b[^>]*>/,root=>root.replace(/\s+(?:embedTrueTypeFonts|saveSubsetFonts)="[^"]*"/g,"").replace(/>$/,' embedTrueTypeFonts="1" saveSubsetFonts="1">'));
  zip.file("ppt/presentation.xml",withFlags.replace(/(<p:(?:custShowLst|photoAlbum|custDataLst|kinsoku|defaultTextStyle|modifyVerifier|extLst)\b|<\/p:presentation>)/,embedded+"$1"));
  zip.file("ppt/_rels/presentation.xml.rels",rels.replace("</Relationships>",relationships+"</Relationships>"));
  zip.file("[Content_Types].xml",types.replace("</Types>",'<Default Extension="fntdata" ContentType="application/x-fontdata"/></Types>'));
}
