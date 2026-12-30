// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// The screens for tokens, pools and swaps. A website can only ask to open one of these with some fields filled in. What is
// signed is always calculated here, and shown first.
import * as core from "./core.js";
import { amount, brief, button, coins, current, el, explain, field, form, go, password, review, root, show, speed, speedLine, t, wallet } from "./ui.js";

const short = id => id.slice(0, 6) + "…" + id.slice(-6);
const known = new Map(); // names and decimals never change
async function name(id) {
  if (!known.has(id)) {
    const facts = await wallet.token(id);
    known.set(id, facts.sharesOf ? { ...facts, symbol: t("aandelen", "shares"), of: await name(facts.sharesOf) } : facts);
  }
  return known.get(id);
}
const title = facts => facts.of ? t(`aandelen ${facts.of.symbol}-pool`, `shares of ${facts.of.symbol} pool`) : facts.symbol;
const units = (value, facts) => amount(value, facts.decimals) + " " + title(facts);

// The same snowflake as on the site, drawn from the id of a token.
function flake(id) {
  const NS = "http://www.w3.org/2000/svg", at = i => parseInt(id[i], 16), svg = document.createElementNS(NS, "svg");
  const draw = (name, attributes) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, v); svg.append(e); };
  svg.setAttribute("viewBox", "-50 -50 100 100");
  svg.setAttribute("class", "flake");
  svg.setAttribute("aria-hidden", "true");
  const hue = 150 + parseInt(id.slice(0, 2), 16) / 255 * 150;
  draw("circle", { r: 50, fill: `hsl(${hue} 70% 17%)` });
  let arm = "M0 0V-39";
  for (const [i, y] of [9, 18, 27, 34].entries()) { const d = at(2 + i) * (39 - y / 2) / 30; if (d > 1) arm += `M${-d} ${-y - d * 0.7}L0 ${-y}L${d} ${-y - d * 0.7}`; }
  if (at(6) & 1) arm += "M-5 -39H5";
  for (let k = 0; k < 6; ++k) draw("path", { d: arm, transform: `rotate(${k * 60})`, fill: "none", stroke: `hsl(${hue} 85% 82%)`, "stroke-width": 3, "stroke-linecap": "round", "stroke-linejoin": "round" });
  if (at(7) > 5) draw("circle", { r: 3 + at(7) / 2, fill: at(6) & 2 ? `hsl(${hue} 85% 82%)` : "none", stroke: `hsl(${hue} 85% 82%)`, "stroke-width": 3 });
  return svg;
}
/** The logo of a token, if whoever runs the server approved one. It can be a copy of another, so the snowflake of the id stays with it. */
function badge({ id, logo }) {
  if (!core.logoName(logo) || !/^[0-9a-f]{64}$/.test(id)) return "";
  const all = el("span", { className: "badge" }), image = el("img", { alt: "", width: 40, height: 40, referrerPolicy: "no-referrer", onerror: () => all.remove() }); // taken away in the meantime
  image.src = `${wallet.server}/logo/${id}/${logo}`;
  all.append(image, flake(id));
  return all;
}
const picture = facts => badge(facts.of || facts); // shares of a pool: that of its token

// --- On the first screen ---
export async function tokenNames({ tokens, payments, orders, locks }) {
  const ids = new Set([...tokens.keys(), ...locks.map(l => l.token), ...orders.map(o => o.token), ...payments.slice(0, 20).flatMap(p => [...p.tokens.keys()])]);
  return new Map(await Promise.all([...ids].map(async id => [id, await name(id)])));
}
/** What a payment changed: [[text, whether it came in]] */
export function changes(payment, names) {
  const list = [...payment.tokens].filter(([, value]) => value).map(([id, value]) => [(value > 0n ? "+" : "") + units(value, names.get(id)), value > 0n]);
  return [...list, ...payment.change || !list.length ? [[(payment.change > 0 ? "+" : "") + coins(BigInt(payment.change)), payment.change > 0]] : []];
}
const KINDS = { buy: () => t("Koop", "Buy"), sell: () => t("Verkoop", "Sell"), add: () => t("Liquiditeit toevoegen", "Add liquidity"), remove: () => t("Liquiditeit opnemen", "Remove liquidity") };
const moment = seconds => new Date(seconds * 1000).toLocaleString(root.lang === "nl" ? "nl-BE" : "en-GB", { dateStyle: "long", timeStyle: "short" });
const open = lock => lock.until <= Date.now() / 1000;
export function tokenList({ tokens, orders, locks }, names) {
  const mine = [...tokens].filter(([, value]) => value > 0n);
  return [
    ...orders.map(o => el("p", { className: "box" }, t("Wacht op een blok: ", "Waiting for a block: ") + `${KINDS[o.kind]()} ${names.get(o.token).symbol}`)),
    ...mine.length ? [el("h2", {}, "Tokens"), ...mine.map(([id, value]) => el("button", { type: "button", className: "token", onclick: () => tokenScreen(id, value) }, picture(names.get(id)),
      el("span", {}, title(names.get(id)), el("small", {}, short(names.get(id).sharesOf || id))), el("span", {}, brief(value, names.get(id).decimals))))] : [],
    ...locks.length ? [el("h2", {}, t("Vastgezet", "Locked")), ...locks.map(lock => el("button", { type: "button", className: "token", onclick: () => lockScreen(lock) }, picture(names.get(lock.token)),
      el("span", {}, title(names.get(lock.token)), el("small", {}, open(lock) ? t("het slot is open", "the lock is open") : t("vast tot ", "locked until ") + moment(lock.until))), el("span", {}, brief(lock.units, names.get(lock.token).decimals))))] : []];
}

