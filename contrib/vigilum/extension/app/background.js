// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// Opens the wallet when somebody clicks on a button of the DEX page.
const REQUEST = /^ask=(launch|swap|(buy|sell|add|remove)&token=[0-9a-f]{64}(&amount=[0-9.,]{1,30})?)$/;
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id || typeof message !== "string" || !REQUEST.test(message)) return;
  chrome.windows.create({ url: chrome.runtime.getURL("popup.html#" + message), type: "popup", width: 420, height: 760 });
});
