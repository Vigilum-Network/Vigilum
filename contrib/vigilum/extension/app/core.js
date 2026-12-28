// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// Keys, addresses and transactions. All cryptography comes from mldsa-native (the library that the node
// uses, as WebAssembly) and from the browser itself (WebCrypto: SHA-256, HKDF, PBKDF2 and AES-GCM).
import { WORDS } from "./words.js";

export const NETWORK = "tvglm";
export const COIN = 100000000n;
export const MAX_SUPPLY = 54000000n * COIN;
export const FEE_RATE = 10n; // units per byte: a consensus rule, so never taken from a server
export const DUST = 12000n; // smaller outputs cost more than they are worth, and nodes refuse them
export const MAX_INPUTS = 25; // nodes pass on transactions of at most 100,000 bytes
export const MAX_COMBINE = 20; // transactions at once, when small receipts are combined
export const LAUNCH_FEE = 10n * COIN; // on top of the normal fee for a new token: also a consensus rule. Votes can make it less
export const MIN_LAUNCH_FEE = COIN / 100n; // but never less than this
export const MIN_VOTE = COIN / 1000n;
export const ORDER_FEE = 3800n; // on top of the normal fee for an order: its place in the settlement
export const MAX_UNITS = 10n ** 18n; // of one token
export const MATURITY = 720; // blocks before a mined coin can be spent
export const PASSWORD_LENGTH = 10;
const ITERATIONS = 1000000;
const encoder = new TextEncoder();

// --- Bytes ---
export const toHex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
export const fromHex = hex => {
  if (!/^([0-9a-f]{2})*$/.test(hex)) throw new Error("bad hex");
  return Uint8Array.from(hex.match(/../g) || [], b => parseInt(b, 16));
};
export function concat(...parts) {
  const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) { result.set(part, at); at += part.length; }
  return result;
}
function little(value, size) {
  let rest = BigInt(value);
  if (rest < 0n || rest >= 1n << BigInt(8 * size)) throw new Error("number does not fit");
  return Uint8Array.from({ length: size }, () => { const byte = Number(rest & 255n); rest >>= 8n; return byte; });
}
const compact = size => size < 253 ? little(size, 1) : size < 65536 ? concat([253], little(size, 2)) : concat([254], little(size, 4));
const prefixed = bytes => concat(compact(bytes.length), bytes);
const sha256 = async (...parts) => new Uint8Array(await crypto.subtle.digest("SHA-256", concat(...parts)));
async function tagged(tag, ...parts) {
  const hash = await sha256(encoder.encode(tag));
  return sha256(hash, hash, ...parts);
}

// --- ML-DSA-44 ---
let wasm;
export async function loadLibrary(bytes) {
  wasm = (await WebAssembly.instantiate(bytes, {})).instance.exports;
}
const memory = (pointer, size) => new Uint8Array(wasm.memory.buffer, pointer, size);
function withKey(seed, use) {
  if (seed.length !== 32) throw new Error("bad seed");
  try {
    memory(wasm.seed(), 32).set(seed);
    if (wasm.make_key() !== 0) throw new Error("could not make the key");
    return use(memory(wasm.public_key(), 1312).slice());
  } finally {
    wasm.wipe();
  }
}
const publicKey = seed => withKey(seed, key => key);
/** Signs, and checks the result. A signature of a message is never valid in a transaction, and the other way around. */
const sign = (seed, hash, message = false) => withKey(seed, () => {
  memory(wasm.message(), 32).set(hash);
  crypto.getRandomValues(memory(wasm.randomness(), 32));
  if ((message ? wasm.sign_message() : wasm.sign()) !== 0) throw new Error("could not sign");
  return memory(wasm.signature(), 2420).slice();
});

