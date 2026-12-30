// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// The screens of the wallet itself.
import * as core from "./core.js";
import { button, coins, current, el, explain, field, form, go, guard, later, password, review, root, show, speed, speedLine, t, wallet, wallets } from "./ui.js";
import { CHOICES } from "./guard.js";
import { NAME_LENGTH } from "./wallets.js";
import { addSite, allowedSites, removeSite } from "./sites.js";
import { questionScreen, voteLine, voteScreen } from "./vote.js";
import { changes, openRequest, pickToken, tokenList, tokenNames } from "./tokens.js";

// --- First use ---
function welcome() {
  if (!root.classList.contains("tab")) {
    // A popup closes when you click next to it. That is not safe while you write down words.
    return show(el("h1", {}, t("Welkom", "Welcome")), el("p", {}, t("Maak een nieuwe wallet of herstel een wallet met 24 woorden. Je sleutels blijven versleuteld op dit toestel.", "Make a new wallet, or restore one with 24 words. Your keys stay encrypted on this device.")),
      button(t("Beginnen", "Start"), () => { chrome.tabs.create({ url: chrome.runtime.getURL("popup.html#tab") }); window.close(); }, true));
  }
  show(el("h1", {}, t("Welkom", "Welcome")), el("p", {}, t("Gebruik deze wallet alleen voor testmunten.", "Use this wallet for test coins only.")),
    el("div", { className: "row" }, button(t("Nieuwe wallet", "New wallet"), newWords, true), button(t("Herstellen met 24 woorden", "Restore with 24 words"), restore)));
}
/** Another wallet, in a tab: a popup closes when you click next to it. */
function another() {
  show(el("h1", {}, t("Nog een wallet", "Another wallet")), el("p", {}, t("Elke wallet heeft een eigen saldo, eigen 24 woorden en een eigen wachtwoord. Je andere wallets blijven zoals ze zijn.", "Each wallet has its own balance, its own 24 words and its own password. Your other wallets stay as they are.")),
    el("div", { className: "row" }, button(t("Nieuwe wallet", "New wallet"), newWords, true), button(t("Herstellen met 24 woorden", "Restore with 24 words"), restore)),
    button(t("Terug", "Back"), () => start("#tab")));
}
/** Load this window again. Work of the wallet that was open before cannot get into another one then. */
function start(hash) {
  history.replaceState(null, "", location.pathname + hash);
  location.reload();
}
const addWallet = () => { if (root.classList.contains("tab")) return start("#tab=add"); chrome.tabs.create({ url: chrome.runtime.getURL("popup.html#tab=add") }); window.close(); };
const first = () => adding ? another() : welcome();
/** The name on top of each screen, if there is more than one wallet. */
async function showName() { document.getElementById("which").textContent = (await wallets.list()).length > 1 ? wallets.mine.name : ""; }
async function newWords() {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const words = (await core.seedToWords(seed)).split(" ");
  const write = () => show(el("h1", {}, t("Schrijf deze 24 woorden op", "Write down these 24 words")),
    el("p", {}, t("Doe dat op papier, in deze volgorde. Wie deze woorden heeft, heeft je munten. Zonder deze woorden kan niemand je wallet herstellen. Maak er geen foto van en typ ze nooit op een website.", "On paper, in this order. Whoever has these words has your coins. Without them nobody can restore your wallet. Do not take a photo, and never type them on a website.")),
    el("ol", { className: "words box" }, ...words.map(word => el("li", {}, word))),
    el("div", { className: "row" }, button(t("Ik heb ze opgeschreven", "I have written them down"), check, true), button(t("Terug", "Back"), first)));
  const check = () => {
    const asked = [0, 1, 2].map(part => part * 8 + crypto.getRandomValues(new Uint8Array(1))[0] % 8);
    const inputs = asked.map(index => field(t("Woord ", "Word ") + (index + 1), { type: "text" }));
    show(el("h1", {}, t("Even controleren", "A quick check")), form(inputs.map(i => i.label), t("Verder", "Next"), async () => {
      if (inputs.some((input, i) => input.input.value.trim().toLowerCase() !== words[asked[i]])) throw new Error("check-words");
      choosePassword(value => wallet.create(seed, value), write);
    }, write));
  };
  write();
}
function choosePassword(use, back) {
  const first = password(t(`Wachtwoord (minstens ${core.PASSWORD_LENGTH} tekens)`, `Password (at least ${core.PASSWORD_LENGTH} characters)`), true), second = password(t("Nog een keer", "Once more"), true);
  show(el("h1", {}, t("Kies een wachtwoord", "Choose a password")), el("p", {}, t("Dit wachtwoord versleutelt je wallet op dit toestel. Je hebt het nodig voor elke betaling.", "This password encrypts your wallet on this device. You need it for each payment.")),
    form([first.label, second.label], t("Wallet maken", "Make wallet"), async say => {
      if (first.input.value.length < core.PASSWORD_LENGTH) throw new Error("short-password");
      if (first.input.value !== second.input.value) throw new Error("other-password");
      await wallets.add(wallet, () => use(first.input.value, say));
      await showName();
      history.replaceState(null, "", "#tab");
      await guard.unlocked();
      watch();
      home();
    }, back));
}
function restore() {
  const words = field(t("Je 24 woorden", "Your 24 words"), { rows: 5, autocapitalize: "off" });
  show(el("h1", {}, t("Wallet herstellen", "Restore wallet")), el("p", {}, t("De woorden van de Vigilum-node werken hier ook.", "The words of the Vigilum node work here too.")), form([words.label], t("Verder", "Next"), async () => {
    const seed = await core.wordsToSeed(words.input.value);
    if (!seed) throw new Error("bad-words");
    choosePassword((value, say) => wallet.restore(seed, value, index => say(t(`Adres ${index + 1} bekijken…`, `Looking at address ${index + 1}…`))), restore);
  }, first));
}

