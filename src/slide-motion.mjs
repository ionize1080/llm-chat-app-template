const motionLine=/^<!--\s*veaix-motion:\s*(none|fade|push|wipe)(?:\s+(by-item|none))?\s*-->$/i;
export function readMotion(line){
  const match=motionLine.exec(line.trim());
  return match?{transition:match[1].toLowerCase(),build:match[2]?.toLowerCase()==="by-item"}:null;
}
export const stepName=(step,label)=>step>0?"VEAIX reveal "+step+" | "+label:label;
export function revealStep(name){return Number(/^VEAIX reveal (\d+) \|/.exec(name||"")?.[1]||0);}
export function applySlideMotion(xml,motion){
  if(!motion)return xml;
  const targets=new Map();
  if(motion.build)for(const match of xml.matchAll(/<p:cNvPr\b[^>]*>/g)){
    const id=/\bid="(\d+)"/.exec(match[0])?.[1],name=/\bname="([^"]*)"/.exec(match[0])?.[1],step=revealStep(name);
    if(id && step){if(!targets.has(step))targets.set(step,[]);targets.get(step).push(id);}
  }
  const transition={fade:"<p:fade/>",push:'<p:push dir="l"/>',wipe:'<p:wipe dir="l"/>'}[motion.transition];
  let timing="";
  if(targets.size){
    let next=2;
    const cond=delay=>'<p:stCondLst><p:cond delay="'+delay+'"/></p:stCondLst>';
    const par=(id,delay,children,props="")=>'<p:par><p:cTn id="'+id+'" '+props+' fill="hold">'+cond(delay)+'<p:childTnLst>'+children+'</p:childTnLst></p:cTn></p:par>';
    const effect=(shape,first)=>{
      const id=++next,behavior=++next;
      const set='<p:set><p:cBhvr><p:cTn id="'+behavior+'" dur="1" fill="hold">'+cond(0)+'</p:cTn><p:tgtEl><p:spTgt spid="'+shape+'"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>';
      return par(id,0,set,'presetID="1" presetClass="entr" presetSubtype="0" grpId="0" nodeType="'+(first?"clickEffect":"withEffect")+'"');
    };
    const groups=[...targets].sort((a,b)=>a[0]-b[0]).map(([,shapes])=>{
      const click=++next,group=++next;
      return par(click,"indefinite",par(group,0,shapes.map((id,i)=>effect(id,i===0)).join("")));
    }).join("");
    const nav=(tag,evt)=>'<p:'+tag+'><p:cond evt="'+evt+'" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:'+tag+'>';
    timing='<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>'+groups+'</p:childTnLst></p:cTn>'+nav("prevCondLst","onPrev")+nav("nextCondLst","onNext")+'</p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>';
  }
  return xml.replace("</p:sld>",(transition?'<p:transition spd="fast">'+transition+'</p:transition>':"")+timing+"</p:sld>");
}
export const motionDirection=`For a request for animation or a paced talk, add a separate comment immediately BELOW the ## heading of each slide that needs motion, e.g. <!-- veaix-motion: fade by-item -->. Transitions: none, fade, push, wipe. Use by-item for a click to reveal each following exhibit or argument, or none for a transition only. The first body item stays visible. In a veaix-vector, optional integer step:1..6 on individual shapes reveals those parts together on that click; omit step for the initial drawing. A request for no motion takes precedence. Use purposeful builds for an argument, sequence or visual comparison. Keep the source and the initial context visible.`;
