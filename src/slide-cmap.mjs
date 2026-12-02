// Resolve the Unicode cmap that desktop PowerPoint and browsers use in an embedded sfnt.
export function coveredPoints(bytes,points){
  if(!bytes || bytes.length<12)return null;
  const b=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u16=p=>b.getUint16(p),u32=p=>b.getUint32(p);
  try{
    let cmap;
    for(let i=0;i<u16(4);i++){
      const pos=12+16*i;if(u32(pos)===0x636d6170){cmap=u32(pos+8);break;}
    }
    if(cmap===undefined)return null;
    const maps=[];
    for(let i=0;i<u16(cmap+2);i++){
      const p=cmap+4+i*8,platform=u16(p),encoding=u16(p+2),offset=cmap+u32(p+4);
      if(platform!==0 && !(platform===3 && [1,10].includes(encoding)))continue;
      const format=u16(offset);
      if([4,12].includes(format) && !maps.some(m=>m.offset===offset))maps.push({format,offset});
    }
    function has(cp,{offset:o,format}){
      const groups=format===12?u32(o+12):u16(o+6)/2;
      if(format===4 && cp>65535)return false;
      let lo=0,hi=groups;
      while(lo<hi){
        const mid=(lo+hi)>>>1,end=format===12?u32(o+20+12*mid):u16(o+14+2*mid);
        if(end<cp)lo=mid+1;else hi=mid;
      }
      if(lo===groups)return false;
      if(format===12){
        const p=o+16+12*lo,start=u32(p);
        return cp>=start && u32(p+8)+cp-start>0;
      }
      const start=u16(o+16+2*(groups+lo));
      if(cp<start)return false;
      const delta=u16(o+16+2*(2*groups+lo)),p=o+16+2*(3*groups+lo),offset=u16(p);
      const glyph=offset?u16(p+offset+2*(cp-start)):cp;
      return (!offset || glyph!==0) && ((glyph+delta)&65535)!==0;
    }
    return maps.length?new Set(points.filter(cp=>maps.some(m=>has(cp,m)))):null;
  }catch{return null;}
}
export function cssRanges(points){
  const ranges=[];
  for(const n of points){
    const last=ranges.at(-1);
    if(last && last[1]+1===n)last[1]=n;else ranges.push([n,n]);
  }
  return ranges.map(([a,b])=>"U+"+a.toString(16)+(a===b?"":"-"+b.toString(16))).join(",");
}
export function titleTypeface(text,design,faces){
  const needed=Array.from(text).filter(c=>/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60]/u.test(c)).map(c=>c.codePointAt(0));
  if(!needed.length || design.head===design.body)return design.head;
  const cmap=family=>(faces.find(f=>f.family===family && f.weight===700)||faces.find(f=>f.family===family))?.coverage;
  const head=cmap(design.head),body=cmap(design.body);
  return head && body && needed.some(cp=>!head.has(cp)) && needed.every(cp=>body.has(cp))?design.body:design.head;
}
