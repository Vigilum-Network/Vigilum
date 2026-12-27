// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// Runs only on swap sites that you allowed. It gives the page nothing but the fact that this extension is there. When
// somebody really clicks on a button of the page, the wallet opens with the fields of that button filled in. A script on the
// page cannot click.
if (!document.documentElement.dataset.vigilumWallet) document.addEventListener("click", event => {
  const asked = event.isTrusted && event.target instanceof Element && event.target.closest("[data-vigilum]");
  if (!asked) return;
  if (chrome.runtime?.id) chrome.runtime.sendMessage(asked.dataset.vigilum);
  else if (confirm("The Vigilum wallet was updated. Reload this page to use it?")) location.reload(); // this script is of the old version
}, true);
document.documentElement.dataset.vigilumWallet = "1";
