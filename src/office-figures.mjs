// Both series names and labels come from model output. Only emit geometry from
// validated chartSpec numbers, and escape all text placed into SVG.
export const escapeXml=value=>String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"})[c]);
const colors=["#28645d","#ad543b","#66568d","#976a18","#376d9d","#8d466b"];
export function chartFigure(chart) {
  const {labels,series,type}=chart, w=860,left=84,right=830,top=35,bottom=240;
  const vals=series.flatMap(s=>s.values).filter(Number.isFinite);
  let low=Math.min(...vals),high=Math.max(...vals);
  if(type!=="line"){low=Math.min(0,low);high=Math.max(0,high);}
  if(high===low){const pad=Math.abs(high)*.05||1;low-=pad;high+=pad;}
  const y=v=>bottom-(v-low)/(high-low)*(bottom-top),step=(right-left)/labels.length;
  const x=i=>type==="bar"?left+(i+.5)*step:left+i*(right-left)/Math.max(1,labels.length-1);
  const fmt=new Intl.NumberFormat("en",{maximumSignificantDigits:4});
  const parts=[], legendsPerRow=3,h=296+Math.ceil(series.length/legendsPerRow)*26;
  const label=(x,y,s,anchor="start",size=15)=>'<text x="'+x+'" y="'+y+'" font-size="'+size+'" text-anchor="'+anchor+'">'+escapeXml(s)+'</text>';
  for(let i=0;i<=4;i++){
    const v=low+(high-low)*i/4,yy=y(v);
    parts.push('<path d="M'+left+' '+yy+'H'+right+'" stroke="#d6dedb"/>',label(left-10,yy+5,fmt.format(v),"end",13));
  }
  const tickEvery=Math.max(1,Math.ceil(labels.length/6));
  labels.forEach((s,i)=>{if(i%tickEvery===0 || (i===labels.length-1 && (i%tickEvery)*2>=tickEvery))
    parts.push(label(x(i),bottom+23,[...s].length>15?[...s].slice(0,14).join("")+"…":s,i===0?"start":i===labels.length-1?"end":"middle",14));});
  series.forEach((s,j)=>{
    const color=colors[j%colors.length];let points=[];
    const flush=()=>{
      if(!points.length)return;
      const line=points.map(([xx,yy],i)=>(i?"L":"M")+xx+" "+yy).join(" ");
      if(type==="area")parts.push('<path d="'+line+' L'+points.at(-1)[0]+' '+y(0)+' L'+points[0][0]+' '+y(0)+'Z" fill="'+color+'" fill-opacity=".15"/>');
      parts.push('<path d="'+line+'" fill="none" stroke="'+color+'" stroke-width="3"/>');
      if(points.length===1)parts.push('<circle cx="'+points[0][0]+'" cy="'+points[0][1]+'" r="3" fill="'+color+'"/>');
      points=[];
    };
    s.values.forEach((v,i)=>{
      if(v===null){flush();return;}
      if(type==="bar"){
        const width=step*.75/series.length;
        parts.push('<rect x="'+(x(i)-step*.375+j*width)+'" y="'+Math.min(y(0),y(v))+'" width="'+width+'" height="'+Math.abs(y(v)-y(0))+'" fill="'+color+'"/>');
      }else points.push([x(i),y(v)]);
    });
    flush();
    const xx=left+(j%legendsPerRow)*244,yy=285+Math.floor(j/legendsPerRow)*26;
    parts.push('<rect x="'+xx+'" y="'+(yy-10)+'" width="13" height="10" fill="'+color+'"/>',label(xx+20,yy,[...s.name].slice(0,19).join("")));
  });
  return {width:w,height:h,svg:'<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'" font-family="Arial, Microsoft YaHei, sans-serif" fill="#203a35">'+label(left,19,chart.unit,"start",15)+parts.join("")+'</svg>'};
}
export function columnFractions(rows){
  const weights=rows[0].map((_,i)=>{
    const lengths=rows.map(r=>[...(r[i]||[]).map(run=>run.text).join("")].reduce((n,c)=>n+(c.charCodeAt(0)>255?1.8:1),0)).sort((a,b)=>a-b);
    return Math.sqrt(Math.max(5,Math.min(75,lengths[Math.floor(lengths.length*.85)])));
  });
  const total=weights.reduce((a,b)=>a+b,0);
  return weights.map(x=>x/total);
}