// --- One token ---
const identity = facts => [[t("Token", "Token"), `${facts.symbol} (${facts.name})`], [t("Kenmerk", "Id"), facts.id, "id"]];
const NAMES = () => el("p", { className: "soft" }, t("Iedereen kan een token met dezelfde naam maken. Vergelijk het kenmerk met dat van de maker.", "Anyone can make a token with the same name. Compare the id with that of its maker."));
/** Show that something is loading, and errors with a way back. */
export async function loading(work, back = go.home) {
  show(el("p", { className: "soft" }, t("Even geduld…", "One moment…")));
  const mine = current();
  try {
    const result = await work();
    return mine === current() ? result : null;
  } catch (e) {
    if (mine === current()) show(el("p", { className: "error" }, explain(e)), button(t("Terug", "Back"), back));
    return null;
  }
}
const lines = list => list.flatMap(([key, value, cls]) => [el("dt", {}, key), el("dd", { className: cls || "" }, value)]);
export const box = list => el("dl", { className: "box" }, ...lines(list));
async function tokenScreen(id, value) {
  const facts = await loading(async () => { await name(id); return wallet.token(id); });
  if (!facts) return;
  if (facts.sharesOf) {
    const token = await loading(() => wallet.token(facts.sharesOf));
    if (!token?.pool) return;
    const part = core.quoteRemove(token.pool, value);
    return show(el("h1", { className: "named" }, badge(token), title(known.get(id))), box([...identity(token), [t("Waard nu", "Worth now"), `${coins(part.coins)} + ${units(part.units, token)}`], [t("Deel van de pool", "Part of the pool"), percent(100 * Number(value) / Number(token.pool.shares))]]),
      el("div", { className: "row" }, button(t("Vastzetten", "Lock"), () => lockTokens(id), true), button(t("Opnemen", "Remove"), () => removeLiquidity(token.id)), button(t("Versturen", "Send"), () => sendTokens(known.get(id))), button(t("Verbranden", "Burn"), () => burnTokens(id)), button(t("Terug", "Back"), go.home)));
  }
  show(el("h1", { className: "named" }, badge(facts), facts.symbol), box([...identity(facts), [t("Je hebt", "You have"), units(value, facts)], ...facts.burned ? [[t("Verbrand", "Burned"), `${units(facts.burned, facts)} (${percent(100 * Number(facts.burned) / Number(facts.supply))})`]] : [], ...facts.pool ? [["Pool", `${coins(facts.pool.coins)} + ${units(facts.pool.units, facts)}`]] : []]), facts.bio ? el("p", {}, t("De maker schrijft: ", "The maker writes: "), facts.bio) : null, NAMES(),
    el("div", { className: "row" }, facts.pool ? button(t("Ruilen", "Swap"), () => swap(id, false), true) : null, button(t("Versturen", "Send"), () => sendTokens(facts)),
      button(facts.pool ? t("Liquiditeit toevoegen", "Add liquidity") : t("Pool starten", "Start a pool"), () => addLiquidity(id)), button(t("Vastzetten", "Lock"), () => lockTokens(id)), button(t("Verbranden", "Burn"), () => burnTokens(id)), wallet.place(facts.founder) ? button(t("Tekst aanpassen", "Change the text"), () => changeBio(id)) : null,
        // Choosing a file closes the small window of the button of the browser, so this gets a window of its own.
        wallet.place(facts.founder) ? button("Logo", () => location.hash.startsWith("#ask=") ? changeLogo(id) : chrome.windows.create({ url: chrome.runtime.getURL("popup.html#ask=logo&token=" + id), type: "popup", width: 420, height: 760 })) : null, button(t("Terug", "Back"), go.home)));
}

