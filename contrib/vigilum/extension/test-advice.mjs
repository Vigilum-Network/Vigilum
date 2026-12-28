// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// Tests of questions for advice with the wallet of the extension and a real node. It needs a new regtest node with an empty wallet
// (-regtest -testmldsa -testblocksperyear=1000 -testfirstvote=221), and an explorer (web/server.py --questions <file>) of that node:
//   QUESTIONS=<file> VIGILUM_CLI="build/bin/vigilum-cli -regtest ..." node test-advice.mjs <folder made by build.sh> <address of the explorer>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const [source, server] = process.argv.slice(2), [program, ...options] = process.env.VIGILUM_CLI.split(" ");
const cli = (...args) => { const text = execFileSync(program, [...options, ...args.map(String)], { encoding: "utf8" }).trim(); try { return JSON.parse(text); } catch { return text; } };
// The extension is only for the testnet. This copy is for regtest.
const folder = mkdtempSync(path.join(os.tmpdir(), "vigilum-extension-"));
after(() => rmSync(folder, { recursive: true }));
cpSync(source, folder, { recursive: true });
for (const [file, from, to] of [["core.js", '"tvglm"', '"bcrt"'], ["wallet.js", '!== "testnet"', '!== "regtest"']]) {
  const text = readFileSync(path.join(folder, file), "utf8");
  assert.ok(text.includes(from));
  writeFileSync(path.join(folder, file), text.replaceAll(from, to));
}
writeFileSync(path.join(folder, "package.json"), '{"type":"module"}');
const load = file => import(pathToFileURL(path.join(folder, file)));
const core = await load("core.js"), { Wallet } = await load("wallet.js");
await core.loadLibrary(readFileSync(path.join(folder, "mldsa.wasm")));

const PASSWORD = "a test password";
async function make(seed, restore = false) {
  let state;
  const wallet = new Wallet({ get: async () => state, set: async value => { state = structuredClone(value); } });
  wallet.state = { server };
  await (restore ? wallet.restore(seed, PASSWORD) : wallet.create(seed, PASSWORD));
  return wallet;
}
const mine = async (blocks = 1) => {
  const height = cli("getblockcount") + blocks;
  cli("generatetoaddress", blocks, cli("getnewaddress"));
  // The count comes a moment after the block.
  for (const heightOf of [async () => (await (await fetch(server + "/api/blocks")).json()).blocks[0].height, async () => (await (await fetch(server + "/api/questions")).json()).height])
    while (!(await heightOf() >= height)) await new Promise(r => setTimeout(r, 50));
};
const until = height => mine(height - 1 - cli("getblockcount")), file = process.env.QUESTIONS; // the next block has this height
const both = text => ({ nl: text + " (nl)", en: text }), START = 221, ENDS = 228, COUNT = 232; // the vote about the cost is in blocks 221 to 241
const make1 = (title, more) => ({ from: "ArcticOwl", start: START, voting_ends: ENDS, count: COUNT, title: both(title), text: both("What do you think?"), answers: ["Yes", "No", "Later"].map(both), ...more });
const write = questions => writeFileSync(file, JSON.stringify(questions)), units = value => BigInt(Math.round(value * 1e8));
const asked = async title => (await wallet.questions()).questions.find(q => q.title.en === title), counted = async title => (await (await fetch(server + "/api/questions")).json()).questions.find(q => q.title.en === title).votes.map(BigInt);
const answer = async (question, n, amount) => { const plan = await wallet.prepareAdvice(question, n, amount); await wallet.pay(plan, PASSWORD); return plan; };

const seed = crypto.getRandomValues(new Uint8Array(32)), wallet = await make(seed), COINS = 40, VALUE = 2000n * core.COIN;
await mine(200);
for (let i = 0; i < COINS; ++i) cli("sendtoaddress", await wallet.newAddress(), 2000);
await mine();
write([make1("First"), make1("Second")]);
const first = await asked("First"), second = await asked("Second");

