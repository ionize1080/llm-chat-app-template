import {readDiagram, projection, positioned} from "./diagram-scene.mjs";
import {renderMathHTML} from "./math-markdown.mjs";
import {mathToken,escapedAt} from "./math-tokens.mjs";
import {icon} from "./icons.mjs";

const svgNS = "http://www.w3.org/2000/svg";
const svgNode = tag => document.createElementNS(svgNS,tag);
const color = name => name === "none" ? "none" : "var(--diagram-"+name+")";
const tags = {point:"circle",plot:"path",label:"foreignObject",label3d:"foreignObject",sphere3d:"circle",disk3d:"path",line3d:"line",polygon3d:"polygon",polyline3d:"polyline"};
let sequence = 0;

function diagramDefinitions(defs) {
  const prefix = "veaix-diagram-"+(++sequence)+"-";
  const ids = new Map();
  return (kind,paint) => {
    const key = kind+"-"+paint, id = prefix+key;
    if (!ids.has(key)) {
      const node = svgNode(kind === "arrow" ? "marker" : "radialGradient");
      node.id = id;
      if (kind === "arrow") {
        for (const [name,value] of Object.entries({viewBox:"0 0 8 8",refX:7,refY:4,markerWidth:6,markerHeight:6,orient:"auto-start-reverse"})) node.setAttribute(name,value);
        const path = svgNode("path");
        path.setAttribute("d","M1 1L7 4L1 7"); path.setAttribute("fill","none");
        path.setAttribute("stroke",color(paint)); path.setAttribute("stroke-width","1.3");
        node.append(path);
      } else {
        node.setAttribute("cx","32%"); node.setAttribute("cy","26%"); node.setAttribute("r","80%");
        for (const [offset,shade] of [["0%","color-mix(in srgb, "+color(paint)+" 56%, white)"],["55%",color(paint)],["100%","color-mix(in srgb, "+color(paint)+" 78%, black)"]]) {
          const stop = svgNode("stop"); stop.setAttribute("offset",offset); stop.setAttribute("stop-color",shade); node.append(stop);
        }
      }
      defs.append(node); ids.set(key,id);
    }
    return "url(#"+id+")";
  };
}

function mathLabel(tex) {
  const span = document.createElement("span");
  span.innerHTML = renderMathHTML({tex});
  return span;
}

function diagramCaption(content) {
  const caption=document.createElement("figcaption");
  let plain=0;
  for(let i=0;i<content.length;i++){
    if ((content[i]!=="$" && content[i]!=="\\") || escapedAt(content,i)) continue;
    const token=mathToken(content.slice(i));
    if(!token || token.pending) continue;
    caption.append(content.slice(plain,i),mathLabel(token.text));
    i+=token.raw.length-1; plain=i+1;
  }
  caption.append(content.slice(plain));
  return caption;
}

function drawingNode(element, unit, definition) {
  const node = svgNode(tags[element.type] || element.type);
  if (element.type === "label" || element.type === "label3d") {
    node.setAttribute("width","1"); node.setAttribute("height","1"); node.setAttribute("overflow","visible");
    const label = element.tex ? mathLabel(element.tex) : document.createElement("span");
    if (!element.tex) label.textContent = element.text;
    if (element.value!==undefined) {
      const number=document.createElement("span");number.className="diagram-label-value";label.append(number);
    }
    label.className = "diagram-label";
    label.dataset.anchor = element.anchor;
    label.style.color = color(element.fill === "none" ? element.stroke : element.fill);
    node.append(label);
  } else {
    node.setAttribute("vector-effect","non-scaling-stroke");
    node.setAttribute("stroke",color(element.stroke));
    node.setAttribute("stroke-width",element.strokeWidth);
    node.setAttribute("fill",element.type === "sphere3d" && element.fill !== "none" ? definition("sphere",element.fill) : color(element.fill));
    node.setAttribute("fill-opacity",element.fillOpacity);
    if (element.type === "disk3d") node.setAttribute("fill-rule","evenodd");
    if (element.dashed) node.setAttribute("stroke-dasharray","4 4");
    if (element.type === "point") node.setAttribute("r",2.7*unit);
    if (element.arrow) {
      const marker = definition("arrow",element.stroke);
      if (element.arrow !== "end") node.setAttribute("marker-start",marker);
      if (element.arrow !== "start") node.setAttribute("marker-end",marker);
    }
  }
  return node;
}

