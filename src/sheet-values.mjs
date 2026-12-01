import FormulaParser from "fast-formula-parser";

const functions=new Set("SUM AVERAGE MIN MAX COUNT COUNTA COUNTIF SUMIF IF IFERROR ROUND ROUNDUP ROUNDDOWN ABS AND OR NOT TRUE FALSE".split(" "));
const tokens=/(?:"(?:[^"]|"")*"|\$?[a-z]{1,3}\$?[1-9]\d*(?![a-z0-9_])|[a-z]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|<>|<=|>=|[(),:+\-*/^%=<>]|\s+)/iy;

// Accept arithmetic and local-cell formulas. Everything else stays plain text in both outputs.
function localFormula(value){
  if(!value.startsWith("=") || value.length>512)return;
  const expression=value.slice(1);
  let i=0,count=0,depth=0;
  while(i<expression.length){
    tokens.lastIndex=i;const match=tokens.exec(expression);if(!match || ++count>192)return;
    const token=match[0];i=tokens.lastIndex;
    if(/^[a-z]+$/i.test(token) && (!functions.has(token.toUpperCase()) || !/^\s*\(/.test(expression.slice(i))))return;
    if(token==="(")depth++;
    if(token===")")depth--;
    if(depth>24 || depth<0)return;
  }
  if(i && depth===0)return expression;
}

export function calculateCells(sheet,numericText){
  const cells=new Map(), positions=new Map(), formulas=new Map(), pending=new Set();
  const at=(row,col)=>row+","+col;
  for(const [r,row] of sheet.rows.entries()){
    for(const [c,runs] of row.cells.entries()){
      const cell=at(r+1,c+1),value=runs.map(run=>run.text).join("");
      const formula=row.tableData && !runs.some(run=>run.link) && localFormula(value);
      if(formula){formulas.set(cell,formula);positions.set(cell,{row:r+1,col:c+1,sheet:sheet.name});}
      cells.set(cell,numericText(value)??value);
    }
  }
  if(!formulas.size)return;
  const errors=FormulaParser.FormulaError,calculated=new Map();
  // Dependency traversal is separate from parsing; a parser instance handles one expression at a time.
  function walkRange(ref,read){
    const {from,to}=ref,h=to.row-from.row+1,w=to.col-from.col+1;
    if(h<=0 || w<=0 || h*w>10000)throw errors.REF;
    return Array.from({length:h},(_,r)=>Array.from({length:w},(_,c)=>read(at(from.row+r,from.col+c))));
  }
  const lookup=key=>cells.get(key)??null;
  const parser=new FormulaParser({onCell:ref=>lookup(at(ref.row,ref.col)),onRange:ref=>walkRange(ref,lookup)});
  const deps=new FormulaParser.DepParser();
  let reads=0;
  function evaluate(key){
    if(++reads>200000 || pending.size>64 || pending.has(key))throw errors.REF;
    const formula=formulas.get(key);if(!formula || calculated.has(key))return;
    const position=positions.get(key);pending.add(key);
    let result;
    try{
      for(const ref of deps.parse(formula,position)){
        if(ref.from)walkRange(ref,evaluate);else evaluate(at(ref.row,ref.col));
      }
      result=parser.parse(formula,position);
      if(typeof result==="number" && !Number.isFinite(result))result=errors.NUM;
    }catch(e){result=e instanceof errors?e:errors.VALUE;}
    finally{pending.delete(key);}
    if(result instanceof errors){cells.set(key,result);calculated.set(key,{formula,type:"e",value:result.error});return;}
    const type={number:"n",boolean:"b",string:"str"}[typeof result];
    if(!type)return;
    cells.set(key,result);calculated.set(key,{formula,type,value:result});
  }
  for(const key of formulas.keys()){
    if(reads>=200000)break;
    evaluate(key);
  }
  sheet.calculated=calculated;
}
