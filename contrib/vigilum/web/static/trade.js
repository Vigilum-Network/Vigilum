"use strict";
// The swap sites that this server knows.
{
  const sites = async () => {
    const list = await (await fetch("/swap-sites.json")).json().catch(() => []);
    document.getElementById("sites").replaceChildren(table([[t("Ruilsite", "Swap site")], [t("Kost per ruil", "Fee per swap"), "num"], [t("Voor een nieuw token", "For a new token"), "num"]], [...list.map(s => [el("a", { href: near(s.url) }, s.name), number(s.rate / 100, 2) + "%", coins(s.launch)]), [t("In de extensie zelf", "In the extension itself"), number(0, 2) + "%", coins(0)]]));
  };
  sites();
  document.addEventListener("language", sites);
}
