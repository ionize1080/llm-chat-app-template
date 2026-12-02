import katex from "katex";
import {mml2omml} from "mathml2omml";
import {ImportedXmlComponent} from "docx";

export function wordEquation(run) {
  let markup;
  try {
    markup=katex.renderToString(run.math,{displayMode:!!run.display,output:"mathml",throwOnError:true,trust:false,strict:"ignore",maxExpand:1000,maxSize:20,macros:{}});
  }catch{throw Error("Word 公式无法排版，请检查这段 LaTeX："+run.math.slice(0,80));}
  const math=markup.match(/<math\b[\s\S]*?<\/math>/)?.[0].replace(/<annotation\b[\s\S]*?<\/annotation>/g,"")
    .replace(/<mpadded\b[^>]*>/g,"<mrow>").replace(/<\/mpadded>/g,"</mrow>");
  if(!math)throw Error("未能解析 Word 公式。");
  // docx's import API returns a document fragment. A paragraph needs its
  // single oMath element, not the anonymous fragment wrapper.
  const xml=mml2omml(math),equation=ImportedXmlComponent.fromXmlString(xml).root[0];
  if(!equation || !xml.includes("<m:t"))throw Error("Word 公式转换失败："+run.math.slice(0,80));
  return equation;
}
