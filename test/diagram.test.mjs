import test from "node:test";
import assert from "node:assert/strict";
import {coordinate,diagramPrefix,readDiagram,positioned,projection} from "../src/diagram-scene.mjs";
import {parseMathMarkdown} from "../src/math-markdown.mjs";
import {filesIn,fileInstructions,requestedDiagram} from "../src/file-format.mjs";
import {diagramRepair} from "../src/diagram-repair.mjs";
import {diagramMarkdown} from "../src/diagram-markdown.mjs";

test("native diagrams keep their place among prose and math, including partial or nested fences",()=>{
  const first = "Before $a$.\n\n~~~veaix-diagram\n{}\n", last = "~~~\n\nAfter $b$.";
  assert.equal(parseMathMarkdown(first).visuals[0].complete,false);
  const answer = parseMathMarkdown(first+last);
  assert.equal(answer.visuals[0].complete,true);
  assert.deepEqual(answer.math.map(item=>item.tex),["a","b"]);
  assert.match(answer.html,/Before[\s\S]*data-inline-figure[\s\S]*After/);
  assert.equal(filesIn(first+last).length,0);
  assert.match(parseMathMarkdown("0001 first\n0002 second\n0003 third\nEND-0003").html,/class="record-lines"/);
  assert.doesNotMatch(parseMathMarkdown("2026 first line\nnormal prose\ncontinues here").html,/record-lines/);
  assert.equal(parseMathMarkdown("~~~~markdown\n"+first+last+"\n~~~~").visuals.length,0);
  assert.equal(parseMathMarkdown((first+last+"\n\n").repeat(12)).visuals.length,12);
  assert.match(fileInstructions(),/veaix-diagram/);
  assert(fileInstructions("html").startsWith(fileInstructions()));
});

test("coordinate arithmetic respects signed powers, domains, and a bounded vocabulary",()=>{
  assert.equal(coordinate("-2^2+2^-1"),-3.5);
  assert.equal(coordinate("2^3^2"),512);
  assert.equal(coordinate("min(3,max(0,t)) + cos(pi)")(2.5),1.5);
  for (const source of ["1/0","sin()","sqrt(t,3)","a.b","t=4","1+","0x20","(2+3","9".repeat(300)]) {
    assert.throws(()=>coordinate(source));
  }
});

test("an open scene exposes only complete JSON shapes with their own coordinate definitions",()=>{
  const header='{"title":"A [brace]","viewBox":[0,0,200,100],"vars":{"R":20},"elements":[';
  const line='{"type":"circle","cx":40,"cy":50,"r":"R"}';
  const label=JSON.stringify({type:"label",x:40,y:30,text:'quotes " and } ] remain text'});
  for(const partial of [header,header+line.slice(0,-1),'{"meta":{"elements":['+line])
    assert.equal(diagramPrefix(partial),"");
  const scene=readDiagram(diagramPrefix(header+line+","+label.slice(0,-1)));
  assert.equal(scene.elements.length,1);assert.equal(scene.elements[0].attrs.r,20);
  assert.equal(readDiagram(diagramPrefix(header+line+","+label+",")).elements.length,2);
  assert.equal(diagramPrefix(header+line+"]}"),header+line+"]}");
});

test("requested bare or JSON-fenced drawings render at their prose anchor without a repair call",()=>{
  const prompt="用一幅能播放、也能拖动截面的动态图解释球体积",bare='{"construction":"cavalieri","title":"比较 } 和 \\"{\\""}';
  const lead="先定义高度。\n\n",tail="\n\n两边截面积相等。";
  for(const block of [bare,"~~~json\n"+bare+"\n~~~"]){
    const doc=diagramMarkdown(lead+block+tail,prompt),v=parseMathMarkdown(doc).visuals;
    assert.equal(v.length,1);assert(v[0].complete);assert(readDiagram(v[0].text));
    assert(doc.startsWith(lead));assert(doc.endsWith(tail));assert.equal(diagramRepair(lead+block+tail,prompt),null);
  }
  const old=lead+bare+tail+'\n\n~~~veaix-diagram\n{"construction":"cavalieri","title":"补图"}\n~~~';
  const restored=diagramMarkdown(old,prompt);
  assert.equal(parseMathMarkdown(restored).visuals.length,1);assert(restored.trimEnd().endsWith("两边截面积相等。"));
  const code="~~~~markdown\n"+bare+"\n~~~~";assert.equal(diagramMarkdown(code,prompt),code);
  assert.equal(diagramMarkdown(bare,"请解释这段 JSON 代码"),bare);
  assert.equal(diagramMarkdown('{"title":"example","viewBox":[1,2]}',prompt),'{"title":"example","viewBox":[1,2]}');
  assert.equal(parseMathMarkdown(diagramMarkdown('{"viewBox":[0,0,4,4],"elements":[',prompt)).visuals[0].complete,false);
  const fix=diagramRepair("图中比较这两个量。\n\n计算可得最终结论。",prompt);
  assert.match(fix.apply(bare),/图中比较[\s\S]+veaix-diagram[\s\S]+最终结论/);
  const example="~~~text\n例子\n\n图中仅为引用。\n\n~~~\n\n如图比较两边。\n\n然后推出结论。";
  assert.match(diagramRepair(example,prompt).apply(bare),/如图比较两边。\s+~~~veaix-diagram[\s\S]+然后推出结论/);
});

