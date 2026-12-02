import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {blocks,documentFile,forgetWord} from "../src/office.mjs";
import {chartFigure} from "../src/office-figures.mjs";
import {pdfFile,forgetPdf} from "../src/pdf-output.mjs";

test("saved ETH, inline and table formulas become editable Word equations while code/currency stay literal",async()=>{
  const source=String.raw`# 公式
正文 $x_1^2$，成本 $5 和 $10。

$$F=(x_1\lor x_2\lor x_3)\land(\lnot x_1\lor x_2\lor x_3)$$

\[\frac{\sqrt n}{n} \to 0\]

| 量 | 绝对值 |
|---|---|
| \(x_1\) | $|x|$ |
`+"\n~~~tex\n$$literal$$\nsecond line\n~~~";
  const first=documentFile(source);assert.equal(first,documentFile(source));
  const zip=await JSZip.loadAsync(await (await first).arrayBuffer()),xml=await zip.file("word/document.xml").async("string");
  assert.equal((xml.match(/<m:oMath[ >]/g)||[]).length,5);
  for(const s of ["<m:sSub>","<m:sSubSup>","<m:f>","<m:rad>","∨","∧","¬","$5","$10","$$literal$$","<w:br"])assert(xml.includes(s),s);
  assert(!xml.includes("\\lor"));assert(!xml.includes('w:lineRule="exact"'));forgetWord();
});
test("document charts use validated data and escape displayed labels",()=>{
  const content='~~~veaix-chart\n'+JSON.stringify({type:"bar",title:"Scores",unit:"pts",labels:["<A>","B"],series:[{name:"<red>",values:[-2,5]}]})+'\n~~~';
  const [chart]=blocks(content);
  assert.equal(chart.kind,"chart");const {svg}=chartFigure(chart.chart);
  assert.match(svg,/&lt;A&gt;/);assert.match(svg,/&lt;red&gt;/);assert(!svg.includes("<red>"));
});
test("PDF downloads retry a temporary renderer outage and share the result with the preview",async(t)=>{
  const get=t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:503}));
  get.mock.mockImplementationOnce(async()=>new Response("%PDF-1.7",{headers:{"content-type":"application/pdf"}}),1);
  const pdf=pdfFile("Inline $x_1$.");
  assert.equal(pdf,pdfFile("Inline $x_1$."));
  assert.equal(await (await pdf).text(),"%PDF-1.7");
  assert.equal(get.mock.callCount(),2);
  forgetPdf();
});
