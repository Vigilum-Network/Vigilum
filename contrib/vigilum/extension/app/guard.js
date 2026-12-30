// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// Closes the wallet after a while, so that somebody else at your computer does not see what you have.
// This is about looking. Paying always needs the password, also while the wallet is open. Your addresses are not encrypted on
// the disk: who can read the files of your browser can find them, and with those your balance.
export const CHOICES = [5, 15, 60, 0], USUAL = 15; // minutes without use, 0: never

export class Guard {
  /** local, session: chrome.storage. What is in session is gone when the browser closes. key: which wallet this window uses. */
  constructor(local, session, key, now = Date.now) { Object.assign(this, { local, session, key, now }); }
  async minutes() {
    const chosen = (await this.local.get("autolock")).autolock?.[this.key()];
    return CHOICES.includes(chosen) ? chosen : USUAL;
  }
  async choose(minutes) {
    if (!CHOICES.includes(minutes)) throw new Error("bad-minutes");
    await this.local.set({ autolock: { ...(await this.local.get("autolock")).autolock, [this.key()]: minutes } });
    await this.unlocked();
  }
  /** Each wallet has its own password, so each has its own moment of last use. 0: closed with the button. */
  place() { return "used-" + this.key(); }
  async open() {
    const minutes = await this.minutes(), used = (await this.session.get(this.place()))[this.place()];
    if (!minutes) return used !== 0;
    const past = this.now() - used; // not a number if it was not open yet, below 0 if somebody turned back the clock
    return used > 0 && past >= 0 && past < minutes * 60000;
  }
  async unlocked() { await this.session.set({ [this.place()]: this.now() }); }
  /** Somebody uses the wallet. False if it was too late: then it stays closed. */
  async use() {
    if (!await this.open()) return false;
    await this.unlocked();
    return true;
  }
  /** All wallets, in all windows. */
  async lock(keys) { await this.session.set(Object.fromEntries(keys.map(key => ["used-" + key, 0]))); }
  async forget() {
    const { autolock = {} } = await this.local.get("autolock");
    delete autolock[this.key()];
    await this.local.set({ autolock });
    await this.session.remove(this.place());
  }
}
