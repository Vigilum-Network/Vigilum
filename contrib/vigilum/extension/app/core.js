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
/** Signs, and checks the result. */
const sign = (seed, hash) => withKey(seed, () => {
  memory(wasm.message(), 32).set(hash);
  crypto.getRandomValues(memory(wasm.randomness(), 32));
  if (wasm.sign() !== 0) throw new Error("could not sign");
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
const lockScript = key => concat([0x4d], little(key.length, 2), key, [0xac]); // <public key> OP_CHECKSIG
export async function deriveAddress(master, change, index, network = NETWORK) {
  return encodeAddress(await sha256(lockScript(publicKey(await deriveSeed(master, change, index)))), network);
}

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
const SEQUENCE = 0xfffffffd;
export const txSize = (inputs, outputs) => 4 + 2 + compact(inputs).length + compact(outputs).length + 4 + inputs * (41 + 1 + 3 + 2420 + 3 + 1316) + outputs * 43;
export const minimumFee = (inputs, outputs) => BigInt(txSize(inputs, outputs)) * FEE_RATE;

/** inputs: [{txid, n, value, address, seed}], outputs: [{address, value}]. Values are BigInt. */
export async function makeTransaction(inputs, outputs) {
  const version = little(2, 4), lockTime = little(0, 4);
  const outpoints = inputs.map(i => concat(txidBytes(i.txid), little(i.n, 4)));
  const sequence = little(SEQUENCE, 4);
  const outs = outputs.map(o => concat(little(o.value, 8), prefixed(outputScript(o.address))));
  // The signature covers all amounts and addresses that are spent. If a server lies about them, it is not valid.
  const shared = concat(await sha256(...outpoints), await sha256(...inputs.map(i => little(i.value, 8))),
    await sha256(...inputs.map(i => prefixed(outputScript(i.address)))), await sha256(...inputs.map(() => sequence)), await sha256(...outs));
  const witnesses = [];
  for (const [position, input] of inputs.entries()) {
    const script = lockScript(publicKey(input.seed));
    if (encodeAddress(await sha256(script)) !== input.address) throw new Error("this coin belongs to another key");
    const leaf = await tagged("TapLeaf", [0xc0], prefixed(script));
    const hash = await tagged("TapSighash", [0, 0], version, lockTime, shared, [2], little(position, 4), leaf, [1], little(0xffffffff, 4));
    witnesses.push(concat([2], prefixed(sign(input.seed, hash)), prefixed(script)));
  }
  const body = concat(compact(inputs.length), ...outpoints.map(o => concat(o, [0], sequence)), compact(outs.length), ...outs);
  const raw = concat(version, [0, 1], body, ...witnesses, lockTime);
  if (raw.length !== txSize(inputs.length, outputs.length)) throw new Error("unexpected size");
  const txid = toHex((await sha256(await sha256(version, body, lockTime))).reverse());
  return { hex: toHex(raw), txid };
}

/** Choose coins. all: send everything, minus the fee. Throws an Error with a code as message. */
export function choose(coins, amount, all = false) {
  const sorted = [...coins].sort((a, b) => a.value < b.value ? 1 : a.value > b.value ? -1 : 0);
  if (all) {
    const chosen = sorted.slice(0, MAX_INPUTS);
    const value = chosen.reduce((sum, c) => sum + c.value, 0n) - minimumFee(chosen.length, 1);
    if (!chosen.length || value < DUST) throw new Error("not-enough");
    return { chosen, amount: value, fee: minimumFee(chosen.length, 1), change: 0n };
  }
  if (amount < DUST) throw new Error("too-small");
  let total = 0n;
  const chosen = [];
  for (const coin of sorted) {
    chosen.push(coin);
    total += coin.value;
    if (total < amount + minimumFee(chosen.length, 1)) continue;
    if (chosen.length > MAX_INPUTS) throw new Error("too-many-coins");
    const change = total - amount - minimumFee(chosen.length, 2);
    return change >= DUST ? { chosen, amount, fee: minimumFee(chosen.length, 2), change } : { chosen, amount, fee: total - amount, change: 0n };
  }
  throw new Error("not-enough");
}

export function parseAmount(text) {
  const match = /^(\d{1,8})(?:[.,](\d{1,8}))?$/.exec(text.trim());
  if (!match) return null;
  const units = BigInt(match[1]) * COIN + BigInt((match[2] || "").padEnd(8, "0"));
  return units > 0n && units <= MAX_SUPPLY ? units : null;
}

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