// --- Locks ---
function later(months) {
  const date = new Date();
  if (months) date.setMonth(date.getMonth() + months); else date.setMinutes(date.getMinutes() + 10);
  return Math.floor(date / 1000);
}
/** What shares in a pool are worth now. It changes with every swap. */
const worth = (pool, shares, token) => {
  const part = core.quoteRemove(pool, shares);
  return [[t("Tokens, nu", "Tokens, now"), units(part.units, token), "strong"], [t("VGLM, nu", "VGLM, now"), coins(part.coins), "strong"], [t("Deel van de pool", "Part of the pool"), percent(100 * Number(shares) / Number(pool.shares))]];
};
/** Lock shares in a pool, or tokens. id: of what is locked. */
async function lockTokens(id) {
  const facts = await loading(() => name(id));
  const now = facts && await loading(async () => ({ mine: (await wallet.refresh()).tokens.get(id) || 0n, pool: facts.of && (await wallet.token(facts.of.id)).pool }));
  if (!now) return;
  const token = facts.of || facts, amountNow = el("dl", { className: "box" }), part = choice(t("Hoeveel zet je vast?", "How much do you lock?"), [25, 50, 75, 100].map(n => [n, n + "%"]));
  const period = choice(t("Hoelang?", "For how long?"), [[0, t("10 minuten, om te proberen", "10 minutes, to try it")], ...[1, 3, 6, 12, 24].map(n => [n, n === 1 ? t("1 maand", "1 month") : t(`${n} maanden`, `${n} months`)])]);
  part.input.value = "100";
  period.input.value = "12";
  // How much that is, while you choose. The signed amount is calculated again below.
  const calculate = () => {
    const many = now.mine * BigInt(part.input.value) / 100n;
    amountNow.replaceChildren(...lines(now.pool ? [...worth(now.pool, many, token), [t("In aandelen", "In shares"), amount(many, facts.decimals)]]
      : [[t("Je zet vast", "You lock"), units(many, facts), "strong"], [t("Je hebt", "You have"), units(now.mine, facts)]]));
  };
  part.input.addEventListener("input", calculate);
  calculate();
  show(el("h1", {}, facts.of ? t("Pool vastzetten", "Lock the pool") : t("Tokens vastzetten", "Lock tokens")), box(identity(token)),
    el("p", {}, facts.of ? t("Je zet je aandelen in de pool vast. Tot de datum kan niemand dat deel uit de pool halen, ook jij niet. Iedereen kan het slot narekenen. Je blijft intussen je deel van de 0,30% verdienen.", "You lock your shares in the pool. Until the date nobody can take that part out of the pool, not even you. Everybody can check the lock. Meanwhile you keep earning your part of the 0.30%.")
      : t("Je zet deze tokens vast. Tot de datum kan niemand ze verkopen of versturen, ook jij niet. Iedereen kan het slot narekenen.", "You lock these tokens. Until the date nobody can sell or send them, not even you. Everybody can check the lock.")),
    form([part.label, amountNow, period.label], t("Verder", "Next"), async () => {
      const mine = (await wallet.refresh()).tokens.get(id) || 0n, many = mine * BigInt(part.input.value) / 100n, until = later(Number(period.input.value));
      if (!many) throw new Error("not-enough-tokens");
      const plan = await wallet.prepareLock(id, many, until), date = moment(until);
      const { pool } = facts.of ? await wallet.token(token.id) : {};
      review(plan, [[t("Je zet vast", "You lock"), units(many, facts), "strong"], ...pool ? worth(pool, many, token) : [], [t("Vast tot", "Locked until"), date, "strong"], ...identity(token), [t("Gaat mee en komt terug", "Goes along and comes back"), coins(core.DUST)], [t("Netwerkkost", "Network fee"), coins(plan.fee)]],
        [accept(t(`Ik kan hier niet aan tot ${date}. Niemand kan het slot vroeger openen, ook de makers van Vigilum niet.`, `I cannot touch this until ${date}. Nobody can open the lock earlier, not even the makers of Vigilum.`))],
        t("Het slot zit dicht zodra dit in een blok staat. Je vindt het terug in je wallet, ook met alleen je 24 woorden.", "The lock is closed as soon as this is in a block. You find it in your wallet, also with only your 24 words."), () => lockTokens(id));
    }, go.home));
}
async function lockScreen(lock) {
  const facts = await loading(() => name(lock.token)), pool = facts?.of && (await loading(() => wallet.token(facts.of.id)))?.pool;
  if (!facts || facts.of && !pool) return;
  const about = [[t("Vastgezet", "Locked"), units(lock.units, facts), "strong"], ...pool ? worth(pool, lock.units, facts.of) : [], [open(lock) ? t("Open sinds", "Open since") : t("Vast tot", "Locked until"), moment(lock.until), "strong"], ...identity(facts.of || facts), [t("Adres van het slot", "Address of the lock"), lock.address, "id"]];
  const back = () => lockScreen(lock);
  show(el("h1", {}, open(lock) ? t("Het slot is open", "The lock is open") : t("Vastgezet", "Locked")), box(about),
    open(lock) ? form([], t("Terughalen", "Get back"), async () => {
      const plan = await wallet.prepareUnlock(lock);
      review(plan, [[t("Je krijgt terug", "You get back"), units(plan.units, facts), "strong"], ...identity(facts.of || facts), [t("Netwerkkost", "Network fee"), coins(plan.fee)]], [], t("Gemiddeld heb je het na 20 seconden terug in je wallet.", "On average it is back in your wallet after 20 seconds."), back);
    }, go.home) : el("div", {}, el("p", {}, t("Niemand kan dit vroeger openen, ook jij niet.", "Nobody can open this earlier, not even you.")), button(t("Terug", "Back"), go.home)));
}
/** What a buyer must know about a token: whether its pool is locked, and what is a risk. */
function lockLine(facts) {
  const { part, until, good, forever } = core.lockState(facts.locks, facts.pool.shares);
  return { good, text: forever ? t(`${percent(core.MOSTLY)} of meer van de pool zit op het burn-adres. Niemand kan dat deel er ooit uit halen.`, `${percent(core.MOSTLY)} or more of the pool is at the burn address. Nobody can ever take that part out.`) : until ? t(`${percent(core.MOSTLY)} of meer van de pool staat vast tot ${moment(until)}`, `${percent(core.MOSTLY)} or more of the pool is locked until ${moment(until)}`) + (good ? "." : t(". Dat is minder dan 30 dagen.", ". That is less than 30 days."))
    : part ? t(`Maar ${percent(part)} van de pool staat vast: de rest kan er elk moment uit.`, `Only ${percent(part)} of the pool is locked: the rest can be taken out at any moment.`)
    : t("Pool staat niet vast: de maker kan die leeghalen.", "Pool is not locked: the maker can empty it.") };
}
function risks(facts) {
  const lock = lockLine(facts), large = 100 * Number(facts.largest) / Number(facts.supply - facts.burned), days = facts.time === null ? 0 : (Date.now() / 1000 - facts.time) / 86400;
  return [...lock.good ? [] : [lock.text], ...large > 20 ? [t(`Eén adres heeft ${percent(large)} van alle ${facts.symbol}${facts.burned ? " die nog bestaan" : ""} en kan dat in één keer verkopen.`, `One address has ${percent(large)} of all ${facts.symbol}${facts.burned ? " that are left" : ""} and can sell it at once.`)] : [],
    ...days < 7 ? [t("Dit token bestaat nog geen 7 dagen.", "This token is less than 7 days old.")] : []];
}
const riskBox = facts => {
  const list = risks(facts), lock = lockLine(facts);
  return el("div", {}, lock.good ? el("p", { className: "box safe" }, lock.text) : null, list.length ? el("div", { className: "box risk" }, el("strong", {}, t("Let op", "Mind this")), el("ul", {}, ...list.map(text => el("li", {}, text)))) : null);
};
async function sendTokens(facts) {
  const data = await loading(() => wallet.refresh());
  if (!data) return;
  const to = field(t("Naar adres", "To address"), { rows: 3 }), many = field(t("Aantal", "Amount"), { type: "text", inputMode: "decimal" });
  const again = () => sendTokens(facts), pace = speed();
  show(el("h1", {}, t("Tokens versturen", "Send tokens")), box([[t("Token", "Token"), title(facts)], [t("Kenmerk", "Id"), facts.sharesOf || facts.id, "id"]]), form([to.label, many.label, owned(many.input, () => haveUnits(data, facts)), pace.label], t("Verder", "Next"), async () => {
    const value = core.parseUnits(many.input.value, facts.decimals);
    if (!value) throw new Error("bad-units");
    const plan = await wallet.prepareTokens(to.input.value.trim(), facts.id, value, pace.input.value === "faster");
    review(plan, [[t("Naar", "To"), plan.outputs[0].address, "id"], [t("Aantal", "Amount"), units(value, facts)], [t("Kenmerk", "Id"), facts.sharesOf || facts.id, "id"], [t("Gaat mee met de tokens", "Goes along with the tokens"), coins(core.DUST)], ...speedLine(plan), [t("Kosten", "Fee"), coins(plan.fee)]],
      [el("p", {}, t("Een betaling kan niet ongedaan gemaakt worden. Gebruik alleen een adres van een wallet die tokens kent.", "A payment cannot be undone. Only use an address of a wallet that knows tokens."))],
      t("Gemiddeld staat je betaling na 20 seconden in een blok.", "On average your payment is in a block after 20 seconds."), again);
  }, go.home));
}

