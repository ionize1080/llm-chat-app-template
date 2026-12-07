import { before, after, beforeEach, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { pbkdf2Sync, randomUUID, generateKeyPairSync, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import {unstable_readConfig} from "wrangler";
import { EMAIL } from "../src/account-models.mjs";
import { harnessProof } from "../src/research-harness.mjs";
import { MODELS, retiredModels } from "../src/shared.mjs";

// Exercise the same workerd/D1 emulator that this project's pinned Wrangler uses.
const { Miniflare, convertV4MiniflareOptions } = createRequire(import.meta.resolve("wrangler"))("miniflare");
const root = fileURLToPath(new URL("../", import.meta.url));
const password = randomUUID(), salt = "local-ephemeral-salt";
const [base, vision, qwen, paid] = MODELS;
let runtime, db, browser, origin, page;
const contexts = [], errors = [];
const statusKeys=generateKeyPairSync("ed25519");
async function harness(action,data={}){
  const time=String(Date.now()),nonce=randomUUID(),path="/api/internal/research/"+action;
  const signature=sign(null,Buffer.from(harnessProof(time,nonce,path,data)),statusKeys.privateKey).toString("base64");
  const result=await fetch(origin+path,{method:"POST",headers:{"content-type":"application/json","x-research-time":time,"x-research-nonce":nonce,"x-research-signature":signature},body:JSON.stringify(data)});
  assert.equal(result.status,200);return result.json();
}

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
  const config=unstable_readConfig({config:fileURLToPath(new URL("../wrangler.jsonc",import.meta.url))});
  const bundle = await build({absWorkingDir:root, entryPoints:["test/research-runtime.mjs"],external:["cloudflare:workers","node:*"],bundle:true,keepNames:true,format:"esm",write:false});
  runtime = new Miniflare(convertV4MiniflareOptions({
    host:"127.0.0.1", port:0, modules:true, script:bundle.outputFiles[0].text, cf:{country:"SG"},
    compatibilityDate:config.compatibility_date, compatibilityFlags:config.compatibility_flags,
    assets:{directory:fileURLToPath(new URL("../public/",import.meta.url)),binding:"ASSETS",run_worker_first:["/api/*"],routerConfig:{has_user_worker:true}},
    workflows:{RESEARCH:{name:"veaix-test-research",className:"DeepResearchWorkflow"}},
    bindings:{RESEARCH_STATUS_PUBLIC_KEY:statusKeys.publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("base64"),AUTH_SALT:salt,AUTH_HASH:pbkdf2Sync(password,salt,100000,32,"sha256").toString("hex"),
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
  for (const name of ["research_harness","research_preferences","recent_models","conversations","sessions","byok_keys","model_connections"])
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
  await capture(mobile,"model-mobile");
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
  if(process.env.VEAIX_UI_SCREENSHOTS)await tab.screenshot({path:process.env.VEAIX_UI_SCREENSHOTS+"/"+name+".png",animations:"disabled",
    mask:[tab.locator('input[type="password"]:not(:placeholder-shown),#user-email:not(:empty)')],maskColor:"#D6CCC3"});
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

test("starting a conversation or visiting history preserves an unsent draft on cancel", async () => {
  await historyEntry("保留的对话", base.id, "chat", 1);
  await visit(page); await login(page);
  const input = page.locator("#input");
  const confirm = page.locator("#confirm-dialog");
  await capture(page,"home-signed-in");
  await input.fill("未发送的文字");
  await page.locator("#file").setInputFiles({name:"草稿.txt",mimeType:"text/plain",buffer:Buffer.from("附件")});
  await page.locator("#attachments .attachment").waitFor();
  await capture(page,"attachment-draft");
  for (const navigate of [
    () => page.locator("#new-chat").click(),
    () => input.press("Control+k"),
    () => page.locator("[data-mode=image]").click(),
    () => page.getByRole("button", {name:"保留的对话",exact:true}).click(),
  ]) {
    await navigate();
    await confirm.getByRole("button", {name:"取消"}).click();
    assert.equal(await input.inputValue(), "未发送的文字");
    assert.match(await page.locator("#attachments").innerText(), /草稿.txt/);
    assert.equal(await page.locator("#workspace-label").innerText(), "自由对话");
  }
  await input.fill("");
  await input.press("Control+k");
  await confirm.getByRole("button", {name:"放弃草稿"}).click();
  await page.locator("#attachments .attachment").waitFor({state:"detached"});
  assert.equal(await page.locator("#attachments .attachment").count(), 0);
  await input.press("Control+k");
  assert(!await confirm.isVisible());
});

test("mobile navigation contains focus and returns it to its opener", async () => {
  await page.setViewportSize({width:390,height:844});
  await visit(page);
  const menu = page.locator("#menu");
  const focused = () => page.evaluate(() => document.activeElement.id);
  await menu.click();
  assert.equal(await focused(), "sidebar-close");
  await capture(page,"mobile-navigation");
  assert(await page.locator("main").evaluate(el => el.inert));
  await page.keyboard.press("Tab");
  assert.equal(await focused(), "new-chat");
  await page.locator("#account").focus();
  await page.keyboard.press("Tab");
  assert(await page.locator("#sidebar .brand").evaluate(el => el === document.activeElement));
  await page.keyboard.press("Shift+Tab");
  assert.equal(await focused(), "account");
  await page.keyboard.press("Escape");
  assert.equal(await focused(), "menu");
  await menu.click();
  await page.locator("#account").click();
  await page.locator("#account-dialog .dialog-close").click();
  assert.equal(await focused(), "menu");
  assert.equal(await menu.getAttribute("aria-expanded"), "false");
  await page.locator("#input").fill("手机草稿");
  await menu.click();
  await page.locator("#new-chat").click();
  await page.locator("#confirm-dialog[open]").waitFor();
  await capture(page,"mobile-confirm-draft");
  await page.keyboard.press("Escape");
  await page.locator("#confirm-dialog").waitFor({state:"hidden"});
  assert.equal(await menu.getAttribute("aria-expanded"), "true");
  assert.equal(await focused(), "new-chat");
  await page.keyboard.press("Escape");
  assert.equal(await focused(), "menu");
});

test("model search field stays in place when filters empty the list", async () => {
  await page.emulateMedia({reducedMotion:"reduce"});
  await visit(page);
  for (const [width,height] of [[1440,900],[390,844],[844,390]]) {
    await page.setViewportSize({width,height});
    await page.locator("#model-trigger").click();
    const field = page.locator("#model-search");
    await field.fill("");
    const before = await field.boundingBox();
    await field.fill("no-such-qa-model");
    await page.locator(".model-empty").waitFor();
    await capture(page,"model-no-results-"+width);
    const after = await field.boundingBox();
    assert(Math.abs(before.y - after.y) < 1);
    const footer = await page.locator(".picker-footer").boundingBox();
    assert(footer.y + footer.height <= height);
    await page.keyboard.press("Escape");
  }
});

test("saved HTML resumes from its CSS boundary after an old empty follow-up and downloads on mobile",async()=>{
  const id=randomUUID(), title="月相展签", prefix="为你制作的展签。\n~~~html\n<!doctype html><html><title>月相展签</title><style>.phase{border-radi";
  const rest="us:1rem}</style><body><h1>月相展签</h1><p>月相随日月相对位置改变。</p></body></html>\n~~~";
  const record={title,mode:"chat",model:base.id,messages:[
    {role:"user",content:"制作月相 HTML"},{role:"assistant",content:prefix,error:"连接提前结束",format:"html"},
    {role:"user",content:"继续"},{role:"assistant",content:"",error:"模型没有返回有效内容"}
  ]};
  await db.prepare("INSERT INTO conversations VALUES(?,?,?,?)").bind(id,title,JSON.stringify(record),123).run();
  await page.setViewportSize({width:320,height:667});
  await visit(page);await login(page);await visit(page,"/?chat="+id);
  const resume=page.locator(".message.assistant").first().getByRole("button",{name:"继续生成",exact:true});
  await resume.waitFor();await capture(page,"mobile-interrupted");
  const requests=[];
  await page.route("**/api/chat",route=>{
    requests.push(route.request().postDataJSON());
    return route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({response:rest})+"\n\ndata: [DONE]\n\n"});
  });
  const saved=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/history/"+id && r.request().method()==="PUT");
  await page.locator("#input").fill("继续");await page.locator("#input").press("Enter");await saved;
  assert.equal(requests.length,1);assert.equal(requests[0].continuation,true);assert.equal(requests[0].format,"html");
  assert.deepEqual(requests[0].messages.map(m=>m.content),[record.messages[0].content,prefix,"继续"]);
  const history=await browserApi(page,"/api/history/"+id);
  assert.equal(history.messages.length,4);assert.equal(history.messages.at(-1).content,prefix+rest);assert(!history.messages.at(-1).error);
  await visit(page,"/?chat="+id);
  const card=page.locator(".message.assistant").last().locator(".artifact-card");
  const preview=card.getByRole("button",{name:"预览",exact:true});await preview.waitFor();
  const layout=await card.evaluate(el=>{
    const title=el.querySelector("strong").getBoundingClientRect(),button=el.querySelector("button").getBoundingClientRect();
    return {titleBottom:title.bottom,buttonTop:button.top,leftOffset:button.x-title.x};
  });
  assert(layout.buttonTop>=layout.titleBottom,JSON.stringify(layout));assert(Math.abs(layout.leftOffset)<=1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
  const download=page.waitForEvent("download");await card.getByRole("button",{name:"下载",exact:true}).click();
  const file=await download;assert.match(await readFile(await file.path(),"utf8"),/border-radius:1rem/);
  await capture(page,"mobile-recovered");
  await preview.click();
  assert(await page.locator("#canvas-panel").evaluate(p=>p.getAttribute("aria-modal")==="true" && p.contains(document.activeElement)));
  assert(await page.locator("main").evaluate(m=>m.inert));
  await page.keyboard.press("Escape");
  assert(await preview.evaluate(b=>document.activeElement===b));
});
test("HTML preview and source remain usable from the first CSS lines through a disconnect and completion",async()=>{
  await visit(page);await login(page);
  await page.evaluate(()=>{
    const fetchSite=window.fetch;
    window.fetch=(path,opts)=>path!=="/api/chat"?fetchSite(path,opts):Promise.resolve(new Response(new ReadableStream({
      start(c){window.pushHtml=event=>c.enqueue(new TextEncoder().encode("data: "+(typeof event==="string"?event:JSON.stringify(event))+"\n\n"));}
    }),{headers:{"content-type":"text/event-stream"}}));
  });
  const chunk=part=>page.evaluate(value=>window.pushHtml({response:value}),part);
  await page.locator("#input").fill("用 HTML 制作一页潮汐观测笔记");await page.locator("#input").press("Enter");
  await page.waitForFunction(()=>window.pushHtml);
  await chunk("~~~html\n<!doctype html><html><head><title>潮汐观测</title><style>\n");
  const open=page.getByRole("button",{name:"预览草稿",exact:true}), panel=page.locator("#canvas-panel");
  const spot=await open.boundingBox();assert(spot);
  await page.mouse.move(spot.x+spot.width/2,spot.y+spot.height/2);await page.mouse.down();
  const initial=await open.elementHandle();await chunk("body{color:navy}\n");
  await page.waitForFunction(()=>document.querySelector(".message.assistant").renderedContent.includes("color:navy"));
  assert(await initial.evaluate(el=>el.isConnected));await page.mouse.up();
  const draft=panel.frameLocator("iframe[data-draft=true]");
  await draft.getByText(/正文出现后会自动预览/).waitFor();
  const policy=(await page.request.get(origin+"/api/artifact-preview?draft")).headers()["content-security-policy"];
  assert.match(policy,/script-src 'nonce-/);assert.match(policy,/connect-src 'none'/);
  await panel.getByRole("button",{name:"源码",exact:true}).click();
  const code=panel.locator("pre code"), lines=Array.from({length:90},(_,i)=>".row"+i+" { margin: 0 }").join("\n");
  await chunk(lines+"\n");await page.waitForFunction(()=>document.querySelector(".artifact-source")?.textContent.includes(".row89"));
  const scroller=panel.locator(".artifact-view");
  assert(await scroller.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<3));
  await scroller.evaluate(el=>el.scrollTop=0);const textNode=await code.evaluateHandle(el=>el.firstChild);
  await chunk(".last-line { padding: 2px }\n");await page.waitForFunction(()=>document.querySelector(".artifact-source").textContent.includes(".last-line"));
  assert(await textNode.evaluate(t=>t.isConnected));assert.equal(await scroller.evaluate(el=>el.scrollTop),0);
  const observe=panel.getByRole("button",{name:"预览",exact:true});await observe.click();
  await chunk("</style></head><body><h1>潮汐观测</h1><p>第一天</p><script>document.body.dataset.interactive='yes'</script>");
  await draft.getByRole("heading",{name:"潮汐观测"}).waitFor();assert.deepEqual(await draft.locator("body").evaluate(b=>[b.dataset.interactive,b.ownerDocument.defaultView.origin]),[undefined,"null"]);
  const frame=await panel.locator("iframe").elementHandle();
  await chunk("<p>第二天</p>");await draft.getByText("第二天").waitFor();assert(await frame.evaluate(f=>f.isConnected));
  const failed=page.waitForResponse(r=>r.request().method()==="PUT" && r.url().includes("/api/history/"));
  await page.evaluate(()=>window.pushHtml({error:"服务商未能完成本次请求，可重试或切换模型。"}));await failed;
  await draft.getByText("第二天").waitFor();assert.match(await panel.locator(".canvas-toolbar small").textContent(),/未完成/);
  await panel.locator(".canvas-close").click();
  await page.getByRole("button",{name:"继续生成",exact:true}).click();await page.waitForFunction(()=>document.querySelector("#send").getAttribute("aria-label")==="停止生成");
  await open.click();await draft.getByText("第二天").waitFor();
  const saved=page.waitForResponse(r=>r.request().method()==="PUT" && r.url().includes("/api/history/"));
  await chunk("</body></html>\n~~~");await page.evaluate(()=>window.pushHtml("[DONE]"));await saved;
  await panel.frameLocator("iframe").frameLocator("iframe").getByRole("heading",{name:"潮汐观测"}).waitFor();
  assert.equal(await panel.frameLocator("iframe").frameLocator("iframe").locator("body").getAttribute("data-interactive"),"yes");
  assert(await panel.locator(".canvas-save").isEnabled());
});
test("automatic recovery checkpoints partial output before a second request and preserves an unrelated input draft",async()=>{
  await visit(page);await login(page);
  const requests=[],prefix="~~~html\n<!doctype html><html><title>鸟类观察</title><body><p>正在迁";
  await page.route("**/api/chat",route=>{
    requests.push(route.request().postDataJSON());
    const text=[prefix,"徙","的鸟群。</p></body></html>\n~~~"][requests.length-1];
    return route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({response:text})+"\n\n"+(requests.length===3?"data: [DONE]\n\n":"")});
  });
  const field=page.locator("#input");await field.fill("制作鸟类观察 HTML");await field.press("Enter");
  const resume=page.getByRole("button",{name:"继续生成",exact:true});await resume.waitFor();
  assert.equal(requests.length,2);assert.equal(requests[1].messages.at(-2).content,prefix);
  await field.fill("留给下一轮的问题");
  await resume.click();await page.locator(".artifact-card").getByRole("button",{name:"下载",exact:true}).waitFor();
  assert.equal(requests[2].messages.at(-2).content,prefix+"徙");assert.equal(await field.inputValue(),"留给下一轮的问题");
  assert.equal(await page.locator(".message.assistant").count(),1);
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
  await capture(page,"gateway-create");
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
  await page.locator("#generation-options").click();assert.equal(await page.locator("#search-engine").inputValue(),"auto");
  await page.locator("#search-engine").selectOption("browser");assert.match(await page.locator("#search-cost").innerText(),/浏览器.*时长/);
  await page.keyboard.press("Escape");
  const blocks=["```python filename=src/main.py","print('你好')","```","","```json filename=config.json",'{ "enabled": true }',"```"].join("\n");
  const sources=[{title:"示例报道",url:"https://example.org/news/1",engine:"browser",publishedDate:"2026-11-20",read:true,currentFinding:true}];
  await page.route("**/api/chat",route=>{
    const payload=route.request().postDataJSON();assert(payload.search && payload.searchProgress);assert.equal(payload.searchEngine,"browser");assert.equal(payload.messages.at(-1).content,"新加坡最近新闻");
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
  assert.equal(await page.locator(".current-evidence a").getAttribute("href"),sources[0].url);
  await page.locator(".sources summary").click();await page.locator(".sources").getByRole("link",{name:/示例报道/}).waitFor();
  assert.match(await page.locator(".sources").innerText(),/发布 2026-11-20.*已读正文.*Bing/);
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
  await capture(page,"html-animation");
  await panel.getByRole("button",{name:"源码",exact:true}).click();
  assert.equal(await panel.locator("pre code").textContent(),movie+"\n"); assert.equal(await outer.count(),0);
  await capture(page,"html-source");
  await panel.getByRole("button",{name:"预览",exact:true}).click(); await wheel.waitFor({state:"attached"});
  const restarted = page.waitForResponse(r=>new URL(r.url()).pathname === "/api/artifact-preview");
  await panel.getByRole("button",{name:"重播"}).click(); await restarted; assert(await motion());
  await panel.getByRole("button",{name:"放大画布"}).click();
  assert.equal(Math.round((await panel.boundingBox()).width),page.viewportSize().width);
  await capture(page,"canvas-expanded");
  await page.keyboard.press("Escape"); assert.equal(await panel.getByRole("button",{name:"放大画布"}).getAttribute("aria-pressed"),"false");
  await page.keyboard.press("Escape"); assert(await panel.isHidden());
});


test("Oracle research survives switching, all tabs closing, pause and resume, and downloads the saved report",async()=>{
  assert.equal((await harness("claim")).work,null);
  await visit(page);await login(page);await account(page);
  const minutes=page.locator("#research-minutes");await page.waitForFunction(()=>!document.querySelector("#research-minutes").disabled);
  assert.equal(await minutes.inputValue(),"60");await minutes.fill("90");
  await capture(page,"settings-runtime");
  await page.locator("#research-settings-save").click();await page.locator("#research-settings-status").getByText("已保存").waitFor();
  await page.locator("#account-dialog .dialog-close").click();
  await page.locator("#upload").click();await page.locator("#research-shortcut").click();
  const submitted=responseFor(page,"/api/research");
  await page.locator("#input").fill("研究一个问题");await page.locator("#input").press("Enter");
  const received=await submitted;assert.equal(received.status(),202,await received.text());
  const task=await received.json(),chat="/?chat="+task.conversationId;
  assert.equal(task.job.researchJob.executor,"oracle-status");assert.equal(task.job.researchJob.minutes,90);
  const first=(await harness("claim")).work;assert((await harness("advance",first)).more);
  const second=(await harness("claim")).work;assert((await harness("advance",second)).more);
  const obsolete=(await harness("claim")).work;
  await page.locator("#new-chat").click();await page.getByRole("button",{name:"研究一个问题",exact:true}).click();
  await page.getByRole("button",{name:"暂停研究"}).click();await page.getByText("研究已暂停",{exact:true}).waitFor();
  await capture(page,"research-paused");
  assert.equal((await harness("advance",obsolete)).accepted,false);
  const context=page.context();await page.close();page=await context.newPage();await visit(page,chat);
  await page.getByRole("button",{name:"继续研究"}).click();await page.getByRole("button",{name:"暂停研究"}).waitFor();
  await page.close();assert.equal(context.pages().length,0);
  for(let i=0;i<15;i++){const w=(await harness("claim")).work;if(!w)break;assert((await harness("advance",w)).accepted);}
  const stored=await db.prepare("SELECT status,step_no FROM research_jobs WHERE id=?").bind(first.id).first();
  assert.equal(stored.status,"completed");assert(stored.step_no>0);
  page=await context.newPage();await visit(page,chat);await page.getByText("报告已完成",{exact:true}).waitFor();
  const fileCard=page.locator(".artifact-card").first();await fileCard.locator(".report-export").waitFor();
  const typeSizes=await fileCard.locator("button,select").evaluateAll(nodes=>nodes.map(x=>[getComputedStyle(x).fontSize,x.getBoundingClientRect().height]));
  assert(typeSizes.every(([size,height])=>size==="13px" && height===36),JSON.stringify(typeSizes));
  const progress=page.locator(".research-progress");await progress.locator("summary").click();assert.match(await progress.innerText(),/1 次检索 · 2 页已读/);
  await capture(page,"research-completed");
  await page.locator(".sources summary").click();assert.equal(await page.locator(".source-parent").getAttribute("href"),"https://publisher.example.org/overview");
  const card=page.locator(".artifact-card");assert.deepEqual(await card.locator("select option").evaluateAll(xs=>xs.map(x=>x.value)),["","docx","pdf","pptx","xlsx"]);
  const file=page.waitForEvent("download");await card.getByRole("button",{name:"下载",exact:true}).click();
  assert.match(await readFile(await (await file).path(),"utf8"),/研究报告[\s\S]*primary/);
  for(const format of ["docx","pptx","pdf","xlsx"]){
    const event=page.waitForEvent("download",{timeout:20000});await card.locator("select").selectOption(format);
    const downloaded=await event,bytes=await readFile(await downloaded.path());
    assert(downloaded.suggestedFilename().endsWith("."+format));assert(bytes.length>500);
    if(format==="pdf")assert.equal(bytes.subarray(0,5).toString(),"%PDF-");
    else assert(bytes.includes(Buffer.from(({docx:"word/document.xml",pptx:"ppt/presentation.xml",xlsx:"xl/workbook.xml"})[format])));
  }
  await card.getByRole("button",{name:"预览",exact:true}).click();assert(await page.locator(".preview-document").isVisible());
  await capture(page,"markdown-report");
});
test("Cloudflare Workflow finishes a job with all browser tabs closed when Oracle is offline",async()=>{
  await visit(page);await login(page);
  await page.locator("#upload").click();await page.locator("#research-shortcut").click();
  const submitted=responseFor(page,"/api/research");await page.locator("#input").fill("云端后台完成验收");await page.locator("#input").press("Enter");
  const received=await submitted;assert.equal(received.status(),202,await received.text());const task=await received.json();
  assert.equal(task.job.researchJob.executor,"cloudflare");const c=page.context();await page.close();
  for(let n=0;n<70;n++){const r=await db.prepare("SELECT status FROM research_jobs WHERE id=?").bind(task.job.researchJobId).first();if(r.status==="completed")break;await new Promise(resolve=>setTimeout(resolve,250));}
  page=await c.newPage();await visit(page,"/?chat="+task.conversationId);
  await page.getByText("报告已完成",{exact:true}).waitFor({timeout:5000});
  assert(await page.getByRole("button",{name:"下载",exact:true}).isVisible());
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
  const details=page.locator(".thinking-summary");
  const stream=details.getByRole("region",{name:"思考摘要全文"});await stream.waitFor();
  assert(await details.getByText("正在比较两个方案。",{exact:true}).first().isVisible());
  assert.equal(await details.locator("summary,button").count(),0);assert.equal(await page.locator(".loading").count(),0);
  const more="\n"+Array.from({length:24},(_,i)=>"公开摘要 "+i).join("\n");
  await page.evaluate(text=>window.sendFixture({summary:text}),more);
  await page.waitForFunction(()=>document.querySelector(".thinking-stream")?.scrollTop>20);
  await stream.evaluate(s=>{s.scrollTop=0;});
  await page.evaluate(()=>window.sendFixture({summary:"\n最后的说明。"}));
  await page.waitForFunction(()=>document.querySelector(".thinking-stream")?.textContent.endsWith("最后的说明。"));
  assert.equal(await stream.evaluate(s=>s.scrollTop),0);
  const saved=page.waitForResponse(r=>r.request().method()==="PUT" && new URL(r.url()).pathname.startsWith("/api/history/"));
  await page.evaluate(()=>{window.sendFixture({response:"正文。"});window.sendFixture("[DONE]");});
  assert.equal((await saved).status(),200); assert(await page.evaluate(()=>window.fixtureClosed));
  assert(await stream.isHidden()); await details.locator("summary").click(); assert(await stream.isVisible());
  assert.equal(await page.getByRole("button",{name:"在画布中查看"}).count(),0);
  assert(await page.locator("#canvas-panel").isHidden());
  await visit(page); await page.locator(".history-row > button").first().click();
  await details.locator("summary").waitFor();assert(await stream.isHidden());
  await details.locator("summary").click();assert.equal(await stream.textContent(),"正在比较两个方案。"+more+"\n最后的说明。");
});

test("inline chart preserves interaction across stream chunks, expands, replays and downloads an offline copy",async()=>{
  await visit(page);await login(page);
  await page.evaluate(()=>{const originFetch=window.fetch;window.fetch=(p,opts)=>p!=="/api/chat"?originFetch(p,opts):Promise.resolve(new Response(new ReadableStream({start(c){window.chunk=o=>c.enqueue(new TextEncoder().encode("data: "+(typeof o==="string"?o:JSON.stringify(o))+"\n\n"));}}),{headers:{"content-type":"text/event-stream"}}));});
  const json={type:"line",title:"四日趋势",unit:"次",labels:["一","二","三","四"],series:[{name:"甲",values:[-2,0,null,3]},{name:"乙",values:[1,2,3,4]}]};
  const fence="~~~";await page.locator("#input").fill("解释例子并画出趋势图");await page.locator("#input").press("Enter");await page.waitForFunction(()=>window.chunk);
  await page.evaluate(str=>window.chunk({response:str}),"文字在图前。\n\n"+fence+"veaix-chart\n"+JSON.stringify(json)+"\n");
  await page.getByText("正在生成图形…").waitFor();assert.equal(await page.locator(".inline-frame").count(),0);
  await page.evaluate(s=>window.chunk({response:s}),fence+"\n\n");
  const fig=page.locator("figure.inline-visual"),chart=fig.frameLocator("iframe").frameLocator("iframe");
  await page.waitForFunction(()=>parseInt(document.querySelector("iframe.inline-frame")?.style.height)>150);
  await chart.getByRole("button",{name:"甲"}).click();await chart.locator("#plot").focus();await page.keyboard.press("End");
  assert.match((await chart.locator("#value").innerText()).replace(/\s+/g," "),/四.*乙 4/);
  const disclosure=chart.getByText("查看数据",{exact:true});
  assert.equal(await disclosure.evaluate(n=>getComputedStyle(n).listStyleType),"none");
  await disclosure.focus();await page.keyboard.press("Enter");assert(await chart.locator("table").isVisible());
  await capture(page,"interactive-chart-table");
  await page.keyboard.press("Enter");assert(!await chart.locator("table").isVisible());
  await page.evaluate(()=>window.chunk({response:"数据之后的说明。"}));await page.getByText("数据之后的说明。").waitFor();
  assert.equal(await chart.getByRole("button",{name:"甲"}).getAttribute("aria-pressed"),"false");
  const saved=page.waitForResponse(r=>r.request().method()==="PUT" && r.url().includes("/api/history/"));
  await page.evaluate(()=>window.chunk("[DONE]"));await saved;
  assert.equal(await chart.getByRole("button",{name:"甲"}).getAttribute("aria-pressed"),"false");assert(await page.locator("#canvas-panel").isHidden());
  await fig.getByRole("button",{name:"放大查看图形"}).click();await page.locator("#canvas-panel").frameLocator("iframe").frameLocator("iframe").getByRole("heading",{name:"四日趋势"}).waitFor();
  await page.locator(".canvas-close").click();await fig.getByRole("button",{name:"重播图形"}).click();
  await chart.getByRole("button",{name:"甲"}).waitFor();assert.equal(await chart.getByRole("button",{name:"甲"}).getAttribute("aria-pressed"),"true");
  const downloaded=page.waitForEvent("download");await fig.getByRole("button",{name:"下载图形"}).click();const file=await downloaded;
  assert.match(file.suggestedFilename(),/\.html$/);assert.match(await readFile(await file.path(),"utf8"),/四日趋势/);
});
test("a saved diagram keeps its legend in view, aligns the number row and shows the zero in its stated colour",async()=>{
  const id=randomUUID(),scene={title:"零点示意",viewBox:[0,0,320,130],elements:[
    {type:"label",text:"图上圆点标出选中的整数，随后用这些数观察数轴上的分布与间距。",x:8,y:15,anchor:"start"},
    ...[40,90].map(cx=>({type:"circle",cx,cy:65,r:9.5,fill:"gold",stroke:"gold"})),
    ...[40,65,90].map((x,i)=>({type:"label",x,y:69,text:String(i+2)})),
    {type:"circle",cx:150,cy:65,r:3.2,fill:"red"}]};
  const record={title:"图示核查",mode:"chat",model:base.id,messages:[{role:"user",content:"解释这张图"},{role:"assistant",content:"~~~veaix-diagram\n"+JSON.stringify(scene)+"\n~~~"}]};
  await db.prepare("INSERT INTO conversations VALUES(?,?,?,?)").bind(id,record.title,JSON.stringify(record),Date.now()).run();
  await visit(page);await login(page);await page.locator(".history-row > button").first().click();
  for(const width of [1280,320]){
    await page.setViewportSize({width,height:800});
    await page.waitForFunction(()=>{
      const svg=document.querySelector(".diagram-drawing"),labels=svg?.querySelectorAll(".diagram-label");
      if(!labels?.length)return false;
      const b=svg.getBoundingClientRect(),r=labels[0].getBoundingClientRect();
      const centers=[...labels].slice(1).map(el=>el.getBoundingClientRect().y);
      return r.left>=b.left-1 && r.right<=b.right+1 && Math.max(...centers)-Math.min(...centers)<1;
    });
    const dot=page.locator(".diagram-drawing circle").last();
    assert.equal(await dot.getAttribute("fill-opacity"),"1");assert.equal(await dot.getAttribute("stroke"),"var(--diagram-red)");
  }
});

test("inline diagrams typeset labels, retain a scrubbed parameter during streaming and restore from history",async()=>{
  await visit(page); await login(page); await page.emulateMedia({reducedMotion:"reduce"});
  await page.evaluate(()=>{
    const upstream=window.fetch;
    window.fetch=(path,init)=>path!=="/api/chat" ? upstream(path,init) : Promise.resolve(new Response(new ReadableStream({
      start(controller){window.diagramChunk=value=>controller.enqueue(new TextEncoder().encode("data: "+(typeof value==="string"?value:JSON.stringify(value))+"\n\n"));}
    }),{headers:{"content-type":"text/event-stream"}}));
  });
  const staticScene={viewBox:[0,0,250,100],title:"负反馈",elements:[
    {type:"label",x:45,y:50,text:"温度"},{type:"line",x1:75,y1:50,x2:175,y2:50,arrow:"end",stroke:"accent"},
    {type:"label",x:210,y:50,text:"传感器"}]};
  const scene={viewBox:[0,0,290,155],title:"球体的水平截面",parameter:{label:"z/R",min:0,max:1,value:0.5},elements:[
    {type:"ellipse",cx:130,cy:"115-80*t",rx:"80*sqrt(1-t^2)",ry:"16*sqrt(1-t^2)",stroke:"accent"},
    {type:"label",x:220,y:70,tex:"A/(\\pi R^2)=",value:"1-t^2"}],caption:"截面比例为 $1-(z/R)^2$。"};
  await page.locator("#input").fill("请用静态和动态图分别说明"); await page.locator("#input").press("Enter");
  await page.waitForFunction(()=>window.diagramChunk);
  const fence=data=>"~~~veaix-diagram\n"+JSON.stringify(data)+"\n";
  const open=fence(scene),cut=open.indexOf(',{"type":"label"');
  await page.evaluate(text=>window.diagramChunk({response:text}),"先看反馈。\n\n"+fence(staticScene)+"~~~\n\n再看截面。\n\n"+open.slice(0,cut+1));
  const figures=page.locator(".inline-diagram"),moving=figures.nth(1);
  await figures.first().locator("[marker-end]").waitFor({state:"attached"});await moving.locator("ellipse").waitFor();
  assert.equal(await moving.getAttribute("aria-busy"),"true");assert.equal(await moving.getByRole("slider").count(),0);
  assert.equal(await figures.first().locator("button,iframe,input").count(),0);
  await page.evaluate(text=>window.diagramChunk({response:text}),open.slice(cut+1)+"~~~\n\n");
  const slider=moving.getByRole("slider"),ellipse=moving.locator("ellipse");
  await moving.locator("foreignObject .katex").waitFor(); await slider.focus(); await slider.press("End");
  assert.equal(await ellipse.getAttribute("rx"),"0");
  assert.equal(await moving.locator(".diagram-label-value").textContent(),"0.00");assert(await moving.locator("figcaption .katex").isVisible());
  await slider.evaluate(el=>{window.scrubbedSlider=el;});
  const saved=page.waitForResponse(r=>r.request().method()==="PUT" && r.url().includes("/api/history/"));
  await page.evaluate(()=>{window.diagramChunk({response:"两者均可在正文阅读。"});window.diagramChunk("[DONE]");});
  await saved;
  assert(await slider.evaluate(el=>el===window.scrubbedSlider && el.value==="1000"));
  await moving.getByRole("button",{name:"播放演示"}).click();
  await page.waitForFunction(()=>Number(document.querySelector(".inline-diagram input").value)>1 && Number(document.querySelector(".inline-diagram input").value)<1000);
  await moving.getByRole("button",{name:"暂停演示"}).click();
  await page.setViewportSize({width:320,height:740}); await page.locator("#theme").click();
  const positions=()=>moving.evaluate(f=>[...f.querySelectorAll("button,input,output"),f.nextElementSibling].map(el=>{
    const {x,y,width,height}=el.getBoundingClientRect();return [x,y,width,height];
  }));
  await slider.focus();await slider.press("Home");const stationary=await positions();
  for(const key of ["ArrowRight","End","Home"]) {await slider.press(key);assert.deepEqual(await positions(),stationary);}
  assert(await moving.evaluate(f=>getComputedStyle(f).backgroundColor==="rgba(0, 0, 0, 0)" && getComputedStyle(f).borderWidth==="0px" && f.getBoundingClientRect().right<=320));
  const historyURL=page.url(); await visit(page,new URL(historyURL).search);
  await slider.waitFor(); assert.equal(await slider.inputValue(),"500"); assert.equal(await figures.count(),2);
  assert.equal(await page.locator(".artifact-card,.inline-frame,.code-frame").count(),0);
});

test("an unfenced native figure stays between its explanation and conclusion on send and reload",async()=>{
  await visit(page); await login(page);
  const before="取同一截面高度。", after="两边面积相等。";
  const response = before+'\n\n{"construction":"cavalieri"}\n\n'+after;
  let calls = 0;
  await page.route("**/api/chat",route=>{
    calls++;
    return route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({response})+"\n\ndata: [DONE]\n\n"});
  });
  const saved=page.waitForResponse(r=>r.request().method()==="PUT" && r.url().includes("/api/history/"));
  await page.locator("#input").fill("用一幅可拖动的动态图说明等高截面"); await page.locator("#input").press("Enter");
  await saved;
  const figure=page.locator(".inline-diagram");
  const placement=async()=>{
    await figure.getByRole("slider").waitFor();
    assert.equal(await figure.count(),1);
    assert.deepEqual(await figure.evaluate(f=>[f.previousElementSibling.textContent,f.nextElementSibling.textContent]),[before,after]);
    assert.doesNotMatch(await page.locator(".assistant .body").innerText(),/construction/);
  };
  await placement(); assert.equal(calls,1);
  await visit(page,new URL(page.url()).search); await placement();
  await page.locator("#new-chat").click();
  assert.equal(await page.locator("#history [aria-current=true]").count(),0);
});

test("a requested diagram missing from the model response is supplied before saving the same answer",async()=>{
  await visit(page); await login(page);
  const data={title:"水平投影",viewBox:[0,0,200,100],parameter:{min:0,max:1,label:"t"},elements:[
    {type:"point",x:"20+160*t",y:50},{type:"label",x:"20+160*t",y:32,tex:"P"}]};
  const requests=[];
  await page.route("**/api/chat",route=>{
    const body=route.request().postDataJSON();requests.push(body);
    const text=requests.length===1 ? "投影沿直线移动。" : "~~~veaix-diagram\n"+JSON.stringify(data)+"\n~~~";
    return route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({response:text})+"\n\ndata: [DONE]\n\n"});
  });
  const saved=page.waitForResponse(r=>r.request().method()==="PUT" && r.url().includes("/api/history/"));
  await page.locator("#input").fill("请画一幅动态图说明水平投影"); await page.locator("#input").press("Enter");
  const record=await browserApi(page,new URL((await saved).url()).pathname);
  assert.match(record.messages.at(-1).content,/投影沿直线移动。[\s\S]*~~~veaix-diagram/);
  assert.equal(record.messages.length,2); assert.equal(requests.length,2); assert.equal(requests[1].model,requests[0].model);
  assert.equal(requests[1].search,false); await page.locator(".inline-diagram").getByRole("slider").waitFor();
});

test("3D annular sections have a transparent hole that grows with the parameter and rotates with the camera",async()=>{
  await visit(page); await login(page);
  const scene={viewBox:[0,0,230,180],camera:{yaw:0,pitch:0,scale:45,origin:[115,90]},parameter:{label:"z/R",min:0,max:1,value:0.25},
    elements:[{type:"disk3d",at:[0,0,0],r:1,inner:"t",plane:"xy",fill:"blue",fillOpacity:1}]};
  await page.route("**/api/chat",r=>r.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({response:"~~~veaix-diagram\n"+JSON.stringify(scene)+"\n~~~"})+"\n\ndata: [DONE]\n\n"}));
  await page.locator("#input").fill("画一个动态圆环"); await page.locator("#input").press("Enter");
  const svg=page.locator(".diagram-rotatable"),ring=svg.locator('path[fill-rule="evenodd"]'),slider=page.locator(".inline-diagram input");
  await ring.waitFor();
  const contains=point=>ring.evaluate((path,x)=>path.isPointInFill(new DOMPoint(x,0)),point);
  assert(!(await contains(0)));assert(await contains(0.7));
  await slider.focus();await slider.press("End");assert(!(await contains(0.7)));
  await slider.press("Home");assert(await contains(0));
  const before=await ring.getAttribute("transform");await svg.focus();await svg.press("ArrowRight");
  assert.notEqual(await ring.getAttribute("transform"),before);
});

