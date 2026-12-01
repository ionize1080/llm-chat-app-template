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
  await tab.locator("#settings-login").click();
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

async function capture(tab,name) {
  if (process.env.VEAIX_UI_SCREENSHOTS) await tab.screenshot({path:process.env.VEAIX_UI_SCREENSHOTS+"/"+name+".png",animations:"disabled"});
}
test("options dismiss on outside click, focus and Escape, including nested pickers and mobile placement",async()=>{
  await visit(page);
  const trigger=page.locator("#generation-options"), panel=page.locator("#generation-panel");
  async function assertAnchored(width,height) {
    await panel.evaluate(async el => { await Promise.allSettled(el.getAnimations().map(a=>a.finished)); });
    const box=await panel.boundingBox(), anchor=await trigger.boundingBox();
    assert(box.x>=0 && box.y>=0 && box.x+box.width<=width+1 && box.y+box.height<=height+1);
    const gap=await panel.getAttribute("data-side")==="above" ? anchor.y-box.y-box.height : box.y-anchor.y-anchor.height;
    assert(Math.abs(gap-6)<=1,"Space between the button and the menu was "+gap+"px");
  }
  for (const [width,height] of [[1440,708],[1280,850],[360,760],[667,375]]) {
    await page.setViewportSize({width,height});
    await trigger.click(); await panel.waitFor();
    await assertAnchored(width,height);
    await capture(page,"options-"+width);
    const format=page.locator("#file-format");
    await format.click(); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
    assert(await panel.isVisible());
    await page.keyboard.press("Escape"); await panel.waitFor({state:"hidden"});
    assert(await trigger.evaluate(el=>el===document.activeElement));
    await page.locator("#input").fill("多行输入\n".repeat(7));
    await trigger.click();await assertAnchored(width,height);
    await page.mouse.click(4,4); assert(!await panel.isVisible());
    await page.locator("#input").fill("");
    await trigger.click(); await page.locator("#model-trigger").click();
    await page.locator("#model-picker").waitFor();assert(!await panel.isVisible());
    await page.locator("#models-close").click(); await trigger.click();
    await page.locator("#input").focus();assert(!await panel.isVisible());
  }
  await page.locator("#theme").click();await page.locator("#generation-options").click();await capture(page,"options-dark");
  await page.emulateMedia({reducedMotion:"reduce"});
  assert.equal(await page.locator("#generation-panel").evaluate(el=>getComputedStyle(el).animationName),"none");
});

test("history scrolls by wheel and keyboard without consuming space for a scrollbar",async()=>{
  for(let n=0;n<35;n++) await historyEntry("历史 "+n,base.id,"chat",n+1);
  await visit(page);await login(page);
  const history=page.locator("#history");await history.locator(".history-row").first().waitFor();await history.hover();
  assert.equal(await history.evaluate(el=>getComputedStyle(el).scrollbarWidth),"none");
  await page.mouse.wheel(0,480);await page.waitForFunction(()=>document.querySelector("#history").scrollTop>0);
  await history.focus();await history.press("Control+End");await history.press("PageUp");
  await page.locator(".history-delete").first().click();
  await page.locator("#confirm-dialog").waitFor();await page.getByRole("button",{name:"取消",exact:true}).click();
  assert.equal(await history.locator(".history-row").count(),35);
});

test("gateway directory filtering, bulk selection and manual IDs survive save and reopen",async()=>{
  await visit(page);await login(page);await account(page);await page.locator("#keys-open").click();await page.locator("#custom-open").click();
  const form=page.locator("#connection-form");
  await form.locator("[name=name]").fill("Example gateway");
  await form.locator("[name=endpoint]").fill("https://gateway.example/v1");
  await form.locator("[name=key]").fill("local-fixture-credential");
  await form.locator("[name=models]").fill("manual-id");
  await page.route("**/api/connections/discover",route=>route.fulfill({json:{models:["claude-one","claude-two","qwen"].map(id=>({id,maxOutputTokens:16000}))}}));
  await page.locator("#connection-discover").click(); const filter=page.locator("#catalog-query");
  await filter.fill("claude");await page.locator("#catalog-bulk").click();
  assert.equal(await form.locator("[name=models]").inputValue(),"manual-id\nclaude-one\nclaude-two");
  await filter.fill("qwen");await page.getByRole("checkbox",{name:"qwen",exact:true}).check();
  await filter.fill("two");await page.locator("#catalog-bulk").click();
  await filter.fill(""); await capture(page,"gateway-selection");
  assert.deepEqual((await form.locator("[name=models]").inputValue()).split("\n"),["manual-id","claude-one","qwen"]);
  const result=responseFor(page,"/api/connections");await form.locator("[type=submit]").click();
  assert.equal((await result).status(),200);
  await page.locator("#connection-status").getByText("已保存",{exact:false}).waitFor();
  await page.locator("#connection-close").click();await page.locator("#custom-open").click();
  await page.locator("#connection-id").selectOption({label:"Example gateway"});
  assert.equal(await form.locator("[name=models]").inputValue(),"manual-id\nclaude-one\nqwen");
});

