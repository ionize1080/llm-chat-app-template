import {marked} from "marked";
import {publicURL} from "./search.mjs";

// Only expand numbered citations identifiable from the surrounding prose.
// Use Markdown tokens to leave code, images, existing links and definitions intact.
export function linkResearchCitations(markdown,sources) {
  if(!sources?.length || !/\[\d+\]/.test(markdown))return markdown;
  const edits=[];
  const cue=/(?:正文|文档|站点|来源|出处|参见|参考文献|研究报告|论文|资料|文献|\b(?:sources?|references?|refs?\.?|documentation|report|see))\s*[:：]?\s*[（(]?\s*$/iu;
  const group=/\[(\d+)\](?:(?:\s*[/、,，;；]\s*|(?=\[))\[\d+\])*/g;
  const tokens=marked.lexer(markdown);
  function scan(raw,start) {
    for(const mark of raw.matchAll(group)){
      const before=raw.slice(0,mark.index),after=raw.slice(mark.index+mark[0].length);
      if(/[!\\]$/.test(before) || /^(?:[:(]|\[[^\d])/.test(after))continue;
      // The last form is a measurement immediately cited in prose, e.g. "24px[3]".
      if(!cue.test(before) && !/(?:^|[^\w])\d+(?:\.\d+)?(?:px|pt|%|％)\s*$/iu.test(before))continue;
      for(const numeric of mark[0].matchAll(/\[(\d+)\]/g)){
        const n=Number(numeric[1]),url=publicURL(sources[n-1]?.url);
        if(!url || String(n)!==numeric[1] || tokens.links?.[numeric[1]])continue;
        const offset=start+mark.index+numeric.index+numeric[0].length;
        const destination=/[()]/.test(url)?"<"+url+">":url;
        edits.push({offset,suffix:"("+destination+")"});
      }
    }
  }
  function walk(children,parent,base) {
    let at=0;
    for(const node of children){
      if(typeof node.raw!=="string" || !node.raw)continue;
      const index=parent.indexOf(node.raw,at);
      if(index<0)continue;
      at=index+node.raw.length;
      if(["code","codespan","html","link","image","def","escape"].includes(node.type))continue;
      if(node.type==="table"){
        let cellAt=0;
        for(const cell of [node.header,...node.rows].flat()){
          if(!cell.text)continue;
          const cellIndex=node.raw.indexOf(cell.text,cellAt);
          if(cellIndex<0)continue;
          cellAt=cellIndex+cell.text.length;
          walk(cell.tokens,node.raw.slice(cellIndex,cellAt),base+index+cellIndex);
        }
        continue;
      }
      const nested=node.items||node.tokens;
      if(nested){
        // Inline HTML and math have their own syntax; do not rewrite their contents.
        if(!nested.some(t=>t.type==="html"))walk(nested,node.raw,base+index);
      }else if(node.type==="text" && !/[$]|\\[([]/.test(node.raw))scan(node.raw,base+index);
    }
  }
  walk(tokens,markdown,0);
  for(const {offset,suffix} of edits.reverse())markdown=markdown.slice(0,offset)+suffix+markdown.slice(offset);
  return markdown;
}
