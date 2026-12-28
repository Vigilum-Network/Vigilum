"use strict";
// Shared by all pages: language and numbers. For now everybody sees English. The Dutch texts are still here. No cookies, no trackers, nothing from other websites.
const root = document.documentElement;
root.lang = "en";
const t = (nl, en) => root.lang === "nl" ? nl : en;
// A space between thousands: 2,875 is almost three thousand in English, but almost three in Dutch.
const group = digits => digits.replace(/\B(?=(\d{3})+$)/g, "\u00a0");
const number = (n, digits = 0) => {
  const [whole, rest] = n.toFixed(digits).split(".");
  return group(whole) + (rest ? t(",", ".") + rest : "");
};
// Amounts are whole units. BigInt keeps all 16 digits right.
function coins(units, short = false) {
  const negative = units < 0;
  const value = BigInt(Math.abs(units));
  const rest = String(value % 100000000n).padStart(8, "0").replace(/0{1,6}$/, "");
  const sign = negative ? "−" : "";
  return sign + group(String(value / 100000000n)) + (short ? "" : (root.lang === "nl" ? "," : ".") + rest) + " VGLM";
}
/** On another device in the same network the site has port 8154 and the swap site 8155: then links must go there too. */
const far = /^815[45]$/.test(location.port);
const near = url => far ? url.replace(/^http:\/\/localhost:80(5[45])/, `http://${location.hostname}:81$1`) : url;
async function api(path) {
  const response = await fetch("/api/" + path);
  const answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
}
// Units of tokens are text or BigInt, because they can be too large for a number.
function decimal(units, decimals, keep = 0) {
  const value = BigInt(units), digits = String(value < 0n ? -value : value).padStart(decimals + 1, "0"), at = digits.length - decimals;
  const rest = digits.slice(at).replace(/0+$/, "").padEnd(keep, "0");
  return (value < 0n ? "−" : "") + group(digits.slice(0, at)) + (rest ? t(",", ".") + rest : "");
}
const shortId = id => id.slice(0, 6) + "…" + id.slice(-6);
const tokenCache = new Map(); // the name and the decimals of a token never change
async function tokenName(id) {
  if (!tokenCache.has(id)) {
    const facts = await api("token/" + id);
    tokenCache.set(id, { decimals: facts.decimals, id: facts.shares_of || id, symbol: facts.shares_of ? null : facts.symbol, of: facts.shares_of ? (await tokenName(facts.shares_of)).symbol : null });
  }
  return tokenCache.get(id);
}
const tokenTitle = name => name.of ? t(`aandelen ${name.of}-pool`, `shares of ${name.of} pool`) : name.symbol;
// Build a part of the page. Text is never read as HTML.
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c !== null && c !== undefined));
  return node;
};
const table = (heads, rows) => el("div", { className: "scroll" }, el("table", {},
  el("thead", {}, el("tr", {}, ...heads.map(([text, cls]) => el("th", { className: cls || "" }, text)))),
  el("tbody", {}, ...rows.map(cells => el("tr", {}, ...cells.map((c, i) => el("td", { className: heads[i][1] || "" }, c)))))));
