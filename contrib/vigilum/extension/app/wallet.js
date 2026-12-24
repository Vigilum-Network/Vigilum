// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// The wallet: which addresses it has, what is on them, and payments. Talks to an explorer (contrib/vigilum/web).
import * as core from "./core.js";

const STOCK = 60; // addresses that are ready for use. A locked wallet cannot make new ones.
const GAP = 40; // when restoring, stop after this many unused addresses
export const DEFAULT_SERVER = "http://localhost:8054";

export class Wallet {
  constructor(store) { this.store = store; } // store: {get(), set(state), clear()}

  async load() { this.state = await this.store.get(); return Boolean(this.state); }
  save() { return this.store.set(this.state); }
  get server() { return this.state?.server || DEFAULT_SERVER; }

  async create(seed, password) {
    const vault = await core.lock(seed, password);
    this.state = { version: 1, vault, server: this.server, addresses: [[], []], next: [0, 0] };
    await this.fill(seed);
    await this.save();
  }
  async fill(seed) {
    for (const change of [0, 1]) {
      const list = this.state.addresses[change];
      while (list.length < this.state.next[change] + STOCK) list.push(await core.deriveAddress(seed, change === 1, list.length));
    }
  }
  /** Find what the wallet used before. */
  async restore(seed, password, progress = () => {}) {
    await this.create(seed, password);
    for (const change of [0, 1]) {
      for (let index = 0; index < this.state.next[change] + GAP; ++index) {
        progress(index);
        while (this.state.addresses[change].length <= index) this.state.addresses[change].push(await core.deriveAddress(seed, change === 1, this.state.addresses[change].length));
        if ((await this.ask("address/" + this.state.addresses[change][index])).used) this.state.next[change] = index + 1;
      }
    }
    await this.fill(seed);
    await this.save();
  }

  async ask(path, body) {
    let response, answer;
    try {
      response = await fetch(this.server + "/api/" + path, { method: body ? "POST" : "GET", body, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000) });
      answer = await response.json();
    } catch {
      throw new Error("no-server");
    }
    if (!response.ok) throw new Error(typeof answer.error === "string" ? answer.error : "no-server");
    return answer;
  }

  /** Balance and payments. Looks a little past the last address, in case the same words are used elsewhere too. */
  async refresh() {
    const status = await this.ask("status");
    if (status.network !== "testnet") throw new Error("wrong-network");
    const jobs = [0, 1].flatMap(change => this.state.addresses[change].slice(0, this.state.next[change] + 5).map((address, index) => ({ change, index, address })));
    const found = [];
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let job; (job = jobs.shift());) found.push({ ...job, ...await this.ask("address/" + job.address) });
    }));
    const payments = new Map();
    const add = (txid, height, change) => payments.set(txid, { txid, height, change: (payments.get(txid)?.change || 0) + change });
    let balance = 0, waiting = 0, moved = false;
    for (const item of found) {
      balance += item.balance;
      for (const p of item.pending) { waiting += p.change; add(p.txid, null, p.change); }
      for (const p of item.transactions) add(p.txid, p.height, p.change);
      if (item.used && item.index >= this.state.next[item.change]) { this.state.next[item.change] = item.index + 1; moved = true; }
    }
    if (moved) await this.save();
    const list = [...payments.values()].sort((a, b) => (b.height ?? Infinity) - (a.height ?? Infinity) || 0);
    this.funded = found.filter(item => item.balance > 0 || item.pending.length);
    this.height = status.height;
    return { balance: BigInt(balance), waiting: BigInt(waiting), payments: list, height: status.height };
  }

  /** A new address each time. null if the stock is empty: then the password is needed once. */
  async newAddress(change = 0) {
    const address = this.state.addresses[change][this.state.next[change]];
    if (!address) return null;
    this.state.next[change]++;
    await this.save();
    return address;
  }

  /** Coins that can be spent now. */
  async coins() {
    await this.refresh();
    const result = [];
    for (const { change, index, address } of this.funded) {
      for (const coin of (await this.ask(`address/${address}/coins`)).coins) {
        const ready = coin.height === null ? change === 1 : !coin.coinbase || this.height + 1 - coin.height >= core.MATURITY;
        if (ready) result.push({ txid: coin.txid, n: coin.n, value: BigInt(coin.value), address, change, index });
      }
    }
    return result;
  }
  async prepare(address, amount, all) {
    if (!core.decodeAddress(address)) throw new Error("bad-address");
    return { address: address.toLowerCase(), ...core.choose(await this.coins(), amount, all) };
  }
  /** Sign and send what prepare() made. */
  async pay(plan, password) {
    const seed = await core.unlock(this.state.vault, password);
    if (!seed) throw new Error("wrong-password");
    try {
      await this.fill(seed);
      const outputs = [{ address: plan.address, value: plan.amount }];
      if (plan.change) {
        // At a random position, so that others cannot see which one is change.
        outputs.splice(crypto.getRandomValues(new Uint8Array(1))[0] & 1, 0, { address: await this.newAddress(1), value: plan.change });
      }
      const inputs = [];
      for (const coin of plan.chosen) inputs.push({ ...coin, seed: await core.deriveSeed(seed, coin.change === 1, coin.index) });
      const { hex, txid } = await core.makeTransaction(inputs, outputs);
      await this.save();
      await this.ask("tx", hex);
      return txid;
    } finally {
      seed.fill(0);
    }
  }
}