test("built-in Cavalieri sections share height and area at both limits and intermediate positions",()=>{
  const source=JSON.stringify({construction:"cavalieri"}),scene=readDiagram(source);
  const sections=scene.elements.filter(el=>el.type==="disk3d" && el.fill==="accent");
  assert.equal(sections.length,2);assert.equal(scene.parameter.label,"z/R");
  const centre=sections[0].world[0][0];
  const radius=scene.elements.find(el=>el.type==="line3d" && el.world[0][0]===centre && el.world[1][2]===.6);
  assert(Math.abs(Math.hypot(radius.world[1][0]-centre,radius.world[1][2])-1)<1e-12);
  assert(scene.elements.some(el=>el.type==="label3d" && el.tex==="R"));
  for(const t of [0,.25,.5,.999,1]){
    const [disk,annulus]=sections;
    assert.equal(disk.world[0][1](t),annulus.world[0][1](t));
    assert(Math.abs(disk.attrs.r(t)**2-(annulus.attrs.r**2-annulus.attrs.inner(t)**2))<1e-12);
  }
  const still=readDiagram('{"construction":"cavalieri","height":0.6}');
  assert.equal(still.parameter,null);assert.equal(still.elements.find(el=>el.fill==="accent").attrs.r,.8);
});

test("formula plots use data axes, natural logs and exponentials for static and changing curves",()=>{
  const plot={type:"plot",origin:[40,120],scale:[40,80],domain:[0,2],expr:"1-exp(-x)"};
  const read=expr=>readDiagram(JSON.stringify({viewBox:[0,0,240,140],elements:[{...plot,expr}]}));
  const curve=read(plot.expr).elements[0];assert.equal(typeof curve.attrs.d,"string");
  assert(curve.attrs.d.startsWith("M40 120L"));assert(curve.attrs.d.endsWith("120 "+(120-80*(1-Math.exp(-2)))));
  const dynamic=read("ln(1+x)+t").elements[0];
  assert(positioned(dynamic,.5).attrs.d.startsWith("M40 80L"));assert.equal(read("unknown(x)"),null);
  assert.equal(readDiagram(JSON.stringify({viewBox:[0,0,100,100],elements:[{...plot,domain:[2,0]}]})),null);
});

test("a missing or incompatible requested diagram is repaired in place and valid diagrams are retained",()=>{
  const scene = {viewBox:[0,0,100,100],parameter:null,elements:[{type:"line",x1:5,y1:5,x2:95,y2:70,arrow:"end"}]};
  const fence = "~~~veaix-diagram\n"+JSON.stringify(scene)+"\n~~~";
  const old = "前文。\n\n~~~veaix-visual\n<div>原稿</div>\n~~~\n\n后文。";
  const prompt = "请配一张静态示意图。";
  const repair = diagramRepair(old,prompt);assert(repair);
  assert.equal(repair.apply(fence),"前文。\n\n"+fence+"\n\n后文。");
  assert.equal(diagramRepair(fence,prompt),null);assert.equal(diagramRepair(old,"只要文字，不要图"),null);
  assert.equal(requestedDiagram("请给一张动态图，能改变倾角"),"dynamic");
  assert.equal(requestedDiagram("画一个三角形，标出它的高"),"diagram");
  assert.equal(requestedDiagram("不用绘图，文字解释即可"),"");
  assert.equal(diagramRepair(old,"请给一张动态图").apply(fence),null);
});

