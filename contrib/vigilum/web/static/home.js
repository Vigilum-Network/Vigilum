"use strict";
{
  const bars = document.getElementById("bars");
  // New coins in each year, then the equal shares of the fee pot (height is only an illustration).
  for (let year = 1; year <= 54; year++) {
    const bar = document.createElement("i");
    bar.style.height = 100 * 0.96 ** (year - 1) + "%";
    bars.append(bar);
  }
  const sites = async () => {
    const list = await (await fetch("/swap-sites.json")).json().catch(() => []);
    document.getElementById("sites").replaceChildren(table([[t("Ruilsite", "Swap site")], [t("Kost per ruil", "Fee per swap"), "num"], [t("Voor een nieuw token", "For a new token"), "num"]], [...list.map(s => [el("a", { href: s.url }, s.name), number(s.rate / 100, 2) + "%", coins(s.launch)]), [t("In de extensie zelf", "In the extension itself"), number(0, 2) + "%", coins(0)]]));
  };
  sites();
  document.addEventListener("language", sites);
  const show = async () => {
    const set = (id, text) => { document.getElementById(id).textContent = text; };
    try {
      const s = await api("status");
      set("height", number(s.height));
      set("issued", coins(s.issued, true));
      set("pot", coins(s.pot));
      set("reward", coins(s.next_reward));
      set("state", s.network === "testnet" ? t("Live van het testnet. Munten op het testnet hebben geen waarde.", "Live from the testnet. Coins on the testnet have no value.") : t("Live van het netwerk: ", "Live from the network: ") + s.network);
    } catch {
      set("state", t("De node antwoordt nu niet.", "The node does not answer right now."));
    }
  };
  show();
  setInterval(show, 15000);
  document.addEventListener("language", show);
}