test("Word preview uses the exported .docx pages with a live link and scales on a narrow canvas",async()=>{
  await visit(page);await login(page);
  const content="# 中文报告\n\n## 第一页\n\n| 产品 | 价格 |\n| --- | ---: |\n| 样本 | 42 |\n\n<!-- pagebreak -->\n\n## 第二页\n\n1. 阅读[公开文档](https://example.org/docs)。";
  await page.route("**/api/chat",r=>r.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({response:"~~~veaix-docx\n"+content+"\n~~~"})+"\n\ndata: [DONE]\n\n"}));
  await page.locator("#input").fill("生成这个 Word 文档");await page.locator("#input").press("Enter");
  const view=page.locator("#canvas-panel .office-view"),sheets=view.locator("section.veaix-word");await sheets.first().waitFor({timeout:15000});
  await capture(page,"word-document");
  assert.equal(await sheets.count(),2);assert.match(await sheets.first().innerText(),/价格/);await view.getByRole("button",{name:"下一页"}).click();
  assert.equal(await sheets.nth(1).getByRole("link").getAttribute("href"),"https://example.org/docs");
  for(const width of [1280,740,390]){await page.setViewportSize({width,height:790});await page.waitForFunction(()=>{const a=document.querySelector(".word-stage"),p=[...document.querySelectorAll("section.veaix-word")].find(x=>x.offsetWidth);return a&&p&&p.getBoundingClientRect().width<=a.clientWidth+2;});}
});