// --- Recovery words and keys: the same as in the wallet of the node (src/mldsakey.cpp) ---
export async function seedToWords(seed) {
  const data = concat(seed, (await sha256(seed)).slice(0, 1));
  const bits = Array.from(data, b => b.toString(2).padStart(8, "0")).join("");
  return bits.match(/.{11}/g).map(group => WORDS[parseInt(group, 2)]).join(" ");
}
/** null if the number of words, a word or the checksum is wrong. */
export async function wordsToSeed(text) {
  const indexes = text.trim().toLowerCase().split(/\s+/).map(word => WORDS.indexOf(word));
  if (indexes.length !== 24 || indexes.includes(-1)) return null;
  const bits = indexes.map(index => index.toString(2).padStart(11, "0")).join("");
  const data = Uint8Array.from(bits.match(/.{8}/g), byte => parseInt(byte, 2));
  const seed = data.slice(0, 32);
  return (await sha256(seed))[0] === data[32] ? seed : null;
}
export async function deriveSeed(master, change, index) {
  const key = await crypto.subtle.importKey("raw", master, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: encoder.encode("Vigilum wallet v1"), info: encoder.encode(`mldsa44/${change ? 1 : 0}/${index}`) }, key, 256));
}
export const LOCK_FROM = 500000000, LOCK_TO = 0x7fffffff; // a lower number would be the height of a block
const LOCK_BYTES = 7;
/** What goes before the script of an address to lock it: <until> OP_CHECKLOCKTIMEVERIFY OP_DROP. until: seconds since 1970. */
function lockUntil(until) {
  if (!Number.isInteger(until) || until < LOCK_FROM || until > LOCK_TO) throw new Error("bad-lock");
  return concat([4], little(until, 4), [0xb1, 0x75]);
}
const lockScript = key => concat([0x4d], little(key.length, 2), key, [0xac]); // <public key> OP_CHECKSIG
export async function deriveAddress(master, change, index, network = NETWORK) {
  return encodeAddress(await sha256(lockScript(publicKey(await deriveSeed(master, change, index)))), network);
}

/** The address for the same key as an ordinary one, that nobody can spend from before a moment. */
export const lockedAddress = async (seed, until, network = NETWORK) => encodeAddress(await sha256(lockUntil(until), lockScript(publicKey(seed))), network);

// --- Addresses (BIP173, witness version 0 with a hash of 32 bytes) ---
const LETTERS = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function checksum(values) {
  let check = 1;
  for (const value of values) {
    const top = check >>> 25;
    check = (check & 0x1ffffff) << 5 ^ value;
    [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((part, i) => { if (top >>> i & 1) check ^= part; });
  }
  return check;
}
const spread = network => [...Array.from(network, c => c.charCodeAt(0) >> 5), 0, ...Array.from(network, c => c.charCodeAt(0) & 31)];
function regroup(values, from, to, pad) {
  let store = 0, bits = 0;
  const result = [];
  for (const value of values) {
    store = (store << from | value) & 0xffff;
    for (bits += from; bits >= to;) { bits -= to; result.push(store >> bits & (1 << to) - 1); }
  }
  if (pad) { if (bits) result.push(store << to - bits & (1 << to) - 1); }
  else if (bits >= from || (store & (1 << bits) - 1)) return null;
  return result;
}
export function encodeAddress(hash, network = NETWORK) {
  const data = [0, ...regroup(hash, 8, 5, true)];
  const check = checksum([...spread(network), ...data, 0, 0, 0, 0, 0, 0]) ^ 1;
  return network + "1" + [...data, ...Array.from({ length: 6 }, (_, i) => check >>> 5 * (5 - i) & 31)].map(v => LETTERS[v]).join("");
}
/** The address of 32 zeros. Nobody can have a key for it, and everybody can see that: it was not made from a key. What goes there is gone. */
export const BURN_ADDRESS = encodeAddress(new Uint8Array(32));
/** The 32-byte hash in an address, or null if it is not a good address of this network. */
export function decodeAddress(text, network = NETWORK) {
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return null;
  text = text.toLowerCase();
  if (!text.startsWith(network + "1")) return null;
  const values = Array.from(text.slice(network.length + 1), c => LETTERS.indexOf(c));
  if (values.length !== 59 || values.includes(-1) || checksum([...spread(network), ...values]) !== 1 || values[0] !== 0) return null;
  const hash = regroup(values.slice(1, -6), 5, 8, false);
  return hash && hash.length === 32 ? Uint8Array.from(hash) : null;
}

// --- Transactions ---
const outputScript = address => {
  const hash = decodeAddress(address);
  if (!hash) throw new Error("bad address");
  return concat([0, 32], hash);
};
const txidBytes = txid => {
  if (!/^[0-9a-f]{64}$/.test(txid)) throw new Error("bad transaction id");
  return fromHex(txid).reverse();
};
/** What the chain does with the id of a token: src/consensus/token.cpp and pool.cpp. */
const tokenHash = async (tag, ...parts) => toHex((await tagged(tag, ...parts)).reverse());
export const newTokenId = input => tokenHash("Vigilum/token", txidBytes(input.txid), little(input.n, 4));
export const shareId = token => tokenHash("Vigilum/share", txidBytes(token));

// The text about a token, written by who launched it. It is not on the chain: a site keeps it, together with the signature.
export const BIO_LENGTH = 280;
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]|\p{Cs}/u; // these can make a text look different from what it is
/** One line, without spaces at the ends. Throws an Error if it is too long or has invisible characters. */
export function cleanBio(text) {
  const line = text.replace(/\s+/g, " ").trim();
  if ([...line].length > BIO_LENGTH || HIDDEN.test(line)) throw new Error("bad-bio");
  return line;
}
export const bioHash = (token, address, time, text) => tagged("Vigilum/bio", txidBytes(token), prefixed(encoder.encode(address)), little(time, 8), encoder.encode(text));
/** seed: of the first coin that the launch spent. The id of the token is made from that coin, so nobody else can sign for it. */
export async function signBio(seed, token, address, time, text) {
  const key = publicKey(seed);
  if (encodeAddress(await sha256(lockScript(key))) !== address) throw new Error("not-founder");
  return { token, time, text, public_key: toHex(key), signature: toHex(sign(seed, await bioHash(token, address, time, text), true)) };
}

