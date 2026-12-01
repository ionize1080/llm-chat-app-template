import test from "node:test";
import assert from "node:assert/strict";
import {chartSpec,chartDocument} from "../src/inline-chart.mjs";
import {parseMathMarkdown} from "../src/math-markdown.mjs";
import {filesIn,promoteInlineGraphic} from "../src/file-format.mjs";
import {calculatedSheets,workbookSheets} from "../src/workbook.mjs";

test("charts retain negatives, zero and gaps while labels remain inert serialized data",()=>{
  const title="</script> harmless label",spec={type:"bar",title,labels:["一","二","三"],series:[{name:"变化",values:[-3,0,null]}]};
  assert.deepEqual(chartSpec(spec).series,spec.series);
  const html=chartDocument(chartSpec(spec)),payload=html.match(/id="values">([\s\S]+?)<\/script>/)[1];
  assert.equal(JSON.parse(payload).title,title);assert(!payload.includes("<"));
  for(const values of [[1,2],["5",0,1],[null,null,null],[1,Infinity,0],[NaN,2,3]])assert.equal(chartSpec({...spec,series:[{values}]}),null);
  assert.equal(chartSpec({...spec,labels:Array(161).fill("a")}),null);
});
test("Codekey grouped-bar spelling renders as a native multi-series chart",()=>{
  const data={type:"grouped-bar",labels:["甲","乙","丙"],series:[{name:"上周",values:[-12,0,19]},{name:"本周",values:[8,-4,21]}]};
  assert.equal(chartSpec(data).type,"bar");
  assert.deepEqual(chartSpec(data).series,data.series);
  assert.equal(chartSpec({...data,type:"stacked-bar"}),null);
});
test("only complete, marked interactive fences can run and explicit HTML remains a downloadable artifact",()=>{
  const partial="解释\n\n~~~veaix-visual\n<div>图形</div>\n";
  assert.equal(parseMathMarkdown(partial).visuals[0].complete,false);
  assert.equal(parseMathMarkdown(partial+"~~~").visuals[0].complete,true);
  const src="~~~html\n<html><svg></svg></html>\n~~~",files=filesIn(src);
  assert.equal(promoteInlineGraphic(src,files,"制作 HTML 图表","html"),src);
  const rendered=promoteInlineGraphic(src,files,"在回答中画一个流程图","");
  assert.equal(parseMathMarkdown(rendered).visuals[0].text,files[0].content);
  assert.equal(promoteInlineGraphic(src,files,"解释代码里如何画线",""),src);
  assert.equal(parseMathMarkdown("~~~js\nMath.PI\n~~~").visuals.length,0);
});
test("older provider file envelopes recover titles, real newlines, page breaks and worksheet boundaries",()=>{
  const doc="# 简报\n\n第一页\n\n<!-- pagebreak -->\n\n第二页";
  const envelope=JSON.stringify({filename:"简报.docx",format:"docx",content:doc,notes:"不属于正文"});
  const [file]=filesIn("~~~~veaix-docx\n"+envelope+"\n~~~~",false,"docx");
  assert.equal(file.content,doc);assert.equal(file.filename,"简报.docx");
  const source="~~~~veaix-xlsx\n~~~\nveaix-xlsx filename=进度.xlsx\n# 记录\n\n样本说明\n\n## 样本\n\n| 数值 |\n| --- |\n| 18 |\n\n## 来源\n\n[文档](https://example.com/docs)\n~~~\n~~~~";
  const [sheet]=filesIn(source,false,"xlsx");assert.equal(sheet.filename,"进度.xlsx");
  const tabs=workbookSheets(sheet.content);assert.deepEqual(tabs.map(t=>t.name),["样本","来源"]);
  assert(tabs[0].rows.some(row=>row.cells[0][0].text==="样本说明"));
  assert(!filesIn("~~~veaix-docx\n# 未完成",false,"docx").length);
  assert(filesIn("~~~veaix-docx\n# 未完成",true,"docx")[0].draft);
  assert.equal(filesIn("~~~veaix-docx\n"+JSON.stringify({format:"xlsx",content:"绕过"})+"\n~~~")[0].content.startsWith("{"),true);
});

test("Excel calculates bounded local formulas at their native addresses and keeps other expressions as text",async()=>{
  const data="# 模型\n\n说明在表格后保留。\n\n## 数据\n\n原始样本。\n\n| 样本 | 运行 | 预算 | 余额 | 状态 | 率 |\n|---|---|---|---|---|---|\n| A | 18 | 60 | =C2-B2 | =IF(B2>C2,\"超出\",\"正常\") | =ROUND(B2/C2*100,1) |\n| B | 32 | 60 | =C3-B3 | 正常 |  |\n| 合计 | =SUM(B2:B3) |  | =SUM(D2:D3) | =COUNTIF(E2:E3,\"正常\") | =UNKNOWN(B2) |";
  const [s]=await calculatedSheets(data);
  assert.equal(s.rows[0].cells[0][0].text,"样本");
  assert.deepEqual(["2,4","2,5","2,6","3,4","4,2","4,4","4,5"].map(k=>s.calculated.get(k).value),[42,"正常",30,28,50,70,2]);
  assert.equal(s.calculated.has("4,6"),false);
  const [changed]=await calculatedSheets(data.replace("| A | 18","| A | 36"));
  assert.equal(changed.calculated.get("2,4").value,24);
  assert.equal(changed.calculated.get("4,2").value,68);
});
