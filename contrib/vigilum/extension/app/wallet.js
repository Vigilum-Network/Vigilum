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

  async ask(path, body, tries = 10) {
    let response, answer;
    try {
      response = await fetch(this.server + "/api/" + path, { method: body ? "POST" : "GET", body, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000) });
      answer = await response.json();
    } catch {
      throw new Error("no-server");
    }
    if (response.status === 429 && tries) { // a wallet with many addresses can be too fast for the server
      await new Promise(done => setTimeout(done, 1000 + Math.random() * 1000));
      return this.ask(path, body, tries - 1);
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
    const payments = new Map(), tokens = new Map(), orders = [], locks = [], voting = {}, advice = {};
    this.asked = (Array.isArray(status.questions) ? status.questions : []).filter(id => /^[0-9a-f]{64}$/.test(id)); // questions for advice that still have to be counted
    const add = ({ txid, change, tokens = [] }, height) => {
      const payment = payments.get(txid) || { txid, change: 0, tokens: new Map() };
      for (const { token, units } of tokens) payment.tokens.set(token, (payment.tokens.get(token) || 0n) + BigInt(units));
      payments.set(txid, { ...payment, height, change: payment.change + change });
    };
    let balance = 0, waiting = 0, young = 0, youngUntil = null, moved = false;
    for (const item of found) {
      balance += item.balance;
      if (item.young > 0) { // mined less than 720 blocks ago. An older server does not tell this.
        young += item.young;
        youngUntil = Math.min(youngUntil ?? Infinity, item.young_until);
      }
      for (const p of item.pending) { waiting += p.change; add(p, null); }
      for (const p of item.transactions) add(p, p.height);
      for (const { token, units } of item.tokens || []) tokens.set(token, (tokens.get(token) || 0n) + BigInt(units));
      orders.push(...item.orders || []);
      for (const { vote, answer, value } of item.ballots || []) if (vote === status.vote && Object.hasOwn(core.ANSWERS, answer)) voting[answer] = (voting[answer] || 0n) + BigInt(value);
      for (const { question, answer, value } of item.advice || []) if (this.asked.includes(question) && Number.isInteger(answer)) (advice[question] ??= {})[answer] = (advice[question][answer] || 0n) + BigInt(value);
      for (const { address, until, token, units, coins } of item.locks || []) locks.push({ address, until, token, units: BigInt(units), change: item.change, index: item.index, coins: coins.map(c => ({ txid: c.txid, n: c.n, value: BigInt(c.value), units: BigInt(c.units) })) });
      if (item.used && item.index >= this.state.next[item.change]) { this.state.next[item.change] = item.index + 1; moved = true; }
    }
    if (moved) await this.save();
    const list = [...payments.values()].sort((a, b) => (b.height ?? Infinity) - (a.height ?? Infinity) || 0);
    this.funded = found.filter(item => item.balance > 0 || item.pending.length || item.tokens?.length);
    this.height = status.height;
    const held = [voting, ...Object.values(advice)].flatMap(Object.values).reduce((sum, value) => sum + value, 0n);
    const left = BigInt(balance) - BigInt(young) - held + (waiting < 0 ? BigInt(waiting) : 0n);
    return { balance: BigInt(balance), ready: left > 0n ? left : 0n, young: BigInt(young), youngUntil, offered: status.wallet, votable: Number.isInteger(status.vote) || this.asked.length > 0, waiting: BigInt(waiting), payments: list, tokens, orders, voting, advice, locks: locks.sort((a, b) => a.until - b.until), height: status.height };
  }

  /** A new address each time. null if the stock is empty: then the password is needed once. */
  async newAddress(change = 0) {
    const address = this.state.addresses[change][this.state.next[change]];
    if (!address) return null;
    this.state.next[change]++;
    await this.save();
    return address;
  }

  /** What a token costs and the vote about it. The server can lie: then your vote does not count, or your payment is refused, but you lose nothing. */
  async votes() {
    const answer = await this.ask("vote"), whole = n => Number.isSafeInteger(n) && n >= 0;
    const cost = n => whole(n) && BigInt(n) >= core.MIN_LAUNCH_FEE && BigInt(n) <= core.LAUNCH_FEE;
    if (!cost(answer.token_fee) || !cost(answer.next_token_fee) || !whole(answer.height) || !["before", "voting", "holding", "counted", "waiting"].includes(answer.phase)) throw new Error("no-server");
    const vote = answer.vote;
    if (vote && !["number", "start", "voting_ends", "count", "change", "next", "halve", "keep", "double", "needed"].every(key => whole(vote[key]))) throw new Error("no-server");
    return { ...answer, cost: BigInt(answer.token_fee), nextCost: BigInt(answer.next_token_fee), running: vote && ["voting", "holding"].includes(answer.phase) ? vote.number : null };
  }

  /** What the chain asks for a new token now. If the server lies, the payment is refused or you pay a cost that you saw, never more than the highest one. */
  async launchCost() {
    const { token_fee: cost } = await this.ask("vote");
    if (!Number.isSafeInteger(cost) || BigInt(cost) < core.MIN_LAUNCH_FEE || BigInt(cost) > core.LAUNCH_FEE) throw new Error("no-server");
    return BigInt(cost);
  }

  /** The questions for advice. Everything that is shown is checked against the id of the question, which is what you sign. */
  async questions() {
    const { height, network, questions } = await this.ask("questions"), whole = n => Number.isSafeInteger(n) && n >= 0, both = (value, most) => value && core.text(value.nl) <= most && core.text(value.en) <= most;
    if (!whole(height) || network !== "testnet" || !Array.isArray(questions)) throw new Error("no-server");
    const good = [];
    for (const q of questions) {
      if (!q || core.text(q.from) > 40 || !both(q.title, 120) || !both(q.text, 1500) || !Array.isArray(q.answers) || q.answers.length < 2 || q.answers.length > 6 || !q.answers.every(a => both(a, 80)) ||
        ![q.start, q.voting_ends, q.count].every(whole) || q.start > q.voting_ends || q.voting_ends >= q.count || q.id !== await core.questionId(network, q)) continue;
      const { id, from, title, text, answers, start, voting_ends, count } = q, next = height + 1;
      good.push({ id, from, title, text, answers, start, voting_ends, count, phase: next < start ? "before" : next <= voting_ends ? "voting" : next <= count ? "holding" : "counted" });
    }
    return { height, questions: good };
  }

  /** Coins that can be spent now: ordinary ones, those with tokens, and those that vote. A payment does not take the last ones, because that takes back the vote. */
  async coins() {
    await this.refresh();
    const plain = [], tokens = [], ballots = [], advice = [];
    let running;
    for (const { change, index, address } of this.funded) {
      const answer = await this.ask(`address/${address}/coins`);
      for (const coin of [...answer.coins, ...answer.tokens || [], ...answer.ballots || []]) {
        const ready = coin.height === null ? change === 1 : !coin.coinbase || this.height + 1 - coin.height >= core.MATURITY;
        if (!ready) continue;
        const known = { txid: coin.txid, n: coin.n, value: BigInt(coin.value), address, change, index, waiting: coin.height === null };
        if (coin.answer !== undefined) {
          running ??= (await this.votes()).running ?? -1;
          (coin.vote === running ? ballots : plain).push({ ...known, ballot: { vote: coin.vote, answer: coin.answer } }); // an old ballot is an ordinary coin
        } else if (coin.advice && this.asked.includes(coin.advice.question)) advice.push({ ...known, question: coin.advice.question });
        else if (coin.token) tokens.push({ ...known, token: { id: coin.token, units: BigInt(coin.units) } }); else plain.push(known);
      }
    }
    this.voting = ballots.length + advice.length > 0;
    return { plain, tokens, ballots, advice };
  }

  // Plans: {outputs, chosen, fee, change}. An output without an address goes to this wallet itself. All plans are only
  // about what the user asked for. Nothing in them is an instruction of a server or a website.
  async prepare(address, amount, all, faster = false) {
    if (!core.decodeAddress(address)) throw new Error("bad-address");
    if (address.toLowerCase() === core.BURN_ADDRESS) throw new Error("burn-address");
    const plan = core.choose((await this.coins()).plain, amount, all, faster);
    return { ...plan, faster, address: address.toLowerCase(), outputs: [{ address: address.toLowerCase(), value: plan.amount }] };
  }
  /** Combine small receipts. Only those in a block: nodes refuse a long row of large transactions that wait for each other. */
  async prepareCombine() {
    return { ...core.chooseCombine((await this.coins()).plain.filter(coin => !coin.waiting)), combine: true };
  }
  async prepareWithTokens(id, units, output, faster = false) {
    const { plain, tokens } = await this.coins();
    const { chosen, left } = id ? core.chooseTokens(tokens, id, units) : { chosen: [], left: 0n };
    const outputs = [output, ...left ? [{ value: core.DUST, token: { id, units: left } }] : []];
    return { outputs, faster, ...core.fund(plain, chosen, outputs, faster) };
  }
  async prepareTokens(address, id, units, faster = false) {
    if (!core.decodeAddress(address)) throw new Error("bad-address");
    if (address.toLowerCase() === core.BURN_ADDRESS) throw new Error("burn-address");
    return this.prepareWithTokens(id, units, { address: address.toLowerCase(), value: core.DUST, token: { id, units } }, faster);
  }
  /** Send tokens, or shares in a pool, to where nobody can ever spend them. */
  async prepareBurn(id, units) {
    return this.prepareWithTokens(id, units, { address: core.BURN_ADDRESS, value: core.DUST, token: { id, units } });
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
  async prepareOrder(order, faster = false) {
    const coins = order.kind === "buy" ? order.amount + core.siteFee(order.site, order.amount) : order.kind === "add" ? order.second : 0n;
    const id = order.kind === "buy" ? null : order.kind === "remove" ? await core.shareId(order.token) : order.token;
    const { plain, tokens } = await this.coins();
    return core.chooseOrder(plain, tokens, id, order.amount, coins, order, faster);
  }
  async mostToAdd(token, pool) {
    const { plain, tokens } = await this.coins();
    return core.mostToAdd(pool, plain, tokens, token);
  }
  /** answer: null to take all votes back. amount: null for all coins. */
  async prepareVote(answer, amount) {
    if (answer !== null && !Object.hasOwn(core.ANSWERS, answer)) throw new Error("bad vote");
    const { phase, vote } = await this.votes();
    if (answer ? phase !== "voting" : !["voting", "holding"].includes(phase)) throw new Error("no-vote-now");
    const { plain, ballots, advice } = await this.coins();
    this.voting = advice.length > 0; // the old ballots can vote again, so they are not missing
    return { ...this.voteParts(ballots, plain, answer && { ballot: { vote: vote.number, answer } }, amount), vote };
  }
  /** The same for a question for advice. question: one of questions(). answer: its place in the list, from 0. */
  async prepareAdvice({ id }, answer, amount) {
    const question = (await this.questions()).questions.find(q => q.id === id);
    if (!question) throw new Error("no-vote-now");
    if (answer !== null && !(Number.isInteger(answer) && question.answers[answer])) throw new Error("bad vote");
    if (answer !== null ? question.phase !== "voting" : !["voting", "holding"].includes(question.phase)) throw new Error("no-vote-now");
    const { plain, ballots, advice } = await this.coins(), held = advice.filter(coin => coin.question === id);
    this.voting = ballots.length + advice.length > held.length;
    return { ...this.voteParts(held, plain, answer === null ? null : { note: { question: id, answer } }, amount), vote: question };
  }
  voteParts(held, coins, answer, amount) {
    const parts = core.chooseVote(held, coins, answer, amount), sum = key => parts.reduce((total, part) => total + part[key], 0n);
    return { parts, votes: sum("votes"), fee: sum("fee") };
  }
  /** site: {address, fee}, if a site asks something. It is in the same transaction, so without the token there is no payment. */
  async prepareLaunch(launch, site = null, bio = "") {
    if (!core.validLaunch(launch)) throw new Error("bad-launch");
    const cost = await this.launchCost();
    if (site && !core.validLaunchSite(site, cost)) throw new Error("bad-site");
    const token = { id: "00".repeat(32), units: launch.supply };
    const outputs = [{ value: 0n, launch, cost }, { value: core.DUST, token }, ...site ? [{ address: site.address, value: site.fee }] : []];
    const plan = core.fund((await this.coins()).plain, [], outputs);
    token.id = await core.newTokenId(plan.chosen[0]);
    return { outputs, ...plan, cost, token: token.id, bio: core.cleanBio(bio) };
  }

  /** What the server says about a token. Its name says nothing: only the id is unique. */
  async token(id) {
    if (!/^[0-9a-f]{64}$/.test(id)) throw new Error("bad-token");
    let facts;
    try { facts = await this.ask("token/" + id); } catch (e) { throw e.message === "not found" ? new Error("bad-token") : e; }
    if (!facts.shares_of && (!/^[A-Z0-9]{1,10}$/.test(facts.symbol) || !Number.isInteger(facts.decimals) || facts.decimals < 0 || facts.decimals > 8 || !/^[1-9][0-9]{0,18}$/.test(facts.supply))) throw new Error("no-server");
    const number = ({ coins, units, shares }) => ({ coins: BigInt(coins), units: BigInt(units), shares: BigInt(shares) });
    return { id, bio: typeof facts.bio === "string" ? facts.bio : "", logo: core.logoName(facts.logo), founder: facts.founder, symbol: facts.symbol, name: facts.name, decimals: facts.decimals, supply: BigInt(facts.supply || 0), burned: /^[0-9]{1,19}$/.test(facts.burned) ? BigInt(facts.burned) : 0n, sharesOf: facts.shares_of, pool: facts.pool && number(facts.pool),
      // Without an answer about locks, holders or the age, the wallet warns.
      locks: (facts.locks || []).filter(l => Number.isInteger(l.until) && /^[0-9]{1,19}$/.test(l.units)).map(l => ({ until: l.until, units: BigInt(l.units), forever: l.forever === true })),
      largest: BigInt((facts.holders || []).find(h => !(h.until >= Date.now() / 1000 + core.SOON))?.units || 0), time: Number.isInteger(facts.time) ? facts.time : null,
      waiting: (facts.waiting || []).map(o => ({ kind: o.kind, amount: BigInt(o.amount) })) };
  }
  /** Where the key of an address is, or null if it is not of this wallet. */
  place(address) {
    for (const change of [0, 1]) {
      const index = this.state.addresses[change].indexOf(address);
      if (index >= 0) return { change, index };
    }
    return null;
  }
  /** Write the text about a token. Only who launched it can do this: the server checks the signature. */
  async setBio(id, text, password) {
    const line = core.cleanBio(text);
    await this.asMaker(id, password, (founder, seed) => this.sendBio(id, founder, line, seed));
  }
  /** The logo of a token. The site shows it after somebody approved it. image: a PNG, or nothing to take it away. */
  async setLogo(id, image, password) {
    await this.asMaker(id, password, async (founder, seed) => {
      const { change, index } = this.place(founder);
      await this.ask("logo", JSON.stringify(await core.signLogo(await core.deriveSeed(seed, change === 1, index), id, founder, Math.floor(Date.now() / 1000), image)));
    });
  }
  async asMaker(id, password, work) {
    const { founder } = await this.token(id);
    if (typeof founder !== "string" || !this.place(founder)) throw new Error("not-founder");
    const seed = await core.unlock(this.state.vault, password);
    if (!seed) throw new Error("wrong-password");
    try { await work(founder, seed); } finally { seed.fill(0); }
  }
  async sendBio(id, address, text, seed) {
    const { change, index } = this.place(address);
    await this.ask("bio", JSON.stringify(await core.signBio(await core.deriveSeed(seed, change === 1, index), id, address, Math.floor(Date.now() / 1000), text)));
  }
  /** Sign and send what prepare() made. Some plans have several parts, that do not depend on each other. progress: called with the number of each part and how many there are. */
  async pay(plan, password, progress = () => {}) {
    const seed = await core.unlock(this.state.vault, password);
    if (!seed) throw new Error("wrong-password");
    let sent;
    try {
      const parts = plan.parts || [plan];
      for (const [i, part] of parts.entries()) {
        progress(i + 1, parts.length);
        sent = await this.send(part, seed);
      }
      // The token exists without its text too, so an error here is not an error of the launch.
      if (plan.bio) plan.bioFailed = await this.sendBio(plan.token, plan.chosen[0].address, plan.bio, seed).then(() => false, () => true);
      return sent;
    } catch (e) {
      throw sent ? new Error(plan.combine ? "part-combined" : "part-sent") : e;
    } finally {
      seed.fill(0);
    }
  }
  async send(plan, seed) {
    await this.fill(seed);
    const outputs = [];
    for (const output of plan.outputs) outputs.push(output.address || output.launch || output.record || output.note ? output : output.lock ? { ...output, address: await core.lockedAddress(await core.deriveSeed(seed, plan.chosen[0].change === 1, plan.chosen[0].index), output.lock) } : { ...output, address: await this.newAddress(1) });
    if (plan.change) {
      // At a random position, so that others cannot see which one is change. An answer to a question is about the first output, so there it comes after that.
      const first = outputs.some(output => output.note) ? 1 : 0;
      outputs.splice(first + crypto.getRandomValues(new Uint8Array(1))[0] % (outputs.length + 1 - first), 0, { address: await this.newAddress(1), value: plan.change });
    }
    const inputs = [];
    for (const coin of plan.chosen) inputs.push({ ...coin, seed: await core.deriveSeed(seed, coin.change === 1, coin.index) });
    const { hex, txid } = await core.makeTransaction(inputs, outputs);
    await this.save();
    try { await this.ask("tx", hex); } catch (e) { throw /non-final/.test(e.message) ? new Error("not-yet") : /too-large-cluster|too-long-mempool-chain/.test(e.message) ? new Error("wait-block") : e; }
    return txid;
  }
}