test("web permission stays quiet, citations expand, per-file copy and ZIP preserve the code",async()=>{
  await visit(page);await login(page);await visit(page);
  await page.context().grantPermissions(["clipboard-read","clipboard-write"]);
  await page.locator("#web-search").click();assert.equal(await page.locator("#web-search").getAttribute("aria-pressed"),"true");
  assert(!await page.locator("#toast").isVisible());
  const blocks=["```python filename=src/main.py","print('你好')","```","","```json filename=config.json",'{ "enabled": true }',"```"].join("\n");
  const sources=[{title:"示例报道",url:"https://example.org/news/1",engine:"exa"}];
  await page.route("**/api/chat",route=>{
    const payload=route.request().postDataJSON();assert(payload.search && payload.searchProgress);assert.equal(payload.messages.at(-1).content,"新加坡最近新闻");
    const events=[{activity:{stage:"search",round:1}},{activity:{stage:"synthesis",count:1,sources}},{response:blocks,sources}];
    return route.fulfill({contentType:"text/event-stream",body:events.map(e=>"data: "+JSON.stringify(e)+"\n\n").join("")+"data: [DONE]\n\n"});
  });
  await page.locator("#input").fill("新加坡最近新闻");await page.locator("#input").press("Enter");
  const bundle=page.getByRole("button",{name:"下载全部 (.zip)",exact:true});await bundle.waitFor();
  assert(!await page.getByText("本轮未联网",{exact:true}).count());
  const frames=page.locator("#messages .code-frame");assert.equal(await frames.count(),2);
  await frames.first().getByRole("button",{name:"复制代码"}).click();
  assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replaceAll("\r\n","\n"),"print('你好')\n");
  const single=page.waitForEvent("download");await frames.first().getByRole("button",{name:"下载",exact:true}).click();
  const file=await single;assert.equal(file.suggestedFilename(),"main.py");assert.equal(await readFile(await file.path(),"utf8"),"print('你好')\n");
  const all=page.waitForEvent("download");await bundle.click();
  const archive=await all;assert.equal(archive.suggestedFilename(),"veaix-code.zip");
  const encoded=(await readFile(await archive.path())).toString("base64");
  assert.deepEqual(await page.evaluate(async data=>{
    const zip=await window.JSZip.loadAsync(data,{base64:true});
    return Promise.all(["src/main.py","config.json"].map(name=>zip.file(name).async("string")));
  },encoded),["print('你好')\n",'{ "enabled": true }\n']);
  await page.locator(".sources summary").click();await page.getByRole("link",{name:/示例报道/}).waitFor();
  await capture(page,"code-and-sources");
  await page.getByRole("button",{name:"在画布中查看"}).click();
  await page.locator("#canvas-panel .code-frame").last().getByRole("button",{name:"复制代码"}).click();
  assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replaceAll("\r\n","\n"),'{ "enabled": true }\n');
});

