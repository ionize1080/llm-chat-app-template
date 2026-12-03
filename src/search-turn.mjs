import { publicError } from "./public-error.mjs";
import { sseEvents } from "./providers.mjs";
import { extractText, cleanAnswer } from "./shared.mjs";
import { lookupStreamReader } from "./search-tool.mjs";

function joinDraft(draft, next) {
  if (!draft || /^\s/.test(next) || /\n[ \t]*\n[ \t]*$/.test(draft)) return next;
  // A tool can interrupt source code as well as prose. Leave fenced content
  // byte-for-byte intact; outside it keep a finished sentence on its own line.
  let open = "";
  for (const [,marker,info] of draft.matchAll(/^ {0,3}(`{3,}|~{3,})([^\n]*)$/gm)) {
    if (!open) open = marker;
    else if (!info.trim() && marker[0] === open[0] && marker.length >= open.length) open = "";
  }
  if (open) return next;
  if (/[.!?。！？][”’"')）]?[ \t]*\n?$/.test(draft)) return (draft.endsWith("\n") ? "\n" : "\n\n") + next;
  if (/[a-z\d]$/i.test(draft) && /^[a-z\d]/i.test(next)) return " " + next;
  return next;
}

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
    const readBuiltinLookup = allowed ? lookupStreamReader("compatible") : null;
    let pending = "", request = "", collecting = false, ended = false;
    let resuming = !!draft;
    // Some models repeat their one-line preamble verbatim after getting tool
    // results. Hold only a matching prefix, including across split SSE frames.
    let echo = /^[^\n`~]{2,240}[。！？.!?][”’"']?$/.test(draft.trim()) ? draft.trim() : "";
    let leading = "";
    const write = async (text, flush = false) => {
      if (echo) {
        leading += text;
        const candidate = leading.trimStart();
        if (!flush && leading.length < 512 && candidate.length < echo.length && echo.startsWith(candidate)) return;
        text = candidate.startsWith(echo) ? candidate.slice(echo.length) : leading;
        echo = leading = "";
      }
      if (!text) return;
      if (resuming) { text = joinDraft(draft,text); resuming = false; }
      draft += text; await emit({response:text});
    };
    for await (const packet of sseEvents(response.body)) {
      signal.throwIfAborted();
      if (packet === "[DONE]") { ended = true; break; }
      const data = JSON.parse(packet);
      if (data.error || data.errors?.length) { await emit(data); return; }
      if (data.sources?.length) await emit({sources:data.sources});
      if (data.warning || data.truncated) await emit({warning:data.warning,truncated:data.truncated});
      if (["waiting","model","thinking"].includes(data.activity?.stage)) await emit({activity:{stage:data.activity.stage}});
      if (typeof data.summary === "string" && data.summary) await emit({summary:data.summary});
      pending += extractText(data);
      const nativeLookup = allowed && (data.lookup || readBuiltinLookup(data));
      if (typeof nativeLookup === "string" && nativeLookup && !collecting) {
        await write(pending,true); pending = "";
        collecting = true; request = nativeLookup.trim(); break;
      }
      if (!collecting) {
        const start = pending.indexOf(marker);
        if (start >= 0) {
          await write(pending.slice(0,start),true); pending = pending.slice(start + marker.length); collecting = true;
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
      await write(pending,true);
      if (!ended) throw Object.assign(publicError("模型连接提前结束，回答可能不完整。",502),{interrupted:true});
      return;
    }
    if (!allowed) throw new Error("模型未能完成回答，请重试。");
    const identity = request.normalize("NFKC").toLowerCase().replace(/\s+/g," ");
    if (!identity || request.length > 300 || seen.has(identity)) { finishOnly = true; continue; }
    seen.add(identity);
    if (!await lookup(request)) finishOnly = true;
  }
}
