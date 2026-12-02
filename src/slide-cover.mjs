export function coverFeature(pages){
  const first=pages[0];if(!first || first.design?.kind==="classic")return null;
  const authored=first.items.find(b=>["art","vector"].includes(b.kind));
  if(authored)return authored;
  const blocks=pages.slice(1).flatMap(p=>p.items),preferred=first.design.kind==="gallery"?["art","vector","quote","chart"]:first.design.kind==="folio"?["quote","art","vector","chart"]:["chart","vector","stat","art","quote"];
  for(const kind of preferred){const block=blocks.find(b=>b.kind===kind);if(block)return block;}
  const opener=first.items.find(b=>b.kind==="paragraph" && b.text && b.text!==first.title);
  const chapter=pages.slice(1).find(p=>p.title && p.title!==first.title);
  return {kind:"letterpress",text:opener?.text||chapter?.title||first.title};
}
export function coverComposition(feature,kind,authored){
  if(authored)return authored;
  if(feature.kind==="art")return "spread";
  if(feature.kind==="vector")return kind==="gallery"?"poster":"panorama";
  if(feature.kind==="quote" || feature.kind==="letterpress")return "poster";
  return "spread";
}
export function coverFrames(mode){
  if(mode==="panorama")return {
    title:{x:.78,y:.34,w:7.10,h:1.47,fontSize:38},copy:{x:8.28,y:.66,w:4.23,h:1.02},
    panel:{x:0,y:2.13,w:13.333,h:5.37},pageColor:"ink",sourcesColor:"ink"
  };
  if(mode==="poster")return {
    title:{x:7.22,y:1.47,w:5.28,h:2.37,fontSize:41},copy:{x:7.25,y:4.13,w:4.95,h:1.79},
    panel:{x:0,y:0,w:6.63,h:7.5},pageColor:"light",sourcesColor:"ink"
  };
  return {
    title:{x:.76,y:1.38,w:5.12,h:2.45,fontSize:38},copy:{x:.80,y:4.14,w:5,h:2.04},
    panel:{x:6.37,y:0,w:6.963,h:7.5},pageColor:"ink",sourcesColor:"light"
  };
}
export function drawCoverFeature(slide,doc,feature,design,works,notes,area){
  const d=design;
  const text=(value,options)=>slide.addText(value,{fontFace:d.body,color:d.ink,margin:0,fit:"shrink",valign:"mid",...options});
  const panel=(x,y,w,h,color)=>slide.addShape(doc.ShapeType.rect,{x,y,w,h,line:{transparency:100},fill:{color}});
  const {x:left,y:top,w:width,h:height}=area;
  panel(left,top,width,height,d.tint);
  if(feature.kind==="art" && works.get(feature.id)){
    const art=works.get(feature.id),imageHeight=height-1.23,factor=Math.min((width-.62)/art.w,imageHeight/art.h),w=art.w*factor,h=art.h*factor;
    slide.addImage({data:art.data,x:left+(width-w)/2,y:top+.33+(imageHeight-h)/2,w,h,altText:art.title,objectName:"Cover plate · "+art.title});
    text([art.artist,art.date].filter(Boolean).join("  ·  "),{x:left+.35,y:top+height-.77,w:width-.7,h:.32,fontSize:13,align:"center"});
    notes.push([art.title,art.artist,art.date,art.accession,"The Metropolitan Museum of Art, Public Domain","https://www.metmuseum.org/art/collection/search/"+feature.id].join(" · "));
    return;
  }
  if(feature.kind==="chart"){
    const c=feature.chart;
    text(c.title,{x:left+.55,y:top+.44,w:width-1.1,h:.74,fontFace:d.head,fontSize:23,bold:true});
    slide.addChart(doc.ChartType[c.type],c.series.map(s=>({name:s.name,labels:c.labels,values:s.values})),{
      x:left+.42,y:top+1.42,w:width-.86,h:height-2.15,objectName:"Cover figure · "+c.title,barDir:"col",barGrouping:"clustered",
      showLegend:c.series.length>1,legendPos:"b",legendFontFace:d.body,legendFontSize:12,legendColor:d.ink,showTitle:false,
      showValAxisTitle:!!c.unit,valAxisTitle:c.unit,valAxisTitleFontFace:d.body,valAxisTitleFontSize:12,
      catAxisLabelFontFace:d.body,catAxisLabelFontSize:13,catAxisLabelColor:d.ink,valAxisLabelFontFace:d.body,valAxisLabelFontSize:11,valAxisLabelColor:d.ink,
      valGridLine:{color:"CBD1D4",size:.55},catAxisLineColor:"82929A",valAxisLineShow:false,lineSize:3,showMarker:c.type==="line",
      chartColors:[d.accent,d.secondary,"61734D","655483"],showBorder:false,displayBlanksAs:"gap",
      ...(c.type==="bar"?{valAxisMinVal:Math.min(0,...c.series.flatMap(s=>s.values).filter(Number.isFinite))}:{})
    });
    return;
  }
  if(feature.kind==="vector")return;
  if(feature.kind==="stat"){
    text(feature.value,{x:left+.5,y:top+height*.27,w:width-1,h:1.55,fontFace:d.latin,fontSize:70,bold:true,color:d.accent});
    text(feature.label,{x:left+.52,y:top+height*.51,w:width-1.04,h:1.22,fontSize:23});
    return;
  }
  // Receding page edges and the actual opening quotation form a book jacket.
  for(let i=0;i<4;i++)panel(left+.39+i*.12,top+.52+i*.12,width-.96-i*.12,height-1.09-i*.12,i%2?d.paper:d.secondary);
  panel(left+.85,top+1.02,width-1.44,height-1.60,d.paper);
  const quotation=feature.text||"";
  text(quotation,{x:left+1.14,y:top+1.50,w:width-2.04,h:height-3.18,fontSize:feature.kind==="quote"?34:45,fontFace:/[\u3400-\u9fff]/.test(quotation)?d.head:d.latin,color:d.ink});
  panel(left+1.14,top+height-1.47,1.05,.045,d.accent);
}
