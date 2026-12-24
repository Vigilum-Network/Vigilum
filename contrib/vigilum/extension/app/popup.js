// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// The screens. Text from outside is only shown as text, never as HTML.
import * as core from "./core.js";
import { Wallet } from "./wallet.js";

const root = document.documentElement;
const view = document.getElementById("view");
const area = chrome.storage.local;
const wallet = new Wallet({
  get: async () => (await area.get("wallet")).wallet,
  set: state => area.set({ wallet: state }),
});
let timer = 0;
let screen = 0;

const t = (nl, en) => root.lang === "nl" ? nl : en;
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c !== null && c !== undefined));
  return node;
};
const button = (text, onclick, main = false) => el("button", { type: "button", className: main ? "main" : "", onclick }, text);
const field = (text, props) => {
  const input = el(props.rows ? "textarea" : "input", { autocomplete: "off", spellcheck: false, ...props });
  return { input, label: el("label", {}, text, input) };
};
const password = (text, fresh = false) => field(text, { type: "password", autocomplete: fresh ? "new-password" : "current-password" });
const show = (...parts) => { clearTimeout(timer); ++screen; view.replaceChildren(...parts.filter(Boolean)); view.querySelector("input,textarea")?.focus(); };
const coins = units => {
  const value = units < 0n ? -units : units;
  const rest = String(value % core.COIN).padStart(8, "0").replace(/0{1,6}$/, "");
  return (units < 0n ? "−" : "") + (value / core.COIN).toLocaleString(root.lang === "nl" ? "nl-BE" : "en-GB") + (root.lang === "nl" ? "," : ".") + rest + " VGLM";
};
const ERRORS = {
  "no-server": ["Geen verbinding met de server. Controleer je internet of het serveradres bij Instellingen.", "No connection to the server. Check your internet or the server address in Settings."],
  "wrong-network": ["Deze server hoort niet bij het Vigilum-testnet.", "This server is not for the Vigilum testnet."],
  "bad-address": ["Dit is geen Vigilum-testnetadres. Zo'n adres begint met tvglm1.", "This is not a Vigilum testnet address. Those start with tvglm1."],
  "bad-amount": ["Vul een bedrag in, bijvoorbeeld 1,5.", "Enter an amount, for example 1.5."],
  "too-small": ["Dit bedrag is te klein. Het minimum is 0,00012 VGLM.", "This amount is too small. The minimum is 0.00012 VGLM."],
  "not-enough": ["Je hebt niet genoeg voor dit bedrag plus de kosten. Pas gemined of ontvangen? Wacht dan nog even.", "You do not have enough for this amount and the fee. Just mined or received? Then wait a little."],
  "too-many-coins": ["Dit bedrag bestaat uit te veel kleine ontvangsten. Verstuur het in delen.", "This amount consists of too many small receipts. Send it in parts."],
  "wrong-password": ["Dit wachtwoord klopt niet.", "This password is not right."],
  "short-password": [`Kies een wachtwoord van minstens ${core.PASSWORD_LENGTH} tekens.`, `Choose a password of at least ${core.PASSWORD_LENGTH} characters.`],
  "other-password": ["De twee wachtwoorden zijn niet gelijk.", "The two passwords are not the same."],
  "bad-words": ["Deze 24 woorden kloppen niet. Controleer de spelling en de volgorde.", "These 24 words are not right. Check the spelling and the order."],
  "check-words": ["Eén of meer woorden kloppen niet. Kijk op je papier.", "One or more words are not right. Look at your paper."],
};
const explain = e => ERRORS[e.message] ? t(...ERRORS[e.message]) : t("Er ging iets mis: ", "Something went wrong: ") + e.message;
/** A form with a place for errors, that cannot be sent twice. */
function form(parts, text, action, back) {
  const error = el("p", { className: "error" });
  error.setAttribute("role", "alert");
  const submit = el("button", { type: "submit", className: "main" }, text);
  return el("form", {
    onsubmit: async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      error.textContent = "";
      submit.textContent = t("Even geduld…", "One moment…");
      try { await action(message => { submit.textContent = message; }); } catch (e) { error.textContent = explain(e); }
      submit.textContent = text;
      submit.disabled = false;
    },
  }, ...parts, error, el("div", { className: "row" }, submit, back ? button(t("Terug", "Back"), back) : null));
}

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
async function newWords() {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const words = (await core.seedToWords(seed)).split(" ");
  const write = () => show(el("h1", {}, t("Schrijf deze 24 woorden op", "Write down these 24 words")),
    el("p", {}, t("Doe dat op papier, in deze volgorde. Wie deze woorden heeft, heeft je munten. Zonder deze woorden kan niemand je wallet herstellen. Maak er geen foto van en typ ze nooit op een website.", "On paper, in this order. Whoever has these words has your coins. Without them nobody can restore your wallet. Do not take a photo, and never type them on a website.")),
    el("ol", { className: "words box" }, ...words.map(word => el("li", {}, word))),
    el("div", { className: "row" }, button(t("Ik heb ze opgeschreven", "I have written them down"), check, true), button(t("Terug", "Back"), welcome)));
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
      await use(first.input.value, say);
      home();
    }, back));
}
function restore() {
  const words = field(t("Je 24 woorden", "Your 24 words"), { rows: 5, autocapitalize: "off" });
  show(el("h1", {}, t("Wallet herstellen", "Restore wallet")), el("p", {}, t("De woorden van de Vigilum-node werken hier ook.", "The words of the Vigilum node work here too.")), form([words.label], t("Verder", "Next"), async () => {
    const seed = await core.wordsToSeed(words.input.value);
    if (!seed) throw new Error("bad-words");
    choosePassword((value, say) => wallet.restore(seed, value, index => say(t(`Adres ${index + 1} bekijken…`, `Looking at address ${index + 1}…`))), restore);
  }, welcome));
}

