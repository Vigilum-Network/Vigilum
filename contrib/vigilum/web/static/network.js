"use strict";
{
  const set = (id, text) => { document.getElementById(id).textContent = text; };
  const show = async () => {
    try {
      const s = await api("status");
      set("power-now", powerNow(s));
      set("height", number(s.height));
      set("total", number(s.transactions));
      set("waiting", number(s.mempool));
      set("peers", number(s.peers));
    } catch { for (const id of ["power-now", "height", "total", "waiting", "peers"]) set(id, "–"); }
  };
  show();
  setInterval(show, 15000);
  document.addEventListener("language", show);
  const range = document.getElementById("range"), charts = document.querySelector(".charts");
  range.addEventListener("click", event => {
    const chosen = event.target.closest("button");
    if (!chosen) return;
    for (const button of range.children) button.setAttribute("aria-pressed", String(button === chosen));
    charts.dataset.range = chosen.dataset.range;
    charts.dispatchEvent(new Event("range"));
  });

  // What a miner earned. Without an address it is the miner on the computer of this site, if there is one.
  let chosen = "";
  // Which miner is yours. On the PC that runs this site it is the miner there; on another device you choose it once.
  const MAIN = "main";
  let mine = far ? "" : MAIN;
  if (far) try { mine = localStorage.getItem("miner") || ""; } catch { /* private window */ }
  const choose = who => { mine = who; try { localStorage.setItem("miner", who); } catch { /* only for now */ } chosen = ""; mining(); };
  const rounded = units => number(units / 1e8, 2) + " VGLM";
  const mining = async () => {
    const box = document.getElementById("mine"), put = (id, ...parts) => document.getElementById(id).replaceChildren(...parts);
    document.getElementById("address").placeholder = t("Adres van een miner", "Address of a miner");
    let answer;
    try { answer = await api("miners" + (chosen || mine.length > 9 ? "?address=" + encodeURIComponent(chosen || mine) : "")); } catch {
      return box.replaceChildren(el("p", {}, chosen ? t("Dit adres klopt niet, of de node antwoordt nu niet.", "This address is not right, or the node does not answer right now.") : t("De node antwoordt nu niet.", "The node does not answer right now.")));
    }
    const { one } = answer, link = address => el("a", { href: "/explorer#/address/" + address, className: "id" }, shortId(address));
    box.replaceChildren(...one ? [
      el("p", {}, chosen ? el("span", {}, t("Beloningen van ", "Rewards of "), link(chosen)) : far && mine ? t("De miner op jouw pc.", "The miner on your PC.") : far ? t("De miner op de hoofd-pc, waar deze site draait. De beloning gaat naar de wallet van de node daar.", "The miner on the main PC, which runs this site. The reward goes to the wallet of the node there.") : t("De miner op deze computer. De beloning gaat naar de wallet van de node, niet vanzelf naar je extensie.", "The miner on this computer. The reward goes to the wallet of the node, not automatically to your extension.")),
      facts([[t("Laatste 24 uur", "Last 24 hours"), rounded(one.day_mined)], [t("Blokken in 24 uur", "Blocks in 24 hours"), number(one.day_blocks)], [t("Ooit gemined", "Ever mined"), rounded(one.mined)], [t("Nog niet uit te geven", "Cannot be spent yet"), rounded(one.waiting)]]),
      el("p", { className: "mute" }, t("Een beloning kun je na 720 blokken uitgeven, ongeveer 4 uur.", "A reward can be spent after 720 blocks, about 4 hours.") + (one.latest.length ? t(" Laatste blok: ", " Latest block: ") + number(one.latest[0].height) + "." : ""))]
      : [el("p", {}, t("Vul het adres in waar je beloningen naartoe gaan.", "Enter the address that gets your rewards."))]);
    put("miners", answer.miners.length ? table([[t("Miner", "Miner")], [t("Blokken", "Blocks"), "num"], [t("Deel", "Part"), "num"], [t("Beloning", "Reward"), "num wide"]],
      answer.miners.map(m => {
        const who = m.address || MAIN, own = who === mine, name = m.address ? m.name ? el("a", { href: "/explorer#/address/" + m.address }, m.name) : link(m.address) : t("Hoofd-pc", "Main PC");
        return [el("span", { className: "who" }, own ? el("b", {}, t("Jouw pc", "Your PC")) : "", own && !far ? "" : name, far && (own || !mine) ? el("button", { type: "button", className: "mini", onclick: () => choose(own ? "" : who) }, own ? t("Wijzig", "Change") : t("Dit is mijn pc", "This is my PC")) : ""), number(m.blocks), percent(m.blocks, answer.blocks), rounded(m.mined)];
      })) : el("p", {}, t("Er kwamen geen blokken in de laatste 24 uur.", "No blocks came in the last 24 hours.")),
      el("p", { className: "mute" }, t("Een miner kan voor elk blok een ander adres kiezen. Dan staat die hier meer dan eens.", "A miner can choose another address for each block. Then it is here more than once.")));
  };
  document.getElementById("miner").addEventListener("submit", event => { event.preventDefault(); chosen = document.getElementById("address").value.trim().toLowerCase(); mining(); });
  document.addEventListener("language", mining);
  mining();
  setInterval(mining, 15000);
}
