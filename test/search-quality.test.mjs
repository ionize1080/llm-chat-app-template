import test from "node:test";
import assert from "node:assert/strict";
import { webSearch, normalizeSources } from "../src/search.mjs";

const question = "解读一下 Claude 证明黎曼猜想这件事";
const paper = { title: "A formal proof", url: "https://research.example.org/proof", description: "A Riemann hypothesis announcement with Claude." };
const checks = { title: "Independent Lean verification", url: "https://university.example.org/checks", description: "Formal verification of the Riemann hypothesis proof." };
const archive = { title: "Transcripts Archives", url: "https://media.example.org/archives", description: "Interview index" };
const mirrors = ["first", "second", "third"].map(host => ({
  title: "BibTeX bibliography borwein-jonathan-m.bib",
  url: "https://" + host + ".example.org/borwein-jonathan-m.bib"
}));

function environment(search, rank, allowance = () => true) {
  return {
    DB: { prepare: () => ({ bind: () => ({ first: async () => allowance() ? { used: 1 } : null }) }) },
    AI: {
      websearch: search,
      run: async (_, { messages }) => {
        const input = messages[1].content;
        if (!input.startsWith("{")) return { response: JSON.stringify({ query: "Claude 黎曼猜想 证明", alternate: "Claude Riemann hypothesis proof independent verification" }) };
        return { response: JSON.stringify({ ids: rank(JSON.parse(input).candidates) }) };
      }
    }
  };
}

test("automatic search uses bilingual queries, removes mirrors and ranks evidence from both providers", async () => {
  const calls = [];
  const env = environment(async ({ provider, query }) => {
    calls.push([provider, query]);
    return Response.json({ items: provider === "exa" ? [archive, paper, ...mirrors] : [checks, { ...paper, url: paper.url + "?utm_source=search" }] });
  }, candidates => {
    assert(!candidates.some(c => c.title.includes("BibTeX")));
    assert.equal(candidates.filter(c => c.url.startsWith(paper.url)).length, 1);
    return [paper, checks].map(item => candidates.find(c => c.url === item.url).id);
  });
  const found = await webSearch(env, question + "<uploaded_document>PRIVATE</uploaded_document>", false);
  assert.deepEqual(calls.map(c => c[0]).sort(), ["exa","linkup"]);
  assert.match(calls.find(c => c[0] === "linkup")[1], /Riemann hypothesis/);
  assert(!JSON.stringify(calls).includes("PRIVATE"));
  assert.deepEqual(found.map(c => c.url), [paper.url, checks.url]);
  assert.deepEqual(found.map(c => c.engine), ["exa", "linkup"]);
});

test("irrelevant candidates yield no citations, explicit bibliographic search keeps one mirror", async () => {
  const env = environment(async () => Response.json({ items: [archive, ...mirrors] }), () => []);
  assert.deepEqual(await webSearch(env, question, false), []);
  assert.equal(normalizeSources(mirrors, false, "find BibTeX bibliography").length, 1);
});

test("provider failures and quota boundaries preserve partial results without extra paid requests", async () => {
  let count = 0, reserved = 0;
  const env = environment(async ({ provider }) => {
    count++;
    return provider === "exa" ? new Response(null, { status: 503 }) : Response.json({ items: [checks] });
  }, () => [0]);
  assert.equal((await webSearch(env, question, false))[0].engine, "linkup");
  assert.equal(count, 2);
  const limited = environment(async ({ provider }) => {
    assert.equal(provider, "exa");
    return Response.json({ items: [paper] });
  }, () => [0], () => ++reserved === 1);
  assert.equal((await webSearch(limited, question, false))[0].engine, "exa");
  await assert.rejects(webSearch(limited, question, false), {status: 429});
  await assert.rejects(webSearch(env, question, false, undefined, "exa"), {status: 503});
});