test("continuous Word text reflows across A4 pages and the last paragraph is reachable",async()=>{
  await visit(page);await login(page);
  const content=["# 长报告连续分页验收",...Array.from({length:48},(_,i)=>(i%8===0?"## 第 "+(1+i/8)+" 节\n\n":"")+"第 "+(i+1)+" 条。"+"本段说明后台续写顺序、来源记录和核对方法。实际分页应保留连续文字并避免截断。".repeat(3))].join("\n\n");
  await page.route("**/api/chat",r=>r.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({response:"~~~veaix-docx\n"+content+"\n~~~"})+"\n\ndata: [DONE]\n\n"}));
  await page.locator("#input").fill("生成长 Word 报告");await page.locator("#input").press("Enter");
  const view=page.locator("#canvas-panel .office-view"),frame=view.locator(".word-columns");
  await frame.waitFor({timeout:15000});const label=view.locator(".office-pages span");
  const pages=Number((await label.innerText()).split("/")[1]);assert(pages>=4);
  const end=frame.locator("p").last();assert.match(await end.textContent(),/第 48 条/);
  for(let i=1;i<pages;i++)await view.getByRole("button",{name:"下一页"}).click();
  assert(await end.evaluate(e=>{const range=document.createRange();range.selectNodeContents(e);const clip=e.closest(".word-columns").getBoundingClientRect(),last=[...range.getClientRects()].at(-1);return last.left>=clip.left-1 && last.right<=clip.right+1 && last.bottom<=clip.bottom+1;}));
});
test("interrupted research exposes completed files while the open draft stays resumable",async()=>{
  await visit(page);await login(page);
  const chat=randomUUID(),job=randomUUID(),answer="~~~veaix-md\n# 完整附件\n\n正文。\n~~~\n\n~~~veaix-docx\n# 尚在撰写";
  await page.route("**/api/history/"+chat,r=>r.fulfill({json:{id:chat,title:"文件恢复",revision:1,model:base.id,mode:"chat",messages:[{role:"user",content:"制作两个文件"},{role:"assistant",model:base.id,format:"md",content:answer,error:"服务商已中断。",research:true,researchJobId:job,researchJob:{status:"interrupted",minutes:60,executor:"oracle-status",spent:12000,updated:1}}]}}));
  await visit(page,"/?chat="+chat);const files=page.locator(".artifact-card");await files.nth(1).waitFor();
  assert(await files.first().getByRole("button",{name:"下载",exact:true}).isVisible());
  assert.equal(await files.nth(1).getByRole("button",{name:"下载",exact:true}).count(),0);
  assert(await page.getByRole("button",{name:"继续研究"}).isVisible());
});

