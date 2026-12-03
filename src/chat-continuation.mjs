import { filesIn, visualFile } from "./file-format.mjs";
import { sseEvents } from "./providers.mjs";
import { cleanAnswer, extractText, REFUSAL } from "./shared.mjs";

export const continuePrompt = text => /^(?:请)?(?:继续(?:写|生成|回答|上文|输出)?|接着(?:写|说)|续写|continue|go on)[。！!.\s]*$/i.test(text.trim());

export function interruptedAnswer(messages) {
  // Older conversations can end with one or more empty replies to “继续”.
  for (let i = messages.length - 1; i >= 0; i -= 2) {
    const answer = messages[i], prompt = messages[i - 1];
    if (answer.role !== "assistant" || answer.research || answer.picture || !(answer.error || answer.truncated)) break;
    if (answer.content.trim()) return i;
    if (prompt?.role !== "user" || prompt.file || !continuePrompt(prompt.content)) break;
  }
  return -1;
}

export function continuationContext(messages, answerIndex) {
  let prompt = answerIndex - 1;
  while (prompt >= 2 && messages[prompt].role === "user" && !messages[prompt].file &&
         continuePrompt(messages[prompt].content) && messages[prompt - 1].role === "assistant" &&
         (messages[prompt - 1].error || messages[prompt - 1].truncated)) prompt -= 2;
  return messages.slice(0,prompt + 1);
}

function joinContinuation(draft, suffix, format) {
  if (!draft || suffix.startsWith(draft)) return suffix;
  if (!suffix) return draft;
  if (visualFile(format)) {
    const unfinished = filesIn(draft, true, format).at(-1);
    // Some gateways return a complete replacement document despite the suffix
    // instruction. Keep its single root and the original introductory prose.
    const replacement = filesIn(suffix, false, format).find(file => file.format === format);
    if (unfinished?.draft && replacement) {
      const block = suffix.slice(replacement.start);
      const opening = draft.slice(unfinished.start).match(/^ {0,3}(`{3,}|~{3,})[^\r\n]*\r?\n/);
      return draft.slice(0, unfinished.start) + (opening && /^\s*</.test(block) ? opening[0] + block + "\n" + opening[1] : block);
    }
    if (unfinished?.draft && unfinished.format === format) {
      const repeatedFence = suffix.match(/^ {0,3}(~{3,}|`{3,})(html?|svg)[ \t]*\r?\n/i);
      if (repeatedFence && repeatedFence[2].toLowerCase().replace(/^htm$/, "html") === format) {
        suffix = suffix.slice(repeatedFence[0].length);
        const originalFence = draft.slice(unfinished.start).match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
        const closing = suffix.match(/\r?\n {0,3}(`{3,}|~{3,})[ \t]*$/);
        if (closing && closing[1][0] === repeatedFence[1][0] && closing[1].length >= repeatedFence[1].length)
          suffix = suffix.slice(0, closing.index) + (originalFence ? "\n" + originalFence : "");
      }
    }
  }
  for (let n = Math.min(2000, draft.length, suffix.length); n >= 12; n--) {
    if (draft.endsWith(suffix.slice(0, n))) return draft + suffix.slice(n);
  }
  return draft + suffix;
}

export async function streamChatReply({ request, response, signal, onEvent, onReconnect }) {
  let draft = response.content;
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    const result = await request(draft);
    let suffix = "", ended = false, failure;
    try {
      for await (const packet of sseEvents(result.body)) {
        if (packet === "[DONE]") { ended = true; break; }
        let event;
        try { event = JSON.parse(packet); }
        catch { throw new Error("模型响应格式异常，回答未完成。"); }
        if (event.error || event.errors?.length) {
          throw Object.assign(new Error(event.error?.message || event.error || "模型生成中断，请重试。"),
            {interrupted:event.interrupted === true,retryableBeforeText:event.retryableBeforeText === true});
        }
        const delta = extractText(event);
        if (delta) { suffix += delta; response.content = draft + suffix; }
        const finish = event.choices?.[0]?.finish_reason;
        if (event.truncated || finish === "length") response.truncated = true;
        onEvent(event);
        if (finish) { ended = true; break; }
      }
      if (!ended) failure = Object.assign(new Error("连接提前结束，已保留收到的正文。"), {interrupted:true});
    } catch (error) { failure = error; }
    if (draft && cleanAnswer(suffix) === REFUSAL) { response.content = draft; throw new Error(REFUSAL); }
    response.content = joinContinuation(draft, suffix, response.format);
    signal.throwIfAborted();
    if (failure) {
      // An explicit transient provider error may occur before the first token.
      // An unclassified connection loss needs an existing draft to resume.
      if (!attempt && !response.truncated && (response.content.trim() || failure.retryableBeforeText) &&
          (failure.interrupted || failure instanceof TypeError)) {
        draft = response.content;
        await onReconnect(draft);
        continue;
      }
      throw failure;
    }
    if (!suffix.trim() || response.content === draft)
      throw new Error(draft ? "没有收到新的正文，草稿已保留，可以继续生成。" : "模型没有返回有效内容，请重试或切换模型。");
    if (response.format && !response.truncated) {
      const drafts = filesIn(response.content, true, response.format).filter(file => file.draft);
      if (drafts.length) {
        const complete = filesIn(response.content, false, response.format);
        if (drafts.some(file => !complete.some(other => other.start === file.start && other.end === file.end)))
          throw new Error("文件尚未写完，草稿已保留。");
      }
    }
    return;
  }
}
