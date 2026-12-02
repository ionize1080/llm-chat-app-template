const extent={w:160,h:100};
const arity={M:2,L:2,Q:4,C:6,Z:0};
const finite=(v,max)=>Number.isFinite(v) && v>=0 && v<=max;
const paint=(v,fallback)=>typeof v==="string" && /^(?:#[\da-f]{6}|ink|accent|secondary|paper|tint|none)$/i.test(v)?v.toLowerCase():fallback;

function parsePath(source){
  if(typeof source!=="string" || source.length>4000)return null;
  const parts=source.match(/[MLQCZ]|[-+]?(?:\d+\.?\d*|\.\d+)/g)||[];
  if(parts[0]!=="M" || parts.length>720 || source.replace(/[MLQCZ]|[-+]?(?:\d+\.?\d*|\.\d+)|[\s,]/g,""))return null;
  const commands=[];
  for(let i=0;i<parts.length;){
    const op=parts[i++],count=arity[op];
    if(count===undefined || i+count>parts.length)return null;
    const numbers=parts.slice(i,i+count).map(Number);
    if(!numbers.every((n,k)=>finite(n,k%2?extent.h:extent.w)))return null;
    commands.push({op,numbers});i+=count;
  }
  return commands.length>1?commands:null;
}
export function vectorSpec(input){
  if(!input || typeof input.caption!=="string" || !input.caption.trim() || !Array.isArray(input.shapes) || !input.shapes.length || input.shapes.length>96)return null;
  const shapes=[];
  for(const s of input.shapes){
    if(!s || !["path","rect","ellipse","text"].includes(s.type))return null;
    const style={fill:paint(s.fill??(s.type==="text"?s.color:null),s.type==="path"?"none":s.type==="text"?"ink":"accent"),stroke:paint(s.stroke,s.type==="path"?"ink":"none"),
      weight:finite(s.weight,8)?Math.max(.5,s.weight):1.75,step:Number.isInteger(s.step)&&s.step>=1&&s.step<=6?s.step:0,name:typeof s.name==="string"?s.name.slice(0,80):s.type};
    if(s.type==="path"){
      const commands=parsePath(s.d);if(!commands)return null;
      shapes.push({type:s.type,commands,...style});continue;
    }
    if(!finite(s.x,extent.w)||!finite(s.y,extent.h))return null;
    if(s.type==="text" && (typeof s.text!=="string" || !s.text.trim() || s.text.length>100))return null;
    const size=finite(s.size,32)?Math.max(s.size,12):16;
    const w=s.w??(s.type==="text"?Math.min(extent.w-s.x,Math.max(7,Array.from(s.text).length*3.4+4)):0);
    const h=s.h??(s.type==="text"?Math.min(extent.h-s.y,Math.max(7,size*.56)):0);
    if(!(w>0 && h>0) || !finite(w,extent.w-s.x+.00001)||!finite(h,extent.h-s.y+.00001))return null;
    shapes.push({type:s.type,x:s.x,y:s.y,w,h,text:s.text,size,...style});
  }
  const background=paint(input.background,null);
  return {caption:input.caption.trim().slice(0,220),shapes,...(background?{background}:{})};
}
function resolve(paint,design){return paint==="none"?null:paint.startsWith("#")?paint.slice(1):design[paint];}
function luminance(rgb){
  const channels=rgb.match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return .2126*channels[0]+.7152*channels[1]+.0722*channels[2];
}
export function vectorBackdrop(vector,design,surface=design.paper){
  if(vector.background)return resolve(vector.background,design);
  if(vector.shapes.some(s=>s.type==="rect" && s.w>extent.w*.8 && s.h>extent.h*.3 && s.fill!=="none"))return null;
  const labels=vector.shapes.filter(s=>s.type==="text").map(s=>resolve(s.fill,design)).filter(Boolean);
  if(!labels.length)return null;
  const readable=(color,background)=>{
    const a=luminance(color),b=luminance(background);
    return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5;
  };
  const count=bg=>labels.filter(color=>readable(color,bg)).length;
  return count(surface)<labels.length/2 && count(design.ink)>labels.length/2?design.ink:null;
}
export function drawSlideVector(slide,doc,vector,box,design,nameFor=shape=>shape.name,surface=design.paper){
  const scale=Math.min(box.w/extent.w,box.h/extent.h);
  const left=box.x+(box.w-extent.w*scale)/2,top=box.y+(box.h-extent.h*scale)/2;
  const backdrop=vectorBackdrop(vector,design,surface);
  if(backdrop)slide.addShape(doc.ShapeType.rect,{x:left,y:top,w:extent.w*scale,h:extent.h*scale,line:{transparency:100},fill:{color:backdrop},objectName:"Figure background"});
  for(const shape of vector.shapes){
    const {type}=shape,fill=resolve(shape.fill,design),stroke=resolve(shape.stroke,design);
    const style={objectName:nameFor(shape),line:stroke?{color:stroke,width:shape.weight}:{transparency:100},...(fill?{fill:{color:fill}}:{})};
    if(type!=="path"){
      const frame={x:left+shape.x*scale,y:top+shape.y*scale,w:shape.w*scale,h:shape.h*scale};
      if(type==="text")slide.addText(shape.text,{...frame,objectName:nameFor(shape),fontFace:design.body,fontSize:shape.size,color:fill||design.ink,margin:0,fit:"shrink",valign:"mid"});
      else slide.addShape(doc.ShapeType[type],{...frame,...style});
      continue;
    }
    const xs=[],ys=[];
    for(const {numbers} of shape.commands)for(let i=0;i<numbers.length;i+=2){xs.push(numbers[i]);ys.push(numbers[i+1]);}
    const x0=Math.min(...xs),y0=Math.min(...ys);
    const X=x=>(x-x0)*scale,Y=y=>(y-y0)*scale;
    const points=shape.commands.map(({op,numbers:n})=>{
      if(op==="Z")return {close:true};
      if(op==="C")return {x:X(n[4]),y:Y(n[5]),curve:{type:"cubic",x1:X(n[0]),y1:Y(n[1]),x2:X(n[2]),y2:Y(n[3])}};
      if(op==="Q")return {x:X(n[2]),y:Y(n[3]),curve:{type:"quadratic",x1:X(n[0]),y1:Y(n[1])}};
      return {x:X(n[0]),y:Y(n[1]),moveTo:op==="M"};
    });
    slide.addShape(doc.ShapeType.custGeom,{...style,x:left+x0*scale,y:top+y0*scale,
      w:Math.max(.001,X(Math.max(...xs))),h:Math.max(.001,Y(Math.max(...ys))),points});
  }
}
export const vectorDirection=`Draw an original illustration or explanation as a native editable PowerPoint vector when the brief calls for one or it clarifies the subject. Place a nested veaix-vector JSON block inside that slide: {"caption":"What this diagram or original illustration shows","shapes":[{"type":"path","name":"rising curve","d":"M 8 78 C 42 78 65 18 128 24","stroke":"accent","weight":3},{"type":"ellipse","x":124,"y":20,"w":8,"h":8,"fill":"secondary"}]}. Draw on a 160 by 100 coordinate system. Allowed types are path, rect, ellipse, text. Rectangles, ellipses and editable text use x,y,w,h; text also uses text,size (in pt). Absolute SVG path commands M,L,Q,C,Z each require their own letter. All endpoints, controls and shape bounds must fit x=0..160, y=0..100. Use fill/stroke ink, accent, secondary, paper, tint, none or #RRGGBB. Give shapes meaningful names. Use distinct silhouettes, overlaps, negative space or curves to communicate a specific observation; labels should be few and large. For art and literature a composed illustration may be the focal point. Clearly label any interpretation or compositional study. Keep a faithful source reproduction separate from your invented artwork; never treat the illustration as documentary evidence. Preserve native charts for quantitative data.`;
