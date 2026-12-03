// A coordinate is a constant or a compiled function of one slider value.
// Only arithmetic reaches the renderer, including inside SVG path templates.
const operations = new Map([
  ["+", (a,b) => a+b], ["-", (a,b) => a-b], ["*", (a,b) => a*b],
  ["/", (a,b) => a/b], ["^", (a,b) => a**b],
]);
const functions = new Map([
  ["sqrt", Math.sqrt], ["abs", Math.abs], ["sin", Math.sin], ["cos", Math.cos],
  ["tan", Math.tan], ["exp", Math.exp], ["ln", Math.log], ["min", Math.min], ["max", Math.max], ["atan2", Math.atan2],
]);
const precedence = {"+":1, "-":1, "*":2, "/":2, "^":4};
const invalid = () => { throw new TypeError("Invalid geometry"); };
const finite = value => Number.isFinite(value) && Math.abs(value) <= 1e8;
const valueAt = (coordinate,t,x) => typeof coordinate === "function" ? coordinate(t,x) : coordinate;
function combine(fn, args) {
  return args.some(arg => typeof arg === "function") ? (t,x) => fn(...args.map(arg => valueAt(arg,t,x))) : fn(...args);
}

export function coordinate(value, variables = new Map()) {
  if (typeof value === "number") return finite(value) ? value : invalid();
  if (typeof value !== "string" || value.length > 240) invalid();
  const source = value.trim();
  const tokens = source.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z][a-zA-Z0-9_]*|[^\s]/g) || [];
  if (!tokens.length || tokens.length > 100) invalid();
  let index = 0;
  function consume(expected) { if (tokens[index++] !== expected) invalid(); }
  function expression(minimum = 0) {
    const token = tokens[index++];
    let left;
    if (token === "+" || token === "-") {
      left = expression(3);
      if (token === "-") left = combine(a => -a, [left]);
    } else if (token === "(") {
      left = expression(); consume(")");
    } else if (token === "t") left = t => t;
    else if (token === "pi") left = Math.PI;
    else if (variables.has(token)) left = variables.get(token);
    else if (functions.has(token)) {
      consume("(");
      const args = [expression()];
      while (tokens[index] === ",") { index++; args.push(expression()); }
      consume(")");
      if (token === "atan2" ? args.length !== 2 : !["min","max"].includes(token) && args.length !== 1) invalid();
      left = combine(functions.get(token), args);
    } else {
      if (!token || !/^[\d.]/.test(token) || !finite(Number(token))) invalid();
      left = Number(token);
    }
    while (operations.has(tokens[index]) && precedence[tokens[index]] >= minimum) {
      const op = tokens[index++];
      const right = expression(precedence[op] + (op === "^" ? 0 : 1));
      left = combine(operations.get(op), [left,right]);
    }
    return left;
  }
  const result = expression();
  if (index !== tokens.length || typeof result === "number" && !finite(result)) invalid();
  return result;
}

function joined(parts, separator) {
  if (!parts.some(part => typeof part === "function")) return parts.join(separator);
  return t => {
    const values = parts.map(part => valueAt(part,t));
    return values.some(value => typeof value === "number" && !finite(value)) ? null : values.join(separator);
  };
}
function pathData(d, scalar) {
  if (typeof d !== "string" || d.length > 9000 || !/^\s*[Mm]/.test(d)) invalid();
  const parts = d.split(/(\{[^{}]+\})/g).map(part => {
    if (part.startsWith("{") && part.endsWith("}")) return scalar(part.slice(1,-1));
    if (!/^[MmZzLlHhVvCcSsQqTtAaEe\d.,+\s-]*$/.test(part)) invalid();
    return part;
  });
  return joined(parts,"");
}
const fields = new Map([
  ["line", ["x1","y1","x2","y2"]], ["circle", ["cx","cy","r"]], ["ellipse", ["cx","cy","rx","ry"]],
  ["rect", ["x","y","width","height"]], ["point", ["x","y"]], ["label", ["x","y"]],
  ["polygon", []], ["polyline", []], ["path", []], ["plot", []],
]);
const spatial = new Set(["line3d","sphere3d","disk3d","polygon3d","polyline3d","label3d"]);
const planes = new Map([["xy",[[1,0,0],[0,1,0]]],["xz",[[1,0,0],[0,0,1]]],["yz",[[0,1,0],[0,0,1]]]]);
const paints = new Set(["ink","muted","accent","red","blue","gold","violet","green","none"]);
const bounded = (value, fallback, max) => finite(value) ? Math.max(0,Math.min(max,value)) : fallback;
const caption = (value, limit) => typeof value === "string" ? value.trim().slice(0,limit) : "";

