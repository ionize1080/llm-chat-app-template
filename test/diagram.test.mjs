import test from "node:test";
import assert from "node:assert/strict";
import {coordinate,readDiagram,positioned,projection} from "../src/diagram-scene.mjs";
import {parseMathMarkdown} from "../src/math-markdown.mjs";
import {filesIn,fileInstructions,requestedDiagram} from "../src/file-format.mjs";
import {diagramRepair} from "../src/diagram-repair.mjs";

test("native diagrams keep their place among prose and math, including partial or nested fences",()=>{
  const first = "Before $a$.\n\n~~~veaix-diagram\n{}\n", last = "~~~\n\nAfter $b$.";
  assert.equal(parseMathMarkdown(first).visuals[0].complete,false);
  const answer = parseMathMarkdown(first+last);
  assert.equal(answer.visuals[0].complete,true);
  assert.deepEqual(answer.math.map(item=>item.tex),["a","b"]);
  assert.match(answer.html,/Before[\s\S]*data-inline-figure[\s\S]*After/);
  assert.equal(filesIn(first+last).length,0);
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