test("each PDF page exposes its own citation target and selectable Chinese text",async()=>{
  await visit(page);await login(page);
  const source="# 来源报告\n\n第一页参考[第一份文档](https://example.org/first)。\n\n<!-- pagebreak -->\n\n## 第二页\n\n复核[第二份文档](https://example.org/second)。";
  await page.route("**/api/chat",r=>r.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({response:"~~~veaix-pdf\n"+source+"\n~~~"})+"\n\ndata: [DONE]\n\n"}));
  await page.locator("#input").fill("生成 PDF 报告");await page.locator("#input").press("Enter");
  const view=page.locator("#canvas-panel .office-view"),first=view.locator('.pdf-link[href="https://example.org/first"]');
  await first.waitFor({timeout:20000});assert.equal(await first.getAttribute("rel"),"noopener noreferrer");
  assert(await first.evaluate(a=>{const box=a.getBoundingClientRect();return box.width>3 && box.height>2 && document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)===a;}));
  await view.getByRole("button",{name:"下一页"}).click();await view.locator('.pdf-link[href="https://example.org/second"]').waitFor();
  assert.equal(await first.count(),0);await view.locator(".pdf-text summary").click();
  await view.locator(".pdf-text p").filter({hasText:"第二份文档"}).waitFor();
  await capture(page,"pdf-text-links");
});