// --- Burning ---
/** Send tokens, or shares in a pool, to the address that nobody has a key for. id: of what is burned. */
async function burnTokens(id) {
  const facts = await loading(() => name(id));
  const now = facts && await loading(async () => ({ data: await wallet.refresh(), token: await wallet.token(facts.of?.id || id) }));
  if (!now || facts.of && !now.token.pool) return;
  const many = field(t("Hoeveel verbrand je?", "How much do you burn?"), { type: "text", inputMode: "decimal" }), { token } = now, { pool } = token;
  show(el("h1", {}, facts.of ? t("Aandelen verbranden", "Burn shares") : t("Tokens verbranden", "Burn tokens")), box(identity(token)),
    el("p", {}, facts.of ? t("Je aandelen gaan naar een adres waar niemand een sleutel van heeft. Dat deel van de pool blijft er voor altijd in: ook jij krijgt het nooit terug, en ook niet jouw deel van de 0,30%.", "Your shares go to an address that nobody has a key for. That part stays in the pool for ever: you never get it back either, nor your part of the 0.30%.")
      : t("Je tokens gaan naar een adres waar niemand een sleutel van heeft. Iedereen kan zien hoeveel er verbrand is.", "Your tokens go to an address that nobody has a key for. Everybody can see how much was burned.")),
    form([many.label, owned(many.input, () => haveUnits(now.data, facts))], t("Verder", "Next"), async () => {
      const value = core.parseUnits(many.input.value, facts.decimals);
      if (!value) throw new Error("bad-units");
      const plan = await wallet.prepareBurn(id, value);
      review(plan, [[t("Je verbrandt", "You burn"), units(value, facts), "strong"], ...facts.of ? worth(pool, value, token) : [[t("Deel van alle tokens", "Part of all tokens"), percent(100 * Number(value) / Number(token.supply))]], ...identity(token), [t("Burn-adres", "Burn address"), core.BURN_ADDRESS, "id"],
        [t("Gaat mee en is ook weg", "Goes along and is gone too"), coins(core.DUST)], [t("Netwerkkost", "Network fee"), coins(plan.fee)]],
        [accept(t("Dit is voor altijd weg. Niemand kan het terughalen, ook de makers van Vigilum niet.", "This is gone for ever. Nobody can bring it back, not even the makers of Vigilum."))],
        t("Het is verbrand zodra dit in een blok staat.", "It is burned as soon as this is in a block."), () => burnTokens(id));
    }, go.home));
}

// --- Pools ---
const percent = value => amount(BigInt(Math.round(value * 100)), 2, 2) + "%";
const OUTCOME = () => t("De uitkomst komt in hetzelfde blok, gemiddeld na 20 seconden. Kan het niet binnen jouw grens, dan krijg je alles terug, behalve de netwerkkost.", "The result comes in the same block, after 20 seconds on average. If it is not possible within your limit, you get everything back except the network fee.");
const ordered = plan => [...speedLine(plan), [t("Netwerkkost", "Network fee"), coins(plan.fee)], [t("Gaat mee en komt terug", "Goes along and comes back"), coins(2n * core.DUST)]];
/** Which website asks for this, and what it wants for it. */
const asks = site => site && el("p", { className: "box" }, t("Gevraagd door ", "Asked by "), el("strong", {}, site.from), t(`. Deze site vraagt ${percent(site.rate / 100)} van de VGLM in de ruil, alleen als de ruil lukt.`, `. This site asks ${percent(site.rate / 100)} of the VGLM in the swap, only if it succeeds.`));
export const choice = (text, options) => {
  const input = el("select", {}, ...options.map(([value, label]) => el("option", { value }, label)));
  return { input, label: el("label", {}, text, input) };
};
const slippage = () => choice(t("Hoeveel minder dan verwacht is nog goed?", "How much less than expected is still good?"), [[50, percent(0.5)], [100, percent(1)], [300, percent(3)]]);
/** For reading, not for signing: at most six digits, but never less than the whole part. */
const rough = (value, decimals) => {
  const cut = 10n ** BigInt(Math.max(0, Math.min(decimals, String(value).length - 6)));
  return amount(value - value % cut, decimals);
};
/** The two prices of a pool: of one token and of one VGLM. */
const prices = ({ coins: all, units: many }, facts) => {
  const one = 10n ** BigInt(facts.decimals);
  return [[t("Prijs", "Price"), `1 ${facts.symbol} = ${rough(all * one * 10n ** 10n / many, 18)} VGLM`, "strong"], ["", `1 VGLM = ${rough(core.COIN * many / all, facts.decimals)} ${facts.symbol}`]];
};
/** What you have, below the field where you type an amount. text: gives [what you have, what "All" fills in, or nothing for no button]. */
/** text: gives what you have and what the button fills in. most: instead of that, what the button does. */
function owned(input, text, most) {
  const line = el("span"), all = button(most ? "Max" : t("Alles", "All"), most || (() => { input.value = text()[1]; input.dispatchEvent(new Event("input", { bubbles: true })); })), node = el("div", { className: "owned" }, line, all);
  all.className = "small";
  node.update = () => { const [have, value] = text(), limit = most || value; line.textContent = t("Je hebt ", "You have ") + have; all.hidden = !limit; };
  node.update();
  return node;
}
/** A number as somebody would type it. */
const typeable = (value, decimals) => value > 0n ? amount(value, decimals).replaceAll("\u00a0", "") : "";
const haveCoins = data => [coins(data.balance)]; // no "All": the network fee must still go off
const haveUnits = (data, facts) => { const value = data.tokens.get(facts.id) || 0n; return [units(value, facts), typeable(value, facts.decimals)]; };
/** A token and what you have, together. */
const withBalance = id => loading(async () => { const [facts, data] = await Promise.all([wallet.token(id), wallet.refresh()]); return { facts, data }; });

