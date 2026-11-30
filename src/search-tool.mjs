// All gateways expose the same single, read-only tool to the answering model.
// Only its public query crosses into the search service.
const name = "web_lookup";
const description = "Retrieve public web evidence for a concise search query. Use for changing facts, actual verification, official sources and uncertain external details. Never include uploads or private conversation content. Use the returned evidence before making the claim.";
const parameters = {type:"object",properties:{query:{type:"string",description:"One concise public search query."}},required:["query"]};

export function lookupTools(protocol) {
  if (protocol === "anthropic") return [{name,description,input_schema:parameters}];
  if (protocol === "google") return [{functionDeclarations:[{name,description,parameters}]}];
  if (protocol === "responses") return [{type:"function",name,description,parameters}];
  return [{type:"function",function:{name,description,parameters}}];
}

function readQuery(args) {
  if (typeof args === "string") {
    if (args.length > 2048) return "";
    try { args = JSON.parse(args); } catch { return ""; }
  }
  const query = typeof args?.query === "string" ? args.query.trim() : "";
  return query.length <= 300 ? query : "";
}

export function lookupFromMessage(data, protocol) {
  if (protocol === "anthropic") return readQuery(data.content?.find(p => p.type === "tool_use" && p.name === name)?.input);
  if (protocol === "responses") return readQuery(data.output?.find(p => p.type === "function_call" && p.name === name)?.arguments);
  if (protocol === "google") return readQuery(data.candidates?.[0]?.content?.parts?.find(p => p.functionCall?.name === name)?.functionCall?.args);
  return readQuery(data.choices?.[0]?.message?.tool_calls?.find(p => p.function?.name === name)?.function?.arguments);
}

// Track only the first requested lookup. A round has a single search budget
// and will let the model refine its query after it receives the evidence.
export function lookupStreamReader(protocol) {
  let slot, args = "";
  function append(part) {
    if (typeof part === "string" && args.length <= 2048) args += part.slice(0,2049);
  }
  return function read(data) {
    if (protocol === "anthropic") {
      const block = data.content_block;
      if (data.type === "message") return lookupFromMessage(data, protocol);
      if (data.type === "content_block_start" && block?.type === "tool_use" && block.name === name && slot === undefined) {
        slot = data.index;
        return readQuery(block.input);
      }
      if (slot === undefined || slot !== data.index) return "";
      if (data.delta?.type === "input_json_delta") append(data.delta.partial_json);
      return data.type === "content_block_stop" ? readQuery(args) : "";
    }
    if (protocol === "responses") {
      // The completed output item includes the full arguments even when
      // argument deltas were interleaved with visible response text.
      if (data.type === "response.output_item.done" && data.item?.type === "function_call" && data.item.name === name)
        return readQuery(data.item.arguments);
      return data.type === "response.completed" ? lookupFromMessage(data.response, protocol) : "";
    }
    if (protocol === "google") return lookupFromMessage(data, protocol);
    const choice = data.choices?.[0];
    for (const call of choice?.delta?.tool_calls || []) {
      if (slot === undefined && call.function?.name === name) slot = call.index ?? 0;
      if (slot !== undefined && slot === (call.index ?? 0)) append(call.function?.arguments);
    }
    return choice?.finish_reason && slot !== undefined ? readQuery(args) : "";
  };
}