async function finishSlideFixture(tab,content){
  await tab.route("**/api/slide-font",r=>r.fulfill({path:fileURLToPath(new URL("./fixtures/presentation-font.eot",import.meta.url)),contentType:"application/vnd.ms-fontobject"}));
  await tab.route("**/api/research",async route=>{
    const submission=route.request().postDataJSON();assert.equal(submission.composeOnly,true);
    const result=await route.fetch();assert.equal(result.status(),202);
    const answer="~~~veaix-pptx\n"+content+"\n~~~";
    await db.prepare("UPDATE research_jobs SET answer=?,status='completed',updated=updated+1 WHERE id=?").bind(answer,submission.jobId).run();
    await route.fulfill({response:result});
  });
}
test("PowerPoint slide show reveals individual objects, steps back, shows notes and exits into the full preview",async()=>{
  await visit(page);await login(page);
  const content="# 演示实验\n<!-- veaix-design: folio mulberry book -->\n## 演示实验\n简介\n## 比较\n<!-- veaix-motion: fade by-item -->\n已知事实\n\n等待揭晓的解释\n\n> Notes: 说明两个证据的关系。";
  await finishSlideFixture(page,content);
  await page.locator("#input").fill("生成可编辑的 PPT");await page.locator("#input").press("Enter");
  const preview=page.locator("#canvas-panel");await preview.getByRole("button",{name:"放映",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"幻灯片放映"}),stage=dialog.locator(".show-stage");
  await dialog.getByRole("button",{name:"下一步"}).click();
  await stage.getByText("已知事实",{exact:true}).waitFor();
  assert.equal(await stage.getByText("等待揭晓的解释",{exact:true}).count(),0);
  await dialog.press("ArrowRight");await stage.getByText("等待揭晓的解释",{exact:true}).waitFor();
  await dialog.getByRole("button",{name:"讲者备注"}).click();await dialog.getByText("说明两个证据的关系。",{exact:true}).waitFor();
  await capture(page,"powerpoint-show-notes");
  await dialog.press("ArrowLeft");await stage.getByText("等待揭晓的解释",{exact:true}).waitFor({state:"hidden"});
  await dialog.press("Escape");await dialog.waitFor({state:"hidden"});
  await preview.getByRole("button",{name:"下一页"}).click();
  await preview.getByText("等待揭晓的解释",{exact:true}).waitFor();
});