/** What the numbers in a form mean, calculated again with every key. lines: gives the lines, or null if it cannot be calculated yet. */
function preview(inputs, lines) {
  const out = el("div", { id: "preview" });
  const update = () => {
    const list = lines();
    out.replaceChildren(...list ? [el("h2", {}, t("Berekening", "Calculation")), box(list)] : []);
  };
  for (const input of inputs) input.addEventListener("input", update);
  update();
  return out;
}
/** A warning that must be ticked before something can be signed. */
const accept = text => el("label", { className: "line error" }, el("input", { type: "checkbox", required: true }), text);

export async function pickToken(text = "") {
  const list = await loading(() => wallet.ask("tokens?q=" + encodeURIComponent(text)));
  if (!list) return;
  const search = field(t("Symbool of kenmerk", "Symbol or id"), { type: "text", value: text, maxLength: 64 });
  show(el("h1", {}, t("Ruilen", "Swap")), form([search.label], t("Zoeken", "Search"), () => pickToken(search.input.value.trim()), go.home), NAMES(),
    ...list.tokens.map(token => el("button", { type: "button", className: "token", disabled: !token.pool, onclick: () => swap(token.id, true) }, badge(token),
      el("span", {}, `${token.symbol} (${token.name})`, el("small", {}, short(token.id))), el("span", {}, token.pool ? coins(BigInt(token.pool.coins)) : t("geen pool", "no pool")))),
    list.tokens.length ? null : el("p", {}, t("Niets gevonden.", "Nothing found.")),
    el("h2", {}, t("Zelf een token starten", "Launch your own token")), button(t("Token starten", "Launch a token"), () => launch()));
}
/** site: {address, rate, from} if a website asked for this swap with a fee. from: which website, according to the browser. */
async function swap(id, buys, typed = "", site = null) {
  if (site && !core.validSite(site)) throw new Error("bad-site");
  const loaded = await withBalance(id);
  if (!loaded) return;
  const { facts, data } = loaded;
  const direction = choice(t("Wat wil je doen?", "What do you want to do?"), [["buy", t(`${facts.symbol} kopen met VGLM`, `Buy ${facts.symbol} with VGLM`)], ["sell", t(`${facts.symbol} verkopen voor VGLM`, `Sell ${facts.symbol} for VGLM`)]]);
  direction.input.value = buys ? "buy" : "sell";
  const many = field("", { type: "text", inputMode: "decimal", value: typed }), text = el("span"), limit = slippage(), pace = speed();
  many.label.prepend(text);
  const have = owned(many.input, () => direction.input.value === "buy" ? haveCoins(data) : haveUnits(data, facts));
  direction.input.onchange = () => {
    have.update();
    text.textContent = t("Hoeveel geef je? In ", "How much do you give? In ") + (direction.input.value === "buy" ? "VGLM" : facts.symbol); };
  direction.input.onchange();
  const typedNow = () => {
    const buying = direction.input.value === "buy";
    return { buying, give: buying ? core.parseAmount(many.input.value) : core.parseUnits(many.input.value, facts.decimals) };
  };
  // The fee of a site is on top of what you pay in VGLM, or goes off what you get in VGLM.
  const quote = ({ pool, waiting }, buying, give) => {
    const left = value => buying ? value : value - core.siteFee(site, value);
    const now = core.quoteSwap(pool, buying, give), before = core.quoteSwap(pool, buying, give, waiting);
    // The limit follows from the last block. If it followed from waiting orders, somebody could push it down with fake ones.
    return { now, expected: left(before), minimum: core.lowest(left(now), limit.input.value), impact: core.priceImpact(pool, buying, give), fee: core.siteFee(site, buying ? give : before) };
  };
  const calculation = preview([direction.input, many.input, limit.input], () => {
    const { buying, give } = typedNow();
    if (!facts.pool) return null;
    const market = prices(facts.pool, facts);
    if (!give) return market;
    const { now, expected, minimum, impact, fee } = quote(facts, buying, give), got = value => buying ? `${rough(value, facts.decimals)} ${facts.symbol}` : `${rough(value, 8)} VGLM`;
    if (!now) return market;
    return [...market, [t("Je krijgt ongeveer", "You get about"), got(expected), "strong"], [t("Je krijgt minstens", "You get at least"), got(minimum)], [t("Prijs verschuift", "Price moves by"), percent(impact)],
      [t("Kost van de pool (0,30%)", "Fee of the pool (0.30%)"), (buying ? coins(give - core.withoutFee(give)) : units(give - core.withoutFee(give), facts)) + t(", al verrekend", ", already included")], ...site ? [[t(`Kost van deze site (${percent(site.rate / 100)})`, `Fee of this site (${percent(site.rate / 100)})`), coins(fee)]] : []];
  });
  show(el("h1", {}, t("Ruilen", "Swap")), asks(site), box(identity(facts)), facts.pool ? riskBox(facts) : null, form([direction.label, many.label, have, limit.label, pace.label, calculation], t("Verder", "Next"), async () => {
    const { buying, give } = typedNow();
    if (!give) throw new Error(buying ? "bad-amount" : "bad-units");
    const latest = await wallet.token(id), { pool, waiting } = latest; // as it is now
    if (!pool) throw new Error("no-pool");
    const { now, expected, minimum, impact, fee } = quote({ pool, waiting }, buying, give);
    if (!now) throw new Error("too-little");
    const plan = await wallet.prepareOrder({ kind: buying ? "buy" : "sell", token: id, amount: give, second: 0n, minimum: buying ? minimum : core.beforeSiteFee(site, minimum), site }, pace.input.value === "faster");
    const asked = site ? [[t(`Kost van deze site (${percent(site.rate / 100)})`, `Fee of this site (${percent(site.rate / 100)})`), coins(fee) + (buying ? "" : t(", al afgetrokken", ", already taken off")), "strong"],
      ...buying ? [[t("Je betaalt samen", "You pay in total"), coins(give + fee)]] : []] : [];
    const paid = value => buying ? coins(value) : units(value, facts), got = value => buying ? units(value, facts) : coins(value);
    review(plan, [[t("Je geeft", "You give"), paid(give)], ...asked, [t("Je krijgt, verwacht", "You get, expected"), got(expected)], [t("Je krijgt, minstens", "You get, at least"), got(minimum), "strong"], [t("Prijs verschuift", "Price moves by"), percent(impact)], ...identity(facts), ...site ? [[t("De kost gaat naar", "The fee goes to"), site.address, "id"]] : [], ...ordered(plan)],
      [...expected < minimum ? [el("p", { className: "error" }, t("Er wachten andere ruilen. Hierdoor gaat deze waarschijnlijk niet door.", "Other swaps are waiting. Because of them this one probably fails."))] : [],
        ...buying && risks(latest).length ? [accept(risks(latest).join(" ") + t(" Ik kan mijn inleg verliezen en wil dit toch.", " I can lose what I put in, and still want this."))] : [],
        ...impact > 1 ? [accept(t(`Deze ruil is groot voor de pool: de prijs wordt ${percent(impact)} slechter, en een miner kan daar misbruik van maken. Kleinere delen zijn veiliger. Ik wil dit toch.`, `This swap is large for the pool: the price gets ${percent(impact)} worse, and a miner can take advantage of that. Smaller parts are safer. I still want this.`))] : []],
      OUTCOME() + (site ? t(" De site krijgt dan ook niets.", " Then the site gets nothing either.") : ""), () => swap(id, buying, many.input.value, site));
  }, () => pickToken()));
}
async function addLiquidity(id, typed = "") {
  const loaded = await withBalance(id);
  if (!loaded) return;
  const { facts, data } = loaded;
  const paid = field("VGLM", { type: "text", inputMode: "decimal", value: typed }), many = field(facts.symbol, { type: "text", inputMode: "decimal" });
  // To start a pool you first set the price. Then, or if there is a pool, you type one of the two amounts and the other one follows.
  const price = field(t(`Eerste prijs: hoeveel ${facts.symbol} voor 1 VGLM?`, `First price: how many ${facts.symbol} for 1 VGLM?`), { type: "text", inputMode: "decimal" });
  let leading = paid.input;
  const follow = () => {
    if (facts.pool) {
      const { pool } = facts, second = core.parseAmount(paid.input.value), give = core.parseUnits(many.input.value, facts.decimals);
      if (leading === paid.input) many.input.value = second ? typeable(core.unitsFor(pool, second), facts.decimals) : "";
      else paid.input.value = give ? typeable(give * pool.coins / pool.units, 8) : "";
      return;
    }
    const rate = core.parseUnits(price.input.value, 8);
    if (!rate) return;
    const second = core.parseAmount(paid.input.value), give = core.parseUnits(many.input.value, facts.decimals);
    if (leading === paid.input) many.input.value = second ? typeable(core.unitsAt(rate, second, facts.decimals), facts.decimals) : "";
    else paid.input.value = give ? typeable(core.coinsAt(rate, give, facts.decimals), 8) : "";
  };
  const problem = el("p", { className: "error" });
  problem.setAttribute("role", "alert");
  const most = facts.pool && (async () => {
    const mine = current();
    problem.textContent = "";
    try {
      const found = await wallet.mostToAdd(id, facts.pool);
      if (mine !== current()) return;
      const { input } = found.scarce === "units" ? many : paid;
      input.value = found.scarce === "units" ? typeable(found.units, facts.decimals) : typeable(found.coins, 8);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    } catch (e) { problem.textContent = explain(e); }
  });
  for (const { input } of [price, paid, many]) input.addEventListener("input", () => { if (input !== price.input) leading = input; follow(); });
  const calculation = preview([price.input, paid.input, many.input], () => {
    const second = core.parseAmount(paid.input.value), { pool } = facts;
    if (pool && !second) return prices(pool, facts);
    const give = pool ? core.unitsFor(pool, second) : core.parseUnits(many.input.value, facts.decimals), sum = second && give && give <= core.MAX_UNITS && core.quoteAdd(pool, second, give);
    if (!sum) return pool ? prices(pool, facts) : null;
    if (pool) return [...prices(pool, facts), [t("Je geeft hoogstens", "You give at most"), `${coins(second)} + ${units(give, facts)}`, "strong"], [t("Je deel van de pool", "Your part of the pool"), percent(100 * Number(sum.shares) / Number(pool.shares + sum.shares))]];
    const part = 100 * Number(give) / Number(facts.supply), start = { coins: second, units: give };
    return [...prices(start, facts), [t("In de pool", "In the pool"), t(`${part && part < 0.01 ? "minder dan " + percent(0.01) : percent(part)} van alle ${facts.symbol}`, `${part && part < 0.01 ? "less than " + percent(0.01) : percent(part)} of all ${facts.symbol}`)],
      ...[1n, 10n].map(n => [t(`Iemand koopt voor ${n} VGLM`, `Somebody buys for ${n} VGLM`), t(`krijgt ${rough(core.quoteSwap(start, true, n * core.COIN), facts.decimals)} ${facts.symbol}, ${percent(core.priceImpact(start, true, n * core.COIN))} slechter dan de prijs hierboven`, `gets ${rough(core.quoteSwap(start, true, n * core.COIN), facts.decimals)} ${facts.symbol}, ${percent(core.priceImpact(start, true, n * core.COIN))} worse than the price above`)])];
  });
  show(el("h1", {}, facts.pool ? t("Liquiditeit toevoegen", "Add liquidity") : t("Pool starten", "Start a pool")), box(identity(facts)),
    el("p", {}, facts.pool ? t("Je legt VGLM en tokens in de pool, volgens de prijs van nu. Vul één bedrag in: het andere volgt vanzelf. Je krijgt aandelen en deelt in de 0,30% die elke ruil kost.", "You put VGLM and tokens in the pool, at the price of now. Enter one amount: the other one follows. You get shares, and a part of the 0.30% that every swap costs.")
      : t("Dit token heeft nog geen pool. Kies eerst de prijs. Vul daarna één bedrag in: het andere volgt vanzelf.", "This token has no pool yet. First choose the price. Then enter one amount: the other one follows.")),
    form([facts.pool ? null : price.label, paid.label, owned(paid.input, () => haveCoins(data), most), many.label, owned(many.input, () => haveUnits(data, facts), most), problem, calculation].filter(Boolean), t("Verder", "Next"), async () => {
      let second = core.parseAmount(paid.input.value);
      if (!second) throw new Error("bad-amount");
      const { pool } = await wallet.token(id), typedUnits = core.parseUnits(many.input.value, facts.decimals);
      if (pool && facts.pool && leading === many.input && typedUnits) second = typedUnits * pool.coins / pool.units; // the price can have changed: what you typed stays the same
      if (Boolean(pool) !== Boolean(facts.pool)) return addLiquidity(id, paid.input.value); // somebody else started it
      const give = pool ? core.unitsFor(pool, second) : typedUnits;
      if (!give) throw new Error("bad-units");
      const quote = give <= core.MAX_UNITS && core.quoteAdd(pool, second, give);
      if (!quote) throw new Error("too-little");
      const plan = await wallet.prepareOrder({ kind: "add", token: id, amount: give, second, minimum: core.lowest(quote.shares, 50) });
      review(plan, [[t("Je geeft hoogstens", "You give at most"), `${coins(second)} + ${units(give, facts)}`], ...pool ? [[t("Je deel van de pool", "Your part of the pool"), percent(100 * Number(quote.shares) / Number(pool.shares + quote.shares))]]
        : prices({ coins: second, units: give }, facts).map(([key, ...rest]) => [key && t("Eerste prijs", "First price"), ...rest]), ...identity(facts), ...ordered(plan)],
      [accept(t("Ik kan hiermee verlies maken. Verandert de prijs, dan kunnen mijn aandelen minder waard zijn dan wat ik erin legde.", "I can lose money with this. If the price changes, my shares can be worth less than what I put in."))], OUTCOME() + t(" Wil je kopers tonen dat je de pool niet kunt leeghalen? Open daarna je aandelen in de wallet en kies Vastzetten.", " Do you want to show buyers that you cannot empty the pool? Then open your shares in the wallet and choose Lock."), () => addLiquidity(id, paid.input.value));
    }, go.home));
}
async function removeLiquidity(id) {
  const share = await core.shareId(id), facts = await loading(() => wallet.token(id));
  if (!facts) return;
  const part = choice(t("Hoeveel van je aandelen?", "How many of your shares?"), [25, 50, 75, 100].map(n => [n, n + "%"]));
  part.input.value = "100";
  show(el("h1", {}, t("Liquiditeit opnemen", "Remove liquidity")), box(identity(facts)), form([part.label], t("Verder", "Next"), async () => {
    const mine = (await wallet.refresh()).tokens.get(share) || 0n, shares = mine * BigInt(part.input.value) / 100n, { pool } = await wallet.token(id);
    if (!shares || !pool) throw new Error("not-enough-tokens");
    const quote = core.quoteRemove(pool, shares);
    if (!quote.units) throw new Error("too-little");
    const second = core.lowest(quote.coins, 50), minimum = core.lowest(quote.units, 50);
    const plan = await wallet.prepareOrder({ kind: "remove", token: id, amount: shares, second, minimum });
    review(plan, [[t("Je krijgt, verwacht", "You get, expected"), `${coins(quote.coins)} + ${units(quote.units, facts)}`], [t("Je krijgt, minstens", "You get, at least"), `${coins(second)} + ${units(minimum, facts)}`, "strong"], ...identity(facts), ...ordered(plan)], [], OUTCOME(), () => removeLiquidity(id));
  }, go.home));
}