export const LOGO_SIZE = 128; // pixels, both ways
export const logoHash = async (token, address, time, image) => tagged("Vigilum/logo", txidBytes(token), prefixed(encoder.encode(address)), little(time, 8), await sha256(image));
/** image: a PNG, or nothing to take the logo away. seed: as in signBio(). */
export async function signLogo(seed, token, address, time, image) {
  const key = publicKey(seed);
  if (encodeAddress(await sha256(lockScript(key))) !== address) throw new Error("not-founder");
  return { token, time, image: btoa(Array.from(image, byte => String.fromCharCode(byte)).join("")), public_key: toHex(key), signature: toHex(sign(seed, await logoHash(token, address, time, image), true)) };
}

/** A site can ask at most 1%: also a consensus rule. rate: in hundredths of a percent. */
export const validSite = ({ address, rate }) => Boolean(decodeAddress(address)) && Number.isInteger(rate) && rate >= 1 && rate <= 100;
/** What a site asks for a launch: a fixed amount, and never more than the chain asks. */
export const validLaunchSite = ({ address, fee }, cost = LAUNCH_FEE) => Boolean(decodeAddress(address)) && typeof fee === "bigint" && fee >= DUST && fee <= cost;
const MIN_SITE_FEE = 40000n;
export const ANSWERS = { halve: 1, keep: 2, double: 3 };
export const ORDERS = { buy: 1, sell: 2, add: 3, remove: 4 };
const SYMBOL = /^[A-Z0-9]{1,10}$/, NAME = /^[!-~]([ -~]{0,38}[!-~])?$/;
export const validLaunch = ({ symbol, name, decimals, supply }) => SYMBOL.test(symbol) && NAME.test(name) &&
  Number.isInteger(decimals) && decimals >= 0 && decimals <= 8 && supply > 0n && supply <= MAX_UNITS;
export const text = value => typeof value === "string" && value.length > 0 && value.trim() === value && !/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}]/u.test(value) ? [...value].length : Infinity;
/** The id of a question for advice, calculated from everything that is shown. The same as question_id() of the explorer.
 *  So a server cannot show one question and let you answer another, and nobody can change a question afterwards. */