test("one HTML file keeps its filename and raw content, and multi-page HTML exports as a complete project",async()=>{
  await visit(page);await login(page);
  await page.context().grantPermissions(["clipboard-read","clipboard-write"]);
  const fence="```", home="  <!doctype html><title>主页</title>\n", faq="<!doctype html><title>常见问题</title>\n";
  const first=fence+"html filename=src/Home.html\n"+home+fence;
  const both=first+"\n\n"+fence+"html filename=pages/FAQ.htm\n"+faq+fence;
  await page.route("**/api/chat",route=>{
    const prompt=route.request().postDataJSON().messages.at(-1).content;
    return route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({response:prompt==="单页" ? first : both})+"\n\ndata: [DONE]\n\n"});
  });
  const input=page.locator("#input");
  await input.fill("单页");await input.press("Enter");
  const card=page.locator("#messages .artifact-card").first();
  await card.getByRole("button",{name:"复制代码"}).click();
  assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replaceAll("\r\n","\n"),home);
  const single=page.waitForEvent("download");await card.getByRole("button",{name:"下载",exact:true}).click();
  const file=await single;assert.equal(file.suggestedFilename(),"Home.html");assert.equal(await readFile(await file.path(),"utf8"),home);
  await input.fill("两页");await input.press("Enter");
  const body=page.locator("#messages .assistant").last();
  await body.getByRole("button",{name:"复制全部代码"}).click();
  assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replaceAll("\r\n","\n"),"src/Home.html\n"+home+"\npages/FAQ.htm\n"+faq);
  const all=page.waitForEvent("download");await body.getByRole("button",{name:"下载全部 (.zip)"}).click();
  const encoded=(await readFile(await (await all).path())).toString("base64");
  assert.deepEqual(await page.evaluate(async data=>{
    const zip=await window.JSZip.loadAsync(data,{base64:true});
    return Promise.all(["src/Home.html","pages/FAQ.htm"].map(path=>zip.file(path).async("string")));
  },encoded),[home,faq]);
});

test("a completed animation runs in isolation, switches to exact source, replays and expands",async()=>{
  await visit(page); await login(page);
  const movie = '<!doctype html><title>夜骑</title><svg viewBox="0 0 80 60"><defs><circle id="wheel" r="8"/></defs><use href="#wheel"/></svg><script>let n=0;function frame(){document.querySelector("use").setAttribute("x",String(++n));requestAnimationFrame(frame)}frame()</script>';
  const fence = String.fromCharCode(96).repeat(3);
  await page.route("**/api/chat", route => route.fulfill({contentType:"text/event-stream",
    body:"data: "+JSON.stringify({response:fence+"html\n"+movie+"\n"+fence})+"\n\ndata: [DONE]\n\n"}));
  const shell = page.waitForResponse(r=>new URL(r.url()).pathname === "/api/artifact-preview");
  await page.locator("#input").fill("制作一个动画"); await page.locator("#input").press("Enter");
  const policy = (await shell).headers()["content-security-policy"];
  for (const rule of ["sandbox allow-scripts","connect-src 'none'","frame-src 'none'","form-action 'none'","base-uri 'none'","frame-ancestors 'self'"]) assert(policy.includes(rule));
  const panel = page.locator("#canvas-panel"), outer = panel.locator("iframe");
  const inner = outer.contentFrame().locator("iframe"), wheel = inner.contentFrame().locator("use");
  await wheel.waitFor({state:"attached"});
  assert.equal(await outer.getAttribute("sandbox"),"allow-scripts"); assert.equal(await inner.getAttribute("sandbox"),"allow-scripts");
  assert.equal(await wheel.evaluate(el=>el.ownerDocument.defaultView.origin),"null");
  assert.equal(await wheel.getAttribute("href"),"#wheel");
  const motion = () => wheel.evaluate(el=>new Promise(resolve=>{const x=el.getAttribute("x");requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(x!==el.getAttribute("x"))));}));
  assert(await motion());
  await panel.getByRole("button",{name:"源码",exact:true}).click();
  assert.equal(await panel.locator("pre code").textContent(),movie+"\n"); assert.equal(await outer.count(),0);
  await panel.getByRole("button",{name:"预览",exact:true}).click(); await wheel.waitFor({state:"attached"});
  const restarted = page.waitForResponse(r=>new URL(r.url()).pathname === "/api/artifact-preview");
  await panel.getByRole("button",{name:"重播"}).click(); await restarted; assert(await motion());
  await panel.getByRole("button",{name:"放大画布"}).click();
  assert.equal(Math.round((await panel.boundingBox()).width),page.viewportSize().width);
  await page.keyboard.press("Escape"); assert.equal(await panel.getByRole("button",{name:"放大画布"}).getAttribute("aria-pressed"),"false");
  await page.keyboard.press("Escape"); assert(await panel.isHidden());
});

