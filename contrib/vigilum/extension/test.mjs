// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// Tests of the extension without a browser: node test.mjs <folder made by build.sh>
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const folder = path.resolve(process.argv[2]);
const core = await import(pathToFileURL(path.join(folder, "core.js")));
await core.loadLibrary(await readFile(path.join(folder, "mldsa.wasm")));
const zero = new Uint8Array(32);

test("several wallets: each in its own place, and the old one is not touched", async () => {
  const { Wallets } = await import(pathToFileURL(path.join(folder, "wallets.js"))), { Wallet } = await import(pathToFileURL(path.join(folder, "wallet.js")));
  const box = {}, area = { // like chrome.storage.local: what goes in and out is a copy
    get: async keys => structuredClone(Object.fromEntries([keys].flat().filter(k => k in box).map(k => [k, box[k]]))),
    set: async items => { Object.assign(box, structuredClone(items)); }, remove: async keys => { for (const k of [keys].flat()) delete box[k]; } };
  const open = async () => { const wallets = new Wallets(area), wallet = new Wallet(wallets); await wallets.open(); return { wallets, wallet, there: await wallet.load() }; };
  const seed = n => new Uint8Array(32).fill(n), names = async w => (await w.wallets.list()).map(x => x.name);
  await new Wallet({ get: async () => box.wallet, set: async state => { box.wallet = structuredClone(state); } }).create(seed(1), "password one"); // made by an older version
  const old = JSON.stringify(box.wallet), first = await open();
  assert.ok(first.there); assert.deepEqual(Object.keys(box), ["wallet"]); assert.deepEqual(await names(first), ["Wallet 1"]);
  const second = await open();
  await second.wallets.add(second.wallet, () => second.wallet.create(seed(2), "password two"));
  assert.deepEqual(await names(second), ["Wallet 1", "Wallet 2"]);
  assert.equal(JSON.stringify(box.wallet), old);
  // Two windows with another wallet each: a new address is written in the right place.
  const address = second.wallet.state.addresses[0][0];
  assert.equal(await second.wallet.newAddress(), address);
  assert.equal(JSON.stringify(box.wallet), old);
  await first.wallet.newAddress();
  assert.deepEqual([box.wallet.next[0], box[second.wallets.mine.key].next[0]], [1, 1]);
  assert.notEqual(box.wallet.addresses[0][0], address);
  assert.equal(await core.unlock(box.wallet.vault, "password two"), null);
  assert.deepEqual(await core.unlock(box.wallet.vault, "password one"), seed(1));
  assert.deepEqual(await core.unlock(box[second.wallets.mine.key].vault, "password two"), seed(2));
  assert.equal((await open()).wallet.state.addresses[0][0], address); // the newest is open, and the choice stays
  await second.wallets.use("wallet");
  assert.equal((await open()).wallets.mine.name, "Wallet 1");
  assert.equal(second.wallets.mine.name, "Wallet 2");
  // What fails or is there already changes nothing.
  const before = JSON.stringify(box), state = second.wallet.state;
  await assert.rejects(second.wallets.add(second.wallet, () => second.wallet.create(seed(1), "password three")), /have-wallet/);
  await assert.rejects(second.wallets.add(second.wallet, async () => { await second.wallet.create(seed(3), "password three"); throw new Error("no-server"); }), /no-server/);
  assert.equal(JSON.stringify(box), before); assert.equal(second.wallet.state, state); assert.equal(second.wallets.mine.name, "Wallet 2");
  for (const bad of ["", "  ", "Wallet 1", "x".repeat(25), "\u202e"]) await assert.rejects(second.wallets.rename(bad), /bad-name/);
  await second.wallets.rename("  Mining\n money ");
  assert.deepEqual(await names(second), ["Wallet 1", "Mining money"]);
  // Two windows that add at the same moment.
  const [a, b] = [await open(), await open()];
  await a.wallets.add(a.wallet, async () => { await a.wallet.create(seed(4), "password four"); await b.wallets.add(b.wallet, () => b.wallet.create(seed(5), "password five")); });
  assert.equal((await names(a)).length, 4);
  for (const w of [a, b, second, await open()]) assert.ok(await core.unlock(box[w.wallets.mine.key].vault, w === a ? "password four" : w === b ? "password five" : w === second ? "password two" : "password four"));
  // Remove: only that one goes away.
  assert.equal(await second.wallets.remove(), 3);
  assert.ok(!(second.wallets.mine.key in box) && box.wallet);
  assert.equal(await a.wallets.remove(), 2); assert.equal(await b.wallets.remove(), 1);
  const last = await open();
  assert.equal(last.wallet.state.addresses[0][0], JSON.parse(old).addresses[0][0]);
  assert.equal(await last.wallets.remove(), 0);
  assert.deepEqual(box, {});
  assert.equal((await open()).there, false);
});
test("the most that fits in a pool: everything of what is scarce, and never more than there is", () => {
  let seed = 7;
  const some = n => { seed = (seed * 48271) % 2147483647; return BigInt(seed % n + 1); }, seen = { units: 0, coins: 0 };
  for (let i = 0; i < 300; ++i) {
    const pool = { coins: some(1e9) * 10n ** (some(5) - 1n), units: some(1e9) * 10n ** (some(8) - 1n), shares: 10n ** 9n };
    const plain = Array.from({ length: Number(some(12)) }, () => ({ value: some(2e9) })), all = plain.reduce((n, c) => n + c.value, 0n);
    const tokens = Array.from({ length: Number(some(4)) }, () => ({ value: core.DUST, token: { id: "a", units: some(1e9) * 10n ** (some(6) - 1n) } })), units = tokens.reduce((n, c) => n + c.token.units, 0n);
    const plan = coins => core.chooseOrder(plain, tokens, "a", core.unitsFor(pool, coins), coins, { kind: "add" });
    let found;
    try { found = core.mostToAdd(pool, plain, tokens, "a"); } catch (e) { assert.match(e.message, /not-enough/); assert.throws(() => plan(1n)); continue; }
    ++seen[found.scarce];
    const { chosen, fee, change, outputs } = plan(found.coins);
    assert.ok(found.units <= units && found.coins + fee <= all + core.DUST * BigInt(tokens.length));
    assert.equal(chosen.reduce((n, c) => n + c.value, 0n), outputs.reduce((n, o) => n + o.value, 0n) + fee + change);
    assert.throws(() => plan(found.coins + 1n), found.scarce === "units" ? /not-enough-tokens/ : /not-enough|too-many/);
    if (found.scarce === "units") assert.equal(found.units * pool.coins / pool.units, found.coins); // typing the units gives the same coins
  }
  assert.ok(seen.units > 20 && seen.coins > 20, JSON.stringify(seen));
  assert.throws(() => core.mostToAdd({ coins: 5n, units: 5n }, [{ value: 10n ** 9n }], [], "a"), /not-enough-tokens/);
});
test("words: official BIP39 vectors and mistakes", async () => {
  const zeros = "abandon ".repeat(23);
  for (const [seed, words] of [["00".repeat(32), zeros + "art"],
    ["7f".repeat(32), "legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title"],
    ["f585c11aec520db57dd353c69554b21a89b20fb0650966fa0a9d6f74fd989d8f", "void come effort suffer camp survey warrior heavy shoot primary clutch crush open amazing screen patrol group space point ten exist slush involve unfold"]]) {
    assert.equal(await core.seedToWords(core.fromHex(seed)), words);
    assert.equal(core.toHex(await core.wordsToSeed("  " + words.toUpperCase().replace(" ", " \n "))), seed);
  }
  for (const bad of [zeros + "abandon", zeros, zeros + "art art", zeros + "vigilum", ""]) assert.equal(await core.wordsToSeed(bad), null);
});
test("keys and addresses are those of the node (src/test/vigilum_mldsa_tests.cpp)", async () => {
  assert.equal(core.toHex(await core.deriveSeed(zero, false, 0)), "a05d8be75e9af0ddd48fd683cc5ce4a74970d739194e7fd6c0a97a39ebc131cd");
  assert.equal(await core.deriveAddress(zero, false, 0, "vglm"), "vglm1qykmufsvyfxyl89uv8ty0kv5g38483qgyyvt2s6r7hkfewhekfw6q6uy4l9");
  assert.equal(await core.deriveAddress(zero, false, 1, "vglm"), "vglm1qy6eq49zmwldfw7lekeyddxruwymdj0swt3swl7r44nqmgxcgvyksfct073");
  assert.equal(await core.deriveAddress(zero, true, 0, "vglm"), "vglm1q5kea2ujrsda9uv9a7khx7staaga2xh8fpw9m732xyxav5cd6fmnqsgs62z");
});
test("addresses: every wrong letter is noticed", async () => {
  const address = await core.deriveAddress(zero, false, 0);
  assert.equal(core.encodeAddress(core.decodeAddress(address)), address);
  assert.ok(core.decodeAddress(address.toUpperCase()));
  for (let i = 0; i < address.length; ++i) {
    for (const letter of "qp7l1") if (letter !== address[i]) assert.equal(core.decodeAddress(address.slice(0, i) + letter + address.slice(i + 1)), null);
  }
  for (const bad of ["", "tvglm1", address.slice(1), address + "q", "T" + address.slice(1), "vglm1qykmufsvyfxyl89uv8ty0kv5g38483qgyyvt2s6r7hkfewhekfw6q6uy4l9"]) assert.equal(core.decodeAddress(bad), null);
});
test("password: only the right one opens the seed, and damage is noticed", async () => {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const vault = await core.lock(seed, "correct horse");
  assert.ok(!JSON.stringify(vault).includes(core.toHex(seed)));
  assert.deepEqual(await core.unlock(vault, "correct horse"), seed);
  assert.equal(await core.unlock(vault, "Correct horse"), null);
  assert.equal(await core.unlock({ ...vault, data: "00" + vault.data.slice(2) }, "correct horse"), null);
  await assert.rejects(core.lock(seed, "short"), /short-password/);
});
test("amounts", () => {
  for (const [text, units] of [["1", 100000000n], ["1,5", 150000000n], ["0.00000001", 1n], [" 54000000 ", 5400000000000000n]]) assert.equal(core.parseAmount(text), units);
  for (const bad of ["", "0", "-1", "1e3", "1.123456789", "54000000.1", "1.000,5", "abc", "1,"]) assert.equal(core.parseAmount(bad), null);
});
test("choosing coins: nothing is lost and the fee is at least the minimum", () => {
  const coin = value => ({ value: BigInt(value) });
  for (let round = 0; round < 2000; ++round) {
    const coins = Array.from({ length: 1 + Math.floor(Math.random() * 30) }, () => coin(12000 + Math.floor(Math.random() * 10 ** (4 + Math.random() * 6))));
    const amount = BigInt(12000 + Math.floor(Math.random() * 1e10));
    const all = round % 3 === 0, faster = round % 2 === 0;
    let plan;
    try { plan = core.choose(coins, amount, all, faster); } catch (e) { assert.match(e.message, /^(not-enough|too-many-coins)$/); continue; }
    const fee = core.minimumFee(plan.chosen.length, plan.change ? [{}, {}] : [{}]) * (faster ? 2n : 1n);
    assert.equal(plan.chosen.reduce((sum, c) => sum + c.value, 0n), plan.amount + plan.fee + plan.change);
    assert.ok(plan.fee >= fee && plan.fee < fee + core.DUST + (faster ? 860n : 430n) && plan.chosen.length <= core.MAX_INPUTS);
    assert.ok(plan.change === 0n || plan.change >= core.DUST);
    if (!all) assert.equal(plan.amount, amount);
  }
  assert.throws(() => core.choose([], 0n, true), /not-enough/);
  assert.throws(() => core.choose([coin(1e9)], 11999n), /too-small/);
});
test("combining small receipts: nothing is lost, and only when it helps", () => {
  const coin = value => ({ value: BigInt(value) }), sum = list => list.reduce((total, c) => total + c.value, 0n), many = (n, value) => Array.from({ length: n }, () => coin(value));
  assert.deepEqual([26, 50, 51, 100, 500, 501, 9000].map(n => { const { parts, before, after } = core.chooseCombine(many(n, 150000000)); return [parts.length, before, after]; }), [[1, 26, 2], [2, 50, 2], [2, 51, 3], [4, 100, 4], [20, 500, 20], [20, 501, 21], [20, 9000, 8520]]);
  for (const few of [[], many(25, 1e8), [...many(25, 1e8), ...many(100, 37840)]]) assert.throws(() => core.chooseCombine(few), /nothing-to-combine/);
  for (let round = 0; round < 500; ++round) {
    const coins = Array.from({ length: 26 + Math.floor(Math.random() * 600) }, () => coin(12000 + Math.floor(Math.random() * 10 ** (4 + Math.random() * 6))));
    let plan;
    try { plan = core.chooseCombine(coins); } catch (e) { assert.match(e.message, /nothing-to-combine/); continue; }
    const used = plan.parts.flatMap(part => part.chosen);
    assert.equal(new Set(used).size, used.length); // no receipt twice
    assert.equal(sum(used), plan.amount + plan.fee);
    assert.ok(plan.parts.length <= core.MAX_COMBINE && plan.after < plan.before);
    for (const { chosen, fee, outputs } of plan.parts) assert.ok(chosen.length > 1 && chosen.length <= core.MAX_INPUTS && fee === core.minimumFee(chosen.length, [{}]) && outputs.length === 1 && outputs[0].value >= core.DUST && core.txSize(chosen.length, [{}]) <= 100000);
  }
  // Afterwards much more fits in one payment.
  const small = many(100, 150000000), { parts } = core.chooseCombine(small);
  assert.throws(() => core.choose(small, 90n * core.COIN), /too-many-coins/);
  assert.equal(core.choose(parts.map(part => part.outputs[0]), 90n * core.COIN).chosen.length, 3);
  assert.deepEqual([core.choose(small, 0n, true).left, core.choose(many(25, 1e8), 0n, true).left], [75, 0]);
});
test("choosing coins that vote: nothing is lost, old votes are always replaced", () => {
  const coin = (value, ballot) => ({ value: BigInt(value), ...ballot ? { ballot: { vote: 1, answer: "keep" } } : {} }), sum = (list, key = "value") => list.reduce((total, x) => total + x[key], 0n);
  const many = (most, ballot) => Array.from({ length: Math.floor(Math.random() * most) }, () => coin(200000 + Math.floor(Math.random() * 10 ** (4 + Math.random() * 7)), ballot));
  let failed = 0;
  for (let round = 0; round < 3000; ++round) {
    const held = many(40, true), coins = many(80), answer = round % 5 ? "halve" : null, amount = !answer || round % 7 === 0 ? null : BigInt(100000 + Math.floor(Math.random() * 10 ** (5 + Math.random() * 7)));
    let parts;
    const note = answer && round % 2 ? { note: { question: "ab".repeat(32), answer: 2 } } : null;
    try { parts = core.chooseVote(held, coins, answer && (note || { ballot: { vote: 1, answer } }), amount); } catch (e) {
      ++failed;
      assert.equal(e.message, answer ? "not-enough" : "no-votes");
      assert.ok(!answer || amount === null || sum(held) + sum(coins) < amount + 50000n * 125n);
      continue;
    }
    const chosen = parts.flatMap(part => part.chosen), votes = sum(parts, "votes");
    assert.equal(new Set(chosen).size, chosen.length);
    assert.ok(held.every(c => chosen.includes(c)));
    for (const part of parts) {
      assert.ok(part.chosen.length <= core.MAX_INPUTS);
      assert.equal(sum(part.chosen), part.outputs[0].value + part.fee + part.change);
      assert.equal(part.fee, core.minimumFee(part.chosen.length, [...part.outputs, ...part.change ? [{}] : []]));
      assert.ok(part.outputs[0].value >= core.DUST && (part.change === 0n || part.change >= core.DUST));
      assert.deepEqual(part.outputs[0].ballot, part.votes && !note ? { vote: 1, answer: "halve" } : undefined);
      assert.deepEqual(part.outputs.slice(1), part.votes && note ? [{ value: 0n, ...note }] : []);
    }
    if (amount !== null) assert.ok(votes > amount - core.MIN_VOTE && votes < amount + core.DUST + 1000n);
    if (!answer) assert.deepEqual([votes, chosen.length], [0n, held.length]);
    if (answer && amount === null) assert.equal(chosen.length, held.length + coins.length);
  }
  assert.ok(failed > 10 && failed < 1500);
});
test("transactions: size, fresh randomness, and never a coin of someone else", async () => {
  const seed = await core.deriveSeed(zero, false, 0), address = await core.deriveAddress(zero, false, 0);
  const input = { txid: "ab".repeat(32), n: 1, value: 10n ** 9n, address, seed };
  const outputs = [{ address: await core.deriveAddress(zero, false, 1), value: 5n }];
  const [first, second] = [await core.makeTransaction([input], outputs), await core.makeTransaction([input], outputs)];
  assert.equal(first.hex.length / 2, core.txSize(1, [{}]));
  assert.equal(first.txid, second.txid);
  assert.notEqual(first.hex, second.hex);
  await assert.rejects(core.makeTransaction([{ ...input, address: outputs[0].address }], outputs), /another key/);
});
test("a ballot: the script that the node counts, the size, and no crumbs back", async () => {
  const seed = await core.deriveSeed(zero, false, 0), address = await core.deriveAddress(zero, false, 0), ballot = { vote: 258, answer: "double" }, outputs = [{ address, value: 5n, ballot }];
  const input = { txid: "ab".repeat(32), n: 1, value: 10n ** 9n, address, seed }, { hex } = await core.makeTransaction([input], outputs);
  assert.equal(hex.length / 2, core.txSize(1, outputs));
  assert.ok(hex.includes("2905020100000375" + "0020")); // 41 bytes: a push of vote 258 and answer 3, OP_DROP, and the owner
  await core.makeTransaction([{ ...input, ballot }], outputs); // a ballot can be spent, by its owner
  for (const bad of [{ vote: -1, answer: "keep" }, { vote: 2 ** 31, answer: "keep" }, { vote: 1.5, answer: "keep" }, { vote: 1, answer: "x" }, { vote: 1, answer: "toString" }]) await assert.rejects(core.makeTransaction([input], [{ address, value: 5n, ballot: bad }]), /bad vote/);
  const both = core.minimumFee(1, [{ ballot }, {}]);
  for (const [rest, change] of [[0n, 0n], [core.DUST - 1n, 0n], [core.DUST, core.DUST]]) assert.equal(core.chooseVote([], [{ value: core.COIN + both + rest }], { ballot }, core.COIN)[0].change, change);
});
test("a question for advice: the id of the explorer, the note, and what is refused", async () => {
  // The same question is in test/functional/tool_vigilum_advice.py.
  const both = text => ({ nl: text + " 1 é", en: text + " 1" }), q = { from: "ArcticOwl", start: 210, voting_ends: 215, count: 220, title: both("Title"), text: both("A longer text"), answers: ["Yes", "No", "Other"].map(both) }, id = await core.questionId("regtest", q);
  assert.equal(id, "ab30447972d45923d65f4104a5a5d745fc9e516197b1348e408eb72866453b7b");
  for (const change of [{ from: "X" }, { start: 211 }, { voting_ends: 216 }, { count: 221 }, { title: both("Titel") }, { text: both("x") }, { answers: q.answers.toReversed() }]) assert.notEqual(await core.questionId("regtest", { ...q, ...change }), id);
  assert.notEqual(await core.questionId("testnet", q), id);
  const seed = await core.deriveSeed(zero, false, 0), address = await core.deriveAddress(zero, false, 0), input = { txid: "ab".repeat(32), n: 1, value: 10n ** 9n, address, seed };
  const outputs = [{ address, value: 5n }, { value: 0n, note: { question: id, answer: 2 } }], { hex } = await core.makeTransaction([input], outputs);
  assert.equal(hex.length / 2, core.txSize(1, outputs));
  assert.ok(hex.includes("296a2756474c4d4131" + id + "03"));
  for (const bad of [{ question: "zz", answer: 0 }, { question: id, answer: -1 }, { question: id, answer: 255 }, { question: id, answer: 1.5 }]) await assert.rejects(core.makeTransaction([input], [outputs[0], { value: 0n, note: bad }]), /bad vote/);
  assert.equal(core.text("é😀"), 2);
  for (const bad of ["", " a", "a\n", "a\nb", "a\u202eb", "a\u200bb", "\ud800", 5, null, undefined]) assert.equal(core.text(bad), Infinity);
});
test("locks: the script is that of OP_CHECKLOCKTIMEVERIFY, and the size and fee are right", async () => {
  const seed = await core.deriveSeed(zero, false, 0), until = 1_800_000_000, address = await core.lockedAddress(seed, until);
  const sha = async bytes => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), units = { id: "ab".repeat(32), units: 5n };
  const input = { txid: "ab".repeat(32), n: 1, value: 10n ** 9n, address, seed, lock: until, token: units }, outputs = [{ address: await core.deriveAddress(zero, false, 1), value: 5n, token: units }];
  const { hex } = await core.makeTransaction([input], outputs), script = core.fromHex(hex.slice(-(1323 + 4) * 2, -8));
  assert.deepEqual([...script.slice(0, 10)], [4, 0x00, 0xd2, 0x49, 0x6b, 0xb1, 0x75, 0x4d, 0x20, 0x05]);
  assert.equal(core.encodeAddress(await sha(script)), address);
  assert.equal(hex.slice(-8), "00d2496b"); // the transaction itself is not valid before that moment either
  assert.equal(hex.length / 2, core.txSize(1, outputs) + 7);
  const plan = core.fund([{ value: 10n ** 9n }], [{ value: core.DUST, lock: until }], outputs), size = core.txSize(plan.chosen.length, [...outputs, {}]) + 7;
  assert.equal(plan.fee, core.minimumFee(plan.chosen.length, [...outputs, {}]) + BigInt(7) * (core.minimumFee(1, [{}]) / BigInt(core.txSize(1, [{}]))));
  assert.ok(size > 0);
  await assert.rejects(core.makeTransaction([{ ...input, lock: until + 1 }], outputs), /another key/);
  await assert.rejects(core.makeTransaction([{ ...input, lock: undefined }], outputs), /another key/);
  for (const bad of [0, 499_999_999, 0x80000000, 1.5, NaN, "1800000000"]) await assert.rejects(core.lockedAddress(seed, bad), /bad-lock/);
});
test("locks: when a pool counts as locked", () => {
  const now = 1_800_000_000, day = 86400, state = (...locks) => core.lockState(locks.map(([units, days]) => ({ units: BigInt(units), until: now + days * day })), 1000n, now);
  assert.deepEqual(state(), { part: 0, until: null, forever: false, good: false });
  assert.deepEqual(state([800, 30]), { part: 80, until: now + 30 * day, forever: false, good: true });
  assert.deepEqual(state([799, 300]), { part: 79.9, until: null, forever: false, good: false });
  assert.deepEqual(state([800, 29]), { part: 80, until: now + 29 * day, forever: false, good: false });
  assert.deepEqual(state([500, 300], [300, 40], [200, 1]), { part: 100, until: now + 40 * day, forever: false, good: true });
  // What is at the burn address stays there for ever, also if a real lock ends at the last possible moment.
  const last = core.LOCK_TO, burned = (...locks) => core.lockState(locks.map(([units, until, forever]) => ({ units: BigInt(units), until, forever })), 1000n, now);
  assert.deepEqual(burned([800, last, true]), { part: 80, until: last, forever: true, good: true });
  assert.deepEqual(burned([100, last, false], [800, last, true]), { part: 90, until: last, forever: true, good: true });
  assert.deepEqual(burned([700, last, true], [100, last, false]), { part: 80, until: last, forever: false, good: true });
  assert.deepEqual(burned([500, last, true], [300, now + 40 * day, false]), { part: 80, until: now + 40 * day, forever: false, good: true });
  assert.deepEqual(state([900, 0], [900, -1]), { part: 0, until: null, forever: false, good: false });
});
test("tokens: amounts, launches and choosing", () => {
  for (const [text, decimals, units] of [["1", 0, 1n], ["1,5", 2, 150n], ["0.01", 2, 1n], ["1000000000000000000", 0, 10n ** 18n]]) assert.equal(core.parseUnits(text, decimals), units);
  for (const [text, decimals] of [["1.5", 0], ["0.001", 2], ["0", 2], ["-1", 2], ["1000000000000000001", 0], ["", 2], ["1e3", 2]]) assert.equal(core.parseUnits(text, decimals), null);
  const coins = [5n, 9n, 2n].map((units, n) => ({ n, token: { id: "a", units } })).concat({ n: 9, token: { id: "b", units: 100n } });
  const { chosen, left } = core.chooseTokens(coins, "a", 11n);
  assert.deepEqual([chosen.map(c => c.n), left], [[1, 0], 3n]);
  assert.throws(() => core.chooseTokens(coins, "a", 17n), /not-enough-tokens/);
  assert.throws(() => core.chooseTokens(coins, "a", 0n), /not-enough-tokens/);
});
test("a new token that is not right: say what is wrong and what is possible", () => {
  const good = { symbol: "RHMXS", name: "Richard Maximus", decimals: 8 }, wrong = (change, typed = "1000") => core.launchProblem({ ...good, ...change }, typed);
  assert.equal(wrong({}), null);
  for (const symbol of ["", "ice", "A B", "ABCDEFGHIJK"]) assert.deepEqual(wrong({ symbol }), { code: "bad-symbol" });
  for (const name of ["", "caf\u00e9", "x".repeat(41)]) assert.deepEqual(wrong({ name }), { code: "bad-token-name" });
  for (const typed of ["", "0", "-1", "1e3", "1 000", "1.000.000", "0".repeat(30), "0".repeat(25) + "1"]) assert.deepEqual(wrong({}, typed), { code: "bad-supply" });
  assert.deepEqual(wrong({ decimals: 2 }, "10.000"), { code: "bad-supply" });
  assert.deepEqual(wrong({}, "545454545454"), { code: "many-tokens", tokens: 10n ** 10n, decimals: 6 });
  assert.deepEqual(wrong({ decimals: 0 }, "1" + "0".repeat(17) + "01"), { code: "many-tokens", tokens: 10n ** 18n, decimals: -1 });
  assert.deepEqual(wrong({}, "9".repeat(60)), { code: "many-tokens", tokens: 10n ** 10n, decimals: -1 });
  // What the message advises always works, and one more never does.
  for (let decimals = 0; decimals <= 8; ++decimals) for (const typed of ["1", "10000000000", "10000000001", "545454545454", "999999999999999999", "1000000000000000000", "1000000000000000001"]) {
    const problem = wrong({ decimals }, typed);
    assert.equal(problem === null, core.validLaunch({ ...good, decimals, supply: BigInt(typed) * 10n ** BigInt(decimals) }));
    if (!problem) continue;
    assert.equal(wrong({ decimals }, String(problem.tokens)), null);
    assert.equal(wrong({ decimals }, String(problem.tokens + 1n)).code, "many-tokens");
    if (problem.decimals >= 0) assert.equal(wrong({ decimals: problem.decimals }, typed), null);
    assert.equal(wrong({ decimals: problem.decimals + 1 }, typed)?.code, "many-tokens");
  }
});
test("messages: no code is used twice, and every problem with a new token has one", async () => {
  const codes = [...(await readFile(path.join(folder, "ui.js"), "utf8")).matchAll(/^  "([a-z-]+)": \[/gm)].map(match => match[1]);
  assert.ok(codes.length > 30);
  assert.deepEqual(codes.filter((code, n) => codes.indexOf(code) !== n), []);
  for (const code of ["bad-symbol", "bad-token-name", "bad-supply"]) assert.ok(codes.includes(code), code);
});
test("the burn address: 32 zeros, and nothing is sent there by accident", async () => {
  assert.equal(core.BURN_ADDRESS, "tvglm1q" + "q".repeat(52) + "pamr2k");
  assert.deepEqual(core.decodeAddress(core.BURN_ADDRESS), new Uint8Array(32));
  const { Wallet } = await import(pathToFileURL(path.join(folder, "wallet.js"))), wallet = new Wallet({ get: async () => null, set: async () => {} });
  for (const address of [core.BURN_ADDRESS, core.BURN_ADDRESS.toUpperCase()]) {
    await assert.rejects(wallet.prepare(address, 1n, false), /burn-address/);
    await assert.rejects(wallet.prepareTokens(address, "ab".repeat(32), 1n), /burn-address/);
  }
});
test("a new version: only a later one counts, and nothing that is not a version", () => {
  for (const [offered, mine] of [["0.11.4", "0.11.3"], ["0.12.0", "0.11.9"], ["0.11.10", "0.11.9"], ["1.0", "0.99.99"], ["0.11.3.1", "0.11.3"]]) {
    assert.equal(core.newer(offered, mine), true, offered);
    assert.equal(core.newer(mine, offered), false, offered);
  }
  for (const same of ["0.11.3", "0.11.3.0"]) assert.equal(core.newer(same, "0.11.3"), false);
  for (const bad of [undefined, null, 12, ["9.9"], {}, "", "9", "9.9.9.9.9", "99999.1", "9.9 ", "9.9\n", "<b>9.9</b>", "9.9-beta", "https://9.9"]) assert.equal(core.newer(bad, "0.11.3"), false, String(bad));
});
test("closing the wallet: after a while, with the button, when the browser closes, and each wallet for itself", async () => {
  const { CHOICES, Guard, USUAL } = await import(pathToFileURL(path.join(folder, "guard.js")));
  const area = () => { const box = {}; return { box, get: async k => k in box ? structuredClone({ [k]: box[k] }) : {}, set: async items => { Object.assign(box, structuredClone(items)); }, remove: async k => { delete box[k]; } }; };
  const local = area(), minute = 60000;
  let session = area(), time = 1e12;
  const make = key => new Guard(local, session, () => key, () => time);
  let one = make("wallet"), two = make("wallet-2");
  assert.equal(USUAL, 15);
  assert.equal(await one.open(), false); // also for who had the wallet before this existed
  assert.equal(await one.use(), false); assert.equal(await one.open(), false); // using it does not open it
  await one.unlocked();
  assert.deepEqual([await one.open(), await two.open()], [true, false]); // the other one has another password
  time += 15 * minute - 1; assert.equal(await one.use(), true); // that starts the time again
  time += 15 * minute - 1; assert.equal(await one.open(), true);
  time += 1; assert.equal(await one.open(), false); assert.equal(await one.use(), false); assert.equal(await one.open(), false);
  await one.unlocked(); time -= 1; assert.equal(await one.open(), false); time += 1; // a clock that goes back
  for (const minutes of CHOICES.filter(Boolean)) {
    await one.choose(minutes); assert.equal(await one.minutes(), minutes);
    time += minutes * minute - 1; assert.equal(await one.open(), true); time += 1; assert.equal(await one.open(), false);
  }
  assert.equal(await two.minutes(), USUAL);
  await one.choose(0); time += 1e10; assert.equal(await one.open(), true);
  await two.unlocked(); await one.lock(["wallet", "wallet-2"]);
  assert.deepEqual([await one.open(), await one.use(), await two.open()], [false, false, false]); // the button, also with "never"
  await one.unlocked(); await two.unlocked();
  session = area(); one = make("wallet"); two = make("wallet-2"); // the browser was closed
  assert.deepEqual([await one.open(), await two.open()], [true, false]);
  for (const bad of [-1, 1, 1.5, NaN, "5", null]) await assert.rejects(one.choose(bad), /bad-minutes/);
  local.box.autolock.wallet = 1e9; assert.equal(await one.minutes(), USUAL); // damage does not mean "never"
  await two.choose(5); await two.forget(); assert.deepEqual(Object.keys(local.box.autolock), ["wallet"]); assert.equal(await two.open(), false);
});
test("the name of a logo is a part of an address: nothing else fits in it", () => {
  assert.equal(core.logoName("0123456789abcdef"), "0123456789abcdef");
  for (const bad of [undefined, null, true, 5, "", "0123456789abcde", "0123456789ABCDEF", "0123456789abcdef0", "../../../../evil", "0123456789abcde/", "0123456789abcdef\n", ["0123456789abcdef"]]) assert.equal(core.logoName(bad), null);
});
test("a website can open a vote, but nothing that burns", async () => {
  const background = await readFile(path.join(folder, "background.js"), "utf8"), request = new RegExp(/const REQUEST = \/(.*)\/;/.exec(background)[1]);
  for (const ask of ["ask=burn", "ask=burn&token=" + "ab".repeat(32), "ask=vote&answer=other", "ask=vote&question=1", "ask=vote&question=" + "ab".repeat(32) + "&answer=1"]) assert.ok(!request.test(ask), ask);
  for (const ask of ["ask=vote", "ask=vote&answer=keep", "ask=vote&question=" + "ab".repeat(32), "ask=launch", "ask=buy&token=" + "ab".repeat(32)]) assert.ok(request.test(ask), ask);
});
test("the text about a token: one line, no invisible characters, and only signed by its maker", async () => {
  assert.equal(core.cleanBio("  Ice\n and   snow \u{1F9CA} "), "Ice and snow \u{1F9CA}");
  assert.equal(core.cleanBio("\u{1F9CA}".repeat(280)).length, 560);
  for (const bad of ["a".repeat(281), "abc\u202egnp", "a\u200bb", "a\u0007b", "\ud800"]) assert.throws(() => core.cleanBio(bad), /bad-bio/);
  const seed = new Uint8Array(32).fill(7), master = new Uint8Array(32).fill(8), id = "ab".repeat(32);
  const own = await core.deriveAddress(master, false, 0), key = await core.deriveSeed(master, false, 0);
  const signed = await core.signBio(key, id, own, 1800000000, "Ice");
  assert.deepEqual([signed.public_key.length, signed.signature.length, signed.text], [2624, 4840, "Ice"]);
  await assert.rejects(core.signBio(seed, id, own, 1800000000, "Ice"), /not-founder/);
  const image = new Uint8Array(70000).fill(200), logo = await core.signLogo(key, id, own, 1800000000, image); // larger than what String.fromCharCode() takes at once
  assert.deepEqual([atob(logo.image).length, atob(logo.image).charCodeAt(9)], [70000, 200]);
  await assert.rejects(core.signLogo(seed, id, own, 1800000000, image), /not-founder/);
  assert.notEqual(core.toHex(await core.logoHash(id, own, 1, new Uint8Array())), core.toHex(await core.bioHash(id, own, 1, "")));
  const hashes = await Promise.all([[id, own, 1, "a"], [id, own, 2, "a"], [id, own, 1, "b"], ["cd".repeat(32), own, 1, "a"], [id, own + "q", 1, "a"]].map(x => core.bioHash(...x)));
  assert.equal(new Set(hashes.map(core.toHex)).size, 5);
});
test("pools: nothing for free, and the limit is never above what is expected", () => {
  const some = digits => 1n + BigInt(Math.floor(Math.random() * 10 ** (Math.random() * digits)));
  for (let round = 0; round < 3000; ++round) {
    const pool = { coins: some(14) + 1000n, units: some(15) + 1000n, shares: some(14) + 1000n }, amount = some(13);
    const bought = core.quoteSwap(pool, true, amount), after = { coins: pool.coins + amount, units: pool.units - bought };
    assert.ok(bought < pool.units && after.coins * after.units >= pool.coins * pool.units);
    assert.ok(core.quoteSwap(after, false, bought) <= amount);
    assert.ok(core.lowest(bought, 50) <= bought && core.lowest(bought, 0) === bought);
    const added = core.quoteAdd(pool, amount, some(13));
    if (!added) continue;
    assert.ok(added.coins <= amount);
    const back = core.quoteRemove({ coins: pool.coins + added.coins, units: pool.units + added.units, shares: pool.shares + added.shares }, added.shares);
    assert.ok(back.coins <= added.coins && back.units <= added.units);
  }
});
test("the fee of a site: the same numbers as src/test/vigilum_pool_tests.cpp, and a limit that always holds", async () => {
  const address = await core.deriveAddress(zero, false, 0), site = rate => ({ address, rate });
  for (const [rate, coins, fee] of [[20, 10_000_000_000n, 20_000_000n], [100, core.MAX_SUPPLY, core.MAX_SUPPLY / 100n], [20, 19_999_999n, 0n], [20, 20_000_000n, 40_000n]]) assert.equal(core.siteFee(site(rate), coins), fee);
  assert.equal(core.siteFee(null, core.MAX_SUPPLY), 0n);
  assert.equal(core.beforeSiteFee(null, 12_345n), 12_345n);
  for (let round = 0; round < 20000; ++round) {
    const some = site(1 + Math.floor(Math.random() * 100)), result = 1n + BigInt(Math.floor(10 ** (Math.random() * 15.5)));
    const least = core.beforeSiteFee(some, result);
    for (const more of [0n, 1n, BigInt(Math.floor(Math.random() * 1e5)), BigInt(Math.floor(Math.random() * Number(result)))]) assert.ok(least + more - core.siteFee(some, least + more) >= result);
    assert.ok(least - result <= result / 99n + 40_001n);
  }
  for (const bad of [{ address, rate: 0 }, { address, rate: 101 }, { address, rate: 0.5 }, { address, rate: NaN }, { address, rate: "20" }, { address: address.slice(1), rate: 20 }, { address: "", rate: 20 }, { address: await core.deriveAddress(zero, false, 0, "vglm"), rate: 20 }]) assert.equal(core.validSite(bad), false);
});
test("a new pool: the other amount follows from the price", () => {
  assert.equal(core.unitsAt(core.parseUnits("1850", 8), 54n * core.COIN, 8), 99_900n * core.COIN);
  assert.equal(core.coinsAt(core.parseUnits("1850", 8), 99_900n * core.COIN, 8), 54n * core.COIN);
  assert.equal(core.unitsAt(core.parseUnits("0,5", 8), 3n * core.COIN, 0), 1n);
  for (let round = 0; round < 5000; ++round) {
    const decimals = round % 9, price = 1n + BigInt(Math.floor(10 ** (Math.random() * 15))), coins = 1n + BigInt(Math.floor(10 ** (Math.random() * 14)));
    const units = core.unitsAt(price, coins, decimals);
    assert.ok(units * core.COIN * core.COIN <= coins * price * 10n ** BigInt(decimals) && core.coinsAt(price, units, decimals) <= coins); // never more than you typed
  }
});
test("a wallet that is too fast for the server waits and asks again, and stops after a while", async t => {
  const { Wallet } = await import(pathToFileURL(path.join(folder, "wallet.js"))), wallet = new Wallet({}), real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  t.mock.method(globalThis, "setTimeout", done => queueMicrotask(done));
  let asked = 0, slow = 3;
  globalThis.fetch = async () => ++asked <= slow ? Response.json({ error: "too many requests" }, { status: 429 }) : Response.json({ good: 1 });
  assert.deepEqual(await wallet.ask("status"), { good: 1 });
  assert.equal(asked, 4);
  [asked, slow] = [0, Infinity];
  await assert.rejects(wallet.ask("status"), /too many requests/);
  assert.equal(asked, 11);
});

test("what can be used now: not what was mined just now, not what votes, and an older server still works", async t => {
  const { Wallet } = await import(pathToFileURL(path.join(folder, "wallet.js"))), real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const empty = { balance: 0, pending: [], transactions: [], used: false };
  const ask = async (first, status = {}) => {
    const wallet = new Wallet({ get: async () => null, set: async () => {} });
    wallet.state = { server: "http://localhost:1", addresses: [["a", "b"], []], next: [2, 0] };
    globalThis.fetch = async url => Response.json(url.endsWith("/status") ? { network: "testnet", height: 800, vote: 3, questions: [], ...status } : { ...empty, ...first[url.split("/").pop()] });
    return wallet.refresh();
  };
  const both = await ask({ a: { balance: 1000, young: 600, young_until: 900 }, b: { balance: 50, young: 50, young_until: 850 } });
  assert.deepEqual([both.balance, both.ready, both.young, both.youngUntil], [1050n, 400n, 650n, 850]);
  const votes = await ask({ a: { balance: 1000, young: 600, young_until: 900, ballots: [{ vote: 3, answer: "keep", value: 100 }, { vote: 2, answer: "keep", value: 7 }] } });
  assert.equal(votes.ready, 300n); // a vote of before is an ordinary coin again
  // The button to vote is only there while a vote runs, or a question can be answered.
  for (const [status, votable] of [[{}, true], [{ vote: 0 }, true], [{ vote: null }, false], [{ vote: undefined, questions: undefined }, false], [{ vote: null, questions: ["ab".repeat(32)] }, true], [{ vote: null, questions: ["x", 5, null] }, false]])
    assert.equal((await ask({}, status)).votable, votable, JSON.stringify(status));
  assert.equal((await ask({ a: { balance: 1000, young: 600, young_until: 900, pending: [{ txid: "x", change: -150 }] } })).ready, 250n);
  assert.equal((await ask({ a: { balance: 1000, young: 9999, young_until: 900 } })).ready, 0n); // never below zero, whatever a server says
  const old = await ask({ a: { balance: 1000 } });
  assert.deepEqual([old.ready, old.young, old.youngUntil], [1000n, 0n, null]);
});
