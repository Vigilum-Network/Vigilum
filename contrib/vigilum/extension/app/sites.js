// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// Which swap sites may open this wallet, as patterns: "https://dex.vigilum.network/*". A site counts only if you added it here
// and the browser has your permission too. One of the two is not enough: Firefox gives more for localhost than was asked.
const saved = async () => (await chrome.storage.local.get("sites")).sites || [];
export async function allowedSites() {
  const list = await saved(), granted = await Promise.all(list.map(origin => chrome.permissions.contains({ origins: [origin] })));
  return list.filter((_, i) => granted[i]);
}
export async function removeSite(origin) {
  await chrome.storage.local.set({ sites: (await saved()).filter(other => other !== origin) });
  await chrome.permissions.remove({ origins: [origin] }).catch(() => {}); // for localhost the browser can keep it
}
/** Call this right after a click, or the browser refuses to ask. False if you said no. */
export async function addSite(origin) {
  const asked = chrome.permissions.request({ origins: [origin] }); // first: the question can close the wallet
  await chrome.storage.local.set({ sites: [...new Set([...await saved(), origin])] });
  if (await asked) return true;
  await removeSite(origin);
  return false;
}
