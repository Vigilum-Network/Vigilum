// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// Tests of voting with the wallet of the extension and a real node. It needs a new regtest node with an empty wallet
// (-regtest -testmldsa -testblocksperyear=1000 -testfirstvote=221), and an explorer (web/server.py) of that node:
//   VIGILUM_CLI="build/bin/vigilum-cli -regtest ..." node test-votes.mjs <folder made by build.sh> <address of the explorer>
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
  while ((await (await fetch(server + "/api/blocks")).json()).blocks[0].height < height) await new Promise(r => setTimeout(r, 50));
};
const FIRST = 221, VOTING = 14, COUNT = 21, CHANGE = 28, until = height => mine(height - 1 - cli("getblockcount")); // the next block has this height
const units = value => BigInt(Math.round(value * 1e8)), counted = () => { const { vote } = cli("getvoteinfo"); return [vote.halve, vote.keep, vote.double].map(units); };
const ask = async path => (await fetch(server + "/api/" + path)).json(), vote = async (answer, amount) => { const plan = await wallet.prepareVote(answer, amount); await wallet.pay(plan, PASSWORD); return plan; };

const seed = crypto.getRandomValues(new Uint8Array(32)), wallet = await make(seed), COINS = 40, VALUE = 2000n * core.COIN;
await mine(200);
for (let i = 0; i < COINS; ++i) cli("sendtoaddress", await wallet.newAddress(), 2000);
await mine();
const facts = { symbol: "ICE", name: "Ice", decimals: 0, supply: 5n };

