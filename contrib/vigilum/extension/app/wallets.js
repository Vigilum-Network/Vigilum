// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// Several wallets on one device. Each has its own 24 words, password and addresses, and its own place in the storage.
// A wallet from before there could be more stays under "wallet", where it was: updating the extension does not touch it.
const FIRST = "wallet";
export const NAME_LENGTH = 24;

export class Wallets {
  constructor(area) { this.area = area; } // chrome.storage.local
  /** [{key, name}] */
  async list() {
    const { wallets, [FIRST]: first } = await this.area.get(["wallets", FIRST]);
    return Array.isArray(wallets) ? wallets : first ? [{ key: FIRST, name: "Wallet 1" }] : [];
  }
  /** Which one this window uses. That stays so until the window closes or loads again, also if another window chooses another one. */
  async open() {
    const list = await this.list(), { using } = await this.area.get("using");
    this.mine = list.find(w => w.key === using) || list[0] || { key: FIRST, name: "Wallet 1" };
    return this.mine;
  }
  // The store of a Wallet.
  async get() { return (await this.area.get(this.mine.key))[this.mine.key]; }
  async set(state) { await this.area.set({ [this.mine.key]: state }); }

  async use(key) { await this.area.set({ using: key }); }
  /** Make another wallet in a place of its own. make: fills it, and then the store is that place. If that fails, everything is as before. */
  async add(wallet, make) {
    const list = await this.list(), before = this.mine, state = wallet.state;
    let number = list.length + 1;
    while (list.some(w => w.name === "Wallet " + number)) ++number;
    this.mine = { key: "wallet-" + crypto.randomUUID(), name: "Wallet " + number }; // never a place that is in use, also not by another window
    try {
      await make();
      const now = await this.list(), others = now.filter(w => w.key !== this.mine.key), same = wallet.state.addresses[0][0];
      const places = others.length ? await this.area.get(others.map(w => w.key)) : {};
      if (others.some(w => places[w.key]?.addresses[0][0] === same)) throw new Error("have-wallet");
      await this.area.set({ wallets: [...others, this.mine], using: this.mine.key });
    } catch (e) {
      await this.area.remove(this.mine.key);
      this.mine = before;
      wallet.state = state;
      throw e;
    }
  }
  async rename(name) {
    const clean = name.replace(/[\p{C}\p{Z}]+/gu, " ").trim(), list = await this.list();
    if (!clean || clean.length > NAME_LENGTH || list.some(w => w.key !== this.mine.key && w.name === clean)) throw new Error("bad-name");
    this.mine = { ...this.mine, name: clean };
    await this.area.set({ wallets: list.map(w => w.key === this.mine.key ? this.mine : w) });
  }
  /** Take the wallet of this window off this device. Gives how many are left. */
  async remove() {
    const left = (await this.list()).filter(w => w.key !== this.mine.key);
    await this.area.set({ wallets: left }); // first: a list without this place is better than a list with an empty place
    await this.area.remove([this.mine.key, ...left.length ? [] : ["wallets"], "using"]);
    return left.length;
  }
}