// Sample a mathematical graph in data units. The model supplies the formula,
// rather than an approximation made of hand-written screen coordinates.
function functionPath(item, vars, height) {
  const {origin,scale,domain,expr}=item;
  if (![origin,scale,domain].every(pair=>Array.isArray(pair) && pair.length===2 && pair.every(finite)) ||
      scale.some(v=>v<=0) || domain[1]<=domain[0] || typeof expr!=="string") invalid();
  const graphVars=new Map(vars);
  graphVars.set("x",(_,x)=>x);
  const fn=coordinate(expr,graphVars);
  const moving=(expr.match(/[a-zA-Z][a-zA-Z0-9_]*/g)||[]).some(name=>name==="t" || name!=="x" && typeof vars.get(name)==="function");
  function path(t) {
    let d="",previous;
    for(let i=0;i<=96;i++) {
      const x=domain[0]+(domain[1]-domain[0])*i/96;
      const px=origin[0]+scale[0]*x, py=origin[1]-scale[1]*valueAt(fn,t,x);
      if (!finite(px) || !finite(py)) { previous=undefined; continue; }
      d+=(previous===undefined || Math.abs(py-previous)>height ? "M" : "L")+px+" "+py;
      previous=py;
    }
    return d;
  }
  return moving ? path : path(0);
}
function readElement(item, scalar, vars, height) {
  if (!fields.has(item?.type) && !spatial.has(item?.type)) invalid();
  const type = item.type, attrs = {};
  for (const key of fields.get(type) || []) {
    const name = type === "point" ? (key === "x" ? "cx" : "cy") : key;
    attrs[name] = scalar(item[key]);
  }
  if (type === "point" && item.r !== undefined) attrs.r = scalar(item.r);
  if (type === "path") attrs.d = pathData(item.d,scalar);
  if (type === "plot") attrs.d = functionPath(item,vars,height);
  if (type === "polygon" || type === "polyline") {
    if (!Array.isArray(item.points) || item.points.length < 2 || item.points.length > 240) invalid();
    const pairs = item.points.map(pair => {
      if (!Array.isArray(pair) || pair.length !== 2) invalid();
      return pair.map(scalar);
    });
    attrs.points = joined(pairs.flat()," ");
  }
  const tex = caption(item.tex,300), text = caption(item.text,300);
  const label=type === "label" || type === "label3d";
  const value=label && item.value!=null ? scalar(item.value) : undefined;
  if (label && !tex && !text && value===undefined) invalid();
  let world = null;
  if (spatial.has(type)) {
    const points = type === "line3d" ? [item.from,item.to] :
      ["sphere3d","disk3d","label3d"].includes(type) ? [item.at] : item.points;
    if (!Array.isArray(points) || !points.length || points.length > 240) invalid();
    world = points.map(point => {
      if (!Array.isArray(point) || point.length !== 3) invalid();
      return point.map(scalar);
    });
    if (type === "sphere3d" || type === "disk3d") attrs.r = scalar(item.r);
    if (type === "disk3d") attrs.inner = scalar(item.inner ?? 0);
  }
  const dot = type === "circle" && finite(attrs.r) && attrs.r<=5 && paints.has(item.fill) && item.fill!=="none";
  const stroke = paints.has(item.stroke) ? item.stroke : dot ? item.fill : "ink";
  const solid = type === "point" || type === "sphere3d";
  return {type,attrs,world,tex,text,value,digits:Number.isInteger(item.digits)?Math.max(0,Math.min(5,item.digits)):2,
    plane:planes.get(item.plane ?? "xz"),anchor:["start","end"].includes(item.anchor) ? item.anchor : "middle",
    dx:finite(item.dx) ? item.dx : 0,dy:finite(item.dy) ? item.dy : 0,
    arrow:["start","end","both"].includes(item.arrow) ? item.arrow : "",
    stroke,fill:paints.has(item.fill) ? item.fill : solid ? stroke : "none",
    fillOpacity:bounded(item.fillOpacity,solid || dot ? 1 : 0.14,1),
    strokeWidth:bounded(item.strokeWidth,1.6,8),dashed:item.dashed === true};
}