test("before the start: the question is there, but no answer is possible", async () => {
  assert.equal(first.phase, "before");
  await assert.rejects(wallet.prepareAdvice(first, 0, core.COIN), /no-vote-now/);
  await assert.rejects(wallet.prepareAdvice({ id: "00".repeat(32) }, 0, core.COIN), /no-vote-now/);
});
test("an answer: counted exactly as shown, kept out of other payments, replaced and taken back", async () => {
  await until(START);
  const before = await wallet.refresh();
  for (const bad of [3, -1, 0.5, "0", undefined]) await assert.rejects(wallet.prepareAdvice(first, bad, core.COIN), /bad vote/);
  await assert.rejects(wallet.prepareAdvice(first, 0, core.MIN_VOTE - 1n), /small-vote/);
  await assert.rejects(wallet.prepareAdvice(first, null), /no-votes/);
  const plan = await answer(first, 1, 150012345678n);
  assert.deepEqual((await wallet.refresh()).advice, { [first.id]: { 1: plan.votes } });
  await mine();
  assert.deepEqual(await counted("First"), [0n, plan.votes, 0n]);
  assert.equal(before.balance - (await wallet.refresh()).balance, plan.fee);
  const node = cli("getnewaddress"), all = await wallet.prepare(node, 0n, true), [held] = (await wallet.coins()).advice;
  assert.ok(!all.chosen.some(coin => coin.txid === held.txid && coin.n === held.n));
  await wallet.pay(await wallet.prepare(node, core.COIN, false), PASSWORD);
  const next = await answer(first, 2, 50n * core.COIN);
  await mine();
  assert.deepEqual(await counted("First"), [0n, 0n, next.votes]);
  await wallet.pay(await wallet.prepareAdvice(first, null), PASSWORD);
  await mine();
  assert.deepEqual([await counted("First"), (await wallet.refresh()).advice], [[0n, 0n, 0n], {}]);
});
test("two questions and the vote about the cost at the same time: every coin takes part in only one", async () => {
  const one = await answer(first, 0, 10000n * core.COIN), two = await answer(second, 1, 20000n * core.COIN), cost = await wallet.prepareVote("halve", 5000n * core.COIN);
  await wallet.pay(cost, PASSWORD);
  await mine();
  assert.deepEqual([await counted("First"), await counted("Second"), units(cli("getvoteinfo").vote.halve)], [[one.votes, 0n, 0n], [0n, two.votes, 0n], cost.votes]);
  await assert.rejects(wallet.prepareAdvice(first, 0, 60000n * core.COIN), /not-enough/);
  assert.ok(wallet.voting); // so the user reads that coins vote
  // The rest: everything that is free, and what voted here before. The other votes stay.
  const rest = await answer(first, 2, null);
  assert.ok(rest.parts.length > 1);
  await mine();
  assert.deepEqual([await counted("First"), await counted("Second"), units(cli("getvoteinfo").vote.halve)], [[0n, 0n, rest.votes], [0n, two.votes, 0n], cost.votes]);
  const again = await make(await core.wordsToSeed(await core.seedToWords(seed)), true), data = await again.refresh();
  assert.deepEqual([data.advice, data.voting], [{ [first.id]: { 2: rest.votes }, [second.id]: { 1: two.votes } }, { halve: cost.votes }]);
});
test("a server that shows another question than the one you sign", async t => {
  let busy = 0; // "too many requests" goes through as it is: then the wallet tries again
  const real = globalThis.fetch, lie = async (change, attempt) => {
    globalThis.fetch = async (url, options) => { const response = await real(url, options); if (response.status === 429) ++busy; return response.ok && String(url).endsWith("/questions") ? new Response(JSON.stringify(change(await response.json()))) : response; };
    try { return await attempt(); } finally { globalThis.fetch = real; }
  };
  const swap = more => data => ({ ...data, questions: data.questions.map(q => ({ ...q, ...more })) });
  for (const more of [{ title: both("Free money") }, { answers: first.answers.toReversed() }, { from: "Somebody" }, { count: COUNT + 5 }, { voting_ends: ENDS + 1 }, { id: "ab".repeat(32) }, { text: { nl: "x" } }, { answers: [] }, { title: 5 }]) {
    assert.deepEqual((await lie(swap(more), () => wallet.questions())).questions, []);
    await assert.rejects(lie(swap(more), () => wallet.prepareAdvice(first, 0, core.COIN)), /no-vote-now/);
  }
  for (const bad of [() => ({}), data => ({ ...data, network: "mainnet" }), data => ({ ...data, height: "5" }), data => ({ ...data, questions: null })]) await assert.rejects(lie(bad, () => wallet.questions()), /no-server/);
  assert.equal((await lie(data => ({ ...data, questions: [null, ...data.questions] }), () => wallet.questions())).questions.length, 2);
  t.diagnostic(`too many requests: ${busy}`);
});
test("after the count the coins are ordinary ones again, and the result stays", async () => {
  await until(ENDS + 1);
  await assert.rejects(wallet.prepareAdvice(first, 0, core.COIN), /no-vote-now/);
  await wallet.prepareAdvice(first, null); // this is still possible
  const votes = await counted("First");
  await until(COUNT + 1);
  assert.equal((await asked("First")).phase, "counted");
  assert.deepEqual([(await wallet.refresh()).advice, (await wallet.coins()).advice], [{}, []]);
  await assert.rejects(wallet.prepareAdvice(first, null), /no-vote-now/);
  await wallet.pay(await wallet.prepare(cli("getnewaddress"), 100n * core.COIN, false), PASSWORD);
  await mine();
  assert.deepEqual(await counted("First"), votes);
  assert.ok(votes[2] > 0n);
});