test("wheel navigation, type choices and editor work across desktop and mobile presentation previews",async()=>{
  await visit(page);await login(page);
  const content="# 光与纸\n<!-- veaix-design: gallery graphite editorial -->\n## 光与纸\n观看的距离\n## 触感\n纸上的线条\n\n> Notes: 沿着线条观察。\n## 阅读\n从细节到整体";
  await finishSlideFixture(page,content);
  await page.locator("#input").fill("制作可下载的PPT");await page.locator("#input").press("Enter");
  const panel=page.locator("#canvas-panel"),sheet=panel.locator(".binary-slide"),nav=panel.locator(".office-pages");
  const counter=nav.locator(".office-reading > span"),type=nav.getByLabel("演示稿字体组合");
  await nav.getByRole("button",{name:"下一页"}).waitFor();await sheet.getByText("观看的距离",{exact:true}).waitFor();
  await sheet.hover();await page.mouse.wheel(0,100);await sheet.getByText("纸上的线条",{exact:true}).waitFor();
  assert.equal(await counter.textContent(),"2 / 3");
  await sheet.hover();await page.mouse.wheel(0,-100);await sheet.getByText("观看的距离",{exact:true}).waitFor();
  assert.equal(await counter.textContent(),"1 / 3");
  await nav.getByLabel("预览缩放").selectOption("1.25");await sheet.hover();await page.mouse.wheel(0,100);
  assert.equal(await counter.textContent(),"1 / 3");await nav.getByLabel("预览缩放").selectOption("fit");
  await type.selectOption("journal");await sheet.getByText("观看的距离",{exact:true}).waitFor();
  assert.equal(await type.inputValue(),"journal");
  await nav.getByRole("button",{name:"校订原稿"}).click();
  const editor=page.getByRole("dialog",{name:"校订演示稿"});await capture(page,"powerpoint-source-editor");
  await editor.getByLabel("演示稿原稿").fill(content.replace("观看的距离","观看的角度"));
  await editor.getByRole("button",{name:"应用到本机"}).click();await sheet.getByText("观看的角度",{exact:true}).waitFor();
  for(const width of [1440,1024,760,414,360,320]){
    await page.setViewportSize({width,height:830});
    const view=await nav.evaluate(n=>{
      const r=n.getBoundingClientRect(),items=[...n.querySelectorAll("button,select,.office-reading>span")];
      return {row:r.width,overflow:n.scrollWidth-n.clientWidth,all:items.every(x=>{const v=x.getBoundingClientRect();return v.x>=r.x-1 && v.right<=r.right+1 && getComputedStyle(x).whiteSpace==="nowrap";}),
        border:getComputedStyle(n.querySelector(".office-reading .select-wrap")).borderInlineStartWidth};
    });
    assert(view.all && view.overflow<=1 && view.border==="0px",JSON.stringify({width,view}));
    await capture(page,"powerpoint-preview-"+width);
  }
});
test("audit the account, image, upload, and spreadsheet surfaces",{skip:!process.env.VEAIX_UI_SCREENSHOTS},async()=>{
  await visit(page);await capture(page,"home-guest");await page.locator("#theme").click();await capture(page,"home-dark");await page.locator("#theme").click();
  await account(page);await capture(page,"settings-guest");await page.locator("#settings-login").click();await capture(page,"sign-in");
  await page.locator("#login-dialog .dialog-close").click();await visit(page);await login(page);
  await account(page);await page.locator("#keys-open").click();await capture(page,"provider-connections");
  await page.locator("#keys-dialog .dialog-close").click();await visit(page);
  await page.locator("[data-mode=image]").click();await capture(page,"image-workspace");await page.locator("[data-mode=chat]").click();
  await page.locator("#upload").click();await capture(page,"attachment-tools");await page.keyboard.press("Escape");
  await page.route("**/api/chat",r=>r.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({response:"~~~veaix-xlsx\n# 光照记录\n\n| 时段 | 东区（lx） | 西区（lx） |\n|---|---:|---:|\n| 上午 | 520 | 150 |\n| 中午 | 330 | 320 |\n~~~"})+"\n\ndata: [DONE]\n\n"}));
  await page.locator("#input").fill("请生成Excel记录表");await page.locator("#input").press("Enter");
  await page.locator("#canvas-panel .office-view table").first().waitFor();await capture(page,"spreadsheet");
});

