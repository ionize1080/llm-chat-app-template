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
    names.add(title.toLowerCase());sheet={name:title,rows:[],tables:[]};sheets.push(sheet);
  }
  function table(rows){
    const first=sheet.rows.length;
    for(const [i,row] of rows.entries())sheet.rows.push({header:i===0,tableData:i>0,cells:row});
    const headers=rows[0].map(c=>plain(c).trim());
    if(rows.length>1 && headers.every(s=>s && s.length<=255) && new Set(headers.map(s=>s.toLowerCase())).size===headers.length)
      sheet.tables.push({first,last:sheet.rows.length-1,headers});
  }
  const firstSheet=items.findIndex(b=>b.level===2);
  if(firstSheet>0){
    const preamble=items.splice(0,firstSheet).filter(b=>b.level!==1);
    items.splice(1,0,...preamble);
  }
  for(const b of items){
    if(b.kind==="break" || b.kind==="rule")continue;
    if(b.level===2){start(b.text);continue;}
    if(b.level===1 && items.some(x=>x.level===2))continue;
    if(!sheet)start(b.level===1?b.text:"报告");
    if(b.kind==="table")table(b.rows);
    else sheet.rows.push({header:!!b.level,cells:[b.runs]});
  }
  // SpreadsheetML permits one external hyperlink per cell. Keep every distinct
  // citation reachable when prose or a table cell contains several links.
  const cited=new Map(),reachable=new Set();
  for(const s of sheets)for(const row of s.rows)for(const cell of row.cells){
    const links=cell.filter(run=>run.link);if(links.length)reachable.add(links[0].link);
    for(const r of links)if(!cited.has(r.link))cited.set(r.link,r.text||r.link);
  }
  if([...cited.keys()].some(url=>!reachable.has(url))){
    const sources=sheets.find(s=>/来源|引用|sources?|references?/i.test(s.name));
    if(sources)sheet=sources;else start("引用来源");
    table([[[{text:"引用"}],[{text:"来源网址"}]],...[...cited].map(([url,label])=>[[{text:label}],[{text:url,link:url}]])]);
  }
  if(!sheets.length)start("报告");
  // Keep the first table header at A1 so formulas supplied for the data keep their addresses.
  for(const tab of sheets){
    const first=tab.rows.findIndex(row=>row.tableData)-1;
    if(first<=0)continue;
    tab.rows=[...tab.rows.slice(first),...tab.rows.slice(0,first)];
    for(const t of tab.tables){t.first-=first;t.last-=first;}
  }
  return sheets;
}
function numericText(value){
  if(!/^-?(?:0|[1-9]\d{0,13})(?:\.\d+)?%?$/.test(value))return;
  return value.endsWith("%")?Number(value.slice(0,-1))/100:Number(value);
}
export async function calculatedSheets(source){
  const sheets=workbookSheets(source);
  if(sheets.some(s=>s.rows.some(r=>r.tableData && r.cells.some(c=>c[0]?.text.startsWith("="))))){
    const {calculateCells}=await import("./sheet-values.mjs");
    for(const sheet of sheets)calculateCells(sheet,numericText);
  }
  return sheets;
}
export async function workbook(source,Zip){
  const zip=new Zip(),sheets=await calculatedSheets(source);
  const rels=items=>'<Relationships xmlns="'+relations+'">'+items.join("")+'</Relationships>';
  const relationship=(id,type,target,external=false)=>'<Relationship Id="rId'+id+'" Type="'+rel+'/'+type+'" Target="'+xml(target)+'"'+(external?' TargetMode="External"':'')+'/>';
  zip.file("_rels/.rels",rels([relationship(1,"officeDocument","xl/workbook.xml")]));
  zip.file("xl/workbook.xml",'<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><sheets>'+sheets.map((s,i)=>'<sheet name="'+xml(s.name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join("")+'</sheets><calcPr calcId="0" calcMode="auto" fullCalcOnLoad="1"/></workbook>');
  zip.file("xl/_rels/workbook.xml.rels",rels([...sheets.map((s,i)=>relationship(i+1,"worksheet","worksheets/sheet"+(i+1)+".xml")),relationship(sheets.length+1,"styles","styles.xml")]));
  zip.file("xl/styles.xml",'<styleSheet xmlns="'+main+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF28504A"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf xfId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf xfId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf xfId="0" fontId="0" fillId="0" borderId="0" numFmtId="10" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  let tableCount=0;
  for(const [i,sheet] of sheets.entries()){
    const links=[],widths=[];
    const rows=sheet.rows.map(({cells,header},r)=>{
      const body=cells.map((cell,c)=>{
        const value=plain(cell).slice(0,32767),ref=column(c)+(r+1);
        widths[c]=Math.min(64,Math.max(widths[c]||12,Array.from(value).reduce((n,ch)=>n+(ch.charCodeAt(0)>255?2:1),0)+3));
        const href=cell.find(run=>run.link)?.link;
        if(href)links.push({ref,href});
        const result=sheet.calculated?.get((r+1)+","+(c+1));
        if(result)return '<c r="'+ref+'" t="'+result.type+'"><f>'+xml(result.formula)+'</f><v>'+xml(result.type==="b"?Number(result.value):result.value)+'</v></c>';
        const numeric=!header && !href?numericText(value):undefined;
        if(numeric!==undefined)return '<c r="'+ref+'" s="'+(value.endsWith("%")?2:0)+'"><v>'+numeric+'</v></c>';
        return '<c r="'+ref+'" s="'+(header?1:0)+'" t="inlineStr"><is><t xml:space="preserve">'+xml(value)+'</t></is></c>';
      }).join("");
      return '<row r="'+(r+1)+'">'+body+'</row>';
    }).join("");
    const cols=widths.map((width,c)=>'<col min="'+(c+1)+'" max="'+(c+1)+'" width="'+width+'" customWidth="1"/>').join("");
    const hyperlinks=links.map((l,n)=>'<hyperlink ref="'+l.ref+'" r:id="rId'+(n+1)+'"/>').join("");
    const name="sheet"+(i+1)+".xml";
    const sheetRels=links.map((l,n)=>relationship(n+1,"hyperlink",l.href,true));
    const parts=sheet.tables.map(t=>{
      const id=++tableCount,ref="A"+(t.first+1)+":"+column(t.headers.length-1)+(t.last+1);
      const columns=t.headers.map((h,c)=>'<tableColumn id="'+(c+1)+'" name="'+xml(h)+'"/>').join("");
      const title="VeaixTable"+id;
      zip.file("xl/tables/table"+id+".xml",'<table xmlns="'+main+'" id="'+id+'" name="'+title+'" displayName="'+title+'" ref="'+ref+'" totalsRowShown="0"><autoFilter ref="'+ref+'"/><tableColumns count="'+t.headers.length+'">'+columns+'</tableColumns><tableStyleInfo name="TableStyleMedium4" showRowStripes="1" showFirstColumn="0" showLastColumn="0" showColumnStripes="0"/></table>');
      const rid=sheetRels.length+1;sheetRels.push(relationship(rid,"table","../tables/table"+id+".xml"));
      return '<tablePart r:id="rId'+rid+'"/>';
    });
    const frozen=sheet.tables[0]?.first===0?'<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>':"";
    const tableParts=parts.length?'<tableParts count="'+parts.length+'">'+parts.join("")+'</tableParts>':"";
    const print='<pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="'+(widths.length>4?'landscape':'portrait')+'" fitToWidth="1" fitToHeight="0"/>';
    zip.file("xl/worksheets/"+name,'<worksheet xmlns="'+main+'" xmlns:r="'+rel+'"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'+frozen+(cols?'<cols>'+cols+'</cols>':'')+'<sheetData>'+rows+'</sheetData>'+(hyperlinks?'<hyperlinks>'+hyperlinks+'</hyperlinks>':'')+print+tableParts+'</worksheet>');
    if(sheetRels.length)zip.file("xl/worksheets/_rels/"+name+".rels",rels(sheetRels));
  }
  const type="application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const override=(path,kind)=>'<Override PartName="/xl/'+path+'" ContentType="'+type+kind+'+xml"/>';
  zip.file("[Content_Types].xml",'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+override("workbook.xml","sheet.main")+override("styles.xml","styles")+Array.from({length:tableCount},(_,i)=>override("tables/table"+(i+1)+".xml","table")).join("")+sheets.map((_,i)=>override("worksheets/sheet"+(i+1)+".xml","worksheet")).join("")+'</Types>');
  return zip.generateAsync({type:"blob",mimeType:type+"sheet",compression:"DEFLATE"});
}
