// A deck selects its composition, colour and typography independently. Documents
// written before the design directive retain the original house style.
const palettes = {
  cobalt: {ink:"172946",accent:"144C9B",cover:"173B76",paper:"FFFFFF",tint:"EBF1F9",secondary:"B64A30"},
  vermilion: {ink:"2A2420",accent:"A33C26",cover:"702F24",paper:"FCFAF7",tint:"F4EDE6",secondary:"396E72"},
  mulberry: {ink:"342235",accent:"84345A",cover:"542541",paper:"FCF9FA",tint:"F2EAF0",secondary:"31716E"},
  pine: {ink:"153831",accent:"216956",cover:"17463E",paper:"FAFCFA",tint:"E8F1EC",secondary:"AF4932"},
  graphite: {ink:"202328",accent:"424A57",cover:"242930",paper:"FFFFFF",tint:"EDF0F2",secondary:"A93F32"}
};
const typefaces = {
  modern:{head:"DengXian",body:"Microsoft YaHei",display:"DengXian",latin:"Aptos Display"},
  editorial:{head:"SimSun",body:"Microsoft YaHei",display:"Georgia",latin:"Georgia"},
  book:{head:"SimSun",body:"SimSun",display:"Georgia",latin:"Georgia"},
  humanist:{head:"KaiTi",body:"Microsoft YaHei",display:"KaiTi",latin:"Palatino Linotype"}
};
const defaults = {report:["cobalt","modern"],gallery:["graphite","editorial"],folio:["mulberry","book"]};
export const classicDesign={kind:"classic",ink:"263E3A",accent:"28504A",cover:"263E3A",paper:"FFFCF7",tint:"F1F5EF",secondary:"B4563A",
  head:"Microsoft YaHei",body:"Microsoft YaHei",display:"Microsoft YaHei",latin:"Microsoft YaHei"};
const directive=/^(\s*#[ \t]+[^\r\n]+\r?\n)\s*<!--[ \t]*veaix-design\s*:\s*([\w-]+)(?:[ \t]+([\w-]+))?(?:[ \t]+([\w-]+))?[ \t]*-->[ \t]*(?:\r?\n|$)/i;
export function readSlideDesign(content){
  const match=directive.exec(content);
  if(!match)return {source:content,design:classicDesign};
  const kind=match[2].toLowerCase(),settings=Object.hasOwn(defaults,kind)?defaults[kind]:null;
  const source=match[1]+content.slice(match[0].length);
  if(!settings)return {source,design:classicDesign};
  const palette=match[3]?.toLowerCase(),typeface=match[4]?.toLowerCase();
  return {source,design:{kind,...palettes[Object.hasOwn(palettes,palette)?palette:settings[0]],...typefaces[Object.hasOwn(typefaces,typeface)?typeface:settings[1]]}};
}

export function museumObject(href){
  try{
    const url=new URL(href);
    if(url.protocol!=="https:" || !["www.metmuseum.org","metmuseum.org"].includes(url.host))return null;
    return /^\/art\/collection\/search\/([1-9]\d{0,7})\/?$/.exec(url.pathname)?.[1]||null;
  }catch{return null;}
}
export const objectLink=id=>"https://www.metmuseum.org/art/collection/search/"+id;

// A small, explicit vocabulary gives the author control while keeping the
// PowerPoint editable and the very same layout available to the web preview.
export const presentationDirection = `For each new PPT, choose an editorial direction for this audience. Immediately after # Deck title and before the first ##, write one HTML comment like <!-- veaix-design: report cobalt modern -->. The three choices are independent: composition report (analysis), gallery (exhibits), or folio (close reading); palette cobalt, vermilion, mulberry, pine or graphite; type modern, editorial, book or humanist. Choose from the subject and stated visual preferences; do not rotate styles randomly within a deck. Preserve this line when revising. Avoid generic lists, repeated cards, and production commentary. Plan the question, finding, evidence and limitation of each page before writing. Use an evidence-led sequence rather than forcing a decision on a literary or art audience.
For a source-backed focal number use one nested veaix-stat JSON fence {"value":"+2.4 pp","label":"What changed, when, and on what base"} and 1–2 short paragraphs adding interpretation. Never use decorative statistics. Keep numeric tables compact and show the unit, period, denominator, rounding and exact source. For a close reading use an ordinary Markdown blockquote for the original excerpt, separated by blank lines from its translation, analysis and > Notes:. Preserve the author's words and line breaks, identify the edition and line numbers, and distinguish personal interpretation from evidence. For art, use a standalone Markdown image pointing to an actual public-domain Met collection object, e.g. ![work name](https://www.metmuseum.org/art/collection/search/OBJECT_ID), only for a verified catalog ID from the supplied or retrieved evidence. Use one plate or two for direct comparison, followed by a short observation; include artist, date, collection record, and what the image shows. An artwork can appear on the cover. Never invent an image URL, object ID or an attribution. Other museums can be cited in normal links. Put technical detail and secondary calculations in notes. Use direct sources on the pages they support.`;