export async function questionId(network, q) {
  const both = value => [value.nl, value.en];
  return toHex(await sha256(encoder.encode(JSON.stringify(["VGLMA1", network, q.from, q.start, q.voting_ends, q.count, ...both(q.title), ...both(q.text), q.answers.map(a => a.nl), q.answers.map(a => a.en)]))));
}
/** The script of {address}, {address, token: {id, units}}, {address, ballot: {vote, answer}},
 *  {address, order: {kind, token, amount, second, minimum, site}}, {launch}, {record} or {note: {question, answer}}.
 *  note: the answer to a question for advice, from 0. It is about the coins in the first output of the transaction.
 *  record: the moment of a lock in the same transaction. With it everybody can calculate that the lock is real.
 *  site: {address, rate} of the site that asks a fee for a swap, or nothing. */
function scriptOf({ address, token, ballot, order, launch, record, note }) {
  if (note) {
    if (!/^[0-9a-f]{64}$/.test(note.question) || !Number.isInteger(note.answer) || note.answer < 0 || note.answer > 254) throw new Error("bad vote");
    return concat([0x6a], prefixed(concat(encoder.encode("VGLMA1"), fromHex(note.question), [note.answer + 1])));
  }
  if (record) return concat([0x6a], prefixed(concat(encoder.encode("VGLML1"), little(record, 4))));
  if (launch) {
    if (!validLaunch(launch)) throw new Error("bad launch");
    const symbol = encoder.encode(launch.symbol);
    return concat([0x6a], prefixed(concat(encoder.encode("VGLMT1"), [launch.decimals], little(launch.supply, 8), [symbol.length], symbol, encoder.encode(launch.name))));
  }
  const owner = outputScript(address);
  if (token) {
    if (token.units < 1n || token.units > MAX_UNITS) throw new Error("bad units");
    return concat(prefixed(concat(txidBytes(token.id), little(token.units, 8))), [0x75], owner);
  }
  if (ballot) {
    if (!Number.isInteger(ballot.vote) || ballot.vote < 0 || ballot.vote > 0x7fffffff || !Object.hasOwn(ANSWERS, ballot.answer)) throw new Error("bad vote");
    return concat(prefixed(concat(little(ballot.vote, 4), [ANSWERS[ballot.answer]])), [0x75], owner);
  }
  if (order) {
    const data = concat([ORDERS[order.kind]], txidBytes(order.token), little(order.amount, 8), little(order.second, 8), little(order.minimum, 8));
    if (!order.site) return concat(prefixed(data), [0x75], owner);
    if (!validSite(order.site) || !["buy", "sell"].includes(order.kind)) throw new Error("bad-site");
    return concat([0x4c], prefixed(concat(data, decodeAddress(order.site.address), little(order.site.rate, 2))), [0x75], owner);
  }
  return owner;
}
const outputSize = ({ token, ballot, order, launch, record, note }) => 9 + (note ? 41 : record ? 12 : launch ? 18 + launch.symbol.length + launch.name.length : order ? order.site ? 128 : 93 : token ? 76 : ballot ? 41 : 34);

const SEQUENCE = 0xfffffffd;
export const txSize = (inputs, outputs) => 4 + 2 + compact(inputs).length + compact(outputs.length).length + 4 + inputs * (41 + 1 + 3 + 2420 + 3 + 1316) + outputs.reduce((sum, o) => sum + outputSize(o), 0);
export const minimumFee = (inputs, outputs) => BigInt(txSize(inputs, outputs)) * FEE_RATE + outputs.reduce((sum, o) => sum + (o.launch ? o.cost ?? LAUNCH_FEE : o.order ? ORDER_FEE : 0n), 0n);

