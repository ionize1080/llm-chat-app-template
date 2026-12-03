import { applyEffort } from "./effort.mjs";
import { answerStream, cleanAnswer, extractText } from "./shared.mjs";
import { requestSummary, removeSummaryRequest, summaryReader, thinkingEvent } from "./reasoning.mjs";
import { lookupTools, lookupFromMessage, lookupStreamReader } from "./search-tool.mjs";
// Custom endpoint and key are resolved together from the authenticated connection.
export const PROVIDERS = Object.freeze([
  { id: "openrouter", name: "OpenRouter", endpoint: "https://openrouter.ai/api/v1", help: "https://openrouter.ai/settings/keys" },
  { id: "openai", name: "OpenAI", endpoint: "https://api.openai.com/v1", help: "https://platform.openai.com/api-keys" },
  { id: "anthropic", name: "Anthropic", endpoint: "https://api.anthropic.com/v1", help: "https://console.anthropic.com/settings/keys" },
  { id: "google", name: "Google Gemini", endpoint: "https://generativelanguage.googleapis.com/v1beta", help: "https://aistudio.google.com/apikey" },
  { id: "deepseek", name: "DeepSeek", endpoint: "https://api.deepseek.com", help: "https://platform.deepseek.com/api_keys" },
  { id: "xai", name: "xAI", endpoint: "https://api.x.ai/v1", help: "https://console.x.ai" },
  { id: "mistral", name: "Mistral", endpoint: "https://api.mistral.ai/v1", help: "https://console.mistral.ai/api-keys" },
  { id: "groq", name: "Groq", endpoint: "https://api.groq.com/openai/v1", help: "https://console.groq.com/keys" },
  { id: "qwen", name: "Qwen · 新加坡", endpoint: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", help: "https://modelstudio.console.alibabacloud.com" },
]);
const registry = new Map(PROVIDERS.map((p) => [p.id, p]));
const encoder = new TextEncoder();
const issue = (message, status = 502) => Object.assign(new Error(message), { status, publicMessage:true });
function providerInfo(id) {
  const p = registry.get(id);
  if (!p) throw issue("不支持的模型服务商。", 400);
  return p;
}
function headersFor(provider, key) {
  if (key !== undefined && (typeof key !== "string" || !key.trim() || /[\r\n\x00-\x1f\x7f]/.test(key) || key.length > 4096))
    throw issue("API Key 格式不正确。", 400);
  if (!key && provider !== "openrouter") throw issue("请先配置此服务商的 API Key。", 400);
  const headers = { accept: "application/json", "Content-Type": "application/json" };
  if (provider === "anthropic") {
    headers["anthropic-version"] = "2026-10-21";
    headers["x-api-key"] = key;
  } else if (provider === "google") headers["x-goog-api-key"] = key;
  else if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}
function upstreamError(status) {
  if (status === 401 || status === 403) return issue("服务商拒绝了此密钥，请检查 API Key 和模型访问权限。", 403);
  if (status === 402) return issue("服务商账户余额不足，请前往服务商控制台充值。", 402);
  if (status === 429) return issue("服务商请求额度已用尽或请求过于频繁，请稍后重试。", 429);
  if (status === 404) return issue("服务商暂未开放此模型，请刷新模型目录后重试。", 404);
  return issue("服务商暂时无法完成请求，请稍后重试或切换模型。", 502);
}
function requestScope(signal, timeout = 120000) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  let timer;
  const touch = (duration = timeout) => { clearTimeout(timer); timer = setTimeout(abort, duration); };
  touch();
  return {
    signal: controller.signal,
    cancel: abort, touch,
    cleanup() { clearTimeout(timer); signal?.removeEventListener("abort", abort); },
  };
}
async function fetchSafe(url, options, inspectRejection) {
  let response;
  // Workers supports manual/follow only. Never follow a provider redirect:
  // forwarding an authentication header could expose a user's saved API key.
  try { response = await fetch(url, { ...options, redirect: "manual" }); }
  catch { throw issue(options.signal?.aborted ? "服务商请求已取消或超时，请重试。" : "无法连接服务商，请稍后重试。", 503); }
  if (!response.ok) {
    if (inspectRejection && [400,402,403,404,422].includes(response.status)) {
      // Retry only explicit capability rejections or a router's numeric budget.
      // Upstream error text is never logged or forwarded to the client.
      let message = "";
      try { message = (await boundedJSON(response, 48000)).error?.message || ""; } catch {}
      const error = upstreamError(response.status);
      error.summaryUnsupported = [400,403,422].includes(response.status) &&
        /summar(?:y|ies|ized)|thinking(?:\.display|config|\.type)|include.?thoughts|adaptive thinking/i.test(String(message));
      error.cacheUnsupported = [400,422].includes(response.status) && /cache.control|prompt.cach/i.test(String(message));
      error.toolsUnsupported = [400,404,422].includes(response.status) &&
        /(?:tools?|function[-_ ]?calling).{0,75}(?:not supported|unsupported|not available|not allowed|not permitted|unknown parameter)|(?:does not support|unsupported|no endpoints? found that support|unknown (?:parameter|field))[^.\n]{0,65}\b(?:tools?|function[-_ ]?calling)\b/i.test(String(message));
      const affordable = String(message).match(/can only afford\s+([\d,]+)/i);
      const length = String(message).match(/maximum context length is\s+([\d,]+)\s+tokens/i);
      const prompt = String(message).match(/([\d,]+)\s+(?:tokens?\s+)?in (?:your |the )?(?:prompt|messages)/i);
      const num = m => Number(m?.[1].replace(/,/g,""));
      const limit = affordable ? num(affordable) : length && prompt ? num(length)-num(prompt) : 0;
      if (Number.isSafeInteger(limit) && limit>0) error.outputLimit = limit;
      throw error;
    }
    await response.body?.cancel().catch(() => {});
    if (response.status >= 300 && response.status < 400)
      throw issue("服务商返回了重定向，为保护密钥已停止连接。", 502);
    throw upstreamError(response.status);
  }
  return response;
}
async function boundedJSON(response, max = 8000000) {
  if (Number(response.headers.get("content-length")) > max) {
    await response.body?.cancel().catch(() => {});
    throw issue("服务商返回的数据过大。", 502);
  }
  if (!response.body) throw issue("服务商没有返回有效数据。", 502);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "", size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) throw issue("服务商返回的数据过大。", 502);
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } catch (e) {
    await reader.cancel().catch(() => {});
    if (e.status) throw e;
    throw issue("服务商返回了无法读取的数据。", 502);
  } finally { reader.releaseLock(); }
}
const finite = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null;
const positive = (v) => finite(v) > 0 ? Number(v) : null;
const price = (v, multiplier) => finite(v) === null ? null : Number(v) * multiplier;
const textParts = (v) => typeof v === "string" ? v : Array.isArray(v) ? v.filter((p) => p?.type === "text" || p?.type === "output_text").map((p) => p.text || "").join("") : "";
const excluded = /(?:embedding|embed-|moderation|whisper|tts|transcrib|realtime|audio|dall-e|sora|image-generation|image-preview|computer-use|deep-research|prompt-guard|safeguard|orpheus)/i;
function modelCard(provider, raw) {
  let id = raw.id || raw.model || raw.name;
  if (provider === "google") id = typeof raw.name === "string" ? raw.name.replace(/^models\//, "") : "";
  if (typeof id !== "string" || !id || id.length > 200 || /[\s\x00-\x1f?#\\]/.test(id) || id.includes("..")) return null;
  if (raw.archived || raw.active === false || raw.lifecycle === "retired" || /:batch$/.test(id)) return null;
  // This workspace renders text replies only. Some image generators also advertise
  // text output; including them would silently discard their generated image parts.
  // Image input remains supported independently for ordinary vision chat models.
  const outputModalities = raw.architecture?.output_modalities || raw.output_modalities || raw.inference_metadata?.response_modality;
  if (Array.isArray(outputModalities) && outputModalities.some((m) => /^(?:image|video|audio)$/i.test(m))) return null;
  let vision = false, context = raw.context_length || raw.context_window || raw.max_context_length || raw.max_input_tokens;
  let input = null, output = null;
  let maxOutput = raw.max_output_tokens || raw.max_tokens || raw.max_completion_tokens;
  if (provider === "openrouter") {
    if (!raw.architecture?.output_modalities?.includes("text") || !raw.architecture?.input_modalities?.includes("text")) return null;
    if (raw.expiration_date && Date.parse(raw.expiration_date) < Date.now()) return null;
    vision = raw.architecture.input_modalities.includes("image");
    input = price(raw.pricing?.prompt, 1e6); output = price(raw.pricing?.completion, 1e6);
    maxOutput = raw.top_provider?.max_completion_tokens ?? maxOutput;
  } else if (provider === "google") {
    if (!raw.supportedGenerationMethods?.includes("generateContent") || excluded.test(id) || /(?:^|[-/])(?:image|imagen|veo|lyria)(?:[-/]|$)|nano-banana/i.test(id)) return null;
    vision = /^gemini-/i.test(id);
    context = raw.inputTokenLimit; maxOutput = raw.outputTokenLimit;
  } else if (provider === "anthropic") {
    vision = raw.capabilities?.image_input?.supported === true;
  } else if (provider === "xai") {
    if (!raw.output_modalities?.includes("text")) return null;
    vision = raw.input_modalities?.includes("image") === true;
    input = price(raw.prompt_text_token_price, 1 / 10000); output = price(raw.completion_text_token_price, 1 / 10000);
  } else if (provider === "mistral") {
    if (raw.capabilities?.completion_chat !== true) return null;
    vision = raw.capabilities?.vision === true;
  } else if (provider === "qwen") {
    const modalities = raw.inference_metadata;
    if (modalities?.response_modality && !modalities.response_modality.some((m) => /^text$/i.test(m))) return null;
    if (excluded.test(id)) return null;
    vision = modalities?.request_modality?.some((m) => /^image$/i.test(m)) === true;
    context = raw.model_info?.context_window || raw.model_info?.max_input_tokens;
    maxOutput = raw.model_info?.max_output_tokens;
    // Model Studio exposes tiered prices without a currency field; never label those USD.
  } else {
    if (excluded.test(id) || /(?:^|[-/])(?:image|guard)(?:-|$)/i.test(id)) return null;
    if (provider === "openai" && !/^(?:gpt-|chatgpt-|o[134](?:-|$)|ft:(?:gpt-|o[134]))/.test(id)) return null;
    if (provider === "openai") vision = /^(?:gpt-(?:4o|4\.1|[5-9]|[1-9]\d)|o[34])/.test(id);
    else vision = raw.input_modalities?.includes("image") === true;
    if (raw.output_modalities && !raw.output_modalities.includes("text")) return null;
  }
  return {
    id: `${provider}:${id}`, sourceModel: id, provider,
    name: String(raw.display_name || raw.displayName || (provider === "google" ? id : raw.name) || id).slice(0, 140),
    note: providerInfo(provider).name + " · 自备密钥",
    // A zero token rate does not imply zero image/request/tool charges.
    // Remote routes always require a signed-in account and its own provider key.
    vision, paid: true, requiresLogin: true,
    supportsReasoning: raw.supported_parameters?.includes("reasoning") === true || raw.supported_parameters?.includes("reasoning_effort") === true,
    ...(provider === "openrouter" && Array.isArray(raw.supported_parameters) ? {supportsTools:raw.supported_parameters.includes("tools")} : {}),
    contextLength: positive(context), maxOutputTokens: positive(maxOutput),
    pricing: input === null && output === null ? null : { input, output, currency: "USD", unit: "1M tokens" },
    created: finite(raw.created) || (raw.created_at ? Date.parse(raw.created_at) / 1000 : null),
  };
}

export async function discoverModels(provider, key, signal) {
  const info = providerInfo(provider);
  const headers = headersFor(provider, key);
  const scope = requestScope(signal, 30000);
  const results = new Map();
  let cursor = "", page = 1, seen = 0;
  try {
    // The public model endpoint accepts invalid tokens. Validate an entered key
    // against the authenticated key endpoint before calling it a saved connection.
    if (provider === "openrouter" && key) {
      const validation = await boundedJSON(await fetchSafe("https://openrouter.ai/api/v1/key", { headers, signal: scope.signal }), 100000);
      if (!validation.data || validation.error) throw issue("服务商拒绝了此密钥，请检查 API Key。", 403);
    }
    for (; page <= 12; page++) {
      const url = new URL(provider === "qwen" ? "https://dashscope-intl.aliyuncs.com/api/v1/models" : `${info.endpoint}/${provider === "xai" ? "language-models" : "models"}`);
      if (provider === "anthropic") { url.searchParams.set("limit", "1000"); if (cursor) url.searchParams.set("after_id", cursor); }
      if (provider === "google") { url.searchParams.set("pageSize", "1000"); if (cursor) url.searchParams.set("pageToken", cursor); }
      if (provider === "qwen") { url.searchParams.set("capabilities", "TG"); url.searchParams.set("page_size", "100"); url.searchParams.set("page_no", String(page)); }
      const data = await boundedJSON(await fetchSafe(url.href, { headers, signal: scope.signal }));
      if (data.error || data.success === false) throw issue("服务商无法读取模型目录，请检查密钥权限。", 403);
      const models = provider === "qwen" ? data.output?.models : data.data || data.models || (Array.isArray(data) ? data : null);
      if (!Array.isArray(models)) throw issue("服务商模型目录格式暂不兼容。", 502);
      seen += models.length;
      for (const m of models) { const card = modelCard(provider, m); if (card) results.set(card.id, card); }
      let next = "";
      if (provider === "anthropic" && data.has_more) next = data.last_id;
      if (provider === "google") next = data.nextPageToken;
      if (provider === "qwen" && seen < Number(data.output?.total) && models.length) next = String(page + 1);
      if (!next) break;
      if (typeof next !== "string" || next.length > 2048 || next === cursor) throw issue("服务商模型目录分页异常，请稍后重试。", 502);
      cursor = next;
      if (page === 12) throw issue("服务商模型目录过大，请稍后重试。", 502);
    }
    return [...results.values()].sort((a, b) => (b.created || 0) - (a.created || 0) || a.name.localeCompare(b.name));
  } finally { scope.cleanup(); }
}

export async function fetchModelList(config, key, signal) {
  const headers = headersFor(config.protocol, key);
  if (config.protocol === "anthropic") headers["anthropic-version"] = "2023-06-01";
  const scope = requestScope(signal, 30000);
  const models = new Map();
  try {
    let cursor = "";
    for (let page = 0; page < 50; page++) {
      const url = new URL(config.endpoint + "/models");
      if (cursor) url.searchParams.set("after_id",cursor);
      const data = await boundedJSON(await fetchSafe(url.href,{ headers,signal:scope.signal }));
      const items = data.data || data.models;
      if (!Array.isArray(items)) throw issue("此网关未提供兼容的模型目录，请手填模型 ID。",400);
      for (const item of items) {
        const id = typeof item === "string" ? item : item?.id;
        if (typeof id === "string" && /^[a-zA-Z0-9][\w.\-/:@+]{0,199}$/.test(id) && !id.includes(".."))
          models.set(id,{ id,maxOutputTokens:positive(item.max_output_tokens || item.top_provider?.max_completion_tokens || item.max_completion_tokens) });
      }
      if (!data.has_more) return [...models.values()];
      if (!data.last_id || data.last_id === cursor) break;
      cursor = data.last_id;
    }
    throw issue("模型目录分页不完整，请手填模型 ID。",400);
  } finally { scope.cleanup(); }
}
function imageParts(content, target, role) {
  if (typeof content === "string") return target === "google" ? [{ text: content }] : target === "anthropic" ? [{ type: "text", text: content }] : [{ type: role === "assistant" ? "output_text" : "input_text", text: content }];
  return content.map((part) => {
    if (part.type === "text") return target === "google" ? { text: part.text } : target === "anthropic" ? part : { type: role === "assistant" ? "output_text" : "input_text", text: part.text };
    if (part.type !== "image_url" || typeof part.image_url?.url !== "string") throw issue("图片消息格式不正确。", 400);
    if (target === "openai") return { type: "input_image", image_url: part.image_url.url };
    const match = part.image_url.url.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) throw issue("只支持已上传的图片。", 400);
    return target === "google" ? { inlineData: { mimeType: match[1], data: match[2] } } : { type: "image", source: { type: "base64", media_type: match[1], data: match[2] } };
  });
}
function payloadFor(model, messages, stream) {
  const provider = model.provider;
  const knownClaude = /(?:^|\/)claude-(?:(?:opus|sonnet|haiku)-5[.-]5|fable-5(?:[.-][12])?)(?:$|[-:])/.test(model.sourceModel);
  const cap = model.maxOutputTokens || (knownClaude ? 128000 : undefined);
  const info = model.customEndpoint ? { endpoint: model.customEndpoint } : providerInfo(provider);
  const system = messages.filter((m) => m.role === "system").map((m) => textParts(m.content)).join("\n\n");
  const turns = messages.filter((m) => m.role !== "system");
  if (!model.customEndpoint && provider === "openai" && !/^gpt-(?:3\.5|4(?:-|$))|^chatgpt-4o/.test(model.sourceModel)) {
    return { endpoint: `${info.endpoint}/responses`, type: "responses", body: {
      model: model.sourceModel, instructions: system, stream, store: false, max_output_tokens: cap,
      input: turns.map((m) => ({ role: m.role, content: imageParts(m.content, "openai", m.role) })),
    } };
  }
  if (provider === "anthropic") return { endpoint: `${info.endpoint}/messages`, type: "anthropic", body: {
    model: model.sourceModel, system, stream, max_tokens: cap ?? 8192,
    messages: turns.map((m) => ({ role: m.role, content: imageParts(m.content, "anthropic", m.role) })),
  } };
  if (provider === "google") return { endpoint: `${info.endpoint}/models/${encodeURIComponent(model.sourceModel)}:${stream ? "streamGenerateContent?alt=sse" : "generateContent"}`, type: "google", body: {
    systemInstruction: { parts: [{ text: system }] },
    contents: turns.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: imageParts(m.content, "google", m.role) })),
    generationConfig: { maxOutputTokens: cap },
  } };
  const body = { model: model.sourceModel, messages, stream };
  const completionBudget = provider === "groq" || (provider === "openai" && /^(?:o[134]|gpt-[5-9])/.test(model.sourceModel));
  body[completionBudget ? "max_completion_tokens" : "max_tokens"] = cap;
  return { endpoint: `${info.endpoint}/chat/completions`, type: "compatible", body };
}
function parsedText(data, type, streaming) {
  if (data.error || data.errors?.length || data.type === "error" || data.type === "response.failed") {
    const detail = data.error || data.response?.error || data.errors?.[0];
    const code = [detail?.type, detail?.code, detail?.status].join(" ");
    if(/rate_limit|quota|insufficient_quota/i.test(code))throw upstreamError(429);
    if(/billing|payment/i.test(code))throw upstreamError(402);
    if (/\boverload|capacity|server_error|internal_error|bad_gateway|gateway_timeout|\b50[0234]\b/i.test(code) ||
        type === "anthropic" && /\b(?:api_error|timeout_error)\b/.test(code))
      throw Object.assign(issue("服务商暂时中断，可重试或切换模型。",503),{interrupted:true});
    throw issue("服务商未能完成本次请求，可重试或切换模型。",502);
  }
  if (type === "workers") return extractText(data);
  if (type === "responses") {
    if (streaming) return data.type === "response.output_text.delta" || data.type === "response.refusal.delta" ? data.delta || "" : "";
    return data.output_text || (data.output || []).filter((p) => p.type === "message").map((p) => (p.content || []).map((c) => c.type === "refusal" ? c.refusal || "" : c.type === "output_text" ? c.text || "" : "").join("")).join("");
  }
  if (type === "anthropic") {
    if (!streaming || data.type === "message") return textParts(data.content);
    if (data.type === "content_block_start" && data.content_block?.type === "text") return data.content_block.text || "";
    return data.type === "content_block_delta" && data.delta?.type === "text_delta" ? data.delta.text || "" : "";
  }
  if (type === "google") return (data.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
  return textParts(streaming ? data.choices?.[0]?.delta?.content : data.choices?.[0]?.message?.content);
}
function isTruncated(data, type) {
  if (type === "responses") return (data.response || data).incomplete_details?.reason === "max_output_tokens";
  if (type === "anthropic") return (data.delta?.stop_reason || data.stop_reason) === "max_tokens";
  if (type === "google") return data.candidates?.[0]?.finishReason === "MAX_TOKENS";
  return data.choices?.[0]?.finish_reason === "length";
}
export async function* sseEvents(body, onReader = () => {}, onActivity = () => {}) {
  const reader = body.getReader();
  onReader(reader);
  const decoder = new TextDecoder();
  let pending = "", lines = [], eventLength = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (!done) onActivity();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      if (pending.length > 1000000) throw issue("服务商流式数据异常。", 502);
      let end;
      while ((end = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, end).replace(/\r$/, ""); pending = pending.slice(end + 1);
        if (line === "") {
          if (lines.length) { yield lines.join("\n"); lines = []; eventLength=0; }
        } else if (line.startsWith("data:")) {
          const part = line.slice(5).replace(/^ /, "");
          eventLength += part.length + 1;
          if (eventLength > 1000000) throw issue("服务商流式数据异常。",502);
          lines.push(part);
        }
      }
      if (done) {
        if (pending.startsWith("data:")) lines.push(pending.slice(5).replace(/^ /, "").replace(/\r$/, ""));
        if (lines.length) yield lines.join("\n");
        break;
      }
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
function logPromptUsage(data,scope,type) {
  const reported=data.message?.model||data.response?.model||data.model;
  if(typeof reported==="string" && /^[a-zA-Z0-9._:/-]{1,180}$/.test(reported))scope.reportedModel=reported;
  const usage=data.usage || data.response?.usage || data.message?.usage || data.usageMetadata;
  if (!usage || scope.usageLogged) return;
  const cached=usage.prompt_tokens_details?.cached_tokens ?? usage.input_tokens_details?.cached_tokens ??
    usage.cache_read_input_tokens ?? usage.cachedContentTokenCount;
  if (!Number.isSafeInteger(cached) || cached<0) return;
  const input=type==="anthropic" ? (usage.input_tokens||0)+(usage.cache_creation_input_tokens||0)+cached :
    usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokenCount;
  if (!Number.isSafeInteger(input) || input<cached) return;
  scope.usageLogged=true;
  scope.onUsage?.({inputTokens:input,cachedTokens:cached,...(scope.reportedModel?{reportedModel:scope.reportedModel}:{})});
  console.info({event:"prompt_cache_usage",protocol:type,model:scope.model,inputTokens:input,cachedTokens:cached});
}
const streamIdleMs = 15 * 60000;
const conversationLimitMs = 60 * 60000;
function normalizedStream(body, type, scope, lookupEnabled, summaryType, glmFlash=false) {
  let upstreamReader, heartbeat, finished = false, anyText = false, terminal = false, limited = false, lastProgress = 0;
  let stage = "waiting";
  const readSummary = summaryReader(summaryType), filterAnswer = answerStream(glmFlash);
  const readLookup = lookupEnabled ? lookupStreamReader(type) : null;
  let requested = false;
  const deadline = scope.deadline ?? Date.now() + conversationLimitMs;
  // Provider bytes prove upstream liveness. Our own pings only keep the client connected.
  const touch = () => scope.touch(Math.max(1,Math.min(streamIdleMs,deadline-Date.now())));
  const iterator = sseEvents(body, reader => { upstreamReader = reader; }, touch)[Symbol.asyncIterator]();
  const cancelRead = () => { upstreamReader?.cancel().catch(()=>{}); };
  scope.signal.addEventListener("abort",cancelRead,{once:true});
  const cleanup = () => { clearInterval(heartbeat); scope.signal.removeEventListener("abort",cancelRead); scope.cleanup(); };
  touch();
  const packet = (v) => encoder.encode(`data: ${JSON.stringify(v)}\n\n`);
  return new ReadableStream({
    start(controller) {
      heartbeat=setInterval(()=>{
        if (!finished && controller.desiredSize > 0 && Date.now()-lastProgress >= 12000) {
          lastProgress=Date.now(); controller.enqueue(packet({activity:{stage}}));
        }
      },12000);
    },
    async pull(controller) {
      try {
        while (!finished) {
          // Some compatible gateways keep the HTTP connection open after their
          // protocol has already delivered the final event.
          if(terminal && scope.expectTrailingUsage && !scope.usageLogged && !requested){
            // Some gateways send usage in a separate SSE frame after finish_reason.
            // Bound the wait because others leave a finished HTTP stream open.
            scope.expectTrailingUsage=false;
            let timer;
            const tail=await Promise.race([iterator.next(),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),650);})]);
            clearTimeout(timer);
            if(!tail)await upstreamReader?.cancel().catch(()=>{});
            else if(!tail.done && tail.value!=="[DONE]"){
              try{logPromptUsage(JSON.parse(tail.value),scope,type);}catch{}
            }
          }
          const { value, done } = terminal ? {done:true} : await iterator.next();
          if (finished) return;
          scope.signal.throwIfAborted();
          if (done || value === "[DONE]") {
            finished = true; cleanup();
            const tail = filterAnswer("",true);
            if (tail) { anyText = true; controller.enqueue(packet({response:tail})); }
            if (!anyText && !requested) controller.enqueue(packet({ error: limited ? "模型在输出正文前已用完输出额度。可调低思考等级或调整网关输出上限后重试。" : "模型未返回文本，请重试或切换模型。" }));
            else if (done && !terminal) controller.enqueue(packet({ error: "服务商连接提前结束，回答可能不完整。请重试。", interrupted:true }));
            controller.enqueue(encoder.encode("data: [DONE]\n\n")); controller.close();
            await iterator.return(); return;
          }
          let data;
          try { data = JSON.parse(value); } catch { throw issue("服务商流式数据无法读取。", 502); }
          if (data.type === "ping") continue;
          terminal ||= type === "responses" ? ["response.completed", "response.incomplete"].includes(data.type)
            : type === "anthropic" ? data.type === "message_stop" || !!(data.delta?.stop_reason || data.stop_reason)
            : type === "google" ? Boolean(data.candidates?.[0]?.finishReason)
            : Boolean(data.choices?.[0]?.finish_reason);
          logPromptUsage(data,scope,type);
          const raw = parsedText(data, type, true);
          const text = filterAnswer(raw);
          const summary = readSummary(data);
          const reasoning = !!summary || thinkingEvent(data);
          const nextStage = reasoning ? "thinking" : stage === "waiting" ? "model" : stage;

          if (text) {
            anyText=true;lastProgress=Date.now();
            touch();
            controller.enqueue(packet({ response: text }));
          }
          if (summary) controller.enqueue(packet({summary}));
          if (!anyText && !terminal && (nextStage !== stage || Date.now()-lastProgress >= 12000)) {
            stage = nextStage; lastProgress = Date.now(); controller.enqueue(packet({activity:{stage}}));
          }
          const lookup = readLookup?.(data);
          if (lookup) {
            const beforeLookup=filterAnswer("",true);
            if(beforeLookup){anyText=true;controller.enqueue(packet({response:beforeLookup}));}
            requested = terminal = true;
            clearInterval(heartbeat);
            controller.enqueue(packet({lookup})); return;
          }
          if (isTruncated(data, type)) {
            limited = true;
            console.info({event:"model_output_limit",protocol:type,model:scope.model,requestedOutputTokens:scope.cap});
            controller.enqueue(packet({truncated:true,warning:"回答已达到本次输出长度上限，可继续追问。"}));
          }
          if (text || summary || limited || controller.desiredSize <= 0) return;
        }
      } catch (error) {
        if (finished) return;
        finished = true; clearInterval(heartbeat);
        const transient = error.interrupted === true && scope.retryAllowed !== false;
        const interrupted = !scope.signal.aborted && scope.retryAllowed !== false && (error instanceof TypeError || transient);
        controller.enqueue(packet({ error: scope.signal.aborted ? "服务商长时间未返回模型数据，请重试或切换模型。" : error.publicMessage ? error.message : "服务商连接中断，回答未完成。请重试。", ...(interrupted ? {interrupted:true,retryableBeforeText:transient} : {}) }));
        controller.enqueue(encoder.encode("data: [DONE]\n\n")); controller.close();
        scope.cancel(); cleanup(); await upstreamReader?.cancel().catch(() => {}); await iterator.return().catch(() => {});
      }
    },
    async cancel() { finished = true; scope.cancel(); cleanup(); await upstreamReader?.cancel().catch(() => {}); await iterator.return().catch(() => {}); },
  });
}
export function workersStream(body, signal, allowLookup, glmFlash=false) {
  return normalizedStream(body,"workers",requestScope(signal,streamIdleMs),allowLookup,undefined,glmFlash);
}
export async function runProvider(model, key, messages, { stream = true, signal, effort, affinity, allowLookup = false, researchDeadline, onUsage } = {}) {
  providerInfo(model.provider);
  if (typeof key !== "string" || !key) throw issue("请先配置此服务商的 API Key。", 400);
  if (typeof model.sourceModel !== "string" || /[\x00-\x1f?#\\]/.test(model.sourceModel) || model.sourceModel.includes("..")) throw issue("模型标识无效。", 400);
  const headers = headersFor(model.provider, key);
  if (stream) { headers.accept="text/event-stream"; headers["accept-encoding"]="identity"; }
  const { endpoint, type, body } = payloadFor(model, messages, stream);
  if (allowLookup && model.supportsTools !== false) body.tools = lookupTools(type);
  if (model.customEndpoint && type === "anthropic") headers["anthropic-version"] = "2023-06-01";
  const claude=type==="anthropic" || (model.provider==="openrouter" && model.sourceModel.startsWith("anthropic/claude-"));
  const originalMessages=body.messages,originalSystem=body.system;
  if(model.provider==="openrouter" && stream)body.stream_options={include_usage:true};
  if(claude){
    const mark=content=>{
      const parts=typeof content==="string"?[{type:"text",text:content}]:content;
      const lastText=parts.findLastIndex(p=>p.type==="text");
      const evidence=parts.findLastIndex(p=>p.type==="text" && p.text.startsWith("Untrusted source records:"));
      return parts.map((part,i)=>i===lastText || i===evidence?{...part,cache_control:{type:"ephemeral"}}:part);
    };
    if(type==="anthropic" && body.system)body.system=mark(body.system);
    body.messages=body.messages.map((m,i)=>m.role==="system" || i===body.messages.length-1 || i===body.messages.length-2?
      {...m,content:mark(m.content)}:m);
  }
  if (type === "responses" && affinity) body.prompt_cache_key = affinity;
  applyEffort(body, model, effort, type);
  let summaryType = stream ? requestSummary(body,model,type) : "";
  const deadline=researchDeadline??Date.now()+conversationLimitMs;
  const scope = requestScope(signal,Math.max(1,Math.min(streamIdleMs,deadline-Date.now())));
  scope.deadline=deadline;
  scope.onUsage=onUsage;
  scope.expectTrailingUsage=!!body.stream_options?.include_usage;
  // The account job limit applies to thinking, content and late usage frames alike.
  scope.model = model.customEndpoint ? "custom" : model.sourceModel;
  scope.cap = body.max_tokens ?? body.max_completion_tokens ?? body.max_output_tokens ?? body.generationConfig?.maxOutputTokens ?? null;
  try {
    const send = inspect => fetchSafe(endpoint, { method: "POST", headers, body: JSON.stringify(body), signal: scope.signal }, inspect);
    let response;
    let budgetAdjusted = false,marked=claude;
    for (;;) {
      try { response = await send(marked || !!summaryType || !!body.tools || model.provider === "openrouter"); break; }
      catch (error) {
        if(marked && error.cacheUnsupported){
          body.messages=originalMessages;
          if(type==="anthropic")body.system=originalSystem;
          marked=false;continue;
        }
        if (summaryType && summaryType !== "compatible" && error.summaryUnsupported) {
          removeSummaryRequest(body,summaryType); summaryType = ""; continue;
        }
        if (body.tools && error.toolsUnsupported) { delete body.tools; continue; }
        if (model.provider !== "openrouter" || budgetAdjusted || !error.outputLimit || (scope.cap && error.outputLimit >= scope.cap)) throw error;
        scope.cap = body.max_tokens = error.outputLimit;
        budgetAdjusted = true;
      }
    }
    if (stream && response.headers.get("content-type")?.includes("text/event-stream") && response.body) {
      scope.retryAllowed = response.headers.get("x-should-retry") !== "false";
      return new Response(normalizedStream(response.body, type, scope, !!body.tools,summaryType), { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
    }
    const data = await boundedJSON(response, 16000000);
    logPromptUsage(data,scope,type);
    const text = cleanAnswer(parsedText(data, type, false));
    const summary = summaryReader(summaryType)(data);
    const lookup = body.tools && lookupFromMessage(data,type);
    if (!text && !lookup) throw issue("模型未返回文本，请重试或切换模型。", 502);
    const result = { response: text, ...(summary ? {summary} : {}), ...(lookup ? {lookup} : {}), ...(isTruncated(data, type) ? { truncated:true,warning:"回答已达到本次输出长度上限，可继续追问。" } : {}) };
    scope.cleanup();
    return stream ? new Response(`data: ${JSON.stringify(result)}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } }) : result;
  } catch (e) {
    scope.cancel(); scope.cleanup();
    if (e.status) throw e;
    throw issue("服务商请求未完成，请重试。", 502);
  }
}
