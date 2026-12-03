import {requestedDiagram} from "./file-format.mjs";

const nativeKeys=/"construction"\s*:\s*"cavalieri"|"viewBox"\s*:\s*\[/;
function objectEnd(text,start) {
  let depth=0,quoted=false,escaped=false;
  for(let i=start;i<Math.min(text.length,start+120000);i++){
    const ch=text[i];
    if(quoted){
      if(escaped) escaped=false;
      else if(ch==="\\") escaped=true;
      else if(ch==='"') quoted=false;
    } else if(ch==='"') quoted=true;
    else if(ch==="{") depth++;
    else if(ch==="}" && --depth===0) return i+1;
  }
  return -1;
}
function sceneKey(body) {
  if (!nativeKeys.test(body) || body.length>120000) return "";
  try {
    const spec=JSON.parse(body);
    if (spec?.construction==="cavalieri") return "cavalieri/"+(spec.height??"slider");
    if (Array.isArray(spec?.viewBox) && Array.isArray(spec.elements)) {
      const {title,caption,...geometry}=spec;
      return JSON.stringify(geometry);
    }
  } catch { /* An unfinished object can still show its completed shapes. */ }
  return "";
}

// Accept a scene that lost its fence only on a turn requesting an illustration.
// Skip surrounding code blocks so examples, nested documents and source stay literal.
export function diagramMarkdown(text,prompt) {
  if (!nativeKeys.test(text) || !requestedDiagram(prompt) ||
      /(?:只(?:要|给|输出)|仅(?:需|返回|输出))\s*(?:JSON|代码)|\b(?:only JSON|JSON only|JSON source code)\b/i.test(prompt)) return text;
  const lines=/^ {0,3}(?:(`{3,}|~{3,})([^\n]*)|(\{))/gm;
  const single=/(?:一[张幅个]|\b(?:one|single)\b).{0,18}(?:图|diagram|drawing|illustration)/i.test(prompt);
  const recovered=new Set(),parts=[];
  let cursor=0;
  for(let m;(m=lines.exec(text));){
    const start=m.index;
    if(m[1]){
      const marker=m[1],kind=m[2].trim().toLowerCase();
      const close=new RegExp("^ {0,3}"+marker[0]+"{"+marker.length+",}[ \\t]*\\r?$","gm");
      close.lastIndex=lines.lastIndex+1;
      const end=close.exec(text),next=end?close.lastIndex:text.length;
      const body=text.slice(lines.lastIndex+1,end?.index??text.length).trim();
      lines.lastIndex=next;
      if (kind==="" || kind==="json"){
        const key=sceneKey(body);
        if(key || !end && nativeKeys.test(body)){
          parts.push(text.slice(cursor,start),marker+"veaix-diagram\n"+body+(end?"\n"+marker:""));
          cursor=next;if(key)recovered.add(key);
        }
      } else if(single && recovered.size && /^(?:veaix-diagram|veaix-geometry)$/.test(kind) &&
                end && !text.slice(next).trim() && recovered.has(sceneKey(body))){
        // Older repairs could append the very same drawing after the conclusion.
        parts.push(text.slice(cursor,start));cursor=next;
      }
      continue;
    }
    const begin=lines.lastIndex-1;
    if(!/^\{\s*"(?:title|construction|viewBox|caption|elements|camera|parameter|vars)"\s*:/.test(text.slice(begin,begin+160))) continue;
    const end=objectEnd(text,begin),next=end<0?text.length:end,body=text.slice(begin,next);
    if(end>=0 && !/^[ \t]*(?:\r?\n|$)/.test(text.slice(next))) continue;
    const key=sceneKey(body);
    if(!key && (end>=0 || !nativeKeys.test(body))) continue;
    parts.push(text.slice(cursor,start),"~~~veaix-diagram\n",body,end>=0?"\n~~~":"");
    cursor=lines.lastIndex=next;if(key)recovered.add(key);
  }
  return parts.length?parts.join("")+text.slice(cursor):text;
}