const extraBytes = inputs => LOCK_BYTES * inputs.filter(i => i.lock).length;
/** inputs: [{txid, n, value, address, token, ballot, seed, lock}], lock: until when the address is locked, or nothing. outputs: as for scriptOf(), with a value. Values and units are BigInt. */
export async function makeTransaction(inputs, outputs) {
  const version = little(2, 4), lockTime = little(Math.max(0, ...inputs.map(i => i.lock || 0)), 4);
  const outpoints = inputs.map(i => concat(txidBytes(i.txid), little(i.n, 4)));
  const sequence = little(SEQUENCE, 4);
  const outs = outputs.map(o => concat(little(o.value, 8), prefixed(scriptOf(o))));
  // The signature covers all amounts, tokens and addresses that are spent. If a server lies about them, it is not valid.
  const shared = concat(await sha256(...outpoints), await sha256(...inputs.map(i => little(i.value, 8))),
    await sha256(...inputs.map(i => prefixed(scriptOf({ address: i.address, token: i.token, ballot: i.ballot })))), await sha256(...inputs.map(() => sequence)), await sha256(...outs));
  const witnesses = [];
  for (const [position, input] of inputs.entries()) {
    const script = concat(input.lock ? lockUntil(input.lock) : [], lockScript(publicKey(input.seed)));
    if (encodeAddress(await sha256(script)) !== input.address) throw new Error("this coin belongs to another key");
    const leaf = await tagged("TapLeaf", [0xc0], prefixed(script));
    const hash = await tagged("TapSighash", [0, 0], version, lockTime, shared, [2], little(position, 4), leaf, [1], little(0xffffffff, 4));
    witnesses.push(concat([2], prefixed(sign(input.seed, hash)), prefixed(script)));
  }
  const body = concat(compact(inputs.length), ...outpoints.map(o => concat(o, [0], sequence)), compact(outs.length), ...outs);
  const raw = concat(version, [0, 1], body, ...witnesses, lockTime);
  if (raw.length !== txSize(inputs.length, outputs) + extraBytes(inputs)) throw new Error("unexpected size");
  const txid = toHex((await sha256(await sha256(version, body, lockTime))).reverse());
  return { hex: toHex(raw), txid };
}

const largestFirst = (list, key) => [...list].sort((a, b) => a[key] < b[key] ? 1 : a[key] > b[key] ? -1 : 0);
const sum = (list, key) => list.reduce((total, item) => total + item[key], 0n);
/** What a payment costs. faster: twice the fee for its bytes. Miners take what pays the most per byte first, and keep the extra part. */
export const paymentFee = (inputs, outputs, faster = false) => minimumFee(inputs, outputs) + (faster ? BigInt(txSize(inputs, outputs)) * FEE_RATE : 0n);
/** Add coins to inputs until they pay for outputs and the fee. Throws an Error with a code as message, like the functions below. */
export function fund(coins, inputs, outputs, faster = false) {
  const chosen = [...inputs], sorted = largestFirst(coins, "value"), out = sum(outputs, "value");
  const extra = BigInt(extraBytes(inputs)) * FEE_RATE * (faster ? 2n : 1n);
  let total = sum(chosen, "value");
  while (!chosen.length || total < out + extra + paymentFee(chosen.length, outputs, faster)) {
    const coin = sorted.shift();
    if (!coin) throw new Error("not-enough");
    chosen.push(coin);
    total += coin.value;
  }
  if (chosen.length > MAX_INPUTS) throw new Error("too-many-coins");
  const fee = extra + paymentFee(chosen.length, [...outputs, {}], faster), change = total - out - fee;
  return change >= DUST ? { chosen, fee, change } : { chosen, fee: total - out, change: 0n };
}
/** Choose coins. all: send everything, minus the fee. */
export function choose(coins, amount, all = false, faster = false) {
  if (all) {
    const chosen = largestFirst(coins, "value").slice(0, MAX_INPUTS), fee = paymentFee(chosen.length, [{}], faster);
    const value = sum(chosen, "value") - fee;
    if (!chosen.length || value < DUST) throw new Error("not-enough");
    return { chosen, amount: value, fee, change: 0n, left: coins.length - chosen.length };
  }
  if (amount < DUST) throw new Error("too-small");
  return { amount, ...fund(coins, [], [{ value: amount }], faster) };
}
/** Combine many small receipts into a few large ones, in transactions that do not depend on each other. Receipts that cost more than they are worth stay where they are. */
export function chooseCombine(coins) {
  const useful = largestFirst(coins, "value").filter(coin => coin.value > minimumFee(1, []) - minimumFee(0, [])), parts = [];
  if (useful.length <= MAX_INPUTS) throw new Error("nothing-to-combine"); // these fit in one payment already
  for (let i = 0; i < useful.length && parts.length < MAX_COMBINE; i += MAX_INPUTS) {
    const chosen = useful.slice(i, i + MAX_INPUTS), fee = minimumFee(chosen.length, [{}]), value = sum(chosen, "value") - fee;
    if (chosen.length > 1 && value >= DUST) parts.push({ chosen, fee, change: 0n, outputs: [{ value }] });
  }
  if (!parts.length) throw new Error("nothing-to-combine");
  const used = parts.reduce((total, part) => total + part.chosen.length, 0);
  return { parts, before: useful.length, after: useful.length - used + parts.length, amount: parts.reduce((total, part) => total + part.outputs[0].value, 0n), fee: sum(parts, "fee") };
}
/** Choose coins that vote. held: what this wallet votes with already; it is always included, because a new vote replaces it.
 *  amount: null for all coins. answer: {ballot} or {note}, or null to take the votes back. A signature is large, so many small coins need several transactions.
 *  A ballot can have a little more than was asked, if the rest is too small to give back. */
