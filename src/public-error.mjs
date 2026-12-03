// Only site-authored messages can cross the HTTP or saved-job error boundary.
export function publicError(message, status = 400) {
  return Object.assign(new Error(message), {status, publicMessage:true});
}

export function publicFailure(error) {
  const status = Number(error?.status);
  if (error?.publicMessage === true && Number.isInteger(status) && status >= 400 && status <= 599)
    return {status,message:error.message};
  const message = String(error?.message || "");
  if (/\b5028\b|model (?:is |has been )?(?:deprecated|retired)/i.test(message))
    return {status:410,message:"这个模型已停止服务，请选择其他模型。"};
  if (/credit|billing|payment|paid plan|\b402\b/i.test(message))
    return {status:402,message:"余额不足或服务尚未开通，请检查服务商额度。"};
  if (/context length|context window|too many tokens|maximum context|prompt is too long/i.test(message))
    return {status:400,message:"本轮内容超出模型上下文，请缩短对话或切换长上下文模型。"};
  if (/capacity|3040|busy|\b503\b/i.test(message))
    return {status:503,message:"模型暂时繁忙，请稍后重试或切换模型。"};
  if (/quota|neurons|daily limit|rate limit|10000/i.test(message))
    return {status:429,message:"已达到服务商额度或请求频率上限，请稍后再试。"};
  return {status:Number.isInteger(status) && status >= 400 && status <= 599 ? status : 502,
    message:"上游服务暂时不可用，请稍后重试或切换模型。"};
}
