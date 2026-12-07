import {Lexer} from "marked";
import {readDiagram} from "./diagram-scene.mjs";
import {filesIn,omitDiagrams,requestedDiagram,visualFile} from "./file-format.mjs";
import {parseMathMarkdown} from "./math-markdown.mjs";
import {REFUSAL} from "./shared.mjs";
import {diagramMarkdown} from "./diagram-markdown.mjs";

const native = kind => kind === "veaix-diagram" || kind === "veaix-geometry";
function figureAnchor(markdown) {
  let cursor = 0;
  for (const token of Lexer.lex(markdown)) {
    const start = markdown.indexOf(token.raw, cursor);
    if (start < 0) continue;
    cursor = start + token.raw.length;
    if ((token.type === "paragraph" || token.type === "heading") &&
        /下图|如图|见图|图中|图里|这幅图|figure below|diagram below|in the (?:figure|diagram)/i.test(token.text)) {
      return start + token.raw.trimEnd().length;
    }
  }
  return markdown.trimEnd().length;
}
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
  const canon = diagramMarkdown(content.replace(/\r\n/g,"\n"),prompt), visuals = parseMathMarkdown(canon,{captureVisualSource:true}).visuals;
  const diagrams = visuals.filter(v=>native(v.kind)).map(v=>({visual:v,scene:v.complete && readDiagram(v.text)}));
  const rotateOnly = /旋转|rotat/i.test(prompt) && !/动画|滑[块杆]|播放|animate|animation|slider/i.test(prompt);
  // A live numeric label can be intentional. When the caption promises movement,
  // validate that particular drawing even if another figure satisfies the prompt.
  const stalled = diagrams.find(({scene}) => scene?.parameter && !fits(scene,"dynamic",rotateOnly) &&
    /扫过|扫描线|移动|平移|旋转|沿.+滑动|\b(?:sweeps?|moves?|rotates?|slides?)\b/i.test(scene.title+" "+scene.caption));
  const broken = diagrams.find(v=>!v.scene) || stalled;
  const target = broken?.scene && intent !== "static" ? "dynamic" : intent || "diagram";
  if (!broken && (!intent || diagrams.some(v=>fits(v.scene,target,rotateOnly)))) return null;
  const prior = broken?.visual || visuals.find(v=>v.kind === "veaix-visual") || diagrams[0]?.visual;
  let start = prior ? canon.indexOf(prior.block) : -1, end = start >= 0 ? start+prior.block.length : -1;
  if (start < 0) {
    const file = filesIn(canon).find(f=>visualFile(f.format));
    if (file) { start=file.start; end=file.end; }
  }
  return {
    instruction:"Supply the "+target+" illustration for this explanation as ONE complete veaix-diagram fenced JSON block, matching the symbols and facts in your preceding answer. "+
      (broken?.scene ? "Repair diagram "+(diagrams.indexOf(broken)+1)+" in the preceding answer. " : "")+
      (target === "dynamic" ? "Bind the moving geometry and its readout to the same parameter, or use a rotatable 3D camera for a rotation request. " : target === "static" ? "Omit the parameter. " : "")+
      "Return just this native diagram. The app will insert it into the existing explanation.",
    apply(reply) {
      const match = parseMathMarkdown(diagramMarkdown(reply,prompt)).visuals.find(v=>native(v.kind) && v.complete && fits(readDiagram(v.text),target,rotateOnly));
      if (!match) return null;
      const block = "~~~veaix-diagram\n"+match.text+"\n~~~";
      if (start >= 0) return canon.slice(0,start)+block+canon.slice(end);
      const at = figureAnchor(canon);
      return canon.slice(0,at)+"\n\n"+block+canon.slice(at);
    },
  };
}
