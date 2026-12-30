// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// Tests of the wallet of the extension with a real node: tokens, pools, swaps and a server that lies.
// It needs a regtest node (-regtest -testmldsa) with coins in its wallet, and an explorer (web/server.py) of that node:
//   VIGILUM_CLI="build/bin/vigilum-cli -regtest ..." node test-chain.mjs <folder made by build.sh> <address of the explorer>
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
const has = async (w, id) => (await w.refresh()).tokens.get(id) || 0n;

const seed = crypto.getRandomValues(new Uint8Array(32)), wallet = await make(seed);
for (let i = 0; i < 6; ++i) cli("sendtoaddress", await wallet.newAddress(), 10);
await mine();
let id;

/** Sign and send an order, and compare the outcome with what was expected. */
async function carryOut(order, expected, faster = false) {
  const share = await core.shareId(order.token), before = await wallet.refresh();
  const plan = await wallet.prepareOrder(order, faster);
  await wallet.pay(plan, PASSWORD);
  assert.equal((await wallet.refresh()).orders.length, 1);
  await mine();
  const now = await wallet.refresh();
  const change = key => (now.tokens.get(key) || 0n) - (before.tokens.get(key) || 0n);
  // Coins that are in outputs beside tokens are not in the balance, so allow for the few that move in and out.
  const coins = now.balance - before.balance + plan.fee - expected.coins;
  assert.ok(coins % core.DUST === 0n && coins >= -4n * core.DUST && coins <= 4n * core.DUST, `coins ${coins}`);
  assert.deepEqual([change(order.token), change(share), now.orders.length], [expected.units || 0n, expected.shares || 0n, 0]);
}