function defineVariables(definitions) {
  const vars = new Map();
  const entries = Object.entries(definitions ?? {});
  if (entries.length > 80) invalid();
  for (const [name,source] of entries) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,35}$/.test(name) || ["t","pi"].includes(name) || functions.has(name)) invalid();
    const value = coordinate(source,vars);
    if (typeof value === "number") { vars.set(name,value); continue; }
    // Many elements share a construction. Evaluate each named value once per frame.
    let lastT, cached;
    vars.set(name,t => {
      if (lastT !== t) { cached = value(t); lastT = t; }
      return cached;
    });
  }
  return vars;
}

// Exact unit-radius construction. Both solids use the same world height t.
function cavalieri(data) {
  const left=-1.55, right=1.55, elements=[];
  const line=(from,to,style={})=>elements.push({type:"line3d",from,to,stroke:"muted",...style});
  const ring=(x,y,r,style={})=>elements.push({type:"disk3d",plane:"xz",at:[x,y,0],r,stroke:"muted",...style});
  const label=(at,tex,dy=0,value)=>elements.push({type:"label3d",at,tex,dy,value});
  for (const angle of [0,Math.PI/2]) {
    const points=Array.from({length:41},(_,i)=>{
      const a=i*Math.PI/40;
      return [left+Math.cos(a)*Math.cos(angle),Math.sin(a),Math.cos(a)*Math.sin(angle)];
    });
    elements.push({type:"polyline3d",points,stroke:"muted",dashed:angle!==0});
  }
  ring(left,0,1); ring(right,0,1); ring(right,1,1);
  // Extend R from the centre to the base rim, using a unit vector in the base plane.
  line([left,0,0],[left-.8,0,.6]);
  label([left-.4,0,.3],"R",8);
  for (const side of [-1,1]) {
    line([right+side,0,0],[right+side,1,0]);
    line([right,0,0],[right+side,1,0],{dashed:true});
  }
  const section={stroke:"accent",fill:"accent",fillOpacity:.3,strokeWidth:2};
  ring(left,"h","sqrt(1-h^2)",section); ring(right,"h",1,{...section,inner:"h"});
  // The inner rim remains legible even when seen through the cylinder.
  ring(right,"h","h",{stroke:"accent"});
  for (const x of [left,right]) {
    line([x,0,0],[x,"h",0],{dashed:true});
    label([x,"h",0],"z",-10);
  }
  label([left,0,0],"\\pi(R^2-z^2)",41); label([right,0,0],"\\pi R^2-\\pi z^2",41);
  for (const x of [left,right]) label([x,0,0],"A/(\\pi R^2)=",64,"1-h^2");
  const fixed=Number.isFinite(data.height) && data.height>=0 && data.height<=1;
  return {title:data.title || "Cavalieri",caption:data.caption,viewBox:[0,0,420,191],camera:{origin:[210,112],scale:66,yaw:0,pitch:.24},
    parameter:fixed?null:{label:"z/R",min:0,max:1,value:.5},vars:{h:fixed?data.height:"t"},elements};
}

export function readDiagram(source) {
  try {
    if (typeof source !== "string" || source.length > 120000) return null;
    const input = JSON.parse(source);
    const data = input?.construction === "cavalieri" ? cavalieri(input) : input, box = data.viewBox;
    if (!Array.isArray(box) || box.length !== 4 || !box.every(finite) || box[2] <= 0 || box[3] <= 0 ||
        !Array.isArray(data.elements) || !data.elements.length || data.elements.length > 240) return null;
    let parameter = null;
    if (data.parameter != null) {
      const {min,max,value,label} = data.parameter;
      if (!finite(min) || !finite(max) || min >= max) return null;
      parameter = {min,max,value:finite(value) ? Math.max(min,Math.min(max,value)) : (min+max)/2,label:caption(label,80) || "t"};
    }
    const vars = defineVariables(data.vars), scalar = value => coordinate(value,vars);
    if (data.elements.filter(item=>item?.type==="plot").length>12) return null;
    const elements = data.elements.map(item => readElement(item,scalar,vars,box[3]));
    let camera = null;
    if (elements.some(element => element.world)) {
      const c = data.camera || {}, origin = c.origin ?? [box[0]+box[2]/2,box[1]+box[3]/2];
      const scale = c.scale ?? Math.min(box[2],box[3])/4;
      if (!Array.isArray(origin) || origin.length !== 2 || !origin.every(finite) || !finite(scale) || scale <= 0) return null;
      camera = {origin,scale,yaw:scalar(c.yaw ?? 0.4),pitch:scalar(c.pitch ?? 0.25)};
    }
    return {title:caption(data.title,200) || "示意图",caption:caption(data.caption,360),viewBox:box,parameter,camera,elements};
  } catch { return null; }
}

