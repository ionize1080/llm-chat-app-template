const encoder = new TextEncoder();
const cookieName = "__Host-veaix-guest";
const guestLifetime = 8 * 3600 * 1000;
const issue = (message,status) => Object.assign(new Error(message),{status});
export async function verifyChallenge(request,env,token,action) {
  if (!env.TURNSTILE_SECRET) throw issue("人机验证暂不可用，请稍后重试。",503);
  if (typeof token !== "string" || !token || token.length > 2048) throw issue("请先完成人机验证。",428);
  const data = {secret:env.TURNSTILE_SECRET,response:token};
  const ip=request.headers.get("CF-Connecting-IP");
  if (ip) data.remoteip=ip;
  let result;
  try {
    const response=await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),
      signal:AbortSignal.timeout(10000),redirect:"manual"
    });
    result=await response.json();
    if (!response.ok && !Array.isArray(result?.["error-codes"])) throw new Error();
  } catch { throw issue("无法连接验证服务，请重试。",503); }
  if (result?.["error-codes"]?.some(code=>["missing-input-secret","invalid-input-secret","internal-error"].includes(code))) {
    console.error({event:"turnstile_configuration_or_service_error"});
    throw issue("站点验证配置或验证服务暂不可用。",503);
  }
  if (!result?.success || result.hostname!==new URL(request.url).hostname || result.action!==action)
    throw issue("验证已失效，请重新验证。",403);
}
async function guestMac(env) {
  return crypto.subtle.importKey("raw",encoder.encode(env.TURNSTILE_SECRET),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
}
const signed = (request,value) => encoder.encode(JSON.stringify(["veaix-guest-v1",new URL(request.url).hostname,request.headers.get("User-Agent")||"",value]));
export async function guestPass(request,env) {
  const expires=Date.now()+guestLifetime;
  const value=expires+"."+crypto.randomUUID();
  const bytes=await crypto.subtle.sign("HMAC",await guestMac(env),signed(request,value));
  const signature=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  return {expires,cookie:cookieName+"="+value+"."+signature+"; Path=/; HttpOnly; Secure; SameSite=Strict"};
}
export async function guestExpiry(request,env) {
  const token=(request.headers.get("cookie")||"").match(/(?:^|;\s*)__Host-veaix-guest=(\d{13})\.([a-f0-9-]{36})\.([a-f0-9]{64})(?:;|$)/);
  if (!token || !env.TURNSTILE_SECRET) return 0;
  const expires=Number(token[1]);
  if (expires<=Date.now() || expires>Date.now()+guestLifetime) return 0;
  const signature=Uint8Array.from(token[3].match(/../g),v=>parseInt(v,16));
  return await crypto.subtle.verify("HMAC",await guestMac(env),signature,signed(request,token[1]+"."+token[2])) ? expires : 0;
}
