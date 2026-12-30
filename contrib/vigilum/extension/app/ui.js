// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// The parts of all screens. Text from outside is only shown as text, never as HTML.
import * as core from "./core.js";
import { Wallet } from "./wallet.js";
import { Guard } from "./guard.js";
import { NAME_LENGTH, Wallets } from "./wallets.js";

export const root = document.documentElement;
export const view = document.getElementById("view");
export const area = chrome.storage.local;
export const wallets = new Wallets(area);
export const wallet = new Wallet(wallets);
export const guard = new Guard(area, chrome.storage.session, () => wallets.mine.key);
let timer = 0;
let screen = 0;
export const current = () => screen; // changes with every screen
export const later = (work, wait) => { timer = setTimeout(work, wait); };
export const go = { busy: 0 }; // the way back: go.home(), and after sending: go.done(). busy: how many forms are at work

export const t = (nl, en) => root.lang === "nl" ? nl : en;
export const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c !== null && c !== undefined));
  return node;
};
export const button = (text, onclick, main = false) => el("button", { type: "button", className: main ? "main" : "", onclick }, text);
export const field = (text, props) => {
  const input = el(props.rows ? "textarea" : "input", { autocomplete: "off", spellcheck: false, ...props });
  return { input, label: el("label", {}, text, input) };
};
/** How much fee: the minimum, or twice that to go first when it is busy. */
export const speed = () => {
  const input = el("select", { id: "speed" }, el("option", { value: "normal" }, t("Normaal: de laagste kosten", "Normal: the lowest fee")), el("option", { value: "faster" }, t("Sneller: ongeveer dubbele kosten", "Faster: about twice the fee")));
  return { input, label: el("label", {}, t("Snelheid", "Speed"), input, el("span", { className: "hint" }, t("Sneller helpt alleen als er veel betalingen wachten. Het extra deel is voor de miner.", "Faster only helps when many payments are waiting. The extra part goes to the miner."))) };
};
export const speedLine = plan => plan.faster ? [[t("Snelheid", "Speed"), t("Sneller", "Faster")]] : [];
export const password = (text, fresh = false) => field(text, { type: "password", autocomplete: fresh ? "new-password" : "current-password" });
export const show = (...parts) => { clearTimeout(timer); ++screen; view.replaceChildren(...parts.filter(Boolean)); view.querySelector("input,textarea")?.focus(); };
/** Units with decimals. keep: how many decimals to show at least. */
export const amount = (units, decimals, keep = 0) => {
  const digits = String(units < 0n ? -units : units).padStart(decimals + 1, "0"), at = digits.length - decimals;
  const rest = digits.slice(at).replace(/0+$/, "").padEnd(keep, "0");
  return (units < 0n ? "−" : "") + digits.slice(0, at).replace(/\B(?=(\d{3})+$)/g, "\u00a0") + (rest ? (root.lang === "nl" ? "," : ".") + rest : "");
};
/** For a list: a large amount without decimals, so that it fits. Never more than there is. */
export const brief = (units, decimals) => { const one = 10n ** BigInt(decimals); return units >= 1000n * one ? amount(units / one, 0) : amount(units, decimals); };
export const coins = units => amount(units, 8, 2) + " VGLM";
const ERRORS = {
  "no-server": ["Geen verbinding met de server. Controleer je internet of het serveradres bij Instellingen.", "No connection to the server. Check your internet or the server address in Settings."],
  "wrong-network": ["Deze server hoort niet bij het Vigilum-testnet.", "This server is not for the Vigilum testnet."],
  "bad-address": ["Dit is geen Vigilum-testnetadres. Zo'n adres begint met tvglm1.", "This is not a Vigilum testnet address. Those start with tvglm1."],
  "bad-amount": ["Vul een bedrag in, bijvoorbeeld 1,5.", "Enter an amount, for example 1.5."],
  "too-small": ["Dit bedrag is te klein. Het minimum is 0,00012 VGLM.", "This amount is too small. The minimum is 0.00012 VGLM."],
  "not-enough": ["Je hebt niet genoeg voor dit bedrag plus de kosten. Pas gemined of ontvangen? Wacht dan nog even.", "You do not have enough for this amount and the fee. Just mined or received? Then wait a little."],
  "held-by-vote": ["Een deel van je munten stemt nu. Zonder die munten heb je niet genoeg. Trek je stem in, of kies een kleiner bedrag.", "A part of your coins votes now. Without those you do not have enough. Take back your vote, or choose a smaller amount."],
  "no-answer": ["Kies eerst een antwoord.", "Choose an answer first."],
  "small-vote": ["Stem met minstens 0,001 VGLM.", "Vote with at least 0.001 VGLM."],
  "no-votes": ["Je hebt geen stem om in te trekken.", "You have no vote to take back."],
  "no-vote-now": ["Dat kan nu niet. Kijk wanneer de volgende stemming begint.", "That is not possible now. See when the next vote starts."],
  "part-sent": ["Een deel is verstuurd, maar niet alles. Wacht op een blok, kijk je stem na en stem zo nodig opnieuw.", "A part was sent, but not everything. Wait for a block, look at your vote and vote again if needed."],
  "not-enough-tokens": ["Je hebt niet genoeg van dit token. Pas ontvangen? Wacht dan op het volgende blok.", "You do not have enough of this token. Just received? Then wait for the next block."],
  "burn-address": ["Dit is het burn-adres: wat daarheen gaat, is voor altijd weg. Wil je tokens verbranden, open dan het token en kies Verbranden. VGLM verbranden kan niet.", "This is the burn address: what goes there is gone for ever. To burn tokens, open the token and choose Burn. VGLM cannot be burned."],
  "bad-token": ["Dit token bestaat niet op deze keten. Een kenmerk heeft 64 tekens.", "This token does not exist on this chain. An id has 64 characters."],
  "bad-units": ["Vul een aantal in. Let op het aantal cijfers na de komma.", "Enter an amount. Mind the number of decimals."],
  "bad-launch": ["Symbool: 1 tot 10 hoofdletters of cijfers. Naam: 1 tot 40 gewone tekens. Aantal: hooguit 10^18 kleinste eenheden.", "Symbol: 1 to 10 capital letters or digits. Name: 1 to 40 ordinary characters. Supply: at most 10^18 smallest units."],
  "bad-symbol": ["Het symbool klopt niet. Gebruik 1 tot 10 hoofdletters of cijfers, zonder spaties.", "The symbol is not right. Use 1 to 10 capital letters or digits, without spaces."],
  "bad-token-name": ["De naam klopt niet. Gebruik 1 tot 40 gewone letters, cijfers of leestekens, zonder accenten of emoji.", "The name is not right. Use 1 to 40 plain letters, digits or punctuation marks, without accents or emoji."],
  "bad-supply": ["Het aantal tokens klopt niet. Typ alleen cijfers, zonder punten of spaties, bijvoorbeeld 1000000.", "The number of tokens is not right. Type digits only, without dots, commas or spaces, for example 1000000."],
  "bad-bio": [`Gebruik hooguit ${core.BIO_LENGTH} gewone tekens.`, `Use at most ${core.BIO_LENGTH} ordinary characters.`],
  "bad-logo": ["Kies een plaatje: PNG, JPG of WebP, hooguit 10 MB.", "Choose a picture: PNG, JPG or WebP, at most 10 MB."],
  "not-founder": ["Alleen wie dit token gestart heeft, kan de tekst en het logo veranderen. Dat is niet deze wallet.", "Only who launched this token can change its text and logo. That is not this wallet."],
  "too-little": ["Dit is te weinig voor deze pool.", "This is too little for this pool."],
  "bad-site": ["Deze site vraagt een kost die niet klopt. Er is niets ondertekend.", "This site asks a fee that is not valid. Nothing was signed."],
  "bad-website": ["Vul het adres van een website in, bijvoorbeeld https://dex.vigilum.network.", "Enter the address of a website, for example https://dex.vigilum.network."],
  "not-allowed": ["Je browser heeft geen toestemming gekregen.", "Your browser did not get permission."],
  "no-pool": ["Dit token heeft nog geen pool.", "This token has no pool yet."],
  "bad-lock": ["Kies een datum in de toekomst, uiterlijk begin 2038.", "Choose a date in the future, before 2038."],
  "not-yet": ["Het slot is nog niet open. De keten loopt enkele minuten achter op de klok. Probeer het zo opnieuw.", "The lock is not open yet. The chain is a few minutes behind the clock. Try again soon."],
  "too-many-coins": ["Dit bedrag bestaat uit te veel kleine ontvangsten. Voeg ze eerst samen: kies Kleine bedragen samenvoegen op het eerste scherm. Of verstuur in delen.", "This amount consists of too many small receipts. Combine them first: choose Combine small amounts on the first screen. Or send in parts."],
  "nothing-to-combine": ["Samenvoegen is nu niet nodig: alles wat je hebt en in een blok staat, past al in één betaling.", "There is no need to combine now: everything you have that is in a block already fits in one payment."],
  "part-combined": ["Een deel is samengevoegd, maar niet alles. Er is niets kwijt. Wacht op een blok en probeer het opnieuw.", "A part was combined, but not everything. Nothing is lost. Wait for a block and try again."],
  "wait-block": ["Je munten zijn nog onderweg van een vorige transactie. Wacht op een blok (gemiddeld 20 seconden) en probeer het opnieuw.", "Your coins are still on their way from an earlier transaction. Wait for a block (20 seconds on average) and try again."],
  "have-wallet": ["Een wallet met deze 24 woorden staat al op dit toestel.", "A wallet with these 24 words is already on this device."],
  "bad-name": [`Kies een naam van hooguit ${NAME_LENGTH} tekens, die je nog niet gebruikt.`, `Choose a name of at most ${NAME_LENGTH} characters that you do not use yet.`],
  "wrong-password": ["Dit wachtwoord klopt niet.", "This password is not right."],
  "short-password": [`Kies een wachtwoord van minstens ${core.PASSWORD_LENGTH} tekens.`, `Choose a password of at least ${core.PASSWORD_LENGTH} characters.`],
  "other-password": ["De twee wachtwoorden zijn niet gelijk.", "The two passwords are not the same."],
  "bad-words": ["Deze 24 woorden kloppen niet. Controleer de spelling en de volgorde.", "These 24 words are not right. Check the spelling and the order."],
  "check-words": ["Eén of meer woorden kloppen niet. Kijk op je papier.", "One or more words are not right. Look at your paper."],
};
/** Too many tokens: say what is possible. */
function tooMany({ tokens, decimals }, chosen) {
  const most = amount(tokens, 0), places = n => t(n === 1 ? "1 cijfer na de komma" : `${n} cijfers na de komma`, n === 1 ? "1 decimal" : `${n} decimals`);
  return t(`Te veel tokens voor ${places(chosen)}. Kies hooguit ${most} tokens`, `Too many tokens for ${places(chosen)}. Choose at most ${most} tokens`) + (decimals < 0 ? "." : t(`, of hooguit ${places(decimals)}.`, `, or at most ${places(decimals)}.`));
}
export const explain = e => e.message === "many-tokens" ? tooMany(e.problem, e.chosen) : e.message === "not-enough" && wallet.voting ? t(...ERRORS["held-by-vote"]) : ERRORS[e.message] ? t(...ERRORS[e.message]) : t("Er ging iets mis: ", "Something went wrong: ") + e.message;
/** A form with a place for errors, that cannot be sent twice. */
export function form(parts, text, action, back) {
  const error = el("p", { className: "error" });
  error.setAttribute("role", "alert");
  const submit = el("button", { type: "submit", className: "main" }, text);
  return el("form", {
    onsubmit: async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      ++go.busy;
      error.textContent = "";
      submit.textContent = t("Even geduld…", "One moment…");
      try { await action(message => { submit.textContent = message; }); } catch (e) { error.textContent = explain(e); }
      --go.busy;
      submit.textContent = text;
      submit.disabled = false;
    },
  }, ...parts, error, el("div", { className: "row" }, submit, back ? button(t("Terug", "Back"), back) : null));
}