// Expose only complete, validated elements from an open JSON fence. Snapshot
// at 1, 2, 4, ... elements so streaming a large scene doesn't redraw it per token.
export function diagramPrefix(source) {
  if (source.length>120000) return "";
  const end=source.trimEnd();
  if (end.endsWith("}")) {
    try { JSON.parse(end); return end; } catch { /* An element may have just ended. */ }
  }
  const start=/"elements"\s*:\s*\[/.exec(source);
  if (!start) return "";
  const list=start.index+start[0].length;
  let header;
  try { header=JSON.parse(source.slice(0,list)+"]}"); } catch { return ""; }
  if (!Array.isArray(header?.viewBox) || !Array.isArray(header.elements)) return "";
  let quoted=false,escaped=false,depth=0,count=0,boundary=0;
  for (let i=list;i<source.length;i++) {
    const ch=source[i];
    if (quoted) {
      if (escaped) escaped=false;
      else if (ch==="\\") escaped=true;
      else if (ch==='"') quoted=false;
    } else if (ch==='"') quoted=true;
    else if (ch==="{" || ch==="[") depth++;
    else if (ch==="}" || ch==="]") {
      if (!depth) break;
      if (--depth===0) {
        if (++count>240) return "";
        if ((count & (count-1))===0) boundary=i+1;
      }
    }
  }
  return boundary ? source.slice(0,boundary)+"]}" : "";
}

export function projection(camera,t,yawOffset,pitchOffset) {
  const yaw = valueAt(camera.yaw,t) + yawOffset, pitch = valueAt(camera.pitch,t) + pitchOffset;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  return point => {
    const [x,y,z] = point.map(value => valueAt(value,t)), depth = z*cy - x*sy;
    return [camera.origin[0]+camera.scale*(x*cy+z*sy),camera.origin[1]-camera.scale*(y*cp-depth*sp),y*sp+depth*cp];
  };
}

function diskPath({r,inner},center,plane,project,scale) {
  if (!plane || inner<0 || inner>r) return null;
  const origin = project([0,0,0]);
  const [[ax,ay],[bx,by]] = plane.map(axis=>project(axis).slice(0,2).map((value,i)=>value-origin[i]));
  const [x,y] = center;
  if (Math.abs(ax*by-ay*bx) < scale*scale*1e-8) {
    // At an edge-on view the SVG transform is singular. Draw its diameter.
    const a=Math.hypot(ax,ay), b=Math.hypot(bx,by), radius=r*Math.hypot(a,b);
    const dx=radius*(a>b?ax/a:bx/b), dy=radius*(a>b?ay/a:by/b);
    return {d:"M "+(x-dx)+" "+(y-dy)+" L "+(x+dx)+" "+(y+dy),transform:""};
  }
  const circle = radius => radius ? "M "+radius+" 0 a "+radius+" "+radius+" 0 1 1 "+(-2*radius)+" 0 a "+radius+" "+radius+" 0 1 1 "+(2*radius)+" 0 Z" : "";
  return {d:circle(r)+" "+circle(inner),transform:"matrix("+[ax,ay,bx,by,x,y].join(" ")+")"};
}

export function positioned(element,t,project,scale) {
  const attrs = {};
  for (const [name,expr] of Object.entries(element.attrs)) {
    const value = valueAt(expr,t);
    if (value === null || typeof value === "number" && (!finite(value) || value < 0 && ["r","rx","ry","width","height"].includes(name))) return null;
    attrs[name] = value;
  }
  let depth = 0;
  if (element.world) {
    const points = element.world.map(project);
    if (!points.every(p => p.every(finite))) return null;
    depth = points.reduce((sum,p) => sum+p[2],0)/points.length;
    const [x,y] = points[0];
    if (element.type === "disk3d") {
      const path = diskPath(attrs,points[0],element.plane,project,scale);
      return path ? {attrs:path,depth} : null;
    }
    if (element.type === "sphere3d") Object.assign(attrs,{cx:x,cy:y,r:attrs.r*scale});
    else if (element.type === "label3d") Object.assign(attrs,{x:x+element.dx,y:y+element.dy});
    else if (element.type === "line3d") Object.assign(attrs,{x1:x,y1:y,x2:points[1][0],y2:points[1][1]});
    else attrs.points = points.map(p => p[0]+","+p[1]).join(" ");
  }
  return {attrs,depth};
}
