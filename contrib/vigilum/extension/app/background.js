// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

import { allowedSites } from "./sites.js";

// Opens the wallet when somebody clicks on a button of a swap site. A site can ask a fee for a swap: its address and its rate.
const REQUEST = /^ask=(vote(&answer=(halve|keep|double)|&question=[0-9a-f]{64})?|launch(&site=[a-z0-9]{14,90}&fee=[1-9][0-9]{4,9})?|swap|(bio|logo)&token=[0-9a-f]{64}|(add|remove|lock)&token=[0-9a-f]{64}(&amount=[0-9.,]{1,30})?|(buy|sell)&token=[0-9a-f]{64}(&amount=[0-9.,]{1,30})?(&site=[a-z0-9]{14,90}&rate=([1-9][0-9]?|100))?)$/;
chrome.runtime.onMessage.addListener(async (message, sender) => {
  if (sender.id !== chrome.runtime.id || !sender.tab || typeof message !== "string" || !REQUEST.test(message)) return;
  // The browser says which site this is, not the site itself. A page that was open when you took back your permission stops here.
  const { protocol, hostname, origin } = new URL(sender.url);
  if (!(await allowedSites()).includes(`${protocol}//${hostname}/*`)) return;
  await chrome.runtime.sendMessage("another").catch(() => {}); // the window of an earlier click closes, if there is one
  chrome.windows.create({ url: chrome.runtime.getURL(`popup.html#${message}&from=${encodeURIComponent(origin)}`), type: "popup", width: 420, height: 760 });
});

// Only on the swap sites that you allowed. There is no site that always works, also not that of the makers of Vigilum.
async function followSites() {
  const matches = await allowedSites();
  await chrome.scripting.unregisterContentScripts({ ids: ["sites"] }).catch(() => {}); // there was none
  if (matches.length) await chrome.scripting.registerContentScripts([{ id: "sites", matches, js: ["site.js"], runAt: "document_idle" }]);
}
let turn = Promise.resolve(); // one at a time
const follow = () => { turn = turn.then(followSites).catch(console.error); };
chrome.permissions.onAdded.addListener(follow);
chrome.permissions.onRemoved.addListener(follow);
chrome.storage.onChanged.addListener(changes => { if (changes.sites) follow(); });
chrome.runtime.onInstalled.addListener(follow);
chrome.runtime.onStartup.addListener(follow);
