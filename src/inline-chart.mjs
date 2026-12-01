const caption=(value,max=80)=>typeof value==="string"?value.trim().slice(0,max):"";
export function chartSpec(input){
  if(!input || !["line","area","bar"].includes(input.type) || !Array.isArray(input.labels) || !input.labels.length || input.labels.length>160 || !Array.isArray(input.series) || !input.series.length || input.series.length>12)return null;
  const labels=input.labels.map(v=>caption(String(v),60)),series=[];
  for(const item of input.series){
    if(!item || !Array.isArray(item.values) || item.values.length!==labels.length || !item.values.every(n=>n===null || typeof n==="number" && Number.isFinite(n) && Math.abs(n)<=1e15))return null;
    series.push({name:caption(item.name)||"系列 "+(series.length+1),values:item.values});
  }
  if(!series.some(s=>s.values.some(n=>n!==null)))return null;
  return {type:input.type,title:caption(input.title)||"数据图表",unit:caption(input.unit,20),labels,series};
}
// This function is embedded in the downloadable, self-contained chart.
function drawChart(){
  const data=JSON.parse(document.getElementById("values").textContent);
  const $=id=>document.getElementById(id),svg=$("plot"),legend=$("legend"),readout=$("value"),S="http://www.w3.org/2000/svg";
  const colors=["#20635e","#b54d32","#75609d","#996d14","#387ba0","#ba517a","#396b41","#675a48","#37539e","#70455d","#54702e","#9a603c"];
  const shown=new Set(data.series.map((_,i)=>i)),fmt=new Intl.NumberFormat(undefined,{maximumSignificantDigits:5});
  const value=n=>n===null?"—":fmt.format(n);
  const mark=(tag,attrs,txt)=>{const n=document.createElementNS(S,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(txt!==undefined)n.textContent=txt;return n;};
  $("heading").textContent=data.title;
  svg.setAttribute("aria-label",data.title);let selected=0,guide;
  const top=24,bottom=190,N=data.labels.length;
  let width=0,left=50,right=600;
  const x=i=>data.type==="bar"?left+(i+.5)*(right-left)/N:left+(N===1?.5:i/(N-1))*(right-left);
  function show(i){
    selected=Math.max(0,Math.min(N-1,i));if(guide){guide.setAttribute("x1",x(selected));guide.setAttribute("x2",x(selected));}
    readout.textContent=[data.labels[selected],...Array.from(shown,j=>data.series[j].name+" "+value(data.series[j].values[selected])+(data.unit?" "+data.unit:""))].join("  ·  ");
  }
  function paint(){
    width=Math.max(160,Math.round(svg.getBoundingClientRect().width));
    left=width<420?46:66;right=width-16;svg.setAttribute("viewBox","0 0 "+width+" 222");
    svg.replaceChildren();const nums=[...shown].flatMap(k=>data.series[k].values.filter(n=>n!==null));
    let low=Math.min(0,...nums),high=Math.max(0,...nums);if(low===high)high=low+1;
    const rawStep=(high-low)/4,base=10**Math.floor(Math.log10(rawStep))||rawStep;
    const step=([1,2,2.5,5,10].find(n=>n*base>=rawStep)||10)*base;
    if(step>0 && Number.isFinite(step)){low=Math.floor(low/step)*step;high=Math.ceil(high/step)*step;}
    const intervals=Math.max(1,Math.min(8,Math.round((high-low)/step)||1));
    const y=n=>bottom-(n-low)/(high-low)*(bottom-top);
    for(let i=0;i<=intervals;i++){const n=low+i*(high-low)/intervals,at=y(n);
      svg.append(mark("line",{x1:left,x2:right,y1:at,y2:at,stroke:"#dce1dc"}),mark("text",{x:left-9,y:at+4,"text-anchor":"end"},value(n)));}
    if(data.unit)svg.append(mark("text",{x:left-8,y:13,"text-anchor":"end"},data.unit));
    const ticks=Math.max(2,Math.min(7,Math.floor((right-left)/55)));
    const stride=Math.max(1,Math.ceil(N/ticks));data.labels.forEach((label,i)=>{if(i%stride===0 || i===N-1 && (N-1)%stride>stride/2)svg.append(mark("text",{x:x(i),y:bottom+20,"text-anchor":i===N-1?"end":i===0?"start":"middle"},label.length>14?label.slice(0,12)+"…":label));});
    let order=0;for(const j of shown){
      const values=data.series[j].values,color=colors[j%colors.length];let points=[];
      const segment=()=>{if(!points.length)return;const path=points.map((p,i)=>(i?"L":"M")+p.join(" ")).join(" ");
        if(data.type==="area")svg.append(mark("path",{d:path+" L"+points.at(-1)[0]+" "+y(0)+" L"+points[0][0]+" "+y(0)+" Z",fill:color,opacity:.13}));
        svg.append(mark("path",{d:path,fill:"none",stroke:color,"stroke-width":3,"stroke-linecap":"round","stroke-linejoin":"round"}));
        if(N<=32 || points.length===1)for(const p of points)svg.append(mark("circle",{cx:p[0],cy:p[1],r:3.4,fill:color}));points=[];};
      values.forEach((n,i)=>{if(n===null){segment();return;}
        if(data.type==="bar"){const group=(right-left)/N*.78,bw=group/shown.size;
          svg.append(mark("rect",{x:x(i)-group/2+order*bw,y:Math.min(y(0),y(n)),width:Math.max(.5,bw-1),height:Math.abs(y(n)-y(0)),fill:color,rx:1}));}
        else points.push([x(i),y(n)]);});
      segment();order++;
    }
    guide=mark("line",{y1:top,y2:bottom,stroke:"#6a7770","stroke-dasharray":"3 4","pointer-events":"none"});svg.append(guide);show(selected);
  }
  data.series.forEach((s,i)=>{const b=document.createElement("button");b.type="button";b.textContent=s.name;b.style.setProperty("--series",colors[i%colors.length]);b.setAttribute("aria-pressed","true");b.onclick=()=>{if(shown.has(i)){if(shown.size===1)return;shown.delete(i);}else shown.add(i);b.setAttribute("aria-pressed",String(shown.has(i)));paint();};legend.append(b);});
  function pointer(e){const box=svg.getBoundingClientRect(),p=(e.clientX-box.left)*width/box.width;show(data.type==="bar"?Math.floor((p-left)/(right-left)*N):Math.round((p-left)/(right-left)*Math.max(N-1,0)));}
  svg.addEventListener("pointermove",pointer);svg.addEventListener("pointerdown",pointer);
  svg.onkeydown=e=>{if(["ArrowLeft","ArrowRight","Home","End"].includes(e.key)){e.preventDefault();show(e.key==="Home"?0:e.key==="End"?N-1:selected+(e.key==="ArrowRight"?1:-1));}};
  const table=$("table");
  function row(values,head){const tr=document.createElement("tr");for(const s of values){const c=document.createElement(head?"th":"td");c.textContent=s;tr.append(c);}table.append(tr);}
  row(["类别",...data.series.map(s=>s.name)],true);data.labels.forEach((l,i)=>row([l,...data.series.map(s=>value(s.values[i]))],false));paint();
  new ResizeObserver(()=>{if(Math.round(svg.getBoundingClientRect().width)!==width)paint();}).observe(svg);
}
export function chartDocument(data){
  const raw=JSON.stringify(data).replaceAll("<","\\u003c");
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>数据图表</title><style>*{box-sizing:border-box}body{margin:0;padding:14px 18px;font:14px/1.45 system-ui,"Microsoft YaHei",sans-serif;color:#233a35;background:#fffcf7}h2{font-size:18px;margin:0 0 9px}#legend{display:flex;gap:6px;flex-wrap:wrap}button,summary{cursor:pointer;font:inherit}button{background:transparent;border:1px solid #cdd4ce;border-radius:20px;color:inherit;padding:3px 10px}button:before{content:"";display:inline-block;background:var(--series);width:9px;height:9px;border-radius:50%;margin-right:5px}button[aria-pressed=false]{opacity:.55}svg{display:block;width:100%;height:222px;touch-action:pan-y}svg text{font-size:12px;fill:#53635d}#value{min-height:24px;font-variant-numeric:tabular-nums}details{font-size:13px;color:#42534c;margin-top:5px}table{border-collapse:collapse;width:100%;margin-top:8px}td,th{padding:5px;border-bottom:1px solid #cfd6d0;text-align:left}@media(prefers-reduced-motion:no-preference){svg path,svg rect{animation:appear .3s ease-out}@keyframes appear{from{opacity:.2}to{opacity:1}}}</style><h2 id="heading"></h2><div id="legend"></div><svg id="plot" viewBox="0 0 620 222" tabindex="0" role="group" aria-describedby="value" preserveAspectRatio="none"></svg><div id="value" aria-live="polite"></div><details><summary>查看数据</summary><table id="table"></table></details><script type="application/json" id="values">'+raw+'</script><script>('+drawChart.toString()+')();</script></html>';
}