// --- Daily use ---
function home() {
  const balance = el("p", { className: "balance" }, "…"), waiting = el("p", { className: "soft" }), error = el("p", { className: "error" }), list = el("ul", { className: "list" });
  show(el("div", { className: "soft" }, t("Saldo", "Balance")), balance, waiting,
    el("div", { className: "row" }, button(t("Versturen", "Send"), send, true), button(t("Ontvangen", "Receive"), receive), button(t("Instellingen", "Settings"), settings)),
    error, el("h2", {}, t("Betalingen", "Payments")), list);
  const mine = screen;
  const update = async () => {
    try {
      const data = await wallet.refresh();
      if (mine !== screen) return;
      balance.textContent = coins(data.balance);
      waiting.textContent = data.waiting ? t("Nog niet in een blok: ", "Not in a block yet: ") + coins(data.waiting) : "";
      error.textContent = "";
      list.replaceChildren(...data.payments.slice(0, 20).map(p => el("li", {},
        el("a", { href: `${wallet.server}/explorer#/tx/${p.txid}`, target: "_blank", rel: "noreferrer" }, p.height === null ? t("wacht op een blok", "waiting for a block") : t("blok ", "block ") + p.height),
        el("span", { className: p.change > 0 ? "good" : "" }, (p.change > 0 ? "+" : "") + coins(BigInt(p.change))))));
      if (!data.payments.length) list.replaceChildren(el("li", { className: "soft" }, t("Nog geen betalingen.", "No payments yet.")));
    } catch (e) {
      if (mine !== screen) return;
      error.textContent = explain(e);
    }
    timer = setTimeout(update, 10000);
  };
  update();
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
  const all = el("input", { type: "checkbox", onchange: () => { amount.input.disabled = all.checked; } });
  show(el("h1", {}, t("Versturen", "Send")), form([to.label, amount.label, el("label", { className: "line" }, all, t("Alles versturen", "Send everything"))], t("Verder", "Next"), async () => {
    const units = all.checked ? 0n : core.parseAmount(amount.input.value);
    if (!all.checked && !units) throw new Error("bad-amount");
    confirm(await wallet.prepare(to.input.value.trim(), units, all.checked));
  }, home));
}
function confirm(plan) {
  const secret = password(t("Wachtwoord", "Password"));
  const line = (name, value, cls = "") => [el("dt", {}, name), el("dd", { className: cls }, value)];
  show(el("h1", {}, t("Klopt dit?", "Is this right?")), el("dl", { className: "box" }, ...line(t("Naar", "To"), plan.address, "id"), ...line(t("Bedrag", "Amount"), coins(plan.amount)), ...line(t("Kosten", "Fee"), coins(plan.fee)), ...line(t("Samen", "Total"), coins(plan.amount + plan.fee))),
    el("p", {}, t("Een betaling kan niet ongedaan gemaakt worden.", "A payment cannot be undone.")), form([secret.label], t("Betalen", "Pay"), async () => {
      const txid = await wallet.pay(plan, secret.input.value);
      show(el("h1", { className: "good" }, t("Verstuurd", "Sent")), el("p", {}, t("Gemiddeld staat je betaling na één minuut in een blok.", "On average your payment is in a block after one minute.")), el("p", { className: "id box", id: "sent" }, txid), button(t("Klaar", "Done"), home, true));
    }, send));
}
function settings() {
  const server = field(t("Adres van de server", "Address of the server"), { type: "url", value: wallet.server });
  show(el("h1", {}, t("Instellingen", "Settings")), el("p", {}, t("De server zoekt je munten op. Hij ziet je adressen, maar nooit je sleutels. Gebruik voor de meeste privacy je eigen node.", "The server looks up your coins. It sees your addresses, but never your keys. For the most privacy, use your own node.")),
    form([server.label], t("Bewaren", "Save"), async () => {
      let url;
      try { url = new URL(server.input.value.trim()); } catch { throw new Error("no-server"); }
      if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("no-server");
      wallet.state.server = url.origin;
      await wallet.save();
      home();
    }, home),
    el("h2", {}, t("Je 24 woorden", "Your 24 words")), button(t("Woorden tonen", "Show words"), showWords),
    el("h2", {}, t("Wallet verwijderen", "Remove wallet")), button(t("Verwijderen van dit toestel", "Remove from this device"), remove));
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
  show(el("h1", {}, t("Wallet verwijderen", "Remove wallet")), el("p", { className: "error" }, t("Zonder je 24 woorden ben je je munten daarna voorgoed kwijt.", "Without your 24 words your coins are then lost forever.")),
    form([el("label", { className: "line" }, sure, t("Ik heb mijn 24 woorden op papier", "I have my 24 words on paper")), secret.label], t("Verwijderen", "Remove"), async () => {
      const seed = await core.unlock(wallet.state.vault, secret.input.value);
      if (!seed) throw new Error("wrong-password");
      seed.fill(0);
      await area.remove("wallet");
      wallet.state = undefined;
      welcome();
    }, settings));
}

// --- Start ---
const language = document.getElementById("language");
function setLanguage(value) {
  root.lang = value;
  language.textContent = t("English", "Nederlands");
  document.getElementById("warn").textContent = t("Niet geauditeerd. Alleen voor testmunten zonder waarde.", "Not audited. Only for test coins without value.");
}
root.classList.toggle("tab", location.hash === "#tab");
setLanguage((await area.get("language")).language || (navigator.language.startsWith("nl") ? "nl" : "en"));
language.onclick = async () => {
  setLanguage(root.lang === "nl" ? "en" : "nl");
  await area.set({ language: root.lang });
  if (wallet.state) home(); else welcome();
};
await core.loadLibrary(await (await fetch("mldsa.wasm")).arrayBuffer());
if (await wallet.load()) home(); else welcome();
