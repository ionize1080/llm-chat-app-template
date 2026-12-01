import { sealConnectionKey, openKey, validateKey } from "./byok.mjs";
import { fetchModelList } from "./providers.mjs";

const fail = message => Object.assign(new Error(message), { status: 400 });
const schemas = new WeakMap();
async function database(env) {
  if (!schemas.has(env.DB)) schemas.set(env.DB, env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS model_connections (id TEXT PRIMARY KEY, owner TEXT NOT NULL, config TEXT NOT NULL, ciphertext TEXT NOT NULL, iv TEXT NOT NULL)"
  ).run().catch(error => { schemas.delete(env.DB); throw error; }));
  await schemas.get(env.DB);
  return env.DB;
}
export function connectionConfig(input) {
  const protocol = input.protocol;
  if (!["anthropic", "openai"].includes(protocol)) throw fail("请选择兼容协议。");
  let url;
  try { url = new URL(input.endpoint); } catch { throw fail("请输入完整的 HTTPS API 地址。"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      url.port || !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(url.hostname) ||
      /(?:^|\.)(?:localhost|local|internal|test|invalid|home|lan|onion)$/.test(url.hostname) ||
      url.hostname === "llm.veaix.com" || !/^\/[a-z0-9._~/-]*$/i.test(url.pathname))
    throw fail("请使用公网 HTTPS API 地址，不含查询参数、端口或登录信息。");
  let path = url.pathname.replace(/\/+$/, "").replace(/\/(?:messages|chat\/completions|models)$/, "");
  if (!path) path = "/v1";
  const maxOutputTokens = Number(input.maxOutputTokens) || null;
  if (maxOutputTokens !== null && (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > 2000000)) throw fail("输出上限需为有效的正整数。");
  return { protocol, endpoint: url.origin + path, name: String(input.name || url.hostname).trim().slice(0,80) || url.hostname, maxOutputTokens };
}
function manualModels(value) {
  const ids = [...new Set(String(value || "").split(/[\s,，]+/).filter(Boolean))];
  if (ids.length > 200 || ids.some(id => !/^[a-zA-Z0-9][\w.\-/:@+]{0,199}$/.test(id) || id.includes(".."))) throw fail("模型 ID 格式不正确。");
  return ids.map(id => ({ id }));
}
const scope = (id, c) => JSON.stringify([id,c.protocol,c.endpoint]);
async function record(env,owner,id) {
  const db = await database(env);
  const row = await db.prepare("SELECT config,ciphertext,iv FROM model_connections WHERE owner=? AND id=?").bind(owner,id).first();
  if (!row) throw fail("自定义连接已移除。");
  const config = JSON.parse(row.config);
  return { config, key: await openKey(env,owner,scope(id,config),row) };
}
export async function manageConnections(env,owner,action,input,signal) {
  const db = await database(env);
  if (action === "list") {
    const { results } = await db.prepare("SELECT id,config FROM model_connections WHERE owner=? ORDER BY id").bind(owner).all();
    return (results || []).map(row => ({ id: row.id, ...JSON.parse(row.config) }));
  }
  if (action === "delete") {
    await db.prepare("DELETE FROM model_connections WHERE owner=? AND id=?").bind(owner,input.id).run(); return { ok:true };
  }
  const config = connectionConfig(input);
  let key;
  if (input.key) key = validateKey(input.key);
  else {
    const saved = await record(env,owner,input.id);
    if (config.endpoint !== saved.config.endpoint || config.protocol !== saved.config.protocol) throw fail("更换地址或协议后，请重新输入该地址的密钥。");
    key = saved.key;
  }
  if (action === "discover") return { models: await fetchModelList(config,key,signal) };
  const models = manualModels(input.models);
  if (!models.length) throw fail("请获取或填写至少一个模型 ID。");
  const id = input.id || crypto.randomUUID();
  if (!/^[a-f0-9-]{36}$/.test(id)) throw fail("连接编号无效。");
  if (input.id) await record(env,owner,id);
  // Directory limits displayed in the editor are only hints; a manual model
  // can override the budget when a gateway does not expose that metadata.
  const hints = new Map((Array.isArray(input.metadata) ? input.metadata : []).map(m=>[m.id,m]));
  for (const m of models) {
    const hint = hints.get(m.id);
    if (Number.isSafeInteger(hint?.maxOutputTokens) && hint.maxOutputTokens > 0 && hint.maxOutputTokens <= 2000000) m.maxOutputTokens = hint.maxOutputTokens;
  }
  const sealed = await sealConnectionKey(env,owner,scope(id,config),key);
  const data = JSON.stringify({ ...config, models, mask:"•••• "+key.slice(-4) });
  await db.prepare("INSERT INTO model_connections(id,owner,config,ciphertext,iv) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config,ciphertext=excluded.ciphertext,iv=excluded.iv WHERE model_connections.owner=excluded.owner").bind(id,owner,data,sealed.ciphertext,sealed.iv).run();
  return { ok:true,id };
}
export function connectionCards(list) {
  return list.flatMap(c=>c.models.map(m=>({ id:"custom:"+c.id+":"+m.id, provider:"custom", sourceModel:m.id,
    name:m.id, note:c.name+" · "+new URL(c.endpoint).hostname, paid:true, available:true, requiresLogin:true,
    vision:c.protocol==="anthropic" && /^claude-(?:opus|sonnet|haiku)-[45](?:[.-]|$)/i.test(m.id), maxOutputTokens:c.maxOutputTokens || m.maxOutputTokens || null, protocol:c.protocol })));
}
export async function resolveConnection(env,owner,id) {
  const match = /^custom:([a-f0-9-]{36}):(.+)$/.exec(id);
  if (!match) throw fail("模型标识无效。");
  const {config,key} = await record(env,owner,match[1]);
  const model = connectionCards([{...config,id:match[1]}]).find(m=>m.id===id);
  if (!model) throw fail("当前连接未启用此模型。");
  return { key,model:{ ...model, provider:config.protocol, customEndpoint:config.endpoint } };
}
