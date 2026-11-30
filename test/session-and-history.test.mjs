import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { timingSafeEqual, pbkdf2Sync } from "node:crypto";
import { readFile } from "node:fs/promises";
import worker from "../src/worker.mjs";
import { verifyChallenge, guestExpiry } from "../src/turnstile.mjs";
import { MODELS, retiredModels } from "../src/shared.mjs";
import { historyRecord, saveRecord } from "../src/history.mjs";
import { filesIn, requestedFormat } from "../src/file-format.mjs";
const origin="https://llm.veaix.com";
const rate={limit:async()=>({success:true})};
const post=(path,body,extra={})=>new Request(origin+path,{method:"POST",headers:{origin,"content-type":"application/json",...extra},body:JSON.stringify(body)});
test("guest challenge gates first inference and grants only browser-session chat access",async t=>{
  const env={TURNSTILE_SECRET:"unit-test-only",RATE:rate,LOGIN_RATE:rate,AI:{run:()=>({response:"ok"})}};
  const body={messages:[{role:"user",content:"hello"}]};
  assert.equal((await worker.fetch(post("/api/chat",body),env)).status,428);
  const verified={success:true,hostname:"llm.veaix.com",action:"guest_chat"};
  let checks=0;
  t.mock.method(globalThis,"fetch",(url,init)=>{
    assert.equal(url,"https://challenges.cloudflare.com/turnstile/v0/siteverify");checks++;
    assert.equal(init.redirect,"manual");
    assert.equal(JSON.parse(init.body).secret,env.TURNSTILE_SECRET);
    return Response.json(verified);
  });
  const pass=await worker.fetch(post("/api/guest/verify",{turnstileToken:"test-proof"}),env);
  assert.equal(pass.status,200);const cookie=pass.headers.get("set-cookie");assert.match(cookie,/HttpOnly; Secure; SameSite=Strict/);
  assert(!cookie.includes("Max-Age"));const headers={cookie:cookie.split(";")[0]};
  assert((await guestExpiry(post("/api/chat",{},headers),env))>Date.now());
  assert.equal((await worker.fetch(post("/api/chat",body,headers),env)).status,200);assert.equal(checks,1);
  assert.equal((await worker.fetch(post("/api/chat",{...body,search:true},headers),env)).status,403);
  assert.equal((await worker.fetch(new Request(origin+"/api/history",{headers}),env)).status,401);
  for(const bad of [{success:false},{action:"login"},{hostname:"other.example"}]) {
    Object.assign(verified,{success:true,hostname:"llm.veaix.com",action:"guest_chat"},bad);
    const r=await worker.fetch(post("/api/guest/verify",{turnstileToken:"test-proof"}),env);assert.equal(r.status,403);assert.equal(r.headers.get("set-cookie"),null);
  }
  await assert.rejects(verifyChallenge(post("/api/login",{}),env,"","login"),{status:428});
  await assert.rejects(verifyChallenge(post("/api/login",{}),{},"test","login"),{status:503});
  assert.equal(await guestExpiry(post("/api/chat",{},{...headers,"user-agent":"another client"}),env),0);
  const expires=(await pass.json()).expires;
  t.mock.method(Date,"now",()=>expires+1);assert.equal(await guestExpiry(post("/api/chat",{},headers),env),0);
});
test("login accepts only its own verified action and issues a hashed server-side session",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  db.exec(await readFile(new URL("../schema.sql",import.meta.url),"utf8"));
  const DB={prepare(sql){const stmt=db.prepare(sql);return {bind:(...args)=>({first:()=>stmt.get(...args),run:()=>stmt.run(...args)})};},batch:async statements=>statements.map(s=>s.run())};
  const password="local-fixture-only",salt="local-test-salt";
  const env={DB,LOGIN_RATE:rate,TURNSTILE_SECRET:"fixture",AUTH_SALT:salt,AUTH_HASH:pbkdf2Sync(password,salt,100000,32,"sha256").toString("hex")};
  const payload={email:"ionize@163.com",password,turnstileToken:"fixture-token"};
  let action="guest_chat";
  t.mock.method(globalThis,"fetch",async()=>Response.json({success:true,action,hostname:"llm.veaix.com"}));
  if (!crypto.subtle.timingSafeEqual) {
    Object.defineProperty(crypto.subtle,"timingSafeEqual",{value:(a,b)=>timingSafeEqual(Buffer.from(a),Buffer.from(b)),configurable:true});
    t.after(()=>delete crypto.subtle.timingSafeEqual);
  }
  assert.equal((await worker.fetch(post("/api/login",payload),env)).status,403);
  action="login";
  assert.equal((await worker.fetch(post("/api/login",{...payload,password:"wrong"}),env)).status,401);
  const login=await worker.fetch(post("/api/login",payload),env);
  assert.equal(login.status,200);assert.match(login.headers.get("set-cookie"),/HttpOnly; Secure; SameSite=Strict/);
  const token=login.headers.get("set-cookie").match(/__Host-veaix=([a-f0-9]+)/)[1];
  const stored=db.prepare("SELECT hash FROM sessions").get();
  assert(stored);assert.notEqual(stored.hash,token);
  assert.equal(db.prepare("SELECT count(*) AS n FROM login_attempts").get().n,0);
});
test("retired built-in routes are never charged and historical model attribution is preserved",async()=>{
  for (const [id,replacement] of retiredModels) {
    assert(!MODELS.some(m=>m.id===id));assert(MODELS.some(m=>m.id===replacement && !m.paid));
    const archived={model:id,messages:[{role:"assistant",model:"Original model",content:"Saved answer"}]};
    const record=historyRecord(archived);
    assert.equal(record.model,id);assert.equal(record.messages[0].model,"Original model");
    const response=await worker.fetch(post("/api/chat",{model:id,search:true,messages:[{role:"user",content:"hello"}]}),{RATE:rate});
    assert.equal(response.status,410);
  }
});
test("history revisions preserve simultaneous edits and do not recreate a deleted conversation",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  db.exec(await readFile(new URL("../schema.sql",import.meta.url),"utf8"));
  const adapter={prepare(sql){return {bind:(...args)=>({first:()=>db.prepare(sql).get(...args)})};}};
  const record=historyRecord({messages:[{role:"user",content:"Hi",image:"https://example.org/picture",unknown:"discard"}]});
  assert.deepEqual(record.messages,[{role:"user",content:"Hi"}]);
  const first=await saveRecord(adapter,"example",record,null);
  const second=await saveRecord(adapter,"example",record,first);assert(second>first);
  await assert.rejects(saveRecord(adapter,"example",record,first),{status:409});
  db.prepare("DELETE FROM conversations WHERE id=?").run("example");
  await assert.rejects(saveRecord(adapter,"example",record,second),{status:409});
  assert(Number.isInteger(await saveRecord(adapter,"legacy",record,undefined)));
});
test("requested Office files render when a model uses a text fence or plain Markdown",()=>{
  const fence=String.fromCharCode(96).repeat(3);
  const body="# 验证摘要\n\n## 时效\n五分钟。";
  assert.equal(requestedFormat("请查官方文档，然后做一个 Word 便签。"),"docx");
  assert.equal(requestedFormat("如何制作 Word 模板？"),"");
  assert.equal(requestedFormat("Word 如何插入页码？"),"");
  assert.equal(requestedFormat("Create a PowerPoint presentation"),"pptx");
  assert.equal(requestedFormat("请做一个 Word 文档","pptx"),"pptx");
  for (const label of ["text","markdown",""]) {
    const text=fence+label+"\n"+body;
    assert.equal(filesIn(text,true,"docx")[0].draft,true);
    assert.equal(filesIn(text+"\n"+fence,false,"docx")[0].title,"验证摘要");
    assert.equal(filesIn(text+"\n"+fence).length,0);
  }
  assert.equal(filesIn(body,true,"pptx")[0].draft,true);
  assert.equal(filesIn(body,false,"pptx")[0].draft,false);
  assert.equal(filesIn(fence+"python\n# comment\nprint(1)\n"+fence,false,"docx").length,0);
  assert.equal(historyRecord({messages:[{role:"assistant",content:body,format:"pptx"}]}).messages[0].format,"pptx");
});
test("live file previews parse unfinished blocks without offering a completed download",()=>{
  const fence=String.fromCharCode(96).repeat(3);
  const source=fence+"veaix-docx\n# 报告\n正文";
  assert.equal(filesIn(source,true)[0].draft,true);
  assert.equal(filesIn(source).length,0);
  assert.equal(filesIn(source+"\n"+fence,true)[0].draft,false);
  assert.equal(filesIn(fence+"\u0060text\n"+source+"\n"+fence+"\n"+fence+"\u0060",true).length,0);
});
