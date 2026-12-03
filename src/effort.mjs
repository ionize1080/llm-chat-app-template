import { publicError } from "./public-error.mjs";
const common = ["low","medium","high"];
export function effortLevels(model) {
  if (!model) return [];
  const id = model.sourceModel || model.id || "";
  const protocol = model.protocol || model.provider;
  if (protocol === "anthropic" && /(?:^|\/)claude-fable-5(?:[.-][12])?(?:$|[-:])/i.test(id)) return [...common,"xhigh","max"];
  if (protocol === "anthropic" && /(?:opus|sonnet)[-.](?:5|4[-.]6)/i.test(id))
    return /(?:opus|sonnet)[-.]5[-.]5/i.test(id) ? [...common,"xhigh","max"] : common;
  if (protocol === "openrouter") return model.supportsReasoning ? common : [];
  if (model.customEndpoint || model.provider === "custom") return protocol === "openai" ? common : [];
  if (protocol === "openai" && /^(?:o[134](?:-|$)|gpt-[5-9])/.test(id)) return common;
  if (/^@cf\/(?:qwen\/qwen3\.8|deepseek-ai\/deepseek-v4|zai-org\/glm-5)/.test(id)) return common;
  return [];
}
export function applyEffort(body, model, effort, type) {
  if (!effort || effort === "auto") return;
  if (!effortLevels(model).includes(effort)) throw publicError("此模型不支持所选思考等级。",400);
  if (type === "anthropic") body.output_config = {effort};
  else if (type === "responses" || model.provider === "openrouter") body.reasoning = {effort};
  else body.reasoning_effort = effort;
}
