import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { EMAIL, readRecentModels, rememberModel } from "../src/account-models.mjs";
import { MODELS, retiredModels, RECENT_MODEL_LIMIT } from "../src/shared.mjs";
import worker from "../src/worker.mjs";
import { sqliteD1 } from "./sqlite-d1.mjs";

async function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(await readFile(new URL("../schema.sql", import.meta.url), "utf8"));
  return {db, DB:sqliteD1(db)};
}

test("existing text history seeds its owner's preference once, including retired model IDs", async t => {
  const {db, DB} = await fixture(t);
  db.exec("DROP TABLE recent_models"); // Pre-upgrade schema.
  const add = db.prepare("INSERT INTO conversations VALUES(?,?,?,?)");
  const retired = retiredModels.keys().next().value;
  add.run("legacy", "legacy", JSON.stringify({model:retired}), 10);
  add.run("image", "image", JSON.stringify({mode:"image",model:MODELS[0].id}), 30);
  assert.deepEqual(await readRecentModels(DB, "other-account"), []);
  assert.deepEqual(await readRecentModels(DB, EMAIL), [retired]);
  add.run("newer", "newer", JSON.stringify({mode:"chat",model:MODELS[1].id}), 40);
  assert.deepEqual(await readRecentModels(DB, EMAIL), [retired]);
  await rememberModel(DB, EMAIL, MODELS[2].id, 50);
  assert.deepEqual(await readRecentModels(DB, EMAIL), [MODELS[2].id, retired]);
});

test("recent models are unique, bounded per account and ordered by use even when writes arrive late", async t => {
  const {db, DB} = await fixture(t);
  const ids = [...MODELS.map(m => m.id), "openrouter:example/model", "custom:" + crypto.randomUUID() + ":model"];
  await rememberModel(DB, "other-account", ids[0], 110);
  for (const [index, id] of ids.entries()) await rememberModel(DB, EMAIL, id, 100 + index);
  await rememberModel(DB, EMAIL, ids[0], 150);
  await rememberModel(DB, EMAIL, ids[1], 99); // Would reintroduce an evicted model with no pruning.
  await rememberModel(DB, EMAIL, ids[0], 98); // Would demote the latest model with a blind update.
  assert.deepEqual(await readRecentModels(DB, EMAIL), [ids[0], ...ids.toReversed().slice(0, RECENT_MODEL_LIMIT - 1)]);
  assert.deepEqual(await readRecentModels(DB, "other-account"), [ids[0]]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM recent_models WHERE owner=?").get(EMAIL).n, RECENT_MODEL_LIMIT);
});

test("preference writes require a current session and valid model ID, and never accept a client-supplied owner", async t => {
  const {db, DB} = await fixture(t);
  const origin = "https://llm.veaix.com", token = "a".repeat(64);
  const cookie = "__Host-veaix=" + token;
  const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).toString("hex");
  db.prepare("INSERT INTO sessions VALUES(?,?)").run(digest, Date.now() + 60000);
  const put = (body, headers = {}) => worker.fetch(new Request(origin + "/api/preferences/model", {
    method:"PUT", headers:{origin, "Content-Type":"application/json", ...headers}, body:JSON.stringify(body),
  }), {DB});
  const me = headers => worker.fetch(new Request(origin + "/api/me", {headers}), {DB}).then(r => r.json());
  const body = {model:MODELS[1].id,usedAt:Date.now(),owner:"other-account"};
  assert.equal((await put(body)).status, 401);
  assert.equal((await put(body,{cookie,origin:"https://example.org"})).status, 403);
  for (const invalid of [{model:"unknown"},{model:null},{model:"openai:"},{usedAt:"invalid"}])
    assert.equal((await put({...body,...invalid},{cookie})).status, 400);
  assert.equal((await put(body,{cookie})).status, 200);
  assert.deepEqual((await me({cookie})).modelPreferences.recent, [body.model]);
  assert.equal((await me({})).modelPreferences, null);
  assert.deepEqual(await readRecentModels(DB, "other-account"), []);
  db.prepare("UPDATE sessions SET expires=0").run();
  assert.equal((await put(body,{cookie})).status, 401);
});