function playback(figure, parameter, update) {
  const controls = document.createElement("div"), play = document.createElement("button");
  const input = document.createElement("input"), readout = document.createElement("output");
  const label = document.createElement("label"), value = document.createElement("span");
  controls.className = "diagram-controls"; play.type = "button";
  input.type = "range"; input.min = "0"; input.max = "1000"; input.step = "1";
  const {min,max} = parameter;
  input.value = String(Math.round(1000*(parameter.value-min)/(max-min)));
  input.setAttribute("aria-label","调节参数 "+parameter.label);
  readout.setAttribute("aria-live","off");
  readout.append(mathLabel(parameter.label)," = ",value);
  label.append(input,readout); controls.append(play,label); figure.append(controls);
  const logStep=Math.log10(max-min)-3, magnitude=Math.max(Math.abs(min),Math.abs(max));
  const digits=Math.max(0,Math.ceil(-logStep)),precision=Math.max(1,Math.min(15,1+Math.ceil(Math.log10(magnitude)-logStep)));
  const scientific=digits>6 || magnitude>=1e7;
  const display = new Intl.NumberFormat(undefined,scientific ? {notation:"scientific",maximumSignificantDigits:precision} :
    {useGrouping:false,maximumFractionDigits:digits});
  // Reserve space once for a signed value with the slider's full precision.
  const integerChars=String(Math.ceil(magnitude)).length;
  value.className="diagram-value";
  value.style.width=(scientific ? precision+7 : integerChars+(min<0?1:0)+(digits?digits+1:0)+.5)+"ch";
  let frame = 0;
  function button(playing) {
    play.title = playing ? "暂停演示" : "播放演示";
    play.setAttribute("aria-label",play.title); play.innerHTML = icon(playing ? "pause" : "play");
  }
  function paint(t) {
    value.textContent = display.format(t); input.setAttribute("aria-valuetext",value.textContent);
    update(t);
  }
  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0; button(false);
  }
  input.oninput = () => { stop(); paint(min+(max-min)*Number(input.value)/1000); };
  play.onclick = () => {
    if (frame) { stop(); return; }
    const start = performance.now(), at = Number(input.value) === 1000 ? 0 : Number(input.value)/1000;
    button(true);
    const advance = now => {
      if (!figure.isConnected || document.hidden) { stop(); return; }
      const fraction = Math.min(1,at+(now-start)/8000);
      input.value = String(Math.round(fraction*1000)); paint(min+(max-min)*Number(input.value)/1000);
      if (fraction < 1) frame = requestAnimationFrame(advance); else stop();
    };
    frame = requestAnimationFrame(advance);
  };
  button(false); paint(parameter.value);
  return stop;
}

function rotateDrawing(svg, rotate) {
  svg.tabIndex = 0; svg.classList.add("diagram-rotatable");
  svg.setAttribute("aria-description","左右拖动或使用方向键旋转；Home 键复位。");
  let drag = null;
  svg.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    svg.setPointerCapture(event.pointerId); drag = [event.clientX,event.clientY];
  };
  svg.onpointermove = event => {
    if (!drag || !event.isPrimary) return;
    rotate((event.clientX-drag[0])*0.012,(event.clientY-drag[1])*0.012);
    drag = [event.clientX,event.clientY];
  };
  svg.onlostpointercapture = () => { drag = null; };
  svg.onkeydown = event => {
    const direction = {ArrowLeft:[-0.15,0],ArrowRight:[0.15,0],ArrowUp:[0,-0.15],ArrowDown:[0,0.15]};
    if (event.key === "Home") rotate(0,0,true);
    else if (Object.hasOwn(direction,event.key)) rotate(...direction[event.key]);
    else return;
    event.preventDefault();
  };
}

