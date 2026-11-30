import { sseEvents } from "./providers.mjs";
import { extractText, cleanAnswer } from "./shared.mjs";

// Models can call the native tool or use a per-request marker on text-only
// gateways. Both paths share the same evidence, budget and user-visible stream.
export async function streamSearchTurn({runModel, lookup, canLookup, emit, signal}) {
  const marker = "[[web_" + crypto.randomUUID().slice(0,8) + ":";
  const seen = new Set();
  let draft = "", finishOnly = false;
  for (;;) {
    signal.throwIfAborted();
    const allowed = !finishOnly && seen.size < 3 && canLookup();
    const guide = allowed
      ? "You can call web_lookup at any point while answering, including after writing part of the answer. For a request to verify information, cite an official page, or establish changing facts such as current opening hours, get web evidence before making the claim. Use already supplied evidence where it answers the question. A URL from memory is not verification. Prefer the web_lookup tool if available. If the gateway offers no native tool, output the literal " + marker + "PUBLIC SEARCH TERMS]] and wait. Use one concise public query, never private data, uploads or transcripts. Do not announce this mechanism. For ordinary writing, code review, and other stable tasks answer directly."
      : "Finish the answer from the available evidence. Be clear about any facts that could not be verified.";
    const response = await runModel(guide, cleanAnswer(draft), allowed);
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
      if (typeof data.lookup === "string" && allowed && !collecting) {
        await write(pending); pending = "";
        collecting = true; request = data.lookup.trim(); break;
      }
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
