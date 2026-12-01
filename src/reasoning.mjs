// A gateway may also send raw reasoning, signatures and encrypted blocks.
// Only request documented display formats and read their public text fields.
export function requestSummary(body, model, type) {
  if (type === "responses" && /^(?:o[134](?:-|$)|gpt-[5-9])/i.test(model.sourceModel)) {
    body.reasoning = {...body.reasoning,summary:"auto"};
  } else if (type === "anthropic" && /^(?:anthropic\/)?claude-(?:(?:fable|mythos)-5|(?:opus|sonnet)-(?:5|4[-.][678])|haiku-5[-.]5)(?:[.-]|$)/i.test(model.sourceModel)) {
    body.thinking = {type:"adaptive",display:"summarized"};
  } else if (type === "google" && /^gemini-(?:2\.5|[3-9])(?:[.-]|$)/i.test(model.sourceModel)) {
    body.generationConfig.thinkingConfig = {includeThoughts:true};
  } else if (model.provider !== "openrouter") return "";
  return type;
}

export function removeSummaryRequest(body, type) {
  if (type === "responses") {
    delete body.reasoning.summary;
    if (!Object.keys(body.reasoning).length) delete body.reasoning;
  } else if (type === "anthropic") delete body.thinking;
  else if (type === "google") delete body.generationConfig.thinkingConfig;
}

export function summaryReader(type) {
  let thinkingIndex, remaining = 12000;
  return data => {
    if (!type || !remaining) return "";
    let text;
    if (type === "anthropic") {
      if (data.type === "content_block_start" && data.content_block?.type === "thinking" && Number.isInteger(data.index)) {
        thinkingIndex = data.index; text = data.content_block.thinking;
      } else if (thinkingIndex !== undefined && data.index === thinkingIndex) {
        if (data.type === "content_block_stop") thinkingIndex = undefined;
        else if (data.delta?.type === "thinking_delta") text = data.delta.thinking;
      } else if (data.type === "message") text = data.content?.filter(p=>p.type === "thinking").map(p=>p.thinking).join("\n");
    } else if (type === "responses") {
      if (data.type === "response.reasoning_summary_text.delta") text = data.delta;
      else if (Array.isArray(data.output)) text = data.output.filter(p=>p.type === "reasoning").flatMap(p=>p.summary || [])
        .filter(p=>p.type === "summary_text").map(p=>p.text).join("\n");
    } else if (type === "google") {
      text = data.candidates?.[0]?.content?.parts?.filter(p=>p.thought === true).map(p=>p.text).join("");
    } else {
      const c = data.choices?.[0], parts = (c?.delta || c?.message)?.reasoning_details;
      if (Array.isArray(parts)) text = parts.filter(p=>p?.type === "reasoning.summary").map(p=>p.summary).join("");
    }
    const visible = typeof text === "string" ? text.slice(0,remaining) : "";
    remaining -= visible.length;
    return visible;
  };
}

export function thinkingEvent(data) {
  const delta = data.choices?.[0]?.delta;
  return !!(delta?.reasoning || delta?.reasoning_content || delta?.reasoning_details?.length || data.reasoning_content ||
    data.content_block?.type === "thinking" || data.content_block?.type === "redacted_thinking" ||
    data.delta?.type === "thinking_delta" || data.item?.type === "reasoning" ||
    data.type?.startsWith("response.reasoning") || data.candidates?.[0]?.content?.parts?.some(p=>p.thought === true));
}