test("research launches from the add menu, saves the source trail and offers all report formats on reload",async()=>{
  await visit(page);await login(page);
  const parent="https://publisher.example.org/overview",child="https://publisher.example.org/primary";
  const sources=[{url:parent,title:"概览",read:true},{url:child,title:"原始记录",via:parent,read:true}];
  let payload;
  const answer="# 研究报告\n\n## 发现\n\n见[原始记录]("+child+")。";
  await page.route("**/api/chat",route=>{
    payload=route.request().postDataJSON();
    const activity={plan:["检索","阅读原文"],searches:1,pages:2,count:2,sources};
    const events=[{activity:{...activity,stage:"research-search",detail:"公共资料"}},{activity:{...activity,stage:"research-read",detail:"publisher.example.org"}},{activity:{...activity,stage:"research-synthesis"}},{response:answer,sources}];
    return route.fulfill({contentType:"text/event-stream",body:events.map(e=>"data: "+JSON.stringify(e)+"\n\n").join("")+"data: [DONE]\n\n"});
  });
  await page.locator("#upload").click();await page.locator("#research-shortcut").click();
  assert.equal(await page.locator("#research-mode").inputValue(),"deep");assert(await page.locator("#web-search").innerText().then(t=>t.includes("深度研究")));
  const saved=page.waitForResponse(r=>r.request().method()==="PUT" && r.url().includes("/api/history/") && !r.request().postDataJSON().messages.at(-1).error);
  await page.locator("#input").fill("研究一个问题");await page.locator("#input").press("Enter");
  assert.equal((await saved).status(),200);assert.equal(payload.research,true);assert.equal(payload.format,"md");
  await visit(page);await page.locator(".history-row>button").first().click();
  const progress=page.locator(".research-progress");await progress.locator("summary").click();assert.match(await progress.innerText(),/1 次检索 · 2 页已读/);
  await page.locator(".sources summary").click();assert.equal(await page.locator(".source-parent").getAttribute("href"),parent);
  const card=page.locator(".artifact-card");assert.deepEqual(await card.locator("select option").evaluateAll(xs=>xs.map(x=>x.value)),["","docx","pdf","pptx","xlsx"]);
  const file=page.waitForEvent("download");await card.getByRole("button",{name:"下载",exact:true}).click();
  assert.equal(await readFile(await (await file).path(),"utf8"),answer);
  await card.getByRole("button",{name:"预览",exact:true}).click();assert(await page.locator(".preview-document").isVisible());
});

test("public summaries update separately, terminal SSE releases a still-open socket and plain answers stay inline",async()=>{
  await visit(page); await login(page);
  await page.evaluate(()=>{
    const original=window.fetch;
    window.fetch=(path,init)=>{
      if (path!=="/api/chat") return original(path,init);
      return Promise.resolve(new Response(new ReadableStream({start(c){
        window.sendFixture = data=>c.enqueue(new TextEncoder().encode("data: "+(typeof data==="string"?data:JSON.stringify(data))+"\n\n"));
      },cancel(){window.fixtureClosed=true;}}),{headers:{"content-type":"text/event-stream"}}));
    };
  });
  await page.locator("#input").fill("普通问题"); await page.locator("#input").press("Enter");
  await page.waitForFunction(()=>window.sendFixture);
  await page.evaluate(()=>window.sendFixture({activity:{stage:"thinking"}}));
  await page.getByText("模型正在思考…",{exact:false}).waitFor();
  await page.evaluate(()=>window.sendFixture({summary:"正在比较两个方案。"}));
  const details=page.locator(".thinking-summary"); await details.locator("summary").click(); assert(await details.locator("p").isVisible());
  const saved=page.waitForResponse(r=>r.request().method()==="PUT" && new URL(r.url()).pathname.startsWith("/api/history/"));
  await page.evaluate(()=>{window.sendFixture({response:"正文。"});window.sendFixture("[DONE]");});
  assert.equal((await saved).status(),200); assert(await page.evaluate(()=>window.fixtureClosed));
  assert(await details.locator("p").isVisible()); assert.equal(await page.getByRole("button",{name:"在画布中查看"}).count(),0);
  assert(await page.locator("#canvas-panel").isHidden());
  await visit(page); await page.locator(".history-row > button").first().click();
  await details.locator("summary").click(); assert.equal(await details.locator("p").textContent(),"正在比较两个方案。");
});
