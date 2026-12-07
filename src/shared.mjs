import { publicError } from "./public-error.mjs";
// Workers AI retired these built-in routes on November 20, 2026.
export const RECENT_MODEL_LIMIT = 5;
export const retiredModels = new Map([
  ["@cf/qwen/qwen3-30b-a3b-fp8", "@cf/qwen/qwen3.8-27b"],
  ["@cf/zai-org/glm-5.3-flash", "@cf/google/gemma-4-26b-a4b-it"],
  ["@cf/moonshotai/kimi-k2.7-code", "@cf/qwen/qwen3.8-27b"],
]);
export const MODELS = [
  {
    id: "@cf/zai-org/glm-4.7-flash",
    name: "GLM 4.7 Flash",
    note: "日常对话 · 轻快省额",
    vision: false,
  },
  {
    id: "@cf/google/gemma-4-26b-a4b-it",
    name: "Gemma 4",
    note: "看图理解 · 多语言",
    vision: true,
  },
  {
    id: "@cf/qwen/qwen3.8-27b",
    name: "Qwen 3.8",
    note: "中文创作 · 复杂问题",
    vision: true,
  },


  {
    id: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
    name: "DeepSeek V4.1 Flash",
    note: "深度推理 · 付费",
    vision: true,
    paid: true,
  },
  {
    id: "@cf/zai-org/glm-5.3",
    name: "GLM 5.3",
    note: "复杂任务 · 付费",
    vision: false,
    paid: true,
  },

];
export const REFUSAL =
  "抱歉，我无法就该话题提供帮助。我们可以讨论编程实践、通用文学鉴赏或旅行计划等话题。";
export function promptTitle(text) {
  return text.split("\n\n<uploaded_document",1)[0].slice(0,80).replace(/[\uD800-\uDBFF]$/, "");
}

export function extractText(x) {
  const value = (
    x?.choices?.[0]?.message?.content ??
    x?.choices?.[0]?.delta?.content ??
    x?.choices?.[0]?.text ??
    x?.response ??
    ""
  );
  if (typeof value === "string") return value;
  return Array.isArray(value) ? value.filter(p=>p?.type === "text" || p?.type === "output_text").map(p=>typeof p.text === "string" ? p.text : "").join("") : "";
}
// Some GLM Flash responses omit the opening tag before a short first-line
// preamble. Scope this recovery to that model and preserve quoted code.
const glmPrefix=/^[^\r\n`<>]{0,160}<\/think>/i;
export const glmFlashOutput=model=>model==="@cf/zai-org/glm-4.7-flash";
export function cleanAnswer(s, keepTrailing = false, glmFlash = false) {
  if(glmFlash)s=s.replace(glmPrefix,"");
  let answer = s.replace(/^(?:\s*<think>[\s\S]*?(?:<\/think>|$))+/i,"").trimStart();
  if (/^<final>/i.test(answer)) answer = answer.slice(7).replace(/<\/final>\s*$/i,"").trimStart();
  return keepTrailing ? answer : answer.trimEnd();
}
// Some text-only gateways wrap a private preamble in the answer field. Filter
// it before forwarding SSE, even when the delimiters cross packet boundaries.
export function answerStream(glmFlash=false) {
  let pending = "", thinking = false, body = false;
  return (delta, end = false) => {
    if (body) return delta;
    pending += delta;
    if(glmFlash){
      const prefix=glmPrefix.exec(pending);
      if(prefix)pending=pending.slice(prefix[0].length);
      else if(!end && /^[^\r\n`<>]{0,160}(?:<[^<>\s]{0,6})?$/u.test(pending) && !/^[\s]*[#{[*>]/.test(pending))return "";
      glmFlash=false;
    }
    for (;;) {
      if (thinking) {
        const close = pending.toLowerCase().indexOf("</think>");
        if (close < 0) { pending = pending.slice(-7); return ""; }
        pending = pending.slice(close+8); thinking = false;
      }
      const start = pending.trimStart().toLowerCase();
      if (start.startsWith("<think>")) {
        pending = pending.trimStart().slice(7); thinking = true; continue;
      }
      if (!end && "<think>".startsWith(start)) return "";
      body = true;
      const text = pending; pending = ""; return text;
    }
  };
}
export function isCN(request) {
  return request.cf?.country === "CN";
}
export async function readJSON(request, max = 2000000) {
  if (Number(request.headers.get("content-length")) > max)
    throw publicError("请求过大");
  if (!request.headers.get("content-type")?.includes("application/json"))
    throw publicError("需要 JSON 请求");
  const reader = request.body?.getReader();
  if (!reader) throw publicError("缺少请求内容");
  let n = 0;
  const chunks = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) {
      await reader.cancel();
      throw publicError("请求过大");
    }
    chunks.push(value);
  }
  const data = new Uint8Array(n);
  let p = 0;
  for (const c of chunks) {
    data.set(c, p);
    p += c.length;
  }
  try {
    const parsed=JSON.parse(new TextDecoder().decode(data));
    if (!parsed || typeof parsed!=="object" || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch { throw publicError("请求 JSON 格式不正确。",400); }
}
