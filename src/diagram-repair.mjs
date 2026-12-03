import {readDiagram} from "./diagram-scene.mjs";
import {filesIn,omitDiagrams,requestedDiagram,visualFile} from "./file-format.mjs";
import {parseMathMarkdown} from "./math-markdown.mjs";
import {REFUSAL} from "./shared.mjs";

const native = kind => kind === "veaix-diagram" || kind === "veaix-geometry";
function fits(scene,intent,rotateOnly) {
  if (!scene) return false;
  if (intent === "static") return !scene.parameter;
  if (intent !== "dynamic") return true;
  if (rotateOnly && scene.camera) return true;
  return !!scene.parameter && (typeof scene.camera?.yaw==="function" || typeof scene.camera?.pitch==="function" ||
    scene.elements.some(el=>Object.values(el.attrs).some(v=>typeof v==="function") || el.world?.some(p=>p.some(v=>typeof v==="function"))));
}

export function diagramRepair(content,prompt) {
  const intent = requestedDiagram(prompt);
  if ((!intent && (!/veaix-(?:diagram|geometry)/.test(content) || omitDiagrams(prompt))) || !content.trim() || content.trim() === REFUSAL) return null;
  const canon = content.replace(/\r\n/g,"\n"), visuals = parseMathMarkdown(canon,{captureVisualSource:true}).visuals;
  const diagrams = visuals.filter(v=>native(v.kind)).map(v=>({visual:v,scene:v.complete && readDiagram(v.text)}));
  const broken = diagrams.find(v=>!v.scene), target = intent || "diagram";
  const rotateOnly = /旋转|rotat/i.test(prompt) && !/动画|滑[块杆]|播放|animate|animation|slider/i.test(prompt);
  if (!broken && (!intent || diagrams.some(v=>fits(v.scene,target,rotateOnly)))) return null;
  const prior = broken?.visual || visuals.find(v=>v.kind === "veaix-visual") || diagrams[0]?.visual;
  let start = prior ? canon.indexOf(prior.block) : -1, end = start >= 0 ? start+prior.block.length : -1;
  if (start < 0) {
    const file = filesIn(canon).find(f=>visualFile(f.format));
    if (file) { start=file.start; end=file.end; }
  }
  return {
    instruction:"Supply the "+target+" illustration for this explanation as ONE complete veaix-diagram fenced JSON block, matching the symbols and facts in your preceding answer. "+
      (intent === "dynamic" ? "Use a parameter that visibly changes the geometry, or a rotatable 3D camera. " : intent === "static" ? "Omit the parameter. " : "")+
      "Return just this native diagram. The app will insert it into the existing explanation.",
    apply(reply) {
      const match = parseMathMarkdown(reply).visuals.find(v=>native(v.kind) && v.complete && fits(readDiagram(v.text),target,rotateOnly));
      if (!match) return null;
      const block = "~~~veaix-diagram\n"+match.text+"\n~~~";
      return start < 0 ? canon.trimEnd()+"\n\n"+block : canon.slice(0,start)+block+canon.slice(end);
    },
  };
}