// Keep the author's alignment. Only move a label when it would leave the
// drawing or cover another label. All measurements here are SVG user units.
function placeLabels(labels,box) {
  const [left,top,width,height] = box, placed = [];
  for (const shape of labels) {
    if (!shape.position || !shape.size) continue;
    const {element,node,size:[w,h]} = shape, {x,y} = shape.position.attrs;
    const shift = element.anchor === "start" ? 0 : element.anchor === "end" ? w : w/2;
    const inset = h*0.13;
    const x0 = Math.max(left+inset,Math.min(left+width-inset-w,x-shift));
    const y0 = (shape.centerY ?? y)-h/2;
    let best;
    for (const dy of [0,-h*.85,h*.85,-h*1.6,h*1.6]) {
      const y1 = Math.max(top+inset,Math.min(top+height-inset-h,y0+dy));
      const r = {left:x0,right:x0+w,top:y1,bottom:y1+h};
      let score = Math.abs(y1-y0)*h*0.2;
      for (const p of placed) score += Math.max(0,Math.min(p.right,r.right)-Math.max(p.left,r.left)+inset)*
        Math.max(0,Math.min(p.bottom,r.bottom)-Math.max(p.top,r.top)+inset);
      if (!best || score < best.score) best = {r,score};
      if (!score) break;
    }
    node.setAttribute("x",best.r.left+shift); node.setAttribute("y",best.r.top+h/2);
    placed.push(best.r);
  }
}

function fitSpatialScene(scene) {
  if (!scene.camera || !scene.elements.every(el=>el.world && el.world.every(p=>p.every(Number.isFinite)) && (el.attrs.r===undefined || Number.isFinite(el.attrs.r)))) return;
  const extent = Math.max(...scene.elements.map(el=>Math.max(...el.world.map(p=>Math.hypot(...p)))+(el.attrs.r||0)));
  const [left,top,w,h] = scene.viewBox,[x,y] = scene.camera.origin;
  const space = Math.min(x-left,left+w-x,y-top,top+h-y);
  if (extent>0 && space>0) scene.camera.scale = Math.max(scene.camera.scale,Math.min(1.8*scene.camera.scale,space*0.78/extent));
}