test("the PowerPoint preview table measures the same size as the real PPTX drawing frame",async()=>{
  await visit(page);await login(page);
  const content="# 阅读实验\n\n## 对照表\n\n| 组别 | 天数 | 结果 |\n|---|---|---|\n| 甲 | 3 | 通过 |\n| 乙 | 5 | 通过 |";
  await finishSlideFixture(page,content);
  await page.locator("#input").fill("生成可编辑的 PPT");await page.locator("#input").press("Enter");
  const slide=page.locator("#canvas-panel .positioned-slide"),table=slide.locator("table");await table.waitFor();
  await capture(page,"powerpoint-table");
  const bounds=await slide.boundingBox(),grid=await table.boundingBox();
  assert(bounds.width>0 && grid.width>0);
  const dl=page.waitForEvent("download");await page.locator(".canvas-save").click();const f=await dl;
  const bytes=(await readFile(await f.path())).toString("base64");
  const [cx,cy]=await page.evaluate(async bytes=>{
    const zip=await window.JSZip.loadAsync(bytes,{base64:true}),xml=new DOMParser().parseFromString(await zip.file("ppt/slides/slide1.xml").async("string"),"application/xml");
    const graphic=xml.getElementsByTagNameNS("*","graphicFrame")[0],ext=graphic.getElementsByTagNameNS("*","xfrm")[0].getElementsByTagNameNS("*","ext")[0];
    return ["cx","cy"].map(k=>Number(ext.getAttribute(k))/914400);
  },bytes);
  assert(Math.abs(grid.width/bounds.width*13.33333-cx)<.06,JSON.stringify({grid,bounds,cx,cy}));
  assert(Math.abs(grid.height/bounds.height*7.5-cy)<.08,JSON.stringify({grid,bounds,cx,cy}));
});

test("settings select uses the themed picker, supports the keyboard, and saves its choice",async()=>{
  await visit(page);await account(page);const font=page.locator("#reading-font");
  const appearance=await font.evaluate(n=>({supported:CSS.supports("appearance","base-select"),actual:getComputedStyle(n).appearance}));
  if(appearance.supported)assert.equal(appearance.actual,"base-select");
  await font.focus();await page.keyboard.press("Space");await page.keyboard.press("End");await page.keyboard.press("Enter");
  assert.equal(await font.inputValue(),"system");
  await page.reload();await account(page);assert.equal(await font.inputValue(),"system");
});
test("dragging the sidebar reveals longer saved titles and shares space with the canvas",async()=>{
  const prompt="请把不同几何构造放在同一份详细报告中，逐一解释每个步骤采用的定理，再说明这些定理如何得到最终结论。";
  const title=prompt.slice(0,36), id=randomUUID();
  const record={title,model:base.id,mode:"chat",messages:[{role:"user",display:prompt,content:prompt+"\n\n<uploaded_document>文件内容</uploaded_document>"},
    {role:"assistant",content:"~~~veaix-md\n# 几何报告\n构造步骤。\n~~~"}]};
  await db.prepare("INSERT INTO conversations VALUES(?,?,?,?)").bind(id,title,JSON.stringify(record),Date.now()).run();
  await visit(page);await login(page);
  const item=page.locator(".history-title"), side=page.locator("#sidebar"), handle=side.getByRole("separator");
  await item.waitFor();assert.equal(await item.textContent(),prompt);
  assert(await item.evaluate(el=>el.scrollWidth>el.clientWidth));
  const start=(await side.boundingBox()).width, bar=await handle.boundingBox(), x=bar.x+bar.width/2;
  await page.mouse.move(x,100);await page.mouse.down();await page.mouse.move(x+240,100,{steps:6});await page.mouse.up();
  const widened=start+240;
  assert.equal((await side.boundingBox()).width,widened);
  assert(await item.evaluate(el=>el.scrollHeight<=el.clientHeight+1 && el.scrollWidth<=el.clientWidth+1));
  await page.reload();await item.waitFor();
  assert.equal((await side.boundingBox()).width,widened);
  await item.click();await page.locator(".artifact-card").getByRole("button",{name:"预览"}).click();
  await page.setViewportSize({width:980,height:810});
  await page.waitForFunction(()=>document.querySelector("#sidebar").offsetWidth===260);
  const canvas=page.locator("#canvas-panel");
  assert.equal((await canvas.boundingBox()).width,350);
  assert.equal((await page.locator("main").boundingBox()).width,370);
  await canvas.locator(".canvas-close").click();
  assert.equal((await side.boundingBox()).width,widened);
  await handle.press("Home");await handle.press("Shift+ArrowRight");assert.equal((await side.boundingBox()).width,248);
  await handle.press("ArrowLeft");assert.equal((await side.boundingBox()).width,232);
  await handle.dblclick();assert.equal((await side.boundingBox()).width,226);
  await page.setViewportSize({width:390,height:800});assert(!await handle.isVisible());
  await page.locator("#menu").click();assert.equal(await side.evaluate(el=>el.offsetWidth),280);
});

