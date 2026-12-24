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