test("before the first vote", async () => {
  const info = await wallet.votes();
  assert.deepEqual([info.phase, info.cost, info.running, info.vote.start], ["before", core.LAUNCH_FEE, null, FIRST]);
  await assert.rejects(wallet.prepareVote("halve", core.COIN), /no-vote-now/);
  await assert.rejects(wallet.prepareVote(null), /no-vote-now/);
});
test("vote: the node counts exactly what was shown, and the coins stay in the wallet", async () => {
  await until(FIRST);
  const before = await wallet.refresh();
  await assert.rejects(wallet.prepareVote("yes", core.COIN), /bad vote/);
  await assert.rejects(wallet.prepareVote("halve", core.MIN_VOTE - 1n), /small-vote/);
  await assert.rejects(wallet.prepareVote("halve", VALUE * BigInt(COINS)), /not-enough/);
  await assert.rejects(wallet.prepareVote(null), /no-votes/);
  const plan = await vote("halve", 150012345678n);
  assert.deepEqual([plan.votes, plan.parts.length], [150012345678n, 1]);
  assert.deepEqual((await wallet.refresh()).voting, { halve: plan.votes }); // already before the block
  await mine();
  assert.deepEqual(counted(), [plan.votes, 0n, 0n]);
  const now = await wallet.refresh();
  assert.deepEqual([now.voting, before.balance - now.balance, now.waiting], [{ halve: plan.votes }, plan.fee, 0n]);
});
test("other payments leave the vote alone", async () => {
  const [held] = (await wallet.coins()).ballots, to = cli("getnewaddress"), all = await wallet.prepare(to, 0n, true), { balance } = await wallet.refresh();
  assert.ok(!all.chosen.some(coin => coin.txid === held.txid && coin.n === held.n));
  await assert.rejects(wallet.prepare(to, balance - core.COIN, false), /not-enough|too-many-coins/);
  assert.ok(wallet.voting);
  await wallet.pay(await wallet.prepare(to, core.COIN, false), PASSWORD);
  await wallet.pay(await wallet.prepareLaunch(facts), PASSWORD);
  await mine();
  assert.deepEqual(counted(), [held.value, 0n, 0n]);
});
test("another answer replaces the vote, also twice in one block", async () => {
  await vote("double", 500n * core.COIN);
  await vote("keep", 700n * core.COIN);
  await mine();
  assert.deepEqual(counted(), [0n, 700n * core.COIN, 0n]);
});
test("everything, in several transactions, and back", async () => {
  const { balance } = await wallet.refresh(), plan = await vote("halve", null);
  assert.ok(plan.parts.length > 1);
  assert.equal(plan.votes + plan.fee, balance);
  await mine();
  assert.deepEqual(counted(), [plan.votes, 0n, 0n]);
  await assert.rejects(wallet.prepare(cli("getnewaddress"), core.COIN, false), /not-enough/);
  // The 24 words are enough to find the vote.
  const again = await make(await core.wordsToSeed(await core.seedToWords(seed)), true);
  assert.deepEqual((await again.refresh()).voting, { halve: plan.votes });
  const back = await again.prepareVote(null);
  await again.pay(back, PASSWORD);
  await mine();
  assert.deepEqual([counted(), (await wallet.refresh()).voting, (await wallet.refresh()).balance], [[0n, 0n, 0n], {}, plan.votes - back.fee]);
});
test("a server that lies about the vote or a ballot", async () => {
  const real = globalThis.fetch, lie = async (path, change, attempt, error) => {
    globalThis.fetch = async (url, options) => { const response = await real(url, options); return String(url).endsWith(path) ? new Response(JSON.stringify(change(await response.json()))) : response; };
    try { await assert.rejects(attempt(), error); } finally { globalThis.fetch = real; }
  };
  for (const change of [{ token_fee: 1e9 + 1 }, { token_fee: 999_999 }, { token_fee: "5" }, { token_fee: undefined }, { next_token_fee: 2e9 }, { phase: "x" }, { vote: {} }, { vote: { number: -1 } }]) await lie("/api/vote", answer => ({ ...answer, ...change }), () => wallet.votes(), /no-server/);
  // Too low a cost: the node refuses the launch, and nothing is lost.
  await lie("/api/vote", answer => ({ ...answer, token_fee: 1_000_000 }), () => wallet.prepareLaunch(facts).then(plan => wallet.pay(plan, PASSWORD)), /fee/);
  await vote("keep", 10n * core.COIN);
  await mine();
  // Another answer in a ballot than there is: no valid signature. A ballot as an ordinary coin: the same.
  await lie("/coins", answer => ({ ...answer, ballots: answer.ballots.map(b => ({ ...b, answer: "halve" })) }), () => wallet.prepareVote(null).then(plan => wallet.pay(plan, PASSWORD)), /script|signature|verify/i);
  await lie("/coins", answer => ({ ...answer, coins: [...answer.coins, ...answer.ballots.map(({ vote, answer, ...coin }) => coin)], ballots: [] }), () => wallet.prepareVote("keep", null).then(plan => wallet.pay(plan, PASSWORD)), /script|signature|verify|part-sent/i);
  await mine();
});
test("a result: the new cost, for the wallet and for a site", async () => {
  const plan = await vote("halve", null), node = cli("getnewaddress");
  await until(FIRST + VOTING);
  assert.deepEqual([(await wallet.votes()).phase, counted()], ["holding", [plan.votes, 0n, 0n]]);
  await assert.rejects(wallet.prepareVote("keep", core.COIN), /no-vote-now/);
  await wallet.prepareVote(null); // this is still possible
  await until(FIRST + COUNT);
  let info = await wallet.votes();
  assert.deepEqual([info.phase, info.cost, info.nextCost, info.running, info.past.length, BigInt(info.past[0].vote.halve)], ["counted", core.LAUNCH_FEE, core.LAUNCH_FEE / 2n, null, 1, plan.votes]);
  // After the count the coins are ordinary ones again.
  const data = await wallet.refresh(), { plain, ballots } = await wallet.coins();
  assert.deepEqual([data.voting, ballots, wallet.voting, plain.some(coin => coin.ballot)], [{}, [], false, true]);
  await wallet.pay(await wallet.prepare(node, 50n * core.COIN, false), PASSWORD);
  await until(FIRST + CHANGE);
  info = await wallet.votes();
  assert.deepEqual([info.phase, info.cost, (await ask("status")).token_fee], ["waiting", core.LAUNCH_FEE / 2n, 5e8]);
  await assert.rejects(wallet.prepareLaunch(facts, { address: node, fee: 500000001n }), /bad-site/);
  const launch = await wallet.prepareLaunch(facts, { address: node, fee: 270000000n });
  assert.ok(launch.fee >= 5n * core.COIN && launch.fee < 5n * core.COIN + 200000n);
  await wallet.pay(launch, PASSWORD);
  await mine();
  assert.equal((await wallet.refresh()).tokens.get(launch.token), 5n);
  await wallet.pay(await wallet.prepare(node, 0n, true), PASSWORD);
  await mine();
});