test("canvas splitter supports drag, keyboard, bounds, saved width and the mobile overlay",async()=>{
  await visit(page);await login(page);
  await page.route("**/api/chat",r=>r.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({response:"~~~veaix-md\n# 尺寸实验\n测试内容\n~~~"})+"\n\ndata: [DONE]\n\n"}));
  await page.locator("#input").fill("生成 Markdown 文件");await page.locator("#input").press("Enter");
  const panel=page.locator("#canvas-panel"),separator=panel.getByRole("separator");
  const open=async()=>{if(!await panel.isVisible())await page.locator(".artifact-card").first().getByRole("button",{name:"预览"}).click();await separator.waitFor();};
  await page.locator(".artifact-card").waitFor();await open();
  const start=await panel.boundingBox(),bar=await separator.boundingBox(),y=bar.y+80;
  await page.mouse.move(bar.x+bar.width/2,y);await page.mouse.down();await page.mouse.move(bar.x+bar.width/2-85,y,{steps:7});await page.mouse.up();
  assert(Math.abs((await panel.boundingBox()).width-start.width-85)<2);
  await separator.focus();await page.keyboard.press("End");assert.equal(Number(await separator.getAttribute("aria-valuenow")),Number(await separator.getAttribute("aria-valuemax")));
  await page.keyboard.press("Home");await page.keyboard.press("Shift+ArrowLeft");assert.equal((await panel.boundingBox()).width,414);
  await page.locator(".canvas-close").click();await page.reload();await open();assert.equal((await panel.boundingBox()).width,414);
  await page.locator(".canvas-expand").click();assert(!await separator.isVisible());await page.locator(".canvas-expand").click();
  await page.setViewportSize({width:390,height:780});assert(!await separator.isVisible());assert((await panel.boundingBox()).width<=390);
  await page.setViewportSize({width:1280,height:850});await separator.dblclick();assert(Math.abs((await panel.boundingBox()).width-start.width)<2);
});
test("the next 100 source approval is actionable after reopening a research conversation",async()=>{
  await harness("claim");await visit(page);await login(page);
  await page.locator("#upload").click();await page.locator("#research-shortcut").click();
  const submitted=responseFor(page,"/api/research");await page.locator("#input").fill("给出研究报告（PPT）");
  await page.locator("#input").press("Enter");const {job,conversationId}=await (await submitted).json();
  const input=await db.prepare("SELECT data FROM conversations WHERE id=?").bind(conversationId).first();
  assert.equal(JSON.parse(input.data).messages.at(-1).format,"pptx");
  const progress={...job.researchState,stage:"research-approval",items:100,count:100,allowance:100,detail:"需要核对原始观测。"};
  await db.prepare("UPDATE research_jobs SET status='awaiting_approval',started=0,deadline=?,progress=?,updated=updated+1 WHERE id=?")
    .bind(Date.now()+600000,JSON.stringify(progress),job.researchJobId).run();
  await visit(page,"/?chat="+conversationId);
  const approve=page.getByRole("button",{name:"批准下一批 100 项"});await approve.waitFor();
  await capture(page,"research-approval");
  assert(await page.getByRole("button",{name:"用现有资料完成"}).isVisible());await approve.click();
  await page.getByRole("button",{name:"暂停研究"}).waitFor();
  const stored=await db.prepare("SELECT progress,generation FROM research_jobs WHERE id=?").bind(job.researchJobId).first();
  assert.equal(JSON.parse(stored.progress).allowance,200);assert.equal(stored.generation,2);
});

test("clicking a sidebar conversation lands on its first message after switching from a long scrolled chat",async()=>{
  for(const name of ["长对话甲","长对话乙"]){
    const messages=Array.from({length:24},(_,i)=>({role:i%2?"assistant":"user",content:i?("段落 "+i+"。").repeat(45):name+"第一条"}));
    await db.prepare("INSERT INTO conversations VALUES(?,?,?,?)").bind(randomUUID(),name,JSON.stringify({title:name,model:base.id,mode:"chat",messages}),Date.now()).run();
  }
  await visit(page);await login(page);
  await page.getByRole("button",{name:"长对话甲",exact:true}).click();
  await page.getByText("长对话甲第一条",{exact:true}).waitFor();
  const area=page.locator("#scroll-area");
  await area.evaluate(n=>n.scrollTo({top:n.scrollHeight,behavior:"instant"}));
  assert(await area.evaluate(n=>n.scrollTop>500));
  await page.getByRole("button",{name:"长对话乙",exact:true}).click();
  const first=page.getByText("长对话乙第一条",{exact:true});await first.waitFor();
  await page.evaluate(()=>document.fonts.ready);assert.equal(await area.evaluate(n=>n.scrollTop),0);
  const box=await area.boundingBox(),row=await first.boundingBox();assert(row.y>=box.y && row.y<box.y+160);
  await page.locator("#scroll-bottom").click();await page.waitForFunction(()=>document.querySelector("#scroll-area").scrollTop>200);
});

test("reading layout reserves a compact header and composer and grows only up to the viewport cap",async()=>{
  await visit(page);const input=page.locator("#input"),area=page.locator("#scroll-area");
  for(const size of [{width:1440,height:850},{width:390,height:680}]){
    await page.setViewportSize(size);await input.fill("");
    assert.equal(await page.getByText("给每个想法，多一点可能").count(),0);
    const empty=await input.boundingBox(),room=await area.boundingBox(),head=await page.locator("main>header").boundingBox();
    const lineHeight=await input.evaluate(n=>parseFloat(getComputedStyle(n).lineHeight));
    assert(head.height<=48 && room.height>size.height*.65,JSON.stringify({empty,room,head}));
    await input.fill("第一行\n第二行");
    assert.equal((await input.boundingBox()).height,empty.height);
    assert(await input.evaluate(n=>n.scrollHeight<=n.clientHeight));
    await input.fill("第一行\n第二行\n第三行");const three=await input.boundingBox();
    assert(three.height>=empty.height+lineHeight-1);
    await input.fill(Array(45).fill("多行内容").join("\n"));const full=await input.boundingBox();
    assert(full.height<=Math.min(168,size.height*.26)+1);assert(await input.evaluate(n=>n.scrollHeight>n.clientHeight));
    await input.fill("短句");assert.equal((await input.boundingBox()).height,empty.height);
  }
});