/** Show a plan. Nothing happens before the password. lines: [[name, value, class]], after: what to say when it is sent */
export function review(plan, lines, notes, after, back) {
  const secret = password(t("Wachtwoord", "Password"));
  if (document.getElementById("which").textContent) lines = [[t("Uit wallet", "From wallet"), wallets.mine.name], ...lines];
  show(el("h1", {}, t("Klopt dit?", "Is this right?")), el("dl", { className: "box" }, ...lines.flatMap(([name, value, cls]) => [el("dt", {}, name), el("dd", { className: cls || "" }, value)])),
    form([...notes, secret.label], t("Ondertekenen", "Sign"), async say => {
      const txid = await wallet.pay(plan, secret.input.value, (part, all) => { if (all > 1) say(t(`Deel ${part} van ${all}…`, `Part ${part} of ${all}…`)); });
      show(el("h1", { className: "good" }, t("Verstuurd", "Sent")), el("p", {}, after), plan.bioFailed ? el("p", { className: "error" }, t("De tekst over je token is niet bewaard. Open je token zo meteen en kies Tekst aanpassen.", "The text about your token was not saved. Open your token in a moment and choose Change the text.")) : null, el("p", { className: "id box", id: "sent" }, txid), button(t("Klaar", "Done"), go.done, true));
    }, back));
}