// --- Open and closed ---
/** Which wallet, and a way to add one. hash: what this window does after that. */
function choice(hash) {
  const which = el("select", { id: "wallets", ariaLabel: "Wallet", onchange: async () => {
    if (!which.value) { which.value = wallets.mine.key; return addWallet(); }
    await wallets.use(which.value);
    start(hash);
  } });
  wallets.list().then(list => which.append(...list.map(w => el("option", { value: w.key, selected: w.key === wallets.mine.key }, w.name)), el("option", { value: "" }, t("+ Nog een wallet", "+ Add a wallet"))));
  return which;
}
/** then: where this window was going. */
function closed(then) {
  const secret = password(t("Wachtwoord", "Password"));
  show(choice(location.hash), el("h1", {}, t("Je wallet is vergrendeld", "Your wallet is locked")), form([secret.label], t("Openen", "Unlock"), async () => {
    const seed = await core.unlock(wallet.state.vault, secret.input.value);
    if (!seed) throw new Error("wrong-password");
    seed.fill(0);
    await guard.unlocked();
    watch();
    then();
  }), el("p", { className: "soft" }, t("Wachtwoord vergeten? Niemand kan het voor je terugvinden. Met je 24 woorden kun je je wallet herstellen in een ander browserprofiel.", "Forgot your password? Nobody can find it for you. With your 24 words you can restore your wallet in another browser profile.")));
}
let watching = false;
/** From now on this window closes the wallet when nobody uses it. Loading again takes everything off the screen and out of the memory. Never while it is signing or sending. */
function watch() {
  const lock = document.getElementById("lock");
  lock.hidden = false;
  if (watching) return;
  watching = true;
  let used = Date.now();
  const look = async () => { if (!go.busy && !await guard.open()) location.reload(); };
  const use = async () => {
    if (Date.now() - used < 5000 && Date.now() >= used) return;
    used = Date.now();
    if (!await guard.use()) look();
  };
  for (const event of ["pointerdown", "pointermove", "keydown", "wheel"]) addEventListener(event, use, { passive: true, capture: true });
  addEventListener("visibilitychange", look);
  chrome.storage.session.onChanged.addListener(look); // the button in another window
  setInterval(look, 5000);
  lock.textContent = t("Vergrendelen", "Lock now");
  lock.onclick = async () => { if (!go.busy) await guard.lock((await wallets.list()).map(w => w.key)); };
}

