import { Document, Packer, Paragraph, TextRun, ExternalHyperlink, HeadingLevel, Table, TableRow, TableCell, WidthType, LevelFormat, AlignmentType, Footer, PageNumber, TableLayoutType } from "docx";
import {wordEquation} from "./word-equation.mjs";
import {wordChart} from "./word-chart.mjs";
import {columnFractions} from "./office-figures.mjs";

export async function buildWord(blocks) {
  const pageWidth=11906, horizontalMargin=1120, textWidth=pageWidth-2*horizontalMargin;
  const numbering = new Map();
  function inline(runs, header = false) {
    return runs.map(r=>{
      if(r.math)return wordEquation(r);
      if(r.code && r.text.includes("\n"))return r.text.split("\n").map((text,i)=>new TextRun({text,break:i?1:0,font:"Consolas",size:19}));
      const run = new TextRun({text:r.text,bold:header || r.bold,italics:r.italic,font:r.code?"Consolas":undefined,
        ...(r.link ? {style:"Hyperlink"} : {})});
      return r.link ? new ExternalHyperlink({link:r.link,children:[run]}) : run;
    }).flat();
  }
  const heading=[HeadingLevel.TITLE,HeadingLevel.HEADING_1,HeadingLevel.HEADING_2,HeadingLevel.HEADING_3,HeadingLevel.HEADING_4,HeadingLevel.HEADING_5];
  const children = []; let pageBreakBefore=false;
  for (const b of blocks) {
    if (b.kind === "break") { pageBreakBefore=children.length>0; continue; }
    if(b.kind==="chart"){
      children.push(new Paragraph({text:b.chart.title,keepNext:true,pageBreakBefore,spacing:{before:180,after:65}}),
        new Paragraph({children:[await wordChart(b.chart)],alignment:AlignmentType.CENTER,spacing:{after:150}}));
      pageBreakBefore=false;continue;
    }
    if (b.kind === "rule") {children.push(new Paragraph({border:{bottom:{color:"CBD6CE",style:"single",size:5}},spacing:{after:60}}));continue;}
    if (b.kind === "table") {
      if(pageBreakBefore){children.push(new Paragraph({pageBreakBefore:true,spacing:{after:0}}));pageBreakBefore=false;}
      const widths=columnFractions(b.rows).map(f=>Math.floor(f*textWidth));
      const rule={style:"single",color:"D5DEDA",size:4};
      children.push(new Table({width:{type:WidthType.PERCENTAGE,size:100},layout:TableLayoutType.FIXED,columnWidths:widths,
        borders:{top:rule,bottom:rule,left:rule,right:rule,insideHorizontal:rule,insideVertical:rule},
        margins:{top:85,bottom:85,left:110,right:110},rows:b.rows.map((row,i)=>new TableRow({tableHeader:i===0,children:row.map((c,j)=>new TableCell({
          width:{type:WidthType.DXA,size:widths[j]},shading:{fill:i===0?"DCE9E2":i%2?"FFFFFF":"F4F7F3"},children:[new Paragraph({children:inline(c,i===0),spacing:{after:0}})]
        }))}))}));
      continue;
    }
    let num;
    if (b.kind==="list") {
      const reference="list-"+b.group;
      if(!numbering.has(reference)) numbering.set(reference,{reference,levels:[{level:0,start:b.number??1,format:b.number===null?LevelFormat.BULLET:LevelFormat.DECIMAL,text:b.number===null?"•":"%1.",alignment:AlignmentType.LEFT,style:{paragraph:{indent:{left:420+b.depth*360,hanging:300}}}}]});
      num={reference,level:0};
    }
    children.push(new Paragraph({children:inline(b.runs),heading:b.level?heading[b.level-1]:undefined,
      numbering:num,pageBreakBefore,keepNext:!!b.level,widowControl:true,
      alignment:b.kind==="equation"?AlignmentType.CENTER:undefined,
      spacing:{before:b.level?200:b.kind==="equation"?100:0,after:b.level?120:85,line:b.kind==="code"?240:288,lineRule:"auto"},
      ...(b.kind==="code"?{shading:{fill:"F1F4F2"},indent:{left:155,right:120}}:{}),
      ...(b.kind==="quote"?{indent:{left:360},border:{left:{color:"54796D",style:"single",size:12,space:10}}}:{})}));
    pageBreakBefore=false;
  }
  const font={ascii:"Calibri",hAnsi:"Calibri",eastAsia:"Microsoft YaHei"};
  const headingStyle=(size,color)=>({run:{font,size,color,bold:true},paragraph:{keepNext:true}});
  const doc=new Document({creator:"VEAIX",title:blocks.find(b=>b.kind==="title")?.text,numbering:{config:[...numbering.values()]},
    styles:{default:{document:{run:{font,size:22,color:"263B36"}},title:headingStyle(48,"173D36"),heading1:headingStyle(35,"215348"),heading2:headingStyle(28,"285A51"),heading3:headingStyle(25,"334D46")}},
    sections:[{properties:{page:{size:{width:pageWidth,height:16838},margin:{top:1080,right:horizontalMargin,bottom:1080,left:horizontalMargin}}},
      footers:{default:new Footer({children:[new Paragraph({alignment:AlignmentType.RIGHT,children:[new TextRun({children:[PageNumber.CURRENT],size:18,color:"64736C"})]})]})},children}]});
  return Packer.toBlob(doc);
}