export function mountDiagram(figure, source, draft=false) {
  figure.dataset.mounted = "true";
  const scene = typeof source==="string" ? readDiagram(source) : source;
  if (!scene) {
    const message = document.createElement("span"); message.className = "visual-wait";
    message.textContent = "这幅示意图的数据不完整，无法显示。"; figure.append(message); return;
  }
  const svg = svgNode("svg"), defs = svgNode("defs"), world = svgNode("g");
  const definition = diagramDefinitions(defs), [, ,width,height] = scene.viewBox;
  const displayWidth = Math.min(660,Math.max(290,scene.camera ? width : width*1.6),390*width/height);
  const unit = width/displayWidth;
  figure.style.maxWidth = (scene.caption ? Math.max(480,displayWidth) : displayWidth)+"px";
  svg.style.maxWidth=displayWidth+"px";
  svg.classList.add("diagram-drawing");
  svg.setAttribute("viewBox",scene.viewBox.join(" ")); svg.setAttribute("width",width); svg.setAttribute("height",height);
  svg.style.fontSize = (16*unit)+"px"; svg.setAttribute("role","img"); svg.setAttribute("aria-label",scene.title);
  svg.append(defs); figure.append(svg);
  const shapes = scene.elements.map(element => {
    const node = drawingNode(element,unit,definition);
    if (element.world && !world.parentNode) svg.append(world);
    (element.world ? world : svg).append(node);
    return {element,node,readout:node.querySelector(".diagram-label-value"),
      dynamic:!!element.world || typeof element.value==="function" || Object.values(element.attrs).some(v => typeof v === "function")};
  });
  const labels = shapes.filter(shape=>shape.node.localName==="foreignObject");
  const worldLabels = svgNode("g");
  if (scene.camera) {
    fitSpatialScene(scene);
    svg.append(worldLabels);
    for (const shape of labels) if (shape.element.world) worldLabels.append(shape.node);
  }
  let t = scene.parameter?.value ?? 0, yaw = 0, pitch = 0, first = true;
  function paint(value) {
    t = value;
    const project = scene.camera && projection(scene.camera,t,yaw,pitch), depths = [];
    for (const shape of shapes) {
      if (!first && !shape.dynamic) continue;
      const {element,node} = shape, position = positioned(element,t,project,scene.camera?.scale);
      shape.position = position;
      if (!position) { node.setAttribute("visibility","hidden"); continue; }
      node.removeAttribute("visibility");
      if (shape.readout) {
        const value=typeof element.value==="function" ? element.value(t) : element.value;
        const text=Number.isFinite(value)?value.toFixed(element.digits):"—";
        if (shape.readout.textContent!==text) shape.readout.textContent=text;
      }
      for (const [name,number] of Object.entries(position.attrs)) node.setAttribute(name,number);
      if (node.parentNode === world) depths.push([node,position.depth]);
    }
    // Reorder only when the camera actually changes the occlusion order.
    depths.sort((a,b) => a[1]-b[1]);
    let next = world.firstChild;
    for (const [node] of depths) {
      if (node !== next) world.insertBefore(node,next);
      next = node.nextSibling;
    }
    placeLabels(labels,scene.viewBox);
    first = false;
  }
  function measure() {
    const scale = svg.getScreenCTM()?.a;
    if (!scale || !figure.isConnected) return;
    svg.style.fontSize = Math.max(16*unit,Math.min(21*unit,12/scale))+"px";
    const boxes = shapes.filter(s=>s.element.type==="rect" && !s.dynamic).map(s=>s.position?.attrs).filter(Boolean);
    const circles = shapes.filter(s=>s.element.type==="circle" && !s.dynamic).map(s=>s.position?.attrs).filter(Boolean);
    const numericRows=new Map();
    for (const shape of labels) shape.node.firstChild.style.fontSize = "";
    for (const shape of labels) {
      const label=shape.node.firstChild;
      if (!shape.element.tex) label.style.maxWidth=Math.max(1,width-6*unit)+"px";
      const rect=label.getBoundingClientRect();
      let w=rect.width/scale,h=rect.height/scale;
      if (shape.element.anchor==="middle" && shape.position && !shape.dynamic && w && h) {
        const {x,y}=shape.position.attrs;
        const circle=circles.find(c=>Math.abs(x-c.cx)<unit && Math.abs(y-c.cy)<=c.r/2 && w<=2*c.r && h<=2.4*c.r);
        shape.centerY=circle?.cy;
        if(circle && /^\d+$/.test(shape.element.text)){
          const centers=numericRows.get(y) || [];
          centers.push(circle.cy);numericRows.set(y,centers);
        }
        const box=boxes.find(b=>Math.abs(x-b.x-b.width/2)<2*unit && Math.abs(y-b.y-b.height/2)<2*unit);
        if (box) {
          const fit=Math.max(0.8,Math.min(1,(box.width-7*unit)/w,(box.height-3*unit)/h));
          if (fit<1) { label.style.fontSize=fit+"em"; w*=fit; h*=fit; }
        }
      }
      shape.size=[w,h];
    }
    // A highlighted entry and its unmarked neighbours share a grid baseline.
    for(const shape of labels){
      if(shape.dynamic || shape.element.anchor!=="middle" || !/^\d+$/.test(shape.element.text))continue;
      const centers=numericRows.get(shape.position?.attrs.y);
      if(centers?.length>1 && centers.every(y=>y===centers[0]))shape.centerY=centers[0];
    }
    placeLabels(labels,scene.viewBox);
  }
  const stop = scene.parameter && !draft && playback(figure,scene.parameter,paint);
  if (!stop) paint(t);
  if (draft && scene.parameter) {
    const space=document.createElement("div"); space.className="diagram-controls-space";figure.append(space);
  }
  if (scene.caption || scene.title!=="示意图") figure.append(diagramCaption(scene.caption || scene.title));
  if (labels.length) {
    measure();
    if (!draft) {
      new ResizeObserver(measure).observe(svg);
      document.fonts.ready.then(measure);
    }
  }
  if (scene.camera && !draft) rotateDrawing(svg,(dx,dy,reset) => {
    stop?.();
    yaw = reset ? 0 : yaw+dx; pitch = reset ? 0 : pitch+dy;
    paint(t);
  });
}