test("a new token", async () => {
  const facts = { symbol: "ICE", name: "Ice token (test)", decimals: 3, supply: 5_000_000_000n };
  const plan = await wallet.prepareLaunch(facts);
  assert.ok(plan.fee >= core.LAUNCH_FEE && plan.fee < core.LAUNCH_FEE + 200000n);
  await wallet.pay(plan, PASSWORD);
  await mine();
  id = plan.token;
  assert.equal(await has(wallet, id), facts.supply);
  const known = await wallet.token(id);
  assert.deepEqual([known.symbol, known.name, known.decimals, known.pool], ["ICE", "Ice token (test)", 3, null]);
  for (const bad of [{ symbol: "ice" }, { symbol: "" }, { name: " x" }, { name: "x\u0430" }, { decimals: 9 }, { supply: 0n }, { supply: core.MAX_UNITS + 1n }, { name: "x".repeat(41) }]) await assert.rejects(wallet.prepareLaunch({ ...facts, ...bad }), /bad-launch/);
});
test("the text about a token: only its maker can write it", async () => {
  const text = "Ice from the north \u{1F9CA} <b>not bold</b>", facts = { symbol: "BIO", name: "With a text", decimals: 0, supply: 10n };
  const post = async body => { const r = await fetch(server + "/api/bio", { method: "POST", body: JSON.stringify(body) }); return [r.status, await r.json()]; };
  const shown = async token => (await (await fetch(server + "/api/token/" + token)).json()).bio;
  await assert.rejects(wallet.prepareLaunch(facts, null, "x".repeat(281)), /bad-bio/);
  const plan = await wallet.prepareLaunch(facts, null, " " + text + "\n");
  assert.equal(plan.bio, text);
  await wallet.pay(plan, PASSWORD);
  assert.equal(plan.bioFailed, false); // it is accepted before the launch is in a block
  await mine();
  assert.equal(await shown(plan.token), text);
  const { founder, bio } = await wallet.token(plan.token);
  assert.deepEqual([founder, bio], [plan.chosen[0].address, text]);
  // Somebody else, also with a wallet that lies about who the maker is.
  const other = await make(crypto.getRandomValues(new Uint8Array(32))), own = other.state.addresses[0][0], now = Math.floor(Date.now() / 1000);
  await assert.rejects(other.setBio(plan.token, "stolen", PASSWORD), /not-founder/);
  const theirs = await core.unlock(other.state.vault, PASSWORD), forged = await core.signBio(await core.deriveSeed(theirs, false, 0), plan.token, own, now + 60, "stolen");
  assert.equal((await post(forged))[0], 400);
  // Who got all the tokens is not the maker either.
  await wallet.pay(await wallet.prepareTokens(own, plan.token, 10n), PASSWORD);
  await mine();
  await assert.rejects(other.setBio(plan.token, "bought", PASSWORD), /not-founder/);
  // The maker can, but not with a wrong password, and an old text cannot come back.
  await assert.rejects(wallet.setBio(plan.token, "new", "wrong password"), /wrong-password/);
  const { change, index } = wallet.place(founder), key = await core.deriveSeed(await core.unlock(wallet.state.vault, PASSWORD), change === 1, index);
  const sign = (at, line) => core.signBio(key, plan.token, founder, at, line), first = await sign(now + 100, "first"), second = await sign(now + 101, "second");
  assert.deepEqual(await post(first), [200, { saved: true }]);
  assert.deepEqual(await post(second), [200, { saved: true }]);
  for (const bad of [first, second, { ...second, time: now + 102 }, { ...await sign(now + 103, "x"), text: "y" }, { ...await sign(now + 103, "x"), token: id }, await sign(now + 5000, "from the future"),
    await sign(now + 104, "a\u202eb"), await sign(now + 104, " spaces "), await sign(now + 104, "x".repeat(281)), { ...await sign(now + 104, "x"), more: 1 }, { ...second, time: "9" }, { ...second, signature: "zz" }, [], null]) assert.equal((await post(bad))[0], 400, JSON.stringify(bad)?.slice(0, 150));
  assert.equal((await post({ ...second, token: "00".repeat(32) }))[0], 404);
  assert.equal(await shown(plan.token), "second");
  assert.deepEqual(await post(await sign(now + 105, "")), [200, { saved: true }]); // taking it away
  assert.equal(await shown(plan.token), "");
  // The node: a signature in a transaction is not valid here, and an address must belong to the key.
  const hash = core.toHex(await core.bioHash(plan.token, founder, second.time, second.text)), check = (address, signature, what = hash) => cli("verifymldsa", address, second.public_key, signature, what);
  assert.deepEqual([check(founder, second.signature), check(own, second.signature), check(founder, first.signature), check(founder, second.signature, "00".repeat(32))], [true, false, false, false]);
  const spent = cli("getrawtransaction", (await wallet.pay(await wallet.prepare(cli("getnewaddress"), core.COIN, false), PASSWORD)), 1).vin[0].txinwitness;
  assert.ok(spent.some(part => part.length === 4840));
  await mine();
});
test("the logo of a token: only from its maker, and visible after somebody approved it", async t => {
  const review = process.env.REVIEW;
  if (!review) return t.skip("no page to approve logos");
  const { deflateSync, crc32 } = await import("node:zlib");
  const number = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; }, part = (name, data) => Buffer.concat([number(data.length), Buffer.from(name), data, number(crc32(Buffer.concat([Buffer.from(name), data])))]);
  const picture = ({ size = 128, color = 90, more = [], raw = Buffer.concat(Array.from({ length: size }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 4, color)]))) } = {}) =>
    new Uint8Array(Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), part("IHDR", Buffer.concat([number(size), number(size), Buffer.from([8, 6, 0, 0, 0])])), ...more, part("IDAT", deflateSync(raw)), part("IEND", Buffer.alloc(0))]));
  const { founder } = await wallet.token(id), { change, index } = wallet.place(founder), key = await core.deriveSeed(await core.unlock(wallet.state.vault, PASSWORD), change === 1, index);
  let at = Math.floor(Date.now() / 1000);
  const send = async (image, more = {}) => { const r = await fetch(server + "/api/logo", { method: "POST", body: JSON.stringify({ ...await core.signLogo(key, id, founder, ++at, image), ...more }) }); return r.status; };
  const shown = async () => (await (await fetch(server + "/api/token/" + id)).json()).logo, listed = async () => (await (await fetch(server + "/api/tokens?q=" + id)).json()).tokens[0].logo;
  const page = async () => (await fetch(review)).text(), waiting = async () => (await (await fetch(review + "/waiting")).json()).waiting;
  const decide = async (action, { origin = review, ticket, name, n = 0 } = {}) => {
    const text = await page(), found = [...text.matchAll(/name="ticket" value="(\w+)".*?name="token" value="(\w+)".*?name="name" value="(\w+)"><button name="action" value="(\w+)"/g)].filter(m => m[2] === id && m[4] === action)[n];
    return (await fetch(review + "/decide", { method: "POST", redirect: "manual", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ticket: ticket || found[1], token: id, name: name || found[3], action }) })).status;
  };
  // What is not a picture of the right size, or not signed by the maker.
  const bomb = picture({ raw: Buffer.alloc(50_000_000) }), broken = picture();
  broken[60] ^= 1;
  for (const bad of [picture({ size: 64 }), picture({ raw: Buffer.alloc(100) }), bomb, broken, picture().slice(0, 60), new Uint8Array([1, 2, 3]), new TextEncoder().encode("<svg/>"), picture({ more: [part("PLTE", Buffer.alloc(3))] })]) assert.equal(await send(bad), 400);
  assert.equal(await send(picture(), { image: "!!" }), 400);
  assert.equal(await send(picture(), { image: Buffer.from(picture({ color: 91 })).toString("base64") }), 400);
  assert.equal(await send(picture(), { token: "00".repeat(32) }), 404);
  await assert.rejects((await make(crypto.getRandomValues(new Uint8Array(32)))).setLogo(id, picture(), PASSWORD), /not-founder/);
  assert.equal(await waiting(), 0);
  // It waits. Other text in the file is gone.
  assert.equal(await send(picture({ more: [part("tEXt", Buffer.from("secret place"))] })), 200);
  assert.deepEqual([await shown(), await listed(), await waiting()], [null, null, 1]);
  // Only the page itself can decide.
  assert.equal(await decide("approve", { origin: "http://evil.example" }), 403);
  assert.equal(await decide("approve", { ticket: "00" }), 403);
  assert.equal(await decide("approve", { name: "00" }), 409);
  assert.equal(await shown(), null);
  assert.equal(await decide("approve"), 303);
  const first = await shown();
  assert.match(first, /^[0-9a-f]{16}$/);
  assert.equal(await listed(), first);
  const response = await fetch(`${server}/logo/${id}/${first}`), bytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual([response.status, response.headers.get("content-type"), response.headers.get("x-content-type-options"), bytes.includes("secret place"), bytes.readUInt32BE(16)], [200, "image/png", "nosniff", false, 128]);
  // Another one waits while the first stays. Refused: nothing changes.
  assert.equal(await send(picture({ color: 7 })), 200);
  assert.deepEqual([await shown(), await waiting()], [first, 1]);
  assert.equal(await decide("refuse"), 303);
  assert.deepEqual([await shown(), await waiting()], [first, 0]);
  assert.equal(await send(picture({ color: 7 })), 200);
  assert.equal(await decide("approve"), 303);
  const second = await shown();
  assert.notEqual(second, first);
  assert.equal((await fetch(`${server}/logo/${id}/${first}`)).status, 404);
  assert.equal(await decide("hide"), 303);
  assert.equal(await shown(), null);
  // An old one cannot come back, and the maker can take it away without approval.
  const old = await core.signLogo(key, id, founder, at - 1, picture());
  assert.equal((await fetch(server + "/api/logo", { method: "POST", body: JSON.stringify(old) })).status, 400);
  assert.equal(await send(picture()), 200);
  assert.equal(await decide("approve"), 303);
  assert.equal(await shown(), first);
  assert.equal(await send(new Uint8Array()), 200);
  assert.deepEqual([await shown(), await waiting()], [null, 0]);
});
test("sending tokens: to the node and back", async () => {
  const [to] = [cli("getnewaddress")], plan = await wallet.prepareTokens(to, id, 1_000_000_000n);
  await assert.rejects(wallet.pay(plan, "wrong password"), /wrong-password/);
  await wallet.pay(plan, PASSWORD);
  await mine();
  assert.equal(cli("listtokens").find(token => token.token === id).units, "1000000000");
  cli("sendtoken", await wallet.newAddress(), id, 7);
  await mine();
  assert.equal(await has(wallet, id), 4_000_000_007n);
  await assert.rejects(wallet.prepareTokens(to, id, 4_000_000_008n), /not-enough-tokens/);
  await assert.rejects(wallet.prepareTokens("bcrt1qwrong", id, 1n), /bad-address/);
});
test("a pool: start, buy, sell, add and remove give exactly what was calculated", async () => {
  let quote = core.quoteAdd(null, 5n * core.COIN, 400_000_000n);
  await carryOut({ kind: "add", token: id, amount: 400_000_000n, second: 5n * core.COIN, minimum: quote.shares }, { coins: -5n * core.COIN, units: -400_000_000n, shares: quote.shares });
  const pool = async () => (await wallet.token(id)).pool;
  assert.deepEqual(await pool(), { coins: 5n * core.COIN, units: 400_000_000n, shares: quote.shares + 1000n });
  for (const amount of [1_234_567n, core.COIN]) {
    const got = core.quoteSwap(await pool(), true, amount);
    await carryOut({ kind: "buy", token: id, amount, second: 0n, minimum: got }, { coins: -amount, units: got });
  }
  for (const amount of [99_999n, 50_000_000n]) {
    const got = core.quoteSwap(await pool(), false, amount);
    await carryOut({ kind: "sell", token: id, amount, second: 0n, minimum: got }, { coins: got, units: -amount });
  }
  quote = core.quoteAdd(await pool(), 2n * core.COIN, 300_000_000n);
  await carryOut({ kind: "add", token: id, amount: 300_000_000n, second: 2n * core.COIN, minimum: quote.shares }, { coins: -quote.coins, units: -quote.units, shares: quote.shares });
  // Twice the fee for the bytes, the fixed part of an order once, and the same price.
  for (const [kind, amount] of [["buy", core.COIN / 10n], ["sell", 1_000_000n]]) {
    const got = core.quoteSwap(await pool(), kind === "buy", amount), order = { kind, token: id, amount, second: 0n, minimum: got };
    const slow = await wallet.prepareOrder(order), fast = await wallet.prepareOrder(order, true);
    assert.deepEqual([slow.faster, fast.faster, fast.chosen.length], [false, true, slow.chosen.length]);
    assert.equal(fast.fee, 2n * slow.fee - core.ORDER_FEE);
    assert.deepEqual(fast.outputs, slow.outputs);
    await carryOut(order, kind === "buy" ? { coins: -amount, units: got } : { coins: got, units: -amount }, true);
  }
  const back = core.quoteRemove(await pool(), quote.shares);
  await carryOut({ kind: "remove", token: id, amount: quote.shares, second: back.coins, minimum: back.units }, { ...back, shares: -quote.shares });
});
test("the calculations are those of the node", async () => {
  const { pool } = await wallet.token(id);
  // The node gives an error for a swap that is too small to get anything.
  const node = (...args) => { try { return cli("getpool", id, ...args); } catch (error) { assert.match(error.stderr, /too small/); return {}; } };
  for (let i = 0; i < 25; ++i) {
    const amount = 1n + BigInt(Math.floor(10 ** (1 + Math.random() * 9)));
    const buy = node("coins", amount), sell = node("tokens", amount);
    assert.equal(String(core.quoteSwap(pool, true, amount)), String(buy.get ?? 0), `buy ${amount}`);
    assert.equal(String(core.quoteSwap(pool, false, amount)), String(sell.get ?? 0), `sell ${amount}`);
    if (buy.impact) assert.ok(Math.abs(core.priceImpact(pool, true, amount) - buy.impact) < 1e-6);
  }
});
test("other orders in the same block: the prediction is right", async () => {
  const { pool } = await wallet.token(id), amount = core.COIN / 2n;
  cli("buytoken", id, "0.4", 1);
  cli("selltoken", id, 20_000_000, "0.00000001");
  let waiting;
  do { ({ waiting } = await wallet.token(id)); } while (waiting.length < 2);
  const alone = core.quoteSwap(pool, true, amount), expected = core.quoteSwap(pool, true, amount, waiting);
  assert.notEqual(alone, expected);
  await carryOut({ kind: "buy", token: id, amount, second: 0n, minimum: 1n }, { coins: -amount, units: expected });
});
test("a site gets exactly the fee that was shown, and nothing if the swap fails", async () => {
  const address = cli("getnewaddress"), paid = () => BigInt(Math.round(cli("getreceivedbyaddress", address) * 1e8)), pool = async () => (await wallet.token(id)).pool;
  let total = 0n;
  for (const rate of [1, 20, 100]) {
    const site = { address, rate }, amount = core.COIN / 2n, got = core.quoteSwap(await pool(), true, amount), fee = core.siteFee(site, amount);
    await carryOut({ kind: "buy", token: id, amount, second: 0n, minimum: got, site }, { coins: -amount - fee, units: got });
    assert.equal(paid(), total += fee);
    // The limit is exact: one unit more is refused.
    const units = 30_000_000n, before = core.quoteSwap(await pool(), false, units), off = core.siteFee(site, before), least = core.beforeSiteFee(site, before - off);
    assert.ok(least <= before);
    await carryOut({ kind: "sell", token: id, amount: units, second: 0n, minimum: before + 1n, site }, { coins: 0n });
    assert.equal(paid(), total);
    await carryOut({ kind: "sell", token: id, amount: units, second: 0n, minimum: least, site }, { coins: before - off, units: -units });
    assert.equal(paid(), total += off);
    await carryOut({ kind: "buy", token: id, amount, second: 0n, minimum: core.MAX_UNITS, site }, { coins: 0n });
    assert.equal(paid(), total);
  }
  assert.ok(total > core.COIN / 100n);
  // The node reads the same site and rate from the order as the extension put in it.
  const plan = await wallet.prepareOrder({ kind: "buy", token: id, amount: core.COIN, second: 0n, minimum: 1n, site: { address, rate: 37 } });
  const { order } = cli("getrawtransaction", await wallet.pay(plan, PASSWORD), 1).vout.find(out => out.order);
  assert.deepEqual([order.site, order.site_rate, order.amount], [address, 37, String(core.COIN)]);
  await mine();
  for (const [kind, site] of [["buy", { address, rate: 101 }], ["buy", { address: "bcrt1x", rate: 20 }], ["add", { address, rate: 20 }]]) {
    const wrong = await wallet.prepareOrder({ kind, token: id, amount: 1000n, second: kind === "add" ? 1000n : 0n, minimum: 1n, site });
    await assert.rejects(wallet.pay(wrong, PASSWORD), /bad-site/);
  }
});
test("a site that asks something for a launch gets exactly that", async () => {
  const address = cli("getnewaddress"), site = { address, fee: 540_000_000n }, facts = { symbol: "OWL", name: "Launched at a site", decimals: 0, supply: 5n }, before = await wallet.refresh();
  const plan = await wallet.prepareLaunch(facts, site);
  await wallet.pay(plan, PASSWORD);
  await mine();
  const now = await wallet.refresh();
  assert.equal(now.tokens.get(plan.token), 5n);
  assert.equal(cli("getreceivedbyaddress", address), 5.4);
  assert.equal(before.balance - now.balance, plan.fee + site.fee + core.DUST);
  for (const bad of [{ fee: core.LAUNCH_FEE + 1n }, { fee: core.DUST - 1n }, { fee: 0n }, { fee: 5 }, { address: address.slice(1) }]) await assert.rejects(wallet.prepareLaunch(facts, { ...site, ...bad }), /bad-site/);
});
test("a limit that is not reached: everything comes back", async () => {
  const { pool } = await wallet.token(id), got = core.quoteSwap(pool, true, core.COIN);
  await carryOut({ kind: "buy", token: id, amount: core.COIN, second: 0n, minimum: got + 1n }, { coins: 0n });
  await carryOut({ kind: "sell", token: id, amount: 1_000_000n, second: 0n, minimum: core.COIN }, { coins: 0n });
  const share = await core.shareId(id);
  await carryOut({ kind: "remove", token: id, amount: await has(wallet, share), second: 100n * core.COIN, minimum: 1n }, { coins: 0n });
});
const sleep = ms => new Promise(r => setTimeout(r, ms)), now = () => Math.floor(Date.now() / 1000), ask = async path => (await fetch(server + "/api/" + path)).json();
test("a lock on shares: everybody sees it, nobody can open it early, and afterwards everything comes back", async () => {
  const share = await core.shareId(id), before = await wallet.refresh(), all = before.tokens.get(share), part = all / 2n, until = now() + 240; // long enough for a wallet with many addresses, that has to wait for the server
  for (const bad of [now() - 5, 0x80000000, 1.5]) await assert.rejects(wallet.prepareLock(share, part, bad), /bad-lock/);
  await assert.rejects(wallet.prepareLock(share, all + 1n, until), /not-enough-tokens/);
  await wallet.pay(await wallet.prepareLock(share, part, until), PASSWORD);
  assert.deepEqual((await wallet.token(id)).locks, []); // it counts from the block
  await mine();
  let facts = await wallet.token(id), data = await wallet.refresh();
  assert.deepEqual(facts.locks, [{ until, units: part, forever: false }]);
  assert.equal(facts.pool.shares > part, true);
  const [lock] = data.locks;
  assert.deepEqual([data.tokens.get(share), data.locks.length, lock.token, lock.units, lock.until], [all - part, 1, share, part, until]);
  const page = await ask("address/" + lock.address);
  assert.deepEqual([page.until, page.tokens], [until, [{ token: share, units: String(part) }]]);
  // The node refuses it before the moment, also if the wallet says something else about the moment.
  await assert.rejects(wallet.prepareUnlock(lock).then(plan => wallet.pay(plan, PASSWORD)), /not-yet/);
  await assert.rejects(wallet.prepareUnlock({ ...lock, until: until - 20 }).then(plan => wallet.pay(plan, PASSWORD)), /another key/);
  const remove = { kind: "remove", token: id, amount: all, second: 1n, minimum: 1n };
  await assert.rejects(wallet.prepareOrder(remove), /not-enough-tokens/);
  // Swaps go on.
  await carryOut({ kind: "buy", token: id, amount: core.COIN / 10n, second: 0n, minimum: 1n }, { coins: -core.COIN / 10n, units: core.quoteSwap(facts.pool, true, core.COIN / 10n) });
  // The 24 words are enough to find it, and a block that is replaced takes it away and brings it back.
  const again = await make(await core.wordsToSeed(await core.seedToWords(seed)), true);
  assert.deepEqual((await again.refresh()).locks, (await wallet.refresh()).locks);
  const tip = cli("getblockcount"), hash = cli("getblockhash", tip - 1);
  cli("invalidateblock", hash);
  for (let i = 0; i < 100 && (await ask("status")).height >= tip - 1; ++i) await sleep(50);
  assert.deepEqual((await ask("token/" + id)).locks, []);
  cli("reconsiderblock", hash);
  for (let i = 0; i < 100 && (await ask("status")).height < tip; ++i) await sleep(50);
  assert.deepEqual((await wallet.token(id)).locks, [{ until, units: part, forever: false }]);
  while (now() <= until) await sleep(500);
  assert.deepEqual((await ask("token/" + id)).locks, []);
  await mine(12); // the chain looks at the middle of the last 11 blocks
  const plan = await again.prepareUnlock((await again.refresh()).locks[0]);
  await again.pay(plan, PASSWORD);
  assert.equal((await wallet.refresh()).locks.length, 0); // already on its way
  await mine();
  data = await wallet.refresh();
  assert.deepEqual([data.tokens.get(share), data.locks], [all, []]);
});
test("a lock that is not real is not shown", async () => {
  const share = await core.shareId(id), until = now() + 90 * 86400, half = (await has(wallet, share)) / 2n, address = await wallet.newAddress(), little = Buffer.alloc(4);
  little.writeUInt32LE(until);
  // The record says it is locked, but the shares go to an ordinary address.
  const plan = await wallet.prepareLock(share, half, until), locked = plan.outputs[0];
  plan.outputs[0] = { value: locked.value, token: locked.token, address };
  const txid = await wallet.pay(plan, PASSWORD);
  await mine();
  assert.equal((await ask("tx/" + txid)).outputs.find(o => o.lock)?.lock, until);
  assert.deepEqual([(await wallet.token(id)).locks, (await wallet.refresh()).locks, (await ask("address/" + address)).until], [[], [], null]);
  // A record with another moment than the one in the lock.
  const other = await wallet.prepareLock(share, 1000n, now() + 5);
  other.outputs[1].record = until;
  await wallet.pay(other, PASSWORD);
  await mine();
  assert.deepEqual((await wallet.token(id)).locks, []);
  // A record that is too short, or a height, by somebody else.
  for (const data of ["VGLML1", "VGLML1" + "\u0001\u0000\u0000\u0000", "VGLML1xxxxx"]) {
    const raw = cli("createrawtransaction", "[]", JSON.stringify([{ data: Buffer.from(data, "latin1").toString("hex") }, { [cli("getnewaddress")]: 1 }]));
    cli("sendrawtransaction", cli("signrawtransactionwithwallet", cli("fundrawtransaction", raw).hex).hex);
  }
  await mine();
  assert.ok((await ask("status")).height === cli("getblockcount"));
  // A real one, of most of the pool.
  await wallet.pay(await wallet.prepareLock(share, await has(wallet, share), until), PASSWORD);
  await mine();
  const facts = await wallet.token(id), [item] = (await ask("tokens?q=" + id)).tokens;
  assert.deepEqual([facts.locks.length, facts.locks[0].until, item.locks[0].units], [1, until, String(facts.locks[0].units)]);
  assert.equal((await ask("token/" + id)).share_holders[0].until, until);
});
test("a server that lies about tokens or coins cannot make you lose them", async () => {
  const real = globalThis.fetch;
  const lie = async (change, attempt) => {
    globalThis.fetch = async (url, options) => {
      const response = await real(url, options);
      if (!/\/coins$/.test(url) || !response.ok) return response; // the server can also say that it is too much
      return new Response(JSON.stringify(change(await response.json())), { status: 200 });
    };
    try { await assert.rejects(attempt(), error => { assert.match(error.message, /script|signature|token|not-enough|verify|missing/i); return true; }); } finally { globalThis.fetch = real; }
  };
  const to = cli("getnewaddress"), before = await wallet.refresh();
  const send = () => wallet.prepare(to, core.COIN / 10n, false).then(plan => wallet.pay(plan, PASSWORD));
  const sendAll = () => wallet.prepare(to, 0n, true).then(plan => wallet.pay(plan, PASSWORD));
  const tokens = amount => () => wallet.prepareTokens(to, id, amount).then(plan => wallet.pay(plan, PASSWORD));
  // Tokens as ordinary coins, so that they would be thrown away.
  await lie(answer => ({ coins: [...answer.coins, ...answer.tokens.map(({ token, units, ...coin }) => coin)], tokens: [] }), sendAll);
  // Fewer tokens in a coin than there are, or more, or of another kind.
  await lie(answer => ({ ...answer, tokens: answer.tokens.map(coin => ({ ...coin, units: String(BigInt(coin.units) - 1n) })) }), tokens(1000n));
  await lie(answer => ({ ...answer, tokens: answer.tokens.map(coin => ({ ...coin, units: String(BigInt(coin.units) * 2n) })) }), tokens(1000n));
  await lie(answer => ({ ...answer, tokens: answer.tokens.map(coin => ({ ...coin, token: id })) }), async () => tokens((await has(wallet, id)) + 1n)());
  // Fewer coins, so that the rest would go to a miner.
  await lie(answer => ({ ...answer, coins: answer.coins.map(coin => ({ ...coin, value: coin.value - 50000 })) }), send);
  await mine();
  const now = await wallet.refresh();
  assert.deepEqual([now.balance, [...now.tokens]].toString(), [before.balance, [...before.tokens]].toString());
});
test("a server with a strange token", async () => {
  const real = globalThis.fetch;
  for (const change of [{ symbol: "<b>" }, { symbol: "\u202eICE" }, { decimals: 30 }, { decimals: -1 }, { decimals: "2" }, { supply: "0" }, { supply: "1.5" }, { supply: undefined }]) {
    globalThis.fetch = async (...args) => new Response(JSON.stringify({ ...await (await real(...args)).json(), ...change }));
    try { await assert.rejects(wallet.token(id), /no-server/); } finally { globalThis.fetch = real; }
  }
  for (const bad of ["", "x", "0".repeat(64), "../status"]) await assert.rejects(wallet.token(bad), /bad-token/);
});
test("a faster payment goes first in the block, and the extra part is for the miner", async () => {
  const quick = await make(crypto.getRandomValues(new Uint8Array(32))), to = cli("getnewaddress"), list = {}, sent = [];
  for (let i = 0; i < 6; ++i) list[await quick.newAddress()] = 1.5;
  cli("sendmany", "", JSON.stringify(list));
  await mine(2);
  const block = () => cli("getblock", cli("getbestblockhash"), 2), paid = () => block().tx[0].vout.reduce((sum, out) => sum + Math.round(out.value * 1e8), 0), alone = paid();
  let extra = 0n;
  for (const faster of [false, false, false, true]) {
    const plan = await quick.prepare(to, core.COIN / 10n, false, faster), least = core.minimumFee(plan.chosen.length, [{}, {}]);
    assert.deepEqual([plan.fee, plan.faster], [faster ? 2n * least : least, faster]);
    extra += plan.fee - least;
    sent.push(await quick.pay(plan, PASSWORD));
  }
  await mine();
  const ids = block().tx.map(tx => tx.txid);
  assert.equal(ids[1], sent[3]); // it was sent last
  assert.deepEqual([...ids.slice(1)].sort(), [...sent].sort());
  assert.equal(BigInt(paid() - alone), extra);
  const all = await quick.prepare(to, 0n, true, true);
  await quick.pay(all, PASSWORD);
  await mine();
  assert.equal((await quick.refresh()).balance, 0n);
  const [slow, fast] = [await wallet.prepareTokens(to, id, 1n), await wallet.prepareTokens(to, id, 1n, true)];
  assert.ok(slow.chosen.length === fast.chosen.length && fast.fee === 2n * slow.fee);
  await wallet.pay(fast, PASSWORD);
  await mine();
});
test("small receipts are combined: the same balance minus the fee, and then a large payment fits", async () => {
  const small = await make(crypto.getRandomValues(new Uint8Array(32))), to = cli("getnewaddress"), COUNT = 60;
  const receive = async count => { const list = {}; for (let i = 0; i < count; ++i) list[await small.newAddress()] = 1.5; cli("sendmany", "", JSON.stringify(list)); await mine(); };
  await receive(25);
  await assert.rejects(small.prepareCombine(), /nothing-to-combine/);
  await receive(COUNT - 25);
  const before = await small.refresh();
  assert.equal(before.balance, BigInt(COUNT) * 150000000n);
  await assert.rejects(small.prepare(to, 80n * core.COIN, false), /too-many-coins/);
  assert.equal((await small.prepare(to, 0n, true)).left, COUNT - core.MAX_INPUTS);
  const plan = await small.prepareCombine(), steps = [];
  assert.deepEqual([plan.parts.length, plan.before, plan.after], [3, COUNT, 3]);
  await assert.rejects(small.pay(plan, "wrong password"), /wrong-password/);
  await small.pay(plan, PASSWORD, (part, all) => steps.push([part, all]));
  assert.deepEqual(steps, [[1, 3], [2, 3], [3, 3]]);
  // Before the block: nothing is combined twice, and a payment with all of it has to wait.
  await assert.rejects(small.prepareCombine(), /nothing-to-combine/);
  await assert.rejects(small.prepare(to, 80n * core.COIN, false).then(p => small.pay(p, PASSWORD)), /wait-block/);
  await mine();
  assert.equal((await small.refresh()).balance, before.balance - plan.fee);
  const pay = await small.prepare(to, 80n * core.COIN, false);
  assert.equal(pay.chosen.length, 3);
  await small.pay(pay, PASSWORD);
  await mine();
  assert.equal(cli("getreceivedbyaddress", to), 80);
  assert.equal((await small.refresh()).balance, before.balance - plan.fee - pay.fee - 80n * core.COIN);
});
test("combining stops halfway: a clear message, and nothing is lost", async () => {
  const small = await make(crypto.getRandomValues(new Uint8Array(32))), list = {}, real = globalThis.fetch;
  for (let i = 0; i < 40; ++i) list[await small.newAddress()] = 0.5;
  cli("sendmany", "", JSON.stringify(list));
  await mine();
  const plan = await small.prepareCombine();
  let sent = 0;
  globalThis.fetch = async (url, options) => { if (/\/tx$/.test(url) && ++sent === 2) throw new Error("gone"); return real(url, options); };
  try { await assert.rejects(small.pay(plan, PASSWORD), /part-combined/); } finally { globalThis.fetch = real; }
  await mine();
  assert.equal((await small.refresh()).balance, 20n * core.COIN - plan.parts[0].fee);
});
test("burning tokens and shares: exactly that much, seen by everybody, and the pool stays", async () => {
  const facts = { symbol: "BRN", name: "To burn", decimals: 2, supply: 1_000_000n }, launch = await wallet.prepareLaunch(facts), token = launch.token;
  await wallet.pay(launch, PASSWORD);
  await mine();
  await wallet.pay(await wallet.prepareOrder({ kind: "add", token, amount: 400_000n, second: core.COIN / 2n, minimum: 1n }), PASSWORD);
  await mine();
  const share = await core.shareId(token), shares = await has(wallet, share), before = await wallet.token(token);
  assert.deepEqual([before.burned, before.locks], [0n, []]);
  await assert.rejects(wallet.prepareBurn(token, 600_001n), /not-enough-tokens/);
  const plan = await wallet.prepareBurn(token, 123_456n);
  assert.deepEqual([plan.outputs[0].address, plan.outputs[0].token.units, plan.outputs[1].token.units], [core.BURN_ADDRESS, 123_456n, 476_544n]);
  await wallet.pay(plan, PASSWORD);
  await mine();
  await wallet.pay(await wallet.prepareBurn(share, shares), PASSWORD);
  await mine();
  const now = await wallet.token(token), state = core.lockState(now.locks, now.pool.shares);
  assert.deepEqual([await has(wallet, token), await has(wallet, share)], [476_544n, 0n]);
  assert.deepEqual([now.burned, now.supply, now.pool], [123_456n, 1_000_000n, before.pool]);
  assert.deepEqual([state.forever, state.good], [true, true]);
  // The pool still works, and the rest can be burned too.
  await wallet.pay(await wallet.prepareOrder({ kind: "buy", token, amount: core.COIN / 100n, second: 0n, minimum: 1n }), PASSWORD);
  await mine();
  const rest = await has(wallet, token);
  assert.ok(rest > 476_544n);
  await wallet.pay(await wallet.prepareBurn(token, rest), PASSWORD);
  await mine();
  assert.deepEqual([await has(wallet, token), (await wallet.token(token)).burned], [0n, 123_456n + rest]);
});
test("coins that voted with another wallet are not stuck", async () => {
  const voter = await make(crypto.getRandomValues(new Uint8Array(32)));
  cli("sendtoaddress", await voter.newAddress(), 2);
  await mine();
  const output = { value: core.COIN, ballot: { vote: 0, answer: "keep" } }, plan = { outputs: [output], ...core.fund((await voter.coins()).plain, [], [output]) };
  await voter.pay(plan, PASSWORD);
  await mine();
  const { balance, ready } = await voter.refresh();
  assert.deepEqual([balance, ready], [2n * core.COIN - plan.fee, balance]);
  await voter.pay(await voter.prepare(cli("getnewaddress"), 0n, true), PASSWORD);
  await mine();
  assert.equal((await voter.refresh()).balance, 0n);
});
test("24 words bring back the tokens too", async () => {
  const again = await make(await core.wordsToSeed(await core.seedToWords(seed)), true);
  const [a, b] = [await wallet.refresh(), await again.refresh()];
  assert.equal(a.balance, b.balance);
  assert.equal(a.tokens.size, 2); // the token and the token launched at a site; the shares are locked
  assert.equal(b.locks.length, 1);
  assert.deepEqual(a.locks, b.locks);
  assert.deepEqual(new Map([...a.tokens].sort()), new Map([...b.tokens].sort()));
});