test("a promised scan is repaired in its own figure when only the readout changes",()=>{
  const label = {type:"label",x:50,y:70,text:"Step ",value:"1+9*t",digits:0};
  const fixed = {type:"line",x1:10,x2:10,y1:5,y2:60};
  const moving = {...fixed,x1:"10+80*t",x2:"10+80*t"};
  const fence = (geometry,caption) => "~~~veaix-diagram\n"+JSON.stringify({
    viewBox:[0,0,100,80],title:"预算",caption,parameter:{min:0,max:1,value:0},elements:[geometry,label]
  })+"\n~~~";
  const caption="扫描线扫过每一步。", valid=fence(moving,caption), stalled=fence(fixed,caption);
  const answer=valid+"\n\n下一幅图。\n\n"+stalled;
  const repair=diagramRepair(answer,"解释这个过程");
  assert(repair);assert.equal(repair.apply(stalled),null);
  assert.equal(repair.apply(valid),valid+"\n\n下一幅图。\n\n"+valid);
  assert.equal(diagramRepair(fence(fixed,"观察数值的变化。"),"解释这个过程"),null);
});

test("shared heights and radii give equal disk and annulus areas through the full slider range",()=>{
  const data = {viewBox:[0,0,420,190],parameter:{min:0,max:1,value:0.4,label:"z/R"},
    vars:{R:72,base:145,cy:"base-R*t",disk:"R*sqrt(1-t^2)",hole:"R*t"},
    elements:[{type:"ellipse",cx:95,cy:"cy",rx:"disk",ry:"disk/4"},
      {type:"ellipse",cx:305,cy:"cy",rx:"R",ry:"R/4"},{type:"ellipse",cx:305,cy:"cy",rx:"hole",ry:"hole/4"},
      {type:"path",d:"M 95 {cy} h {disk}"},{type:"label",x:70,y:174,tex:"\\pi(R^2-z^2)"}]};
  const scene = readDiagram(JSON.stringify(data));
  assert(scene);
  for (const t of [0,0.1,0.5,0.78,1]) {
    const [disk,outer,inner,path] = scene.elements.map(shape=>positioned(shape,t).attrs);
    assert.equal(disk.cy,outer.cy); assert.equal(outer.cy,inner.cy);
    assert(Math.abs(disk.rx**2-(outer.rx**2-inner.rx**2))<1e-8);
    assert.equal(path.d,"M 95 "+disk.cy+" h "+disk.rx);
  }
  const invisible = {...data,elements:[{type:"point",x:"1/(1-t)",y:1}]};
  assert.equal(positioned(readDiagram(JSON.stringify(invisible)).elements[0],1),null);
  for(const vars of [{x:"x+1"},{x:"y",y:"x"},{sin:"0"}])assert.equal(readDiagram(JSON.stringify({...data,vars})),null);
});

test("rotation preserves tetrahedral bonds while their projected positions and front-to-back order change",()=>{
  const vertex=[1,1,1],data={viewBox:[0,0,300,230],camera:{origin:[150,110],scale:30,yaw:"t",pitch:0},
    elements:[{type:"line3d",from:[0,0,0],to:vertex},{type:"sphere3d",at:vertex,r:0.2,fill:"blue"},{type:"label3d",at:vertex,text:"H",dx:9}]};
  const scene=readDiagram(JSON.stringify(data));
  for(const t of [0,Math.PI]){
    const camera=projection(scene.camera,t,0,0);
    const [line,atom,label]=scene.elements.map(el=>positioned(el,t,camera,30));
    assert.equal(line.attrs.x2,atom.attrs.cx);assert.equal(line.attrs.y2,atom.attrs.cy);
    assert.equal(label.attrs.x,atom.attrs.cx+9);assert.equal(atom.attrs.r,6);
    assert.equal(Math.sign(atom.depth),t===0?1:-1);
  }
});

test("a projected annulus has an actual hole and stays visible edge-on",()=>{
  const element=readDiagram(JSON.stringify({viewBox:[0,0,160,120],elements:[
    {type:"disk3d",at:[0,"t",0],plane:"xz",r:1,inner:"t",fill:"accent"}]})).elements[0];
  const camera={origin:[80,60],scale:40,yaw:0,pitch:0.45};
  const draw=t=>positioned(element,t,projection(camera,t,0,0),camera.scale).attrs;
  assert.equal((draw(0).d.match(/\bZ/g)||[]).length,1);
  assert.equal((draw(0.5).d.match(/\bZ/g)||[]).length,2);
  assert.equal(draw(1).d.split(" Z ")[0]+" Z",draw(1).d.split(" Z ")[1]);
  camera.pitch=0;
  assert.equal(draw(0.5).transform,"");
  assert.match(draw(0.5).d,/^M 40 40 L 120 40$/);
});
