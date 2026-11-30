import { MODELS, RECENT_MODEL_LIMIT } from "./shared.mjs";
import { parseRemoteModel } from "./catalog.mjs";

// Historical conversations belong to this installation's single permitted account.
export const EMAIL = "ionize@163.com";
const schemas = new WeakMap();
function ensureTable(db) {
  if (!schemas.has(db)) {
    schemas.set(db, db.prepare(
      "CREATE TABLE IF NOT EXISTS recent_models (owner TEXT NOT NULL, model TEXT NOT NULL, used_at REAL NOT NULL, PRIMARY KEY(owner, model))",
    ).run().catch(error => { schemas.delete(db); throw error; }));
  }
  return schemas.get(db);
}

export async function readRecentModels(db, owner) {
  await ensureTable(db);
  const list = db.prepare(
    "SELECT model FROM recent_models WHERE owner=? ORDER BY used_at DESC, rowid DESC LIMIT ?",
  ).bind(owner, RECENT_MODEL_LIMIT);
  const { results } = await list.all();
  if (results.length || owner !== EMAIL) return results.map(row => row.model);

  const seed = db.prepare(`INSERT INTO recent_models(owner,model,used_at)
    SELECT ?, json_extract(data, '$.model'), updated FROM conversations
    WHERE NOT EXISTS (SELECT 1 FROM recent_models WHERE owner=?) AND json_valid(data)
      AND coalesce(json_extract(data, '$.mode'), 'chat') = 'chat' AND json_type(data, '$.model') = 'text'
    ORDER BY updated DESC LIMIT 1`).bind(owner, owner);
  const [, seeded] = await db.batch([seed, list]);
  return seeded.results.map(row => row.model);
}

export async function rememberModel(db, owner, model, usedAt) {
  const custom = typeof model === "string" && /^custom:[a-f0-9-]{36}:[a-zA-Z0-9][\w.\-/:@+]{0,199}$/.test(model);
  if (!MODELS.some(m => m.id === model) && !custom && !parseRemoteModel(model))
    throw Object.assign(new Error("模型标识无效。"), { status: 400 });
  if (!Number.isFinite(usedAt) || usedAt <= 0)
    throw Object.assign(new Error("模型使用时间无效。"), { status: 400 });

  await ensureTable(db);
  // Requests sent just before a refresh can finish out of order. Rank the action,
  // using the server clock supplied at login, and never move an entry backwards.
  await db.batch([
    db.prepare(`INSERT INTO recent_models(owner,model,used_at) VALUES(?,?,?)
      ON CONFLICT(owner,model) DO UPDATE SET used_at=max(recent_models.used_at,excluded.used_at)`)
      .bind(owner, model, Math.min(usedAt, Date.now() + 1000)),
    db.prepare(`DELETE FROM recent_models WHERE rowid IN (SELECT rowid FROM recent_models
      WHERE owner=? ORDER BY used_at DESC, rowid DESC LIMIT -1 OFFSET ?)`)
      .bind(owner, RECENT_MODEL_LIMIT),
  ]);
}