// A snowflake drawn from the id of a token. Tokens can share a name, but not an id.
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
/** The picture of a token. A logo is chosen by its maker and can be a copy, so the snowflake of the id stays with it. */
const badge = x => x.logo ? el("span", { className: "badge" }, el("img", { src: `/logo/${x.id}/${x.logo}`, alt: "", width: 128, height: 128 }), flake(x.id)) : flake(x.id);
/** The address of 32 zeros. Nobody can have a key for it, so what is there is gone. */
const isBurn = address => /^(vglm|tvglm|bcrt)1q{53}[02-9ac-hj-np-z]{6}$/.test(address);
const percent = (part, whole) => BigInt(whole) ? number(Number(BigInt(part) * 1000000n / BigInt(whole)) / 10000, 2) + "%" : "–";
// Prices: how many tokens there are for 1 VGLM. The chart shows the opposite, so that it goes up when the token gets more expensive;
// a token can be worth very little, and then the chart is about a thousand or a million of them.
const digits = value => value === 0 ? "0" : number(value, value >= 1000 ? 0 : Math.min(12, Math.max(2, 3 - Math.floor(Math.log10(value))))).replace(/([.,]\d*?)0+$/, "$1").replace(/[.,]$/, "");
const price = (pool, decimals, per = 1) => pool.coins / 1e8 / (Number(pool.units) / 10 ** decimals) * per;
const scale = (pool, decimals) => { let per = 1; while (per < 1e9 && price(pool, decimals, per) < 0.01) per *= 1000; return per; };
const forOne = (pool, token) => { const many = 1 / price(pool, token.decimals); return `${many >= 1000 ? number(many) : digits(many)} ${token.symbol}`; };
const priceText = (pool, token) => `1 VGLM = ${forOne(pool, token)}`;
const priceFact = x => [t("Voor 1 VGLM", "For 1 VGLM"), forOne(x.pool, x)];
const power = rate => {
  let unit = 0;
  while (rate >= 1000 && unit < 5) { rate /= 1000; ++unit; }
  return `${number(rate, unit && rate < 100 ? 1 : 0)} ${["H/s", "kH/s", "MH/s", "GH/s", "TH/s", "PH/s"][unit]}`;
};
// Right now, as the server estimates it. Long without a block, only an upper limit is known.
const powerNow = s => (s.hashrate_at_most ? t("minder dan ", "under ") : "") + power(s.hashrate);
/** Coins that were swapped: whole ones if there are many, and never 0 if there was a swap. */
const swapped = units => number(units / 1e8, units >= 1e10 || !units ? 0 : units >= 1e6 ? 2 : 8) + " VGLM";
const facts = rows => el("dl", { className: "facts" }, ...rows.map(([k, v, more]) => el("div", {}, el("dt", {}, k), el("dd", {}, v), more ? el("dd", { className: "more" }, more) : null)));
// Whether a pool is locked, the same as lockState() in the extension. Only facts: a locked pool does not make a token good.
const day = seconds => new Date(seconds * 1000).toLocaleDateString(root.lang === "nl" ? "nl-BE" : "en-GB", { dateStyle: "long" });
function lockState({ locks, pool }) {
  const now = Date.now() / 1000, list = locks.filter(l => l.until > now).sort((a, b) => b.until - a.until || Boolean(b.forever) - Boolean(a.forever)), part = units => Number(units * 10000n / BigInt(pool.shares)) / 100;
  let units = 0n, until = null, forever = false;
  for (const lock of list) {
    units += BigInt(lock.units);
    if (until === null && part(units) >= 80) { until = lock.until; forever = Boolean(lock.forever); }
  }
  return { part: part(units), until, forever, good: until !== null && until >= now + 30 * 86400 };
}
const lockTag = x => {
  if (!x.pool) return "";
  const { part, until, good, forever } = lockState(x);
  return el("span", { className: "tag " + (good ? "locked" : "missing") }, forever ? t("Pool voor altijd vast", "Pool locked for ever") : until ? t("Pool vast tot ", "Pool locked until ") + day(until) : part ? t(`Maar ${number(part, 0)}% van de pool vast`, `Only ${number(part, 0)}% of pool locked`) : t("Pool niet vast", "Pool not locked"));
};
const untilTag = (until, address = "") => isBurn(address) ? el("span", { className: "tag missing" }, t("burn-adres: voor altijd weg", "burn address: gone for ever")) : until ? el("span", { className: "tag locked" }, t("vast tot ", "locked until ") + day(until)) : "";
/** What a buyer must know. Nobody can take this away, except by locking the pool. */
function riskBox(x) {
  if (!x.pool) return null;
  const left = BigInt(x.supply) - BigInt(x.burned || 0), { part, until, good, forever } = lockState(x), free = x.holders.find(h => !(h.until >= Date.now() / 1000 + 30 * 86400)), large = free ? 100 * Number(free.units) / Number(left) : 0;
  const lock = forever ? t("80% of meer van de pool zit op het burn-adres. Niemand kan dat deel er ooit uit halen.", "80% or more of the pool is at the burn address. Nobody can ever take that part out.") : until ? t(`80% of meer van de pool staat vast tot ${day(until)}.`, `80% or more of the pool is locked until ${day(until)}.`) + (good ? "" : t(" Dat is minder dan 30 dagen.", " That is less than 30 days."))
    : part ? t(`Maar ${number(part, 0)}% van de pool staat vast: de rest kan er elk moment uit.`, `Only ${number(part, 0)}% of the pool is locked: the rest can be taken out at any moment.`) : t("Pool staat niet vast: de maker kan die leeghalen.", "Pool is not locked: the maker can empty it.");
  const list = [...good ? [] : [lock], ...large > 20 ? [t(`Eén adres heeft ${number(large, 1)}% van alle ${x.symbol}${x.burned > 0 ? " die nog bestaan" : ""} en kan dat in één keer verkopen.`, `One address has ${number(large, 1)}% of all ${x.symbol}${x.burned > 0 ? " that are left" : ""} and can sell it at once.`)] : [],
    ...Date.now() / 1000 - x.time < 7 * 86400 ? [t("Dit token bestaat nog geen 7 dagen.", "This token is less than 7 days old.")] : []];
  return el("section", { className: "risks" }, good ? el("p", { className: "safe" }, lock) : null, list.length ? el("div", { className: "alert" }, el("h2", {}, t("Let op bij dit token", "Mind this with this token")), el("ul", {}, ...list.map(text => el("li", {}, text)))) : null,
    el("p", { className: "mute" }, t("Dit zijn feiten uit de keten, geen oordeel. Ook een token met een vaste pool kan alles van zijn waarde verliezen.", "These are facts from the chain, not a judgement. A token with a locked pool can lose all of its value too.")));
}
const sameName = () => el("p", {}, t("Namen zijn niet uniek. Iedereen kan een token met dezelfde naam maken. Vergelijk het hele kenmerk met dat van de maker. Een logo kan nagemaakt zijn. De sneeuwvlok wordt uit het kenmerk getekend, maar twee vlokken kunnen op elkaar lijken.", "Names are not unique. Anyone can make a token with the same name. Compare the whole id with that of its maker. A logo can be a copy. The snowflake is drawn from the id, but two flakes can look alike."));
// The price is asked apart, for the period that the reader chose.
const PERIODS = { hour: ["1 uur", "1 hour"], day: ["24 uur", "24 hours"], week: ["7 dagen", "7 days"], month: ["30 dagen", "30 days"], all: ["Alles", "All"] };
let priceRange = "day", priceToken = null;
const priceBox = () => el("section", { className: "chart", id: "price" }, el("h2", {}, t("Prijs", "Price")), el("p", { className: "big" }), el("p", { className: "small" }), el("p", { className: "small volume" }),
  el("div", { className: "range", role: "group", ariaLabel: t("Periode", "Period") }, ...Object.entries(PERIODS).map(([name, text]) => el("button", { type: "button", ariaPressed: String(name === priceRange), onclick: event => {
    priceRange = name;
    for (const button of event.target.parentNode.children) button.ariaPressed = String(button === event.target);
    showPrice(priceToken, true);
  } }, t(...text)))), el("div", { className: "plot candles" }),
  el("p", { className: "what" }, t("Groen: duurder dan aan het begin van die kaars. Rood: goedkoper. Een streepje: geen verandering. Volume: hoeveel VGLM er geruild is, kopen en verkopen samen. Iemand kan dat zelf hoog maken door met zichzelf te ruilen. Een prijs van vroeger zegt niets over later.", "Green: more expensive than at the start of that candle. Red: cheaper. A dash: no change. Volume: how much VGLM was swapped, buying and selling together. Somebody can make it high by swapping with themselves. A past price says nothing about later.")), el("details", {}, el("summary", {}, t("Toon als tabel", "Show as a table")), el("div", { className: "scroll" })));
