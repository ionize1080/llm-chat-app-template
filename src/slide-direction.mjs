const fields=["audience","thesis","composition","typography","cover","visuals","table","motion","sequence","verification"];

const directionChoices={
  family:["report","gallery","folio"],palette:["cobalt","vermilion","mulberry","pine","graphite"],
  pairing:["modern","editorial","book","humanist","poster","ink","technical","journal","studio","display","sketch","learning"],
  coverLayout:["poster","panorama","spread"]
};
const artOptions="Select four executable design values in addition to the reasoning fields: family, palette, pairing, coverLayout from "+JSON.stringify(directionChoices)+". A poster places the dominant figure at left, a spread puts it at right, and a panorama devotes the lower field to a wide drawing. Choose from the actual object's proportions and intended reading distance. Pairings include modern/Noto Sans SC with Plex Mono, technical/Space Grotesk, editorial/Cormorant Garamond, book/Literata, humanist/WenKai, poster/XiaoWei with Fraunces, ink/Ma Shan Zheng, journal/Libre Baskerville, studio/XiaoWei with IBM Plex Sans, display/QingKe HuangYou with Barlow Condensed, sketch/Long Cang with EB Garamond, and learning/KuaiLe with Atkinson Hyperlegible Next. State why the specific pairing suits this audience, including any explicit font or cover preferences from the brief. Use concise observation captions; put instructions addressed to editors in the production brief, and give the audience only evidence, orientation or interpretation.";
export function applyPlannedStyle(source,plan){
  if(!plan || !Object.entries(directionChoices).every(([k,v])=>v.includes(plan[k])))return source;
  const first=/^(\s*#[ \t]+[^\r\n]+)(?:\r?\n|$)/.exec(source);
  if(!first)return source;
  const rest=source.slice(first[0].length).replace(/^[ \t]*<!--[ \t]*veaix-(?:design|cover):[^>\r\n]*-->[ \t]*(?:\r?\n|$)/gim,"");
  return first[1]+"\n<!-- veaix-design: "+[plan.family,plan.palette,plan.pairing].join(" ")+" -->\n<!-- veaix-cover: "+plan.coverLayout+" -->\n"+rest;
}
export async function planDeckDesign(env,input,decide){
  const instruction="You are the presentation art director and fact editor. Consider two materially different editorial approaches to this specific brief; select the stronger one. Return a concise JSON object with string fields "+fields.join(", ")+". Specify what the audience should understand, claim-to-evidence order, a source-faithful cover image or original drawable object, scale and placement, the repeatable layout rule and two purposeful exceptions, headline/body/numeric font roles, a chart/table hierarchy, objective verification and a restrained motion cue. Treat the FT Visual Vocabulary, NPS Unigrid and museum catalogue typography as design principles. Make the result original and subject-specific. For an educational or literary brief, address the subject in its own terms. Exclude invented evidence, decorative statistics, clip art and copied logos.";
  const answer=await decide(env,instruction+" "+artOptions,JSON.stringify({brief:input.messages.at(-1).content.slice(0,22000),format:"editable 16:9 PowerPoint"}),1500);
  const plan={};
  for(const [field,options] of Object.entries(directionChoices))if(options.includes(answer?.[field]))plan[field]=answer[field];
  for(const name of fields)if(typeof answer?.[name]==="string" && answer[name].trim())plan[name]=answer[name].trim().slice(0,900);
  if(!plan.cover || !plan.sequence)throw Object.assign(Error("设计方案缺少封面构图或叙事顺序。"),{status:502});
  return plan;
}
export const qualityReview="Judge the rendered deck like an editorial design jury. Inspect actual image area, title contrast, matching CJK glyphs, text size, whitespace, alignment, evidence density, section rhythm, source fidelity and numeric/table alignment. The cover must feature an actual plate, meaningful data, quotation or subject-specific editable illustration. For each defective slide propose an implementable rewrite, shortening text or moving secondary context into notes before shrinking it. Preserve units, evidence, quote punctuation, figure axes and required page count. Distinguish factual correction from stylistic preference. The repaired slide will be rendered and inspected again.";
