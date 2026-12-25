"use strict";
// Shared by all pages: language and numbers. No cookies, no trackers, nothing from other websites.
const root = document.documentElement;
const saved = (() => { try { return localStorage.getItem("lang"); } catch { return null; } })();
root.lang = saved || (navigator.language.startsWith("nl") ? "nl" : "en");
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
const info = rows => el("dl", { className: "info" }, ...rows.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]));
document.addEventListener("DOMContentLoaded", () => {
  const button = document.getElementById("language");
  const label = () => { button.textContent = t("English", "Nederlands"); };
  label();
  button.addEventListener("click", () => {
    root.lang = root.lang === "nl" ? "en" : "nl";
    try { localStorage.setItem("lang", root.lang); } catch { /* private window */ }
    label();
    document.dispatchEvent(new Event("language"));
  });
});
