const caption=(value,max=80)=>typeof value==="string"?value.trim().slice(0,max):"";
export function chartSpec(input){
  const type=/^(?:grouped[-_ ]?bar|grouped[-_ ]?column|column)$/i.test(input?.type || "")?"bar":input?.type;
  if(!input || !["line","area","bar"].includes(type) || !Array.isArray(input.labels) || !input.labels.length || input.labels.length>160 || !Array.isArray(input.series) || !input.series.length || input.series.length>12)return null;
  const labels=input.labels.map(v=>caption(String(v),60)),series=[];
  for(const item of input.series){
    if(!item || !Array.isArray(item.values) || item.values.length!==labels.length || !item.values.every(n=>n===null || typeof n==="number" && Number.isFinite(n) && Math.abs(n)<=1e15))return null;
    series.push({name:caption(item.name)||"系列 "+(series.length+1),values:item.values});
  }
  if(!series.some(s=>s.values.some(n=>n!==null)))return null;
  return {type,title:caption(input.title)||"数据图表",unit:caption(input.unit,20),labels,series};
}
// This function is embedded in the downloadable, self-contained chart.
function drawChart(){
  const data=JSON.parse(document.getElementById("values").textContent);
  const $=id=>document.getElementById(id),svg=$("plot"),legend=$("legend"),readout=$("value"),S="http://www.w3.org/2000/svg";
  const light=["#20635e","#b54d32","#75609d","#996d14","#387ba0","#ba517a","#396b41","#675a48","#37539e","#70455d","#54702e","#9a603c"];
  const dark=["#80bfb1","#ed9876","#b7a2d9","#ddbe70","#89bdd6","#e6a0bb","#a6c995","#c3b19c","#91a9dd","#d7a6c1","#b5c58c","#d4af85"];
  const preference=matchMedia("(prefers-color-scheme:dark)");
  let colors=preference.matches?dark:light;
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
    const category=document.createElement("strong");category.textContent=data.labels[selected];readout.replaceChildren(category);
    for(const j of shown){
      const part=document.createElement("span");part.textContent=data.series[j].name+" "+value(data.series[j].values[selected])+(data.unit?" "+data.unit:"");readout.append(" ",part);
    }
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
      svg.append(mark("line",{x1:left,x2:right,y1:at,y2:at,stroke:"var(--rule)"}),mark("text",{x:left-9,y:at+4,"text-anchor":"end"},value(n)));}
    if(data.unit)svg.append(mark("text",{x:left-8,y:13,"text-anchor":"end"},data.unit));
    const labelWidth=Math.min(118,Math.max(44,...data.labels.map(s=>Array.from(s).reduce((w,ch)=>w+(ch.charCodeAt(0)>255?12:7),12))));
    const ticks=Math.max(2,Math.min(8,Math.floor((right-left)/labelWidth)));
    const stride=Math.max(1,Math.ceil(N/ticks));data.labels.forEach((label,i)=>{if(i%stride===0 || i===N-1 && (N-1)%stride>stride/2)svg.append(mark("text",{x:x(i),y:bottom+20,"text-anchor":data.type==="bar"?"middle":i===N-1?"end":i===0?"start":"middle"},label.length>14?label.slice(0,12)+"…":label));});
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
  preference.addEventListener("change",()=>{
    colors=preference.matches?dark:light;
    Array.from(legend.children).forEach((b,i)=>b.style.setProperty("--series",colors[i%colors.length]));paint();
  });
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
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>数据图表</title><style>
*{box-sizing:border-box}html{color-scheme:light dark;--ink:#30332f;--muted:#585e58;--paper:#fffdf9;--rule:#dbded7;--tint:#f3f2ec}
@media(prefers-color-scheme:dark){html{--ink:#eeede7;--muted:#c4c5bb;--paper:#262723;--rule:#454840;--tint:#32342e}}
body{margin:0;padding:14px clamp(10px,3vw,20px);background:var(--paper);color:var(--ink);font:14px/1.5 system-ui,"Microsoft YaHei",sans-serif}
h2{font-size:18px;margin:0 0 10px}#legend{display:flex;gap:3px 12px;flex-wrap:wrap}button,summary{color:inherit;cursor:pointer;font:inherit}
button{display:inline-flex;align-items:center;gap:6px;background:transparent;border:0;border-radius:6px;padding:5px 4px;font-size:13px;min-height:32px}
button:before{content:"";background:var(--series);width:11px;height:3px;border-radius:2px}button[aria-pressed=false]{text-decoration:line-through;color:var(--muted)}button[aria-pressed=false]:before{background:var(--rule)}
button:hover,summary:hover{background:var(--tint)}:focus-visible{outline:2px solid #b36346;outline-offset:2px}
#plot{display:block;width:100%;height:222px;touch-action:pan-y}#plot text{font-size:12px;fill:var(--muted)}
#value{display:flex;align-items:baseline;gap:2px 12px;flex-wrap:wrap;min-height:32px;padding:6px 0;font-size:13px;font-variant-numeric:tabular-nums}details{font-size:13px;color:var(--muted);border-top:1px solid var(--rule);margin-top:4px;padding-top:4px}
summary{list-style:none;display:inline-flex;align-items:center;gap:7px;min-height:32px;border-radius:5px;padding:3px 6px}summary::-webkit-details-marker{display:none}
summary svg{width:14px;height:14px;flex:none}details[open]>summary svg{transform:rotate(90deg)}@media(prefers-reduced-motion:no-preference){summary svg{transition:transform .14s ease-out}}
.scroll{overflow:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}td,th{padding:7px;border-bottom:1px solid var(--rule);text-align:right}td:first-child,th:first-child{text-align:left}th{color:var(--ink)}
</style><h2 id="heading"></h2><div id="legend"></div><svg id="plot" viewBox="0 0 620 222" tabindex="0" role="group" aria-describedby="value" preserveAspectRatio="none"></svg><div id="value" aria-live="polite"></div><details><summary><svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 3.5 4.5 4.5L6 12.5"/></svg>查看数据</summary><div class="scroll"><table id="table"></table></div></details><script type="application/json" id="values">${raw}</script><script>(${drawChart.toString()})();</script></html>`;
}