// --- The text about a token ---
const bioField = () => {
  const { input, label } = field(t("Over je token (mag leeg blijven)", "About your token (can stay empty)"), { rows: 3, maxLength: core.BIO_LENGTH * 2 });
  label.append(el("span", { className: "hint" }, t(`Hooguit ${core.BIO_LENGTH} tekens, voor iedereen zichtbaar. Alleen jij kunt dit later veranderen.`, `At most ${core.BIO_LENGTH} characters, visible to everyone. Only you can change it later.`)));
  return { input, label };
};
async function changeBio(id) {
  const facts = await loading(() => wallet.token(id));
  if (!facts) return;
  if (!wallet.place(facts.founder)) return show(el("h1", {}, facts.symbol), el("p", { className: "error" }, explain(new Error("not-founder"))), button(t("Terug", "Back"), go.home));
  const about = bioField(), secret = password(t("Wachtwoord", "Password"));
  about.input.value = facts.bio;
  show(el("h1", {}, t("Tekst aanpassen", "Change the text")), box(identity(facts)), form([about.label, el("p", {}, t("Dit kost niets. Je ondertekent met de sleutel waarmee je dit token gestart hebt.", "This costs nothing. You sign with the key that launched this token.")), secret.label], t("Ondertekenen", "Sign"), async () => {
    await wallet.setBio(id, about.input.value, secret.input.value);
    show(el("h1", { className: "good" }, t("Bewaard", "Saved")), el("p", {}, t("Je tekst staat nu bij je token.", "Your text is now with your token.")), button(t("Klaar", "Done"), go.done, true));
  }, go.home));
}

