import { sseEvents } from "./providers.mjs";
import { extractText, cleanAnswer } from "./shared.mjs";

// The same in-band tool works on text, vision and custom gateways, including
// models without a native function-calling schema. Its marker is per request.
export async function streamSearchTurn({runModel, lookup, canLookup, emit, signal}) {
  const marker = "[[web_" + crypto.randomUUID().slice(0,8) + ":";
  const seen = new Set();
  let draft = "", finishOnly = false;
  for (;;) {
    signal.throwIfAborted();
    const allowed = !finishOnly && seen.size < 3 && canLookup();
    const guide = allowed
      ? "You may consult web search at any point while answering, including after drafting text or reviewing earlier results. When verification would help, output the literal " + marker + "PUBLIC SEARCH TERMS]] then stop and wait for evidence. Replace PUBLIC SEARCH TERMS with one concise query. Do not put private data, uploads or conversation transcripts in a query. Do not announce this mechanism. For stable tasks simply answer."
      : "Finish the answer from the available evidence. Be clear about any facts that could not be verified.";
    const response = await runModel(guide, cleanAnswer(draft));
    let pending = "", request = "", collecting = false, ended = false;
    const write = async text => { if (text) { draft += text; await emit({response:text}); } };
    for await (const packet of sseEvents(response.body)) {
      signal.throwIfAborted();
      if (packet === "[DONE]") { ended = true; break; }
      const data = JSON.parse(packet);
      if (data.error || data.errors?.length) { await emit(data); return; }
      if (data.sources?.length) await emit({sources:data.sources});
      if (data.warning) await emit({warning:data.warning,truncated:data.truncated});
      if (data.activity?.stage === "model" || data.activity?.stage === "waiting") await emit({activity:data.activity});
      pending += extractText(data);
      if (!collecting) {
        const start = pending.indexOf(marker);
        if (start >= 0) {
          await write(pending.slice(0,start)); pending = pending.slice(start + marker.length); collecting = true;
        } else {
          // Hold only a possible split prefix. Ordinary tokens stream immediately.
          let keep = Math.min(pending.length,marker.length-1);
          while (keep && !pending.endsWith(marker.slice(0,keep))) keep--;
          await write(pending.slice(0,pending.length-keep)); pending = pending.slice(pending.length-keep);
        }
      }
      if (collecting) {
        const end = pending.indexOf("]]");
        if (end >= 0 || pending.length > 320) { request = end >= 0 ? pending.slice(0,end).trim() : ""; break; }
      }
      const finish = data.choices?.[0]?.finish_reason;
      if (finish) ended = true;
      if (!collecting && finish === "length") await emit({choices:[{finish_reason:finish}]});
    }
    if (!collecting) {
      await write(pending);
      if (!ended) throw Object.assign(new Error("模型连接提前结束，回答可能不完整。"),{status:502});
      return;
    }
    if (!allowed) throw new Error("模型未能完成回答，请重试。");
    const identity = request.normalize("NFKC").toLowerCase().replace(/\s+/g," ");
    if (!identity || request.length > 300 || seen.has(identity)) { finishOnly = true; continue; }
    seen.add(identity);
    if (!await lookup(request)) finishOnly = true;
  }
}