export function chooseVote(held, coins, answer, amount) {
  const queue = [...largestFirst(held, "value"), ...largestFirst(coins, "value")], marked = !answer ? null : answer.note ? value => [{ value }, { value: 0n, ...answer }] : value => [{ value, ...answer }], parts = [];
  let used = 0, left = answer ? amount ?? MAX_SUPPLY : 0n;
  if (answer && left < MIN_VOTE) throw new Error("small-vote");
  while (used < queue.length && (used < held.length || left >= MIN_VOTE)) {
    const chosen = [], votes = left >= MIN_VOTE, outputs = votes ? marked : value => [{ value }];
    let total = 0n;
    while (used < queue.length && chosen.length < MAX_INPUTS && (used < held.length || total < left + DUST + minimumFee(chosen.length, [...outputs(0n), {}]))) total += queue[used].value, chosen.push(queue[used++]);
    let fee = minimumFee(chosen.length, [...outputs(0n), {}]), value = left, change = total - fee - left;
    if (!votes || change < DUST) {
      fee = minimumFee(chosen.length, outputs(0n));
      value = total - fee;
      change = 0n;
    }
    if (value < DUST) break; // only crumbs are left
    if (votes) left -= value;
    parts.push({ chosen, fee, change, outputs: outputs(value), votes: votes ? value : 0n });
  }
  if (!parts.length || answer && amount !== null && left >= MIN_VOTE) throw new Error(answer ? "not-enough" : "no-votes");
  return parts;
}
/** Choose coins with at least this many units of a token. left: units that must go back to the wallet. */
export function chooseTokens(coins, id, units) {
  const chosen = [];
  let total = 0n;
  for (const coin of largestFirst(coins.filter(c => c.token.id === id).map(c => ({ ...c, units: c.token.units })), "units")) {
    if (total >= units) break;
    chosen.push(coin);
    total += coin.units;
  }
  if (units < 1n || total < units) throw new Error("not-enough-tokens");
  return { chosen, left: total - units };
}

/** An amount with decimals as a whole number of the smallest units, or null. */
export function parseUnits(text, decimals, max = MAX_UNITS) {
  const match = /^(\d{1,19})(?:[.,](\d{1,8}))?$/.exec(text.trim());
  if (!match || (match[2] || "").length > decimals) return null;
  const units = BigInt(match[1] + (match[2] || "").padEnd(decimals, "0"));
  return units > 0n && units <= max ? units : null;
}
/** What is wrong with a new token, or null. typed: the number of tokens as it was typed.
 *  code: the first thing that is wrong. For many-tokens also what is possible: most tokens with these decimals, and most decimals with this number (-1: none). */
