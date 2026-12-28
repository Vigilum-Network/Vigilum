// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.
"use strict";
// What this server offers: the downloads on the page to join, and who to write to on the page about privacy.
(async () => {
  const about = await fetch("/about.json").then(r => r.ok ? r.json() : null).catch(() => null);
  if (!about) return;
  const gets = document.getElementById("gets"), contact = document.getElementById("contact");
  const show = () => {
    if (contact && about.contact) contact.replaceChildren(el("a", { href: "mailto:" + about.contact }, about.contact));
    if (!gets || !about.downloads.length) return;
    for (const box of gets.querySelectorAll("[data-file]")) {
      const file = about.downloads.find(f => f.name === box.dataset.file);
      box.hidden = !file;
      if (!file) continue;
      box.querySelector("a.go").href = "/download/" + file.name;
      box.querySelector(".size").textContent = file.size < 1e6 ? Math.ceil(file.size / 1e3) + " kB" : (file.size / 1e6).toFixed(1).replace(".", t(",", ".")) + " MB";
    }
    document.getElementById("sums").replaceChildren(...about.downloads.flatMap(f => [el("dt", {}, f.name), el("dd", { className: "id" }, f.sha256)]));
    for (const place of gets.querySelectorAll(".version")) place.textContent = about.wallet ? about.wallet + ", " : "";
    document.getElementById("signed").hidden = !about.signed;
    document.getElementById("unsigned").hidden = about.signed;
    for (const link of document.querySelectorAll("[data-for]")) link.hidden = !about.downloads.some(f => f.name === link.dataset.for);
    gets.hidden = document.getElementById("choose").hidden = false;
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView(); // it was hidden until now
    document.getElementById("none").hidden = true;
  };
  show();
  document.addEventListener("language", show);
})();
