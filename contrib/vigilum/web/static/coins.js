"use strict";
// The rewards of all years, with the same rules as src/consensus/issuance.cpp. Whole units, so nothing is rounded twice.
const YEARS = 54, YEAR_BLOCKS = 1577880, FIRST_REWARD = 153866842n, LAST_EXTRA = 15644880n, SECONDS = 20;
const issuance = (() => {
  const list = [];
  let reward = FIRST_REWARD, total = 0n;
  for (let year = 1; year <= YEARS; ++year) {
    const made = reward * BigInt(YEAR_BLOCKS) + (year === YEARS ? LAST_EXTRA : 0n);
    list.push({ year, reward, made, total: total += made });
    reward = reward * 96n / 100n;
  }
  return list;
})();
if (typeof document !== "undefined") {
  const whole = units => group(String(units / 100000000n)), vglm = value => number(value, value < 10 ? 2 : 0) + " VGLM", part = (a, b) => number(Number(a * 1000000n / b) / 10000, 1) + "%";
  const million = value => value ? number(value / 1e6, value % 1e6 ? 1 : 0) + t(" mln", " M") : "0";
  const label = p => t("jaar ", "year ") + p.height;
  let current = null;
  const show = () => {
    showChart("yearly", {
      format: vglm, axis: value => number(value, 1), label, column: () => t("VGLM per blok", "VGLM per block"), first: () => t("Jaar", "Year"), least: 1.6, on: () => current && current.year - 1,
      points: () => issuance.map(y => ({ height: y.year, value: Number(y.reward) / 1e8, tip: `${decimal(y.reward, 8)} VGLM`, more: t(`${whole(y.made)} VGLM in dit jaar`, `${whole(y.made)} VGLM in this year`) })),
      headline: () => [t("−4% per jaar", "−4% per year"), t(`van ${decimal(issuance[0].reward, 8)} in jaar 1 tot ${decimal(issuance.at(-1).reward, 8)} in jaar 54`, `from ${decimal(issuance[0].reward, 8)} in year 1 to ${decimal(issuance.at(-1).reward, 8)} in year 54`)],
    }, {});
    showChart("supply", {
      line: true, format: million, label, column: () => t("Munten gemaakt", "Coins made"), first: () => t("Jaar", "Year"),
      points: () => issuance.map(y => ({ height: y.year, value: Number(y.total / 100000000n), tip: whole(y.total) + " VGLM", more: t(`${part(y.total, issuance.at(-1).total)} van alles`, `${part(y.total, issuance.at(-1).total)} of all`) })),
      headline: () => ["54 000 000 VGLM", t(`de helft is er in jaar ${issuance.find(y => y.total * 2n >= issuance.at(-1).total).year}`, `half of them are made in year ${issuance.find(y => y.total * 2n >= issuance.at(-1).total).year}`)],
    }, {});
    const rows = table([[t("Jaar", "Year")], [t("Per blok", "Per block"), "num"], [t("Per dag, ongeveer", "Per day, about"), "num wide"], [t("In dat jaar", "In that year"), "num"], [t("Alles samen", "All together"), "num wide"], [t("Deel", "Part"), "num"]],
      issuance.map(y => [y.year === current?.year ? el("strong", {}, `${y.year} `, el("span", { className: "tag" }, t("nu", "now"))) : String(y.year), decimal(y.reward, 8, 8), whole(y.reward * BigInt(86400 / SECONDS)), whole(y.made), whole(y.total), part(y.total, issuance.at(-1).total)]));
    document.getElementById("years").replaceChildren(rows);
    if (!current) return;
    const set = (id, text) => { document.getElementById(id).textContent = text; }, next = issuance[current.year], last = Math.min(current.year, YEARS) * YEAR_BLOCKS, left = Math.max(0, last - current.height), days = left * SECONDS / 86400;
    set("year", `${current.year} ${t("van", "of")} ${YEARS}`);
    set("reward", coins(current.reward));
    set("left", number(left) + t(" blokken", " blocks"));
    set("next", next ? coins(Number(next.reward)) : "0");
    set("when", t(`Dat is over ongeveer ${number(days)} dagen, als er gemiddeld elke 20 seconden een blok komt. De nieuwe beloning begint met blok ${number(last + 1)}.`, `That is in about ${number(days)} days, if a block comes every 20 seconds on average. The new reward starts with block ${number(last + 1)}.`));
  };
  const load = async () => {
    try { const s = await api("status"); current = { year: Math.max(1, s.year), height: s.height, reward: s.next_reward }; } catch { /* the rules are the same without a node */ }
    show();
  };
  addEventListener("DOMContentLoaded", load);
  setInterval(load, 30000);
  document.addEventListener("language", show);
}