// --- Daily use ---
const VERSION = chrome.runtime.getManifest().version;
function home() {
  const balance = el("p", { className: "balance" }, "…"), waiting = el("p", { className: "soft" }), ready = el("p", { className: "soft", id: "ready" }), votes = el("p", { className: "soft" }), tokens = el("div"), error = el("p", { className: "error" }), list = el("ul", { className: "list" });
  const vote = button(t("Stemmen", "Vote"), () => voteScreen());
  vote.hidden = true; // only there while a vote runs
  // A new version is never fetched by the wallet itself. The address is that of your own server, not one from its answer.
  const update = el("p", { className: "box", id: "update" });
  update.hidden = true;
  const which = choice(root.classList.contains("tab") ? "#tab" : "");
  show(update, which, el("div", { className: "soft" }, t("Saldo", "Balance")), balance, ready, waiting, votes,
    el("div", { className: "row" }, button(t("Versturen", "Send"), send, true), button(t("Ontvangen", "Receive"), receive), button(t("Ruilen", "Swap"), () => pickToken()), vote, button(t("Instellingen", "Settings"), settings), button(t("Kleine bedragen samenvoegen", "Combine small amounts"), combine)),
    error, tokens, el("h2", {}, t("Betalingen", "Payments")), list);
  const mine = current();
  const look = async () => {
    try {
      const data = await wallet.refresh(), names = await tokenNames(data);
      if (mine !== current()) return;
      balance.textContent = coins(data.balance);
      waiting.textContent = data.waiting ? t("Nog niet in een blok: ", "Not in a block yet: ") + coins(data.waiting) : "";
      votes.textContent = voteLine(data);
      vote.hidden = !data.votable;
      update.hidden = !core.newer(data.offered, VERSION);
      if (!update.hidden) update.replaceChildren(el("strong", {}, t(`Er is een nieuwe wallet: ${data.offered}. `, `There is a new wallet: ${data.offered}. `)), t(`Jij hebt ${VERSION}. Verwijder deze extensie niet: zet de nieuwe bestanden in dezelfde map. `, `You have ${VERSION}. Do not remove this extension: put the new files in the same folder. `),
        el("a", { href: wallet.server + "/join#update", target: "_blank", rel: "noreferrer" }, t("Zo werk je bij", "How to update")));
      ready.replaceChildren(...data.young ? [el("strong", {}, t("Nu te gebruiken: ", "You can use now: ") + coins(data.ready)), el("br"),
        t("Gemined, nog niet klaar: ", "Mined, not ready yet: ") + coins(data.young) + t(`. Het volgende deel is klaar bij blok ${data.youngUntil}, het is nu blok ${data.height}.`, `. The next part is ready at block ${data.youngUntil}, it is block ${data.height} now.`)] : []);
      error.textContent = "";
      list.replaceChildren(...data.payments.slice(0, 20).map(p => el("li", {},
        el("a", { href: `${wallet.server}/explorer#/tx/${p.txid}`, target: "_blank", rel: "noreferrer" }, p.height === null ? t("wacht op een blok", "waiting for a block") : t("blok ", "block ") + p.height),
        el("span", { className: "right" }, ...changes(p, names).map(([text, good]) => el("div", { className: good ? "good" : "" }, text))))));
      tokens.replaceChildren(...tokenList(data, names));
      if (!data.payments.length) list.replaceChildren(el("li", { className: "soft" }, t("Nog geen betalingen.", "No payments yet.")));
    } catch (e) {
      if (mine !== current()) return;
      error.textContent = explain(e);
    }
    later(look, 10000);
  };
  look();
}
async function receive() {
  const address = await wallet.newAddress();
  if (!address) {
    const secret = password(t("Wachtwoord", "Password"));
    return show(el("h1", {}, t("Nieuwe adressen maken", "Make new addresses")), form([secret.label], t("Verder", "Next"), async () => {
      const seed = await core.unlock(wallet.state.vault, secret.input.value);
      if (!seed) throw new Error("wrong-password");
      await wallet.fill(seed);
      seed.fill(0);
      await wallet.save();
      receive();
    }, home));
  }
  const copy = button(t("Kopiëren", "Copy"), async () => { await navigator.clipboard.writeText(address); copy.textContent = t("Gekopieerd", "Copied"); }, true);
  show(el("h1", {}, t("Ontvangen", "Receive")), el("p", {}, t("Geef dit adres aan wie je wil betalen. Je krijgt elke keer een nieuw adres; oude adressen blijven werken.", "Give this address to whoever wants to pay you. You get a new one each time; old addresses keep working.")),
    el("p", { className: "id box", id: "address" }, address), el("div", { className: "row" }, copy, button(t("Terug", "Back"), home)));
}
function send() {
  const to = field(t("Naar adres", "To address"), { rows: 3 }), amount = field(t("Bedrag in VGLM", "Amount in VGLM"), { type: "text", inputMode: "decimal" });
  const pace = speed(), all = el("input", { type: "checkbox", onchange: () => { amount.input.disabled = all.checked; } });
  show(el("h1", {}, t("Versturen", "Send")), form([to.label, amount.label, el("label", { className: "line" }, all, t("Alles versturen", "Send everything")), pace.label], t("Verder", "Next"), async () => {
    const units = all.checked ? 0n : core.parseAmount(amount.input.value);
    if (!all.checked && !units) throw new Error("bad-amount");
    confirm(await wallet.prepare(to.input.value.trim(), units, all.checked, pace.input.value === "faster"));
  }, home));
}
/** Many small receipts become a few large ones, in this wallet itself. */
function combine() {
  show(el("h1", {}, t("Kleine bedragen samenvoegen", "Combine small amounts")), el("p", {}, t(`In één betaling passen hoogstens ${core.MAX_INPUTS} ontvangsten. Met samenvoegen kun je daarna meer in één keer versturen.`, `At most ${core.MAX_INPUTS} receipts fit in one payment. After combining you can send more at once.`)), el("p", {}, t("Je wallet stuurt je kleine ontvangsten naar jezelf, als enkele grote bedragen. Je saldo blijft gelijk, op de kosten na. Je ziet eerst wat het kost.", "Your wallet sends your small receipts to yourself, as a few large amounts. Your balance stays the same, except for the fee. You see the fee first.")),
    form([], t("Berekenen", "Calculate"), async () => {
      const plan = await wallet.prepareCombine(), more = plan.after > core.MAX_INPUTS;
      review(plan, [[t("Ontvangsten nu", "Receipts now"), String(plan.before)], [t("Ontvangsten daarna", "Receipts after"), String(plan.after)], [t("Bedrag naar jezelf", "Amount to yourself"), coins(plan.amount)], [t("Kosten", "Fee"), coins(plan.fee)], [t("Transacties", "Transactions"), String(plan.parts.length)]],
        [el("p", {}, t("Let op je privacy: iedereen kan daarna zien dat deze ontvangsten van dezelfde persoon zijn.", "Mind your privacy: afterwards everybody can see that these receipts belong to the same person.")), more ? el("p", {}, t("Dit is een deel. Daarna kun je het nog eens doen.", "This is a part. You can do it again afterwards.")) : null].filter(Boolean),
        t("Wacht tot het in een blok staat, gemiddeld 20 seconden. Daarna kun je grotere bedragen versturen.", "Wait until it is in a block, 20 seconds on average. Then you can send larger amounts."), combine);
    }, home));
}
function confirm(plan) {
  review(plan, [[t("Naar", "To"), plan.address, "id"], [t("Bedrag", "Amount"), coins(plan.amount)], ...speedLine(plan), [t("Kosten", "Fee"), coins(plan.fee)], [t("Samen", "Total"), coins(plan.amount + plan.fee)]],
    [plan.left ? el("p", { className: "error" }, t(`Dit is niet alles: ${plan.left} andere ontvangsten passen er niet bij. Verstuur ze daarna, of voeg eerst kleine bedragen samen.`, `This is not everything: ${plan.left} other receipts do not fit. Send them afterwards, or combine small amounts first.`)) : null, el("p", {}, t("Een betaling kan niet ongedaan gemaakt worden.", "A payment cannot be undone."))].filter(Boolean), t("Gemiddeld staat je betaling na 20 seconden in een blok.", "On average your payment is in a block after 20 seconds."), send);
}
function settings() {
  const server = field(t("Adres van de server", "Address of the server"), { type: "url", value: wallet.server }), name = field(t("Naam, alleen op dit toestel", "Name, only on this device"), { type: "text", maxLength: NAME_LENGTH, value: wallets.mine.name });
  const lasts = n => n === 0 ? t("Nooit", "Never") : n === 60 ? t("Na 1 uur", "After 1 hour") : t(`Na ${n} minuten`, `After ${n} minutes`);
  const after = el("select", { id: "autolock" }, ...CHOICES.map(n => el("option", { value: String(n) }, lasts(n))));
  guard.minutes().then(n => { after.value = String(n); });
  show(el("h1", {}, t("Instellingen", "Settings")), el("p", {}, t("De server zoekt je munten op. Hij ziet je adressen, maar nooit je sleutels. Gebruik voor de meeste privacy je eigen node.", "The server looks up your coins. It sees your addresses, but never your keys. For the most privacy, use your own node.")),
    form([server.label], t("Bewaren", "Save"), async () => {
      let url;
      try { url = new URL(server.input.value.trim()); } catch { throw new Error("no-server"); }
      if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("no-server");
      wallet.state.server = url.origin;
      await wallet.save();
      home();
    }, home),
    el("h2", {}, t("Deze wallet", "This wallet")), form([name.label], t("Naam bewaren", "Save name"), async () => { await wallets.rename(name.input.value); await showName(); home(); }),
    el("h2", {}, t("Automatisch vergrendelen", "Lock automatically")), el("p", {}, t("Als je de wallet niet gebruikt, en als je de browser sluit. Dan ziet niemand op dit toestel zomaar je saldo. Voor een betaling is je wachtwoord altijd nodig.", "When you do not use the wallet, and when you close the browser. Then nobody at this device simply sees your balance. A payment always needs your password.")),
    form([el("label", {}, t("Vergrendelen", "Lock"), after)], t("Keuze bewaren", "Save choice"), async () => { await guard.choose(Number(after.value)); home(); }),
    el("h2", {}, t("Meer wallets", "More wallets")), button(t("Nog een wallet", "Add a wallet"), addWallet),
    el("h2", {}, t("Ruilsites", "Swap sites")), button(t("Toegestane sites", "Allowed sites"), sites),
    el("h2", {}, t("Je 24 woorden", "Your 24 words")), button(t("Woorden tonen", "Show words"), showWords),
    el("h2", {}, t("Wallet verwijderen", "Remove wallet")), button(t("Verwijderen van dit toestel", "Remove from this device"), remove), el("p", { className: "soft" }, t("Versie ", "Version ") + VERSION));
}
/** The websites that may open this wallet. */
async function sites() {
  const open = (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.url || ""; // the site where you opened the wallet
  const allowed = await allowedSites();
  const pattern = text => {
    let url;
    try { url = new URL(text.includes("://") ? text : "https://" + text); } catch { return null; }
    const good = url.protocol === "https:" ? /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(url.hostname) : url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    return good ? `${url.protocol}//${url.hostname}/*` : null;
  };
  const site = field(t("Adres van de site", "Address of the site"), { type: "text", inputMode: "url", value: pattern(open) ? new URL(open).origin : "" });
  show(el("h1", {}, t("Ruilsites", "Swap sites")), el("p", {}, t("Een toegestane site kan deze wallet openen met een ruil of een tokenstart al ingevuld, en daar een kost voor vragen: hoogstens 1% van een ruil, en hoogstens 10 VGLM voor een start. Ze ziet je saldo, adressen en sleutels niet. Jij ondertekent altijd zelf.", "An allowed site can open this wallet with a swap or a launch filled in, and ask a fee for it: at most 1% of a swap, and at most 10 VGLM for a launch. It cannot see your balance, addresses or keys. You always sign yourself.")),
    el("p", { className: "soft" }, t("Kijk goed naar het adres. Een nagemaakte site lijkt vaak op de echte.", "Look closely at the address. A fake site often looks like the real one.")),
    ...allowed.length ? [el("ul", { className: "list" }, ...allowed.map(origin => el("li", {}, el("span", { className: "id" }, origin.slice(0, -2)), button(t("Intrekken", "Revoke"), async () => { await removeSite(origin); sites(); }))))] : [el("p", {}, t("Je hebt nog geen sites toegestaan. Ruilen in deze wallet zelf kan altijd, zonder kost van een site.", "You have not allowed any sites yet. You can always swap in this wallet itself, without a fee of a site."))],
    form([site.label], t("Toestaan", "Allow"), async () => {
      const origin = pattern(site.input.value.trim());
      if (!origin) throw new Error("bad-website");
      if (!await addSite(origin)) throw new Error("not-allowed");
      sites();
    }, settings), el("p", { className: "soft" }, t("Herlaad daarna de pagina van de site.", "Then reload the page of the site.")));
}
function showWords() {
  const secret = password(t("Wachtwoord", "Password"));
  show(el("h1", {}, t("Je 24 woorden", "Your 24 words")), el("p", {}, t("Zorg dat niemand meekijkt.", "Make sure that nobody is watching.")), form([secret.label], t("Tonen", "Show"), async () => {
    const seed = await core.unlock(wallet.state.vault, secret.input.value);
    if (!seed) throw new Error("wrong-password");
    const words = (await core.seedToWords(seed)).split(" ");
    seed.fill(0);
    show(el("h1", {}, t("Je 24 woorden", "Your 24 words")), el("ol", { className: "words box" }, ...words.map(word => el("li", {}, word))), button(t("Klaar", "Done"), home, true));
  }, settings));
}
function remove() {
  const secret = password(t("Wachtwoord", "Password")), sure = el("input", { type: "checkbox", required: true });
  show(el("h1", {}, t("Wallet verwijderen", "Remove wallet")), el("p", {}, t("Deze wallet: ", "This wallet: "), el("strong", {}, wallets.mine.name)), el("p", { className: "error" }, t("Zonder je 24 woorden ben je je munten daarna voorgoed kwijt.", "Without your 24 words your coins are then lost forever.")),
    form([el("label", { className: "line" }, sure, t("Ik heb mijn 24 woorden op papier", "I have my 24 words on paper")), secret.label], t("Verwijderen", "Remove"), async () => {
      const seed = await core.unlock(wallet.state.vault, secret.input.value);
      if (!seed) throw new Error("wrong-password");
      seed.fill(0);
      await guard.forget();
      await wallets.remove();
      start(root.classList.contains("tab") ? "#tab" : "");
    }, settings));
}

// --- Start ---
// For now everybody sees English. The Dutch texts are still in the code.
root.lang = "en";
document.getElementById("warn").textContent = t("Niet geauditeerd. Alleen voor testmunten zonder waarde.", "Not audited. Only for test coins without value.");
root.classList.toggle("tab", /^#tab(=add)?$/.test(location.hash));
let adding = location.hash === "#tab=add";
go.home = go.done = home;
if (location.hash.startsWith("#ask=")) {
  // A site opened this window. It closes when you are done, or when you click on a button of a site again. Never while it is signing or sending.
  go.done = async () => chrome.tabs.remove((await chrome.tabs.getCurrent()).id);
  chrome.runtime.onMessage.addListener((message, sender) => { if (message === "another" && sender.id === chrome.runtime.id && !sender.tab && !go.busy) go.done(); });
}
await core.loadLibrary(await (await fetch("mldsa.wasm")).arrayBuffer());
await wallets.open();
await showName();
if (!await wallet.load()) { adding = false; welcome(); } else if (adding) another(); else if (await guard.open()) { watch(); begin(); } else closed(begin);
/** What this window is for. */
function begin() {
  const request = new URLSearchParams(location.hash.slice(1));
  if (request.get("ask") === "vote" && request.get("question")) questionScreen(request.get("question"), request.get("from"));
  else if (request.get("ask") === "vote") voteScreen(request.get("answer"), request.get("from")); else if (!openRequest(request)) home();
}
