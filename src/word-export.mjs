import { Document, Packer, Paragraph, TextRun, ExternalHyperlink, HeadingLevel, Table, TableRow, TableCell, WidthType, LevelFormat, AlignmentType, Footer, PageNumber } from "docx";

export function buildWord(blocks) {
  const numbering = new Map();
  function inline(runs, header = false) {
    return runs.map(r=>{
      const run = new TextRun({text:r.text,bold:header || r.bold,italics:r.italic,font:r.code?"Consolas":undefined,
        ...(r.link ? {style:"Hyperlink"} : {})});
      return r.link ? new ExternalHyperlink({link:r.link,children:[run]}) : run;
    });
  }
  const heading=[HeadingLevel.TITLE,HeadingLevel.HEADING_1,HeadingLevel.HEADING_2,HeadingLevel.HEADING_3,HeadingLevel.HEADING_4,HeadingLevel.HEADING_5];
  const children = []; let pageBreakBefore=false;
  for (const b of blocks) {
    if (b.kind === "break") { pageBreakBefore=children.length>0; continue; }
    if (b.kind === "rule") {children.push(new Paragraph({border:{bottom:{color:"CBD6CE",style:"single",size:5}},spacing:{after:60}}));continue;}
    if (b.kind === "table") {
      if(pageBreakBefore){children.push(new Paragraph({pageBreakBefore:true,spacing:{after:0}}));pageBreakBefore=false;}
      children.push(new Table({width:{type:WidthType.PERCENTAGE,size:100},columnWidths:b.rows[0].map(()=>Math.floor(9250/b.rows[0].length)),
        margins:{top:85,bottom:85,left:110,right:110},rows:b.rows.map((row,i)=>new TableRow({tableHeader:i===0,children:row.map(c=>new TableCell({
          shading:{fill:i===0?"DCE9E2":i%2?"FFFFFF":"F4F7F3"},children:[new Paragraph({children:inline(c,i===0),spacing:{after:0}})]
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
      numbering:num,pageBreakBefore,keepNext:!!b.level,spacing:{before:b.level?180:0,after:b.level?120:100,...(b.level?{}:{line:460,lineRule:"exact"})},
      ...(b.kind==="quote"?{indent:{left:360},border:{left:{color:"54796D",style:"single",size:12,space:10}}}:{})}));
    pageBreakBefore=false;
  }
  const doc=new Document({creator:"VEAIX",title:blocks.find(b=>b.kind==="title")?.text,numbering:{config:[...numbering.values()]},
    styles:{default:{document:{run:{font:{ascii:"Calibri",hAnsi:"Calibri",eastAsia:"Microsoft YaHei"},size:22,color:"263B36"}}}},
    sections:[{properties:{page:{size:{width:11906,height:16838},margin:{top:1190,right:1290,bottom:1190,left:1290}}},
      footers:{default:new Footer({children:[new Paragraph({alignment:AlignmentType.RIGHT,children:[new TextRun({children:[PageNumber.CURRENT],size:18,color:"64736C"})]})]})},children}]});
  return Packer.toBlob(doc);
}