export function launchProblem({ symbol, name, decimals }, typed) {
  if (!SYMBOL.test(symbol)) return { code: "bad-symbol" };
  if (!NAME.test(name)) return { code: "bad-token-name" };
  if (parseUnits(typed, decimals)) return null;
  const [, whole, part = ""] = /^(\d+)(?:[.,](\d{1,8}))?$/.exec(typed.trim()) || [], units = n => BigInt(whole + part.padEnd(n, "0"));
  if (!whole || part.length > decimals || units(decimals) <= MAX_UNITS) return { code: "bad-supply" };
  let most = decimals - 1;
  while (most >= part.length && units(most) > MAX_UNITS) --most;
  return { code: "many-tokens", tokens: MAX_UNITS / 10n ** BigInt(decimals), decimals: most < part.length ? -1 : most };
}
export const parseAmount = text => parseUnits(text, 8, MAX_SUPPLY);

// --- What a pool gives: the same calculations as in src/consensus/pool.cpp. pool: {coins, units, shares} ---
const LOCKED_SHARES = 1000n;
export const withoutFee = amount => amount - amount / 10000n * 30n - (amount % 10000n * 30n + 9999n) / 10000n;
const least = (a, b) => a < b ? a : b;
/** What a swap gets at the price of its block. others: orders that wait for the same block. */
export function quoteSwap(pool, buys, amount, others = []) {
  const all = kind => others.reduce((total, o) => total + (o.kind === kind ? withoutFee(o.amount) : 0n), 0n);
  const net = withoutFee(amount), top = pool.coins + all("buy") + (buys ? net : 0n), bottom = pool.units + all("sell") + (buys ? 0n : net);
  return net > 0n ? buys ? net * bottom / top : net * top / bottom : 0n;
}
/** What a site gets for a swap with this much VGLM. A fee that is not worth spending is not charged. */
export function siteFee(site, coins) {
  const fee = site ? coins * BigInt(site.rate) / 10000n : 0n;
  return fee < MIN_SITE_FEE ? 0n : fee;
}
/** The minimum in an order that sells, so that at least result is left after the fee of the site. */
export function beforeSiteFee(site, result) {
  if (!site) return result;
  const rate = BigInt(site.rate), charged = (MIN_SITE_FEE * 10000n + rate - 1n) / rate; // from here there is a fee
  if (result <= charged - siteFee(site, charged)) return result;
  const least = result + result * rate / (10000n - rate);
  return least > charged ? least : charged;
}
/** How much worse the price gets, in percent. */
export function priceImpact(pool, buys, amount) {
  const net = Number(withoutFee(amount));
  return 100 * net / (net + Number(buys ? pool.coins : pool.units));
}
/** pool: null to start one. Gives what goes in and the shares for it, or null if it is too little. */
export function quoteAdd(pool, coins, units) {
  if (!pool) {
    let root = 0n;
    for (let bit = 1n << 62n; bit; bit >>= 1n) if ((root | bit) * (root | bit) <= coins * units) root |= bit;
    return root > LOCKED_SHARES ? { coins, units, shares: root - LOCKED_SHARES } : null;
  }
  const shares = least(coins * pool.shares / pool.coins, units * pool.shares / pool.units);
  const up = part => (shares * part + pool.shares - 1n) / pool.shares;
  return shares > 0n ? { coins: up(pool.coins), units: up(pool.units), shares } : null;
}
/** The units that go with these coins in a pool, rounded up. */
export const unitsFor = (pool, coins) => (coins * pool.units + pool.coins - 1n) / pool.coins;
/** The transaction for an order. The result can have two outputs with tokens: the coins for those come back with them. */
export function chooseOrder(plain, tokens, id, units, coins, order, faster = false) {
  const { chosen, left } = id ? chooseTokens(tokens, id, units) : { chosen: [], left: 0n };
  const outputs = [{ value: coins + 2n * DUST, order }, ...left ? [{ value: DUST, token: { id, units: left } }] : []];
  return { outputs, faster, ...fund(plain, chosen, outputs, faster) };
}
/** The most that this wallet can add to a pool, with the network fee. scarce: what there is too little of for more. */
export function mostToAdd(pool, plain, tokens, id) {
  const units = sum(tokens.filter(c => c.token.id === id).map(c => c.token), "units"), all = sum(plain, "value");
  const fits = coins => { try { return Boolean(chooseOrder(plain, tokens, id, unitsFor(pool, coins), coins, { kind: "add" })); } catch { return false; } };
  let low = 0n, high = units * pool.coins / pool.units;
  if (high > all) high = all;
  while (low < high) {
    const middle = (low + high + 1n) / 2n;
    if (fits(middle)) low = middle; else high = middle - 1n;
  }
  if (!low) throw new Error(units ? "not-enough" : "not-enough-tokens");
  return { coins: low, units: unitsFor(pool, low), scarce: unitsFor(pool, low + 1n) > units ? "units" : "coins" };
}
/** The other side of a new pool. price: units of 10^-8 token for one VGLM. */
export const unitsAt = (price, coins, decimals) => coins * price * 10n ** BigInt(decimals) / (COIN * COIN);
export const coinsAt = (price, units, decimals) => units * COIN * COIN / (price * 10n ** BigInt(decimals));
export const quoteRemove = (pool, shares) => ({ coins: shares * pool.coins / pool.shares, units: shares * pool.units / pool.shares });
/** slippage: how much less than expected is still good, in hundredths of a percent. */
export const MOSTLY = 80, SOON = 30 * 86400;
/** How much of a pool is locked. locks: [{until, units, forever}], forever: at the burn address, shares: all of them. part: percent that is locked now. until: until then at least 80% stays locked, or null.
 *  good: 80% or more, for 30 days or more. */