/** Make the picture small, without anything else that was in the file, such as the place where a photo was taken. */
async function shrink(file, canvas) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 10_000_000) throw new Error("bad-logo");
  const picture = await createImageBitmap(file).catch(() => { throw new Error("bad-logo"); }), side = Math.min(picture.width, picture.height), pen = canvas.getContext("2d");
  pen.clearRect(0, 0, canvas.width, canvas.height);
  pen.imageSmoothingQuality = "high";
  pen.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  picture.close();
}
async function changeLogo(id) {
  const facts = await loading(() => wallet.token(id));
  if (!facts) return;
  if (!wallet.place(facts.founder)) return show(el("h1", {}, facts.symbol), el("p", { className: "error" }, explain(new Error("not-founder"))), button(t("Terug", "Back"), go.home));
  const canvases = ["", "little"].map(className => el("canvas", { className, width: core.LOGO_SIZE, height: core.LOGO_SIZE })), preview = el("div", { className: "logos", hidden: true }, ...canvases), error = el("p", { className: "error" });
  const file = field(t("Plaatje (PNG, JPG of WebP)", "Picture (PNG, JPG or WebP)"), { type: "file", accept: "image/png,image/jpeg,image/webp" }), secret = password(t("Wachtwoord", "Password"));
  let chosen = false;
  file.label.append(el("span", { className: "hint" }, t("Het midden wordt een rond logo van 128 bij 128 pixels. Gebruik geen logo van iemand anders.", "The middle becomes a round logo of 128 by 128 pixels. Do not use the logo of somebody else.")));
  file.input.onchange = async () => {
    chosen = false;
    for (const old of document.querySelectorAll("form .error")) old.textContent = "";
    try {
      for (const canvas of canvases) await shrink(file.input.files[0], canvas);
      chosen = true;
    } catch { error.textContent = explain(new Error("bad-logo")); }
    preview.hidden = !chosen;
  };
  const save = async image => {
    await wallet.setLogo(id, image, secret.input.value);
    show(el("h1", { className: "good" }, image.length ? t("Ontvangen", "Received") : t("Weggehaald", "Removed")), el("p", {}, image.length ? t("Je logo is zichtbaar zodra de site het goedkeurt. Tot dan blijft alles zoals het was.", "Your logo is visible once the site approves it. Until then everything stays as it was.") : t("Je token heeft geen logo meer.", "Your token has no logo any more.")), button(t("Klaar", "Done"), go.done, true));
  };
  const remove = el("input", { type: "checkbox" });
  show(el("h1", {}, t("Logo van je token", "Logo of your token")), box(identity(facts)), form([file.label, preview, error, facts.logo ? el("label", { className: "line" }, remove, el("span", {}, t("Haal het logo weg", "Take the logo away"))) : null,
    el("p", {}, t("Dit kost niets. Je ondertekent met de sleutel waarmee je dit token gestart hebt.", "This costs nothing. You sign with the key that launched this token.")), secret.label].filter(Boolean), t("Ondertekenen", "Sign"), async () => {
    if (remove.checked) return save(new Uint8Array());
    if (!chosen) throw new Error("bad-logo");
    const blob = await new Promise(done => canvases[0].toBlob(done, "image/png"));
    await save(new Uint8Array(await blob.arrayBuffer()));
  }, go.home));
}

