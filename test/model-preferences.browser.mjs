import { before, after, beforeEach, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { pbkdf2Sync, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import ts from "typescript";
import { EMAIL } from "../src/account-models.mjs";
import { MODELS, retiredModels } from "../src/shared.mjs";

// Exercise the same workerd/D1 emulator that this project's pinned Wrangler uses.
const { Miniflare, convertV4MiniflareOptions } = createRequire(import.meta.resolve("wrangler"))("miniflare");
const root = fileURLToPath(new URL("../", import.meta.url));
const password = randomUUID(), salt = "local-ephemeral-salt";
const [base, vision, qwen, paid] = MODELS;
let runtime, db, browser, origin, page;
const contexts = [], errors = [];

async function localUpstream(request) {
  const url = new URL(request.url);
  if (url.hostname === "challenges.cloudflare.com" && url.pathname.endsWith("/siteverify")) {
    const {secret, response} = await request.json();
    return Response.json({success:secret === "local-fixture" && response === "local-login-proof",
      hostname:new URL(origin).hostname, action:"login"});
  }
  if (url.origin === "https://openrouter.ai") {
    if (url.pathname.endsWith("/key")) return Response.json({data:{label:"fixture"}});
    if (url.pathname.endsWith("/models")) return Response.json({data:[{id:"example/chat",name:"Fixture Router",
      architecture:{input_modalities:["text"],output_modalities:["text"]}}]});
  }
  return new Response("No fixture for upstream request", {status:503});
}
before(async () => {
  const {config} = ts.parseConfigFileTextToJson("wrangler.jsonc", await readFile(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
  const bundle = await build({absWorkingDir:root, entryPoints:["src/worker.mjs"],bundle:true,format:"esm",write:false});
  runtime = new Miniflare(convertV4MiniflareOptions({
    host:"127.0.0.1", port:0, modules:true, script:bundle.outputFiles[0].text, cf:{country:"SG"},
    compatibilityDate:config.compatibility_date, compatibilityFlags:config.compatibility_flags,
    assets:{directory:fileURLToPath(new URL("../public/",import.meta.url)),binding:"ASSETS",run_worker_first:["/api/*"],routerConfig:{has_user_worker:true}},
    bindings:{AUTH_SALT:salt,AUTH_HASH:pbkdf2Sync(password,salt,100000,32,"sha256").toString("hex"),
      TURNSTILE_SITEKEY:"local-widget",TURNSTILE_SECRET:"local-fixture",BYOK_ENCRYPTION_KEY:"ab".repeat(32)},
    d1Databases:["DB"], ratelimits:Object.fromEntries(config.ratelimits.map(r =>
      [r.name,{namespace_id:r.namespace_id,simple:{limit:1000,period:60}}])), outboundService:localUpstream,
  }));
  origin = (await runtime.ready).origin;
  db = await runtime.getD1Database("DB");
  await db.exec(await readFile(new URL("../schema.sql",import.meta.url),"utf8"));
  browser = await chromium.launch();
});
after(async () => {
  try { await browser?.close(); } finally { await runtime?.dispose(); }
});
async function newPage(viewport = {width:1280,height:850}) {
  const context = await browser.newContext({viewport});
  contexts.push(context);
  await context.route("https://challenges.cloudflare.com/turnstile/v0/api.js?**", route => {
    const callback = new URL(route.request().url()).searchParams.get("onload");
    return route.fulfill({contentType:"text/javascript", body:
      'window.turnstile={render(host,config){queueMicrotask(()=>config.callback("local-login-proof"));return 1},remove(){}};window['+JSON.stringify(callback)+']();'});
  });
  const tab = await context.newPage();
  tab.setDefaultTimeout(8000);
  tab.on("pageerror", error => errors.push(error.message));
  return tab;
}
beforeEach(async () => {
  // All bindings belong to the disposable local runtime.
  for (const name of ["recent_models","conversations","sessions","byok_keys","model_connections"])
    await db.prepare("DELETE FROM " + name).run();
  page = await newPage();
});
afterEach(async () => {
  await Promise.all(contexts.splice(0).map(c => c.close()));
  assert.deepEqual(errors.splice(0), []);
});
const responseFor = (tab,path) => tab.waitForResponse(r => new URL(r.url()).pathname === path);
async function visit(tab, path = "/") {
  const session = responseFor(tab, "/api/me");
  await tab.goto(origin + path); assert.equal((await session).status(),200);
}
async function account(tab) {
  if (tab.viewportSize().width <= 760) await tab.locator("#menu").click();
  await tab.locator("#account").click();
}
async function login(tab) {
  await account(tab);
  await tab.locator("[name=email]").fill(EMAIL);
  await tab.locator("[name=password]").fill(password);
  const result = responseFor(tab,"/api/login");
  await tab.locator("#login-form [type=submit]").click();
  assert.equal((await result).status(),200);
  await tab.waitForFunction(() => document.querySelector("#session-status").textContent === "账户已连接");
}
async function logout(tab) {
  await account(tab);
  await tab.locator("#logout").click();
  await tab.waitForFunction(() => document.querySelector("#session-status").textContent === "临时对话");
}
async function selected(tab, model) {
  await tab.waitForFunction(m => document.querySelector("#model").value === m.id &&
    document.querySelector("#model-label").textContent === m.name, model);
}
async function choose(tab, model, signed = true) {
  await tab.locator("#model-trigger").click();
  const field = tab.locator("#model-search");
  await field.fill(model.name);
  await tab.getByRole("option").filter({hasText:model.name}).first().waitFor();
  const saved = signed && responseFor(tab,"/api/preferences/model");
  await field.press("Enter");
  if (saved) assert.equal((await saved).status(),200);
  await selected(tab,model);
}
async function historyEntry(title, model, mode, updated) {
  const record = {title,model,mode,messages:[{role:"user",content:"fixture message"}]};
  await db.prepare("INSERT INTO conversations VALUES(?,?,?,?)")
    .bind(randomUUID(),title,JSON.stringify(record),updated).run();
}
async function recent(tab) {
  return (await browserApi(tab,"/api/me")).modelPreferences?.recent;
}
function browserApi(tab, path, method = "GET", data) {
  return tab.evaluate(async ({path,method,data}) => {
    const r = await fetch(path, {method,headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
    const result = await r.json();
    if (!r.ok) throw new Error(`${method} ${path} returned ${r.status}: ${result.error}`);
    return result;
  }, {path,method,data});
}

test("login, reload, logout and a separate mobile browser restore the account model and recent list", async () => {
  await historyEntry("文字对话",qwen.id,"chat",10);
  await historyEntry("较新的图片",base.id,"image",20);
  await visit(page); await selected(page,base);
  let catalogRequests = 0;
  page.on("request", r => { if (new URL(r.url()).pathname === "/api/models") catalogRequests++; });
  await login(page); await selected(page,qwen);
  assert.equal(catalogRequests,0);
  await choose(page,paid);
  await visit(page); await selected(page,paid);
  await logout(page); await selected(page,base);
  await choose(page,vision,false);
  assert.equal(await recent(page),undefined);
  await login(page); await selected(page,paid);
  const mobile = await newPage({width:375,height:800});
  await visit(mobile); await login(mobile); await selected(mobile,paid);
  await mobile.locator("#model-trigger").click();
  await mobile.locator(".model-group-label").filter({hasText:"最近使用"}).waitFor();
  assert.deepEqual((await mobile.locator("#model-options button strong").allTextContents()).slice(0,2),[paid.name,qwen.name]);
  assert.equal(await mobile.getByRole("option").filter({hasText:paid.name}).count(),1);
  const box = await mobile.locator("#model-picker").boundingBox();
  assert(box.x >= 0 && box.x + box.width <= 375 && box.y >= 0 && box.y + box.height <= 801);
});

test("reading history and switching workspaces preserve the default, sending from an old chat updates it", async () => {
  await historyEntry("旧对话",vision.id,"chat",10);
  await visit(page); await login(page); await choose(page,qwen);
  await page.getByRole("button",{name:"旧对话",exact:true}).click(); await selected(page,vision);
  assert.deepEqual((await recent(page)).slice(0,2),[qwen.id,vision.id]);
  await page.locator("#new-chat").click(); await selected(page,qwen);
  await page.locator("[data-mode=image]").click(); await visit(page,"/?mode=image");
  await page.locator("#image-model").waitFor(); assert.equal((await recent(page))[0],qwen.id);
  await page.locator("[data-mode=chat]").click(); await selected(page,qwen);
  await page.getByRole("button",{name:"旧对话",exact:true}).click(); await selected(page,vision);
  let sentModel;
  await page.route("**/api/chat", route => {
    sentModel = route.request().postDataJSON().model;
    return route.fulfill({contentType:"text/event-stream",body:'data: {"response":"fixture answer"}\n\ndata: [DONE]\n\n'});
  });
  const write = responseFor(page,"/api/preferences/model");
  const historySaved = page.waitForResponse(r => r.request().method() === "PUT" && new URL(r.url()).pathname.startsWith("/api/history/"));
  await page.locator("#input").fill("测试"); await page.locator("#input").press("Enter");
  assert.equal((await write).status(),200); assert.equal((await historySaved).status(),200);
  assert.equal(sentModel,vision.id); await visit(page); await selected(page,vision);
});

test("connected models restore after catalog loading and unavailable private models use a free site model", async () => {
  await visit(page); await login(page);
  const connect = data => browserApi(page,"/api/connections","PUT",data);
  const record = await connect({name:"Local gateway",endpoint:"https://gateway.example/v1",
    protocol:"openai",key:"test-only-fixture-credential",models:"GatewayModel"});
  assert(record.id);
  const external = {id:"custom:"+record.id+":GatewayModel",name:"GatewayModel"};
  await connect({name:"Second",endpoint:"https://other.example/v1",protocol:"openai",
    key:"test-only-second-fixture",models:"AnotherModel"});
  await choose(page,external);
  await visit(page); await selected(page,external);
  await browserApi(page,"/api/connections","DELETE",{id:record.id});
  await visit(page); await selected(page,base); await page.getByText("上次使用的模型当前不可用",{exact:false}).waitFor();
  assert.equal((await recent(page))[0],external.id);
  await browserApi(page,"/api/keys","PUT",{provider:"openrouter",key:"test-only-router-fixture"});
  const router = {id:"openrouter:example/chat",name:"Fixture Router"};
  await visit(page); await choose(page,router); await visit(page); await selected(page,router);
  await browserApi(page,"/api/keys/openrouter","DELETE");
  await visit(page); await page.locator("#notice").filter({hasText:"当前不可用"}).waitFor(); await selected(page,base);
});

test("pending catalogs cannot send with a placeholder or overwrite a new choice, and failures leave chat usable", async () => {
  await historyEntry("外部模型","openrouter:example/offline","chat",10);
  await visit(page);
  let release;
  const gate = new Promise(resolve => { release=resolve; });
  await page.route("**/api/models",async route => {await gate; await route.continue();});
  await login(page);
  await page.locator("#model-label").filter({hasText:"正在恢复模型"}).waitFor();
  await page.locator("#input").fill("等待恢复");
  assert(await page.locator("#send").isDisabled());
  try { await choose(page,vision); } finally { release(); }
  await page.unrouteAll({behavior:"wait"});
  assert(await page.locator("#send").isEnabled()); await selected(page,vision);
  await visit(page); await selected(page,vision);
  await browserApi(page,"/api/preferences/model","PUT",{model:"openrouter:example/offline",usedAt:Date.now()});
  await page.route("**/api/models",route => route.fulfill({status:503,contentType:"application/json",body:'{"error":"fixture"}'}));
  await visit(page); await page.locator("#notice").filter({hasText:"当前不可用"}).waitFor(); await selected(page,base);
  await page.locator("#input").fill("继续对话"); assert(await page.locator("#send").isEnabled());
});

test("retired routes map to a replacement and out-of-order writes retain the user's newest choice", async () => {
  const [oldId,replacement] = retiredModels.entries().next().value;
  await historyEntry("已停用",oldId,"chat",10);
  await visit(page); await login(page); await selected(page,MODELS.find(m => m.id === replacement));
  await page.locator("#notice").filter({hasText:"已停用"}).waitFor();
  let release, started;
  const delayed = new Promise(resolve => {release=resolve;});
  const firstWrite = new Promise(resolve => {started=resolve;});
  await page.route("**/api/preferences/model", async route => {
    if (route.request().postDataJSON().model === vision.id) {started(); await delayed;}
    await route.continue();
  });
  await choose(page,vision,false); await firstWrite;
  try { await choose(page,paid); } finally { release(); }
  await page.unrouteAll({behavior:"wait"});
  await logout(page); await login(page); await selected(page,paid);
  assert.deepEqual((await recent(page)).slice(0,2),[paid.id,vision.id]);
});

test("a failed preference save is visible and a keyboard retry survives an immediate reload", async () => {
  await visit(page); await login(page); await selected(page,base);
  assert.deepEqual(await recent(page),[]);
  await page.route("**/api/preferences/model", route =>
    route.fulfill({status:503,contentType:"application/json",body:'{"error":"fixture offline"}'}), {times:1});
  await choose(page,qwen,false);
  await page.locator("#toast").filter({hasText:"账户同步失败"}).waitFor();
  assert.deepEqual(await recent(page),[]);
  await page.locator("#model-trigger").click();
  const search = page.locator("#model-search");
  await search.fill(qwen.name);
  await search.dispatchEvent("keydown",{key:"Enter",isComposing:true,bubbles:true});
  assert(await page.locator("#model-picker").isVisible());
  await search.press("ArrowDown"); await page.keyboard.press("Enter");
  await visit(page); await selected(page,qwen);
  assert.deepEqual(await recent(page),[qwen.id]);
});

test("a private catalog arriving after logout cannot change the guest picker or reveal account recents", async () => {
  await historyEntry("Private model","openrouter:example/private","chat",10);
  await visit(page);
  let release;
  const gate = new Promise(resolve => {release=resolve;});
  await page.route("**/api/models", async route => {
    await gate;
    return route.fulfill({json:{models:[...MODELS,{id:"openrouter:example/private",name:"Private model",available:true}],
      providers:[],catalog:{status:"live"}}});
  }, {times:1});
  await login(page); await page.locator("#model-label").filter({hasText:"正在恢复模型"}).waitFor();
  try { await logout(page); } finally { release(); }
  await page.unrouteAll({behavior:"wait"});
  await selected(page,base); await page.locator("#model-trigger").click();
  assert.equal(await page.locator("#model option").filter({hasText:"Private model"}).count(),0);
  assert.equal(await page.getByRole("option").filter({hasText:"Private model"}).count(),0);
  assert.equal(await page.locator(".model-group-label").filter({hasText:"最近使用"}).count(),0);
});
