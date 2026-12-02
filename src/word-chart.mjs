import {chartFigure} from "./office-figures.mjs";
import {ImageRun} from "docx";

export async function wordChart(chart) {
  const {svg,width,height}=chartFigure(chart),data=new TextEncoder().encode(svg);
  const image=new Image(),url=URL.createObjectURL(new Blob([data],{type:"image/svg+xml"}));
  try{
    image.src=url;await image.decode();
    const canvas=document.createElement("canvas");
    canvas.width=width*2;canvas.height=height*2;
    const ctx=canvas.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const png=await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error("图表生成失败。")),"image/png"));
    return new ImageRun({type:"svg",data,fallback:{type:"png",data:new Uint8Array(await png.arrayBuffer())},
      transformation:{width:590,height:Math.round(height*590/width)},altText:{title:chart.title,name:chart.title,description:chart.series.map(s=>s.name).join("、")}});
  }finally{URL.revokeObjectURL(url);}
}