async function showPrice(x, force = false) {
  priceToken = x;
  const range = priceRange, per = scale(x.pool, x.decimals), prices = await api(`token/${x.id}/prices?range=${range}`).catch(() => null);
  if (!prices || priceToken !== x || range !== priceRange || !document.getElementById("price")) return; // the reader is somewhere else by now
  showChart("price", {
    per: 10 ** x.decimals / 1e8 * per, format: digits, big: priceText(x.pool, x),
    volume: much => t(`Volume: ${much} VGLM ${prices.before === null ? "sinds de start van de pool" : "in " + PERIODS[range][0]}.`, `Volume: ${much} VGLM ${prices.before === null ? "since the pool started" : "in " + PERIODS[range][1]}.`),
    small: (now, change, step) => t(`${number(per)} ${x.symbol} = ${now} VGLM, ${change} ${prices.before === null ? "sinds de start van de pool" : "in " + PERIODS[range][0]}. Elke kaars is ${step}.`, `${number(per)} ${x.symbol} = ${now} VGLM, ${change} ${prices.before === null ? "since the pool started" : "in " + PERIODS[range][1]}. Each candle is ${step}.`),
  }, prices, force);
}
const info = rows => el("dl", { className: "info" }, ...rows.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]));
/** Show in the menu which page this is. */
const here = () => { for (const a of document.querySelectorAll("header nav a")) if (a.pathname === location.pathname && a.origin === location.origin && !a.hash && a.getAttribute("href") !== "/") a.setAttribute("aria-current", "page"); };
document.addEventListener("DOMContentLoaded", () => {
  here();
});
