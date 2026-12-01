import { blocks, plain } from "./office.mjs";

const xml=s=>String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,"").replace(/[<>&"']/g,c=>({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;","'":"&apos;"}[c]));
const main="http://schemas.openxmlformats.org/spreadsheetml/2006/main", rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const relations="http://schemas.openxmlformats.org/package/2006/relationships";
function column(index){let name="";for(let n=index+1;n;n=Math.floor((n-1)/26))name=String.fromCharCode(65+(n-1)%26)+name;return name;}
export function workbookSheets(source) {
  const sheets=[],names=new Set(),items=blocks(source);let sheet;
  function start(name){
    const base=(name.replace(/[\\/:?*[\]]/g," ").replace(/^'+|'+$/g,"").trim()||"Sheet").slice(0,31);
    let title=base,n=1;
    while(names.has(title.toLowerCase())){const suffix=" ("+(++n)+")";title=base.slice(0,31-suffix.length)+suffix;}
    names.add(title.toLowerCase());sheet={name:title,rows:[]};sheets.push(sheet);
  }
  for(const b of items){
    if(b.kind==="break" || b.kind==="rule")continue;
    if(b.level===2){start(b.text);continue;}
    if(b.level===1 && items.some(x=>x.level===2))continue;
    if(!sheet)start(b.level===1?b.text:"报告");
    if(b.kind==="table"){for(const [i,row] of b.rows.entries())sheet.rows.push({header:i===0,cells:row});}
    else sheet.rows.push({header:!!b.level,cells:[b.runs]});
  }
  if(!sheets.length)start("报告");
  return sheets;
}
export async function workbook(source,Zip){
  const zip=new Zip(),sheets=workbookSheets(source);
  const rels=items=>'<Relationships xmlns="'+relations+'">'+items.join("")+'</Relationships>';
  const relationship=(id,type,target,external=false)=>'<Relationship Id="rId'+id+'" Type="'+rel+'/'+type+'" Target="'+xml(target)+'"'+(external?' TargetMode="External"':'')+'/>';
  zip.file("_rels/.rels",rels([relationship(1,"officeDocument","xl/workbook.xml")]));
  zip.file("xl/workbook.xml",'<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><sheets>'+sheets.map((s,i)=>'<sheet name="'+xml(s.name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join("")+'</sheets></workbook>');
  zip.file("xl/_rels/workbook.xml.rels",rels([...sheets.map((s,i)=>relationship(i+1,"worksheet","worksheets/sheet"+(i+1)+".xml")),relationship(sheets.length+1,"styles","styles.xml")]));
  zip.file("xl/styles.xml",'<styleSheet xmlns="'+main+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF28504A"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf xfId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf xfId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf xfId="0" fontId="0" fillId="0" borderId="0" numFmtId="10" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  for(const [i,sheet] of sheets.entries()){
    const links=[],widths=[];
    const rows=sheet.rows.map(({cells,header},r)=>{
      const body=cells.map((cell,c)=>{
        const value=plain(cell).slice(0,32767),ref=column(c)+(r+1);
        widths[c]=Math.min(64,Math.max(widths[c]||12,Array.from(value).reduce((n,ch)=>n+(ch.charCodeAt(0)>255?2:1),0)+3));
        const href=cell.find(run=>run.link)?.link;
        if(href)links.push({ref,href});
        const numeric=!header && !href && /^-?(?:0|[1-9]\d{0,13})(?:\.\d+)?%?$/.test(value);
        if(numeric){const percent=value.endsWith("%");return '<c r="'+ref+'" s="'+(percent?2:0)+'"><v>'+(percent?Number(value.slice(0,-1))/100:Number(value))+'</v></c>';}
        return '<c r="'+ref+'" s="'+(header?1:0)+'" t="inlineStr"><is><t xml:space="preserve">'+xml(value)+'</t></is></c>';
      }).join("");
      return '<row r="'+(r+1)+'">'+body+'</row>';
    }).join("");
    const cols=widths.map((width,c)=>'<col min="'+(c+1)+'" max="'+(c+1)+'" width="'+width+'" customWidth="1"/>').join("");
    const hyperlinks=links.map((l,n)=>'<hyperlink ref="'+l.ref+'" r:id="rId'+(n+1)+'"/>').join("");
    const name="sheet"+(i+1)+".xml";
    zip.file("xl/worksheets/"+name,'<worksheet xmlns="'+main+'" xmlns:r="'+rel+'">'+(cols?'<cols>'+cols+'</cols>':'')+'<sheetData>'+rows+'</sheetData>'+(hyperlinks?'<hyperlinks>'+hyperlinks+'</hyperlinks>':'')+'</worksheet>');
    if(links.length)zip.file("xl/worksheets/_rels/"+name+".rels",rels(links.map((l,n)=>relationship(n+1,"hyperlink",l.href,true))));
  }
  const type="application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const override=(path,kind)=>'<Override PartName="/xl/'+path+'" ContentType="'+type+kind+'+xml"/>';
  zip.file("[Content_Types].xml",'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+override("workbook.xml","sheet.main")+override("styles.xml","styles")+sheets.map((_,i)=>override("worksheets/sheet"+(i+1)+".xml","worksheet")).join("")+'</Types>');
  return zip.generateAsync({type:"blob",mimeType:type+"sheet",compression:"DEFLATE"});
}
