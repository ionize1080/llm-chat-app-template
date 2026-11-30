import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import worker from "../src/worker.mjs";
import { verifyChallenge, guestExpiry } from "../src/turnstile.mjs";
import { historyRecord, saveRecord } from "../src/history.mjs";
import { filesIn } from "../src/file-format.mjs";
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
test("live file previews parse unfinished blocks without offering a completed download",()=>{
  const fence=String.fromCharCode(96).repeat(3);
  const source=fence+"veaix-docx\n# 报告\n正文";
  assert.equal(filesIn(source,true)[0].draft,true);
  assert.equal(filesIn(source).length,0);
  assert.equal(filesIn(source+"\n"+fence,true)[0].draft,false);
  assert.equal(filesIn(fence+"\u0060text\n"+source+"\n"+fence+"\n"+fence+"\u0060",true).length,0);
});
