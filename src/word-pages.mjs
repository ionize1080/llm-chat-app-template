// docx-preview splits explicit page breaks. CSS column fragmentation lays out the
// remaining continuous paragraphs and tables at the document's physical page size.
export function wordPages(sections){
  const pages=[];
  for(const sheet of sections){
    const article=sheet.querySelector(":scope > article:only-of-type");
    const css=getComputedStyle(sheet),height=parseFloat(css.minHeight);
    const usable=Math.floor(height-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom));
    if(!article || !Number.isFinite(usable) || usable<=0 || article.offsetHeight<=usable+1){
      pages.push({sheet});continue;
    }
    const frame=document.createElement("div");
    frame.className="word-columns";frame.style.height=usable+"px";
    article.before(frame);frame.append(article);
    sheet.style.height=css.minHeight;
    const width=article.getBoundingClientRect().width;
    const count=width?Math.max(1,Math.ceil((article.scrollWidth-1)/width)):1;
    for(let column=0;column<count;column++)pages.push({sheet,frame,offset:column*width});
  }
  return pages;
}