// --- A new token ---
/** site: {address, fee, from} if a website asks something for a launch. */
async function launch(site = null) {
  if (site && !core.validLaunchSite(site)) throw new Error("bad-site");
  const cost = await loading(() => wallet.launchCost());
  if (!cost) return;
  const symbol = field(t("Symbool (hoofdletters en cijfers)", "Symbol (capital letters and digits)"), { type: "text", maxLength: 10 }), long = field(t("Naam", "Name"), { type: "text", maxLength: 40 });
  const supply = field(t("Aantal tokens", "Number of tokens"), { type: "text", inputMode: "numeric" }), decimals = choice(t("Cijfers na de komma", "Decimals"), [...Array(9).keys()].map(n => [n, String(n)]));
  decimals.input.value = "2";
  const about = bioField();
  const again = () => show(el("h1", {}, t("Token starten", "Launch a token")), site && el("p", { className: "box" }, t("Gevraagd door ", "Asked by "), el("strong", {}, site.from), t(`. Deze site vraagt ${coins(site.fee)} voor een start, boven op de kost van de keten.`, `. This site asks ${coins(site.fee)} for a launch, on top of the cost of the chain.`)),
    el("p", {}, t(`Een start kost ${coins(cost)} voor de keten. Alle tokens worden meteen gemaakt en zijn van jou. Het aantal en de naam kunnen nooit meer veranderen.`, `A launch costs ${coins(cost)} for the chain. All tokens are made at once and are yours. The number and the name can never change.`)),
    form([symbol.label, long.label, supply.label, decimals.label, about.label], t("Verder", "Next"), async () => {
      const facts = { symbol: symbol.input.value.trim(), name: long.input.value.trim(), decimals: Number(decimals.input.value), supply: core.parseUnits(supply.input.value, Number(decimals.input.value)) || 0n };
      const problem = core.launchProblem(facts, supply.input.value);
      if (problem) throw Object.assign(new Error(problem.code), { problem, chosen: facts.decimals });
      const plan = await wallet.prepareLaunch(facts, site, about.input.value);
      review(plan, [...identity({ ...facts, id: plan.token }), [t("Aantal", "Supply"), units(facts.supply, facts)], ...plan.bio ? [[t("Tekst", "Text"), plan.bio]] : [], [site ? t("Keten en netwerk", "Chain and network") : t("Kosten, met de start", "Fee, with the launch"), coins(plan.fee)],
        ...site ? [[t("Kost van deze site", "Fee of this site"), coins(site.fee), "strong"], [t("Je betaalt samen", "You pay in total"), coins(plan.fee + site.fee)], [t("De kost gaat naar", "The fee goes to"), site.address, "id"]] : []],
        [el("p", {}, t("Een token uitgeven kan wettelijke plichten hebben. Vraag dat na voor je het aan anderen aanbiedt.", "Issuing a token can have legal duties. Check that before you offer it to others."))],
        t("Je token bestaat zodra het in een blok staat. Geef anderen altijd het kenmerk, niet alleen de naam.", "Your token exists as soon as it is in a block. Always give others the id, not only the name."), again);
    }, () => pickToken()));
  again();
}

/** Open the screen that a website asked for. Everything in it can still be changed, and nothing is signed yet. */
export function openRequest(request) {
  const token = request.get("token"), typed = request.get("amount") || "";
  const from = request.get("from"), site = request.get("site") && { address: request.get("site"), rate: Number(request.get("rate")), from };
  const start = () => launch(site && { address: site.address, fee: BigInt(request.get("fee")), from });
  const open = { buy: () => swap(token, true, typed, site), sell: () => swap(token, false, typed, site), add: () => addLiquidity(token, typed), remove: () => removeLiquidity(token), lock: async () => lockTokens(await core.shareId(token)), launch: start, bio: () => changeBio(token), logo: () => changeLogo(token), swap: () => pickToken() }[request.get("ask")];
  if (!open) return false;
  Promise.resolve().then(open).catch(e => show(el("p", { className: "error" }, explain(e)), button(t("Terug", "Back"), go.home)));
  return true;
}
