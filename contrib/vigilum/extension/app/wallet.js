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
    const payments = new Map(), tokens = new Map(), orders = [], locks = [];
    const add = ({ txid, change, tokens = [] }, height) => {
      const payment = payments.get(txid) || { txid, change: 0, tokens: new Map() };
      for (const { token, units } of tokens) payment.tokens.set(token, (payment.tokens.get(token) || 0n) + BigInt(units));
      payments.set(txid, { ...payment, height, change: payment.change + change });
    };
    let balance = 0, waiting = 0, moved = false;
    for (const item of found) {
      balance += item.balance;
      for (const p of item.pending) { waiting += p.change; add(p, null); }
      for (const p of item.transactions) add(p, p.height);
      for (const { token, units } of item.tokens || []) tokens.set(token, (tokens.get(token) || 0n) + BigInt(units));
      orders.push(...item.orders || []);
      for (const { address, until, token, units, coins } of item.locks || []) locks.push({ address, until, token, units: BigInt(units), change: item.change, index: item.index, coins: coins.map(c => ({ txid: c.txid, n: c.n, value: BigInt(c.value), units: BigInt(c.units) })) });
      if (item.used && item.index >= this.state.next[item.change]) { this.state.next[item.change] = item.index + 1; moved = true; }
    }
    if (moved) await this.save();
    const list = [...payments.values()].sort((a, b) => (b.height ?? Infinity) - (a.height ?? Infinity) || 0);
    this.funded = found.filter(item => item.balance > 0 || item.pending.length || item.tokens?.length);
    this.height = status.height;
    return { balance: BigInt(balance), waiting: BigInt(waiting), payments: list, tokens, orders, locks: locks.sort((a, b) => a.until - b.until), height: status.height };
  }

  /** A new address each time. null if the stock is empty: then the password is needed once. */
  async newAddress(change = 0) {
    const address = this.state.addresses[change][this.state.next[change]];
    if (!address) return null;
    this.state.next[change]++;
    await this.save();
    return address;
  }

  /** Coins that can be spent now: ordinary ones, and those with tokens. */
  async coins() {
    await this.refresh();
    const plain = [], tokens = [];
    for (const { change, index, address } of this.funded) {
      const answer = await this.ask(`address/${address}/coins`);
      for (const coin of [...answer.coins, ...answer.tokens || []]) {
        const ready = coin.height === null ? change === 1 : !coin.coinbase || this.height + 1 - coin.height >= core.MATURITY;
        if (!ready) continue;
        const known = { txid: coin.txid, n: coin.n, value: BigInt(coin.value), address, change, index };
        if (coin.token) tokens.push({ ...known, token: { id: coin.token, units: BigInt(coin.units) } }); else plain.push(known);
      }
    }
    return { plain, tokens };
  }

  // Plans: {outputs, chosen, fee, change}. An output without an address goes to this wallet itself. All plans are only
  // about what the user asked for. Nothing in them is an instruction of a server or a website.
  async prepare(address, amount, all) {
    if (!core.decodeAddress(address)) throw new Error("bad-address");
    const plan = core.choose((await this.coins()).plain, amount, all);
    return { ...plan, address: address.toLowerCase(), outputs: [{ address: address.toLowerCase(), value: plan.amount }] };
  }
  async prepareWithTokens(id, units, output) {
    const { plain, tokens } = await this.coins();
    const { chosen, left } = id ? core.chooseTokens(tokens, id, units) : { chosen: [], left: 0n };
    const outputs = [output, ...left ? [{ value: core.DUST, token: { id, units: left } }] : []];
    return { outputs, ...core.fund(plain, chosen, outputs) };
  }
  async prepareTokens(address, id, units) {
    if (!core.decodeAddress(address)) throw new Error("bad-address");
    return this.prepareWithTokens(id, units, { address: address.toLowerCase(), value: core.DUST, token: { id, units } });
  }
  /** Lock tokens or shares until a moment, also for yourself. The lock is made with the key of the first coin, so that everybody can check it. */
  async prepareLock(id, units, until) {
    if (!Number.isInteger(until) || until <= Date.now() / 1000 || until > core.LOCK_TO) throw new Error("bad-lock");
    const { plain, tokens } = await this.coins(), { chosen, left } = core.chooseTokens(tokens, id, units);
    const outputs = [{ value: core.DUST, token: { id, units }, lock: until }, { value: 0n, record: until }, ...left ? [{ value: core.DUST, token: { id, units: left } }] : []];
    return { outputs, ...core.fund(plain, chosen, outputs) };
  }
  /** Get back what was locked. lock: one of refresh().locks */
  async prepareUnlock(lock) {
    const parts = lock.coins.slice(0, core.MAX_INPUTS - 5), units = parts.reduce((sum, c) => sum + c.units, 0n);
    const chosen = parts.map(c => ({ txid: c.txid, n: c.n, value: c.value, token: { id: lock.token, units: c.units }, address: lock.address, lock: lock.until, change: lock.change, index: lock.index }));
    const outputs = [{ value: core.DUST, token: { id: lock.token, units } }];
    return { outputs, units, ...core.fund((await this.coins()).plain, chosen, outputs) };
  }
  /** order: {kind, token, amount, second, minimum, site} */
  async prepareOrder(order) {
    const coins = order.kind === "buy" ? order.amount + core.siteFee(order.site, order.amount) : order.kind === "add" ? order.second : 0n;
    const id = order.kind === "buy" ? null : order.kind === "remove" ? await core.shareId(order.token) : order.token;
    // The result can have two outputs with tokens. The coins for those come back with them.
    return this.prepareWithTokens(id, order.amount, { value: coins + 2n * core.DUST, order });
  }
  /** site: {address, fee}, if a site asks something. It is in the same transaction, so without the token there is no payment. */
  async prepareLaunch(launch, site = null) {
    if (!core.validLaunch(launch)) throw new Error("bad-launch");
    if (site && !core.validLaunchSite(site)) throw new Error("bad-site");
    const token = { id: "00".repeat(32), units: launch.supply };
    const outputs = [{ value: 0n, launch }, { value: core.DUST, token }, ...site ? [{ address: site.address, value: site.fee }] : []];
    const plan = core.fund((await this.coins()).plain, [], outputs);
    token.id = await core.newTokenId(plan.chosen[0]);
    return { outputs, ...plan, token: token.id };
  }

  /** What the server says about a token. Its name says nothing: only the id is unique. */
  async token(id) {
    if (!/^[0-9a-f]{64}$/.test(id)) throw new Error("bad-token");
    let facts;
    try { facts = await this.ask("token/" + id); } catch (e) { throw e.message === "not found" ? new Error("bad-token") : e; }
    if (!facts.shares_of && (!/^[A-Z0-9]{1,10}$/.test(facts.symbol) || !Number.isInteger(facts.decimals) || facts.decimals < 0 || facts.decimals > 8 || !/^[1-9][0-9]{0,18}$/.test(facts.supply))) throw new Error("no-server");
    const number = ({ coins, units, shares }) => ({ coins: BigInt(coins), units: BigInt(units), shares: BigInt(shares) });
    return { id, symbol: facts.symbol, name: facts.name, decimals: facts.decimals, supply: BigInt(facts.supply || 0), sharesOf: facts.shares_of, pool: facts.pool && number(facts.pool),
      // Without an answer about locks, holders or the age, the wallet warns.
      locks: (facts.locks || []).filter(l => Number.isInteger(l.until) && /^[0-9]{1,19}$/.test(l.units)).map(l => ({ until: l.until, units: BigInt(l.units) })),
      largest: BigInt((facts.holders || []).find(h => !(h.until >= Date.now() / 1000 + core.SOON))?.units || 0), time: Number.isInteger(facts.time) ? facts.time : null,
      waiting: (facts.waiting || []).map(o => ({ kind: o.kind, amount: BigInt(o.amount) })) };
  }
  /** Sign and send what prepare() made. */
  async pay(plan, password) {
    const seed = await core.unlock(this.state.vault, password);
    if (!seed) throw new Error("wrong-password");
    try {
      await this.fill(seed);
      const outputs = [];
      for (const output of plan.outputs) outputs.push(output.address || output.launch || output.record ? output : output.lock ? { ...output, address: await core.lockedAddress(await core.deriveSeed(seed, plan.chosen[0].change === 1, plan.chosen[0].index), output.lock) } : { ...output, address: await this.newAddress(1) });
      if (plan.change) {
        // At a random position, so that others cannot see which one is change.
        outputs.splice(crypto.getRandomValues(new Uint8Array(1))[0] % (outputs.length + 1), 0, { address: await this.newAddress(1), value: plan.change });
      }
      const inputs = [];
      for (const coin of plan.chosen) inputs.push({ ...coin, seed: await core.deriveSeed(seed, coin.change === 1, coin.index) });
      const { hex, txid } = await core.makeTransaction(inputs, outputs);
      await this.save();
      try { await this.ask("tx", hex); } catch (e) { throw /non-final/.test(e.message) ? new Error("not-yet") : e; }
      return txid;
    } finally {
      seed.fill(0);
    }
  }
}