export function lockState(locks, shares, now = Date.now() / 1000) {
  const list = locks.filter(l => l.until > now).sort((a, b) => b.until - a.until || Boolean(b.forever) - Boolean(a.forever)), percent = units => Number(units * 10000n / shares) / 100;
  let units = 0n, until = null, forever = false;
  for (const lock of list) {
    units += lock.units;
    if (until === null && percent(units) >= MOSTLY) { until = lock.until; forever = Boolean(lock.forever); }
  }
  return { part: percent(units), until, forever, good: until !== null && until >= now + SOON };
}
export const lowest = (expected, slippage) => expected - expected * BigInt(slippage) / 10000n;

// --- The encrypted seed ---
async function passwordKey(password, salt, iterations) {
  const material = await crypto.subtle.importKey("raw", encoder.encode(password.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function lock(seed, password) {
  if (password.length < PASSWORD_LENGTH) throw new Error("short-password");
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await passwordKey(password, salt, ITERATIONS), seed));
  return { version: 1, iterations: ITERATIONS, salt: toHex(salt), iv: toHex(iv), data: toHex(data) };
}
/** null if the password is wrong. */
export async function unlock(vault, password) {
  if (vault.version !== 1) throw new Error("made by a newer version");
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromHex(vault.iv) }, await passwordKey(password, fromHex(vault.salt), vault.iterations), fromHex(vault.data)));
  } catch {
    return null;
  }
}

const VERSION = /^[0-9]{1,4}(\.[0-9]{1,4}){1,3}$/;
/** Whether a server offers a later version of this wallet than this one. Anything that is not a version is not. */
export function newer(offered, mine) {
  if (typeof offered !== "string" || !VERSION.test(offered)) return false;
  const [a, b] = [offered, mine].map(text => text.split(".").map(Number));
  for (let i = 0; i < 4; ++i) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return false;
}
/** The name of an approved logo, as the server gives it, or null. It becomes a part of an address, so nothing else may be in it. */
export const logoName = name => typeof name === "string" && /^[0-9a-f]{16}$/.test(name) ? name : null;
