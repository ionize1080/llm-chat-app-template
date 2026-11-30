const xml = text => String(text).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,"").replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"})[c]);
export function blocks(content) {
  return content.split(/\r?\n/).filter(l=>l.trim()).map(line=>{
    const match=/^(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)?(.*)$/.exec(line.trim());
    const prefix=(match[1]||"").trim();
    return {kind:prefix==="#"?"title":prefix.startsWith("#")?"heading":prefix?"list":"paragraph",
      text:match[2].replace(/\*\*([^*]+)\*\*/g,"$1").replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,"$1 ($2)")};
  });
}
export function slides(content) {
  const pages=[];
  let page;
  const outline=blocks(content);
  // A leading document title labels the deck. A second-level heading starts
  // a slide, so a one-slide brief does not acquire an extra title slide.
  if (outline[0]?.kind === "title" && outline[1]?.kind === "heading") outline.shift();
  for (const b of outline) {
    if (b.kind==="title" || b.kind==="heading" || !page) {
      page={title:b.text,lines:[]}; pages.push(page); continue;
    }
    const chunks=b.text.match(/[\s\S]{1,160}/gu)||[];
    for (const text of chunks) {
      if (page.lines.length===5 || (page.lines.length && page.lines.join("").length+text.length>330)) {
        page={title:page.title.replace(/（续）$/,"")+"（续）",lines:[]}; pages.push(page);
      }
      page.lines.push(text);
    }
  }
  return pages;
}
export async function presentation(content, Library) {
  const doc=new Library();
  doc.layout="LAYOUT_WIDE"; doc.author="VEAIX"; doc.subject="演示文稿";
  const pages=slides(content);
  doc.title=pages[0]?.title || "演示文稿";
  for (const [index,page] of pages.entries()) {
    const slide=doc.addSlide(); const cover=index===0 && !page.lines.length;
    slide.background={color:cover?"243D39":"FBF8F2"};
    const tx=(text,options)=>slide.addText(text,{fontFace:"Microsoft YaHei",margin:0,breakLine:false,fit:"shrink",...options});
    tx(page.title,{x:0.85,y:cover?2.1:0.65,w:11.6,h:cover?2.2:1.0,fontSize:cover?44:32,bold:true,color:cover?"FFFFFF":"243D39",valign:"mid"});
    if (page.lines.length) {
      const rich=page.lines.map((text,i)=>({text,options:{bullet:{indent:23},breakLine:i<page.lines.length-1}}));
      tx(rich,{x:1.0,y:1.95,w:11.1,h:4.65,fontSize:23,color:"243D39",valign:"top",paraSpaceAfterPt:16});
    }
    tx(String(index+1)+" / "+pages.length,{x:11.25,y:6.9,w:1.15,h:0.3,fontSize:11,align:"right",color:cover?"CFD9D3":"58716B"});
  }
  return doc.write({outputType:"blob",compression:true});
}
export async function documentFile(content, Zip) {
  const zip=new Zip();
  const mime="application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  zip.file("[Content_Types].xml",'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
  const rel=(id,type,target)=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="'+id+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/'+type+'" Target="'+target+'"/></Relationships>';
  zip.file("_rels/.rels",rel("rId1","officeDocument","word/document.xml"));
  zip.file("word/_rels/document.xml.rels",rel("rId1","styles","styles.xml"));
  const ns='xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const styles=[["Normal","Normal",22],["Title","Title",42],["Heading1","Heading 1",30]].map(([id,name,size])=>
    '<w:style w:type="paragraph" w:styleId="'+id+'"><w:name w:val="'+name+'"/><w:pPr><w:spacing w:before="'+(id==="Normal"?0:180)+'" w:after="110"/>'+(id==="Heading1"?'<w:outlineLvl w:val="0"/>':'')+'</w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Microsoft YaHei"/>'+(id==="Normal"?'':'<w:b/>')+'<w:sz w:val="'+size+'"/></w:rPr></w:style>').join("");
  zip.file("word/styles.xml",'<w:styles '+ns+'>'+styles+'</w:styles>');
  const paragraphs=blocks(content).map(({kind,text})=>'<w:p><w:pPr><w:pStyle w:val="'+({title:"Title",heading:"Heading1"}[kind]||"Normal")+'"/></w:pPr><w:r><w:t xml:space="preserve">'+xml((kind==="list"?"• ":"")+text)+'</w:t></w:r></w:p>').join("");
  zip.file("word/document.xml",'<w:document '+ns+'><w:body>'+paragraphs+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1320" w:bottom="1440" w:left="1320"/></w:sectPr></w:body></w:document>');
  return zip.generateAsync({type:"blob",mimeType:mime,compression:"DEFLATE"});
}
