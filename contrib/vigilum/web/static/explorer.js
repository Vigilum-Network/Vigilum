"use strict";
{
  const view = document.getElementById("view");
  const link = (kind, id, text) => el("a", { href: `#/${kind}/${id}`, className: "id" }, text || id);
  const short = id => id.slice(0, 10) + "…" + id.slice(-6);
  const when = seconds => new Date(seconds * 1000).toLocaleString(root.lang === "nl" ? "nl-BE" : "en-GB");
  const ago = seconds => {
    const s = Math.max(0, Math.round(Date.now() / 1000 - seconds));
    if (s < 90) return t(`${s} s geleden`, `${s} s ago`);
    if (s < 5400) return t(`${Math.round(s / 60)} min geleden`, `${Math.round(s / 60)} min ago`);
    return when(seconds);
  };
  const change = units => el("span", { className: units < 0 ? "minus" : "plus" }, (units > 0 ? "+" : "") + coins(units));
  const tokenLink = name => el("a", { href: "/dex#/token/" + name.id, title: name.id }, tokenTitle(name));
  /** Load the names of tokens first, because a page is made in one go. A token that is not in a block yet has none. */
  const names = async ids => new Map(await Promise.all([...new Set(ids)].map(async id => [id, await tokenName(id).catch(() => ({ id, symbol: shortId(id), decimals: 0 }))])));
  const tokenAmount = ({ token, id, units }, known, sign = false) => el("div", { className: !sign ? "" : units.startsWith("-") ? "minus" : "plus" }, (sign && !units.startsWith("-") ? "+" : "") + decimal(units, known.get(token || id).decimals) + " ", tokenLink(known.get(token || id)));
  const more = (text, href) => el("p", {}, el("a", { href, className: "go" }, text));

  // Nodes that are online never replace more than 180 blocks by themselves.
  const state = n => n === 0 ? t("Gezien, wacht op een blok (gemiddeld 20 seconden)", "Seen, waiting for a block (20 seconds on average)")
    : number(n) + (n === 1 ? t(" bevestiging", " confirmation") : t(" bevestigingen", " confirmations")) + (n > 180 ? t(": ook veilig voor grote bedragen", ": also safe for large amounts") : n >= 9 ? t(": genoeg voor kleine bedragen", ": enough for small amounts") : t(": wacht nog even", ": wait a little longer"));

  async function home(before) {
    const [s, list] = await Promise.all([api("status"), api("blocks" + (before ? "?before=" + before : ""))]);
    const facts = el("dl", { className: "facts" }, ...[
      [t("Laatste blok", "Latest block"), number(s.height)],
      [t("Uitgegeven", "Issued"), coins(s.issued, true)],
      [t("Rekenkracht", "Computing power"), number(s.hashrate, s.hashrate < 100 ? 1 : 0) + " H/s"],
      [t("Wachtende betalingen", "Waiting payments"), number(s.mempool)],
    ].map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v))));
    const rows = list.blocks.map(b => [link("block", b.height, number(b.height)), ago(b.time), number(b.txs), number(b.size / 1000, 1) + " kB", link("block", b.hash, short(b.hash))]);
    const last = list.blocks.at(-1);
    return [el("h1", {}, "Explorer"), before ? null : facts, el("h2", { className: "gap" }, t("Blokken", "Blocks")),
      table([[t("Hoogte", "Height")], [t("Tijd", "Time")], [t("Betalingen", "Payments"), "num"], [t("Grootte", "Size"), "num wide"], ["Hash", "wide"]], rows),
      last && last.height > 0 ? more(t("Oudere blokken", "Older blocks"), "#/before/" + last.height) : null];
  }
  async function block(id, page) {
    const b = await api(`block/${id}?page=${page}`);
    return [el("h1", {}, t("Blok ", "Block ") + number(b.height)), info([
      ["Hash", el("span", { className: "id" }, b.hash)], [t("Tijd", "Time"), when(b.time)], [t("Bevestigingen", "Confirmations"), number(b.confirmations)],
      [t("Grootte", "Size"), number(b.size) + " bytes"], [t("Vorig blok", "Previous block"), b.previous ? link("block", b.previous) : t("geen (eerste blok)", "none (first block)")]]),
      el("h2", {}, t("Betalingen: ", "Payments: ") + number(b.txs)),
      table([[t("Betaling", "Payment")], [t("Bedrag", "Amount"), "num"]], b.transactions.map(x => [el("span", {}, link("tx", x.txid, short(x.txid)), x.coinbase ? t(" (beloning voor de miner)", " (reward for the miner)") : ""), coins(x.value)])),
      (page + 1) * 25 < b.txs && b.height > 0 ? more(t("Volgende", "Next"), `#/block/${id}/${page + 1}`) : null];
  }
  async function tx(id) {
    const x = await api("tx/" + id);
    const known = await names([...x.inputs, ...x.outputs].flatMap(i => [i.token?.id, i.order?.token, i.pool?.token].filter(Boolean)));
    const owner = i => i.token.address ? el("div", {}, link("address", i.token.address)) : null;
    const token = i => i.launch
      ? el("span", {}, t("Nieuw token: ", "New token: "), `${i.launch.symbol} (${i.launch.name}) `, el("span", { className: "id" }, i.launch.id))
      : el("span", {}, tokenAmount(i.token, known), owner(i));
    const KIND = { buy: t("Koop bij pool van ", "Buy from the pool of "), sell: t("Verkoop aan pool van ", "Sell to the pool of "),
                   add: t("Liquiditeit voor pool van ", "Liquidity for the pool of "), remove: t("Liquiditeit uit pool van ", "Liquidity from the pool of ") };
    const pool = i => i.pool?.token
      ? el("span", {}, t("Pool met ", "Pool with "), tokenAmount({ id: i.pool.token, units: i.pool.units }, known))
      : i.order?.token ? el("span", {}, KIND[i.order.kind], tokenLink(known.get(i.order.token)),
          i.order.site ? el("div", {}, t("Kost van de site: ", "Fee of the site: "), number(i.order.site_rate / 100, 2) + t("% voor ", "% for "), link("address", i.order.site)) : "")
      : el("span", {}, i.pool ? t("Pool, zoals hij was", "Pool, as it was") : t("Opdracht voor een pool", "Order for a pool"));
    const place = i => i.pool || i.order ? pool(i) : i.token || i.launch ? token(i) : i.address ? link("address", i.address) : el("span", {}, i.data ? t("gegevens, geen munten", "data, no coins") : t("onbekend", "unknown"));
    return [el("h1", {}, x.claim ? t("Airdrop-claim", "Airdrop claim") : x.settlement ? t("Afrekening van pools", "Settlement of pools") : t("Betaling", "Payment")), info([
      ["ID", el("span", { className: "id" }, x.txid)],
      [t("Status", "Status"), state(x.confirmations)],
      ...(x.height !== null ? [[t("Blok", "Block"), link("block", x.height, number(x.height))], [t("Tijd", "Time"), when(x.time)]] : []),
      [t("Grootte", "Size"), number(x.size) + " bytes"], ...(x.fee !== null && !x.inputs[0].coinbase ? [[t("Kost", "Fee"), coins(x.fee)]] : [])]),
      el("h2", {}, t("Van", "From")), table([[t("Adres", "Address")], [t("Bedrag", "Amount"), "num"]], x.inputs.map(i => i.coinbase ? [t("Nieuwe munten en tips voor de miner", "New coins and tips for the miner"), ""] : [place(i), i.value === null ? "?" : coins(i.value)])),
      el("h2", { className: "gap" }, t("Naar", "To")), table([[t("Adres", "Address")], [t("Bedrag", "Amount"), "num"], [t("Uitgegeven", "Spent"), "wide"]], x.outputs.map(o => [place(o), coins(o.value), o.spent_by ? link("tx", o.spent_by, short(o.spent_by)) : o.address ? t("nee", "no") : ""]))];
  }
  async function address(id, page) {
    const a = await api(`address/${id}?page=${page}`);
    const known = await names([...a.tokens, ...a.pending.flatMap(p => p.tokens), ...a.transactions.flatMap(p => p.tokens)].map(i => i.token));
    const changes = p => el("div", {}, ...p.tokens.map(i => tokenAmount(i, known, true)), p.change || !p.tokens.length ? change(p.change) : null);
    const rows = [...(page ? [] : a.pending.map(p => [link("tx", p.txid, short(p.txid)), t("wacht", "waiting"), changes(p)])),
      ...a.transactions.map(x => [link("tx", x.txid, short(x.txid)), link("block", x.height, number(x.height)), changes(x)])];
    return [el("h1", {}, t("Adres", "Address")), info([[t("Adres", "Address"), el("span", { className: "id" }, a.address)], [t("Saldo", "Balance"), coins(a.balance)], ...(a.tokens.length ? [["Tokens", el("div", {}, ...a.tokens.map(i => tokenAmount(i, known)))]] : []), [t("Ooit ontvangen", "Ever received"), coins(a.received)]]),
      el("p", {}, t("Alle betalingen zijn openbaar. Gebruik daarom voor elke ontvangst een nieuw adres.", "All payments are public. So use a new address each time you receive coins.")),
      rows.length ? table([[t("Betaling", "Payment")], [t("Blok", "Block")], [t("Verandering", "Change"), "num"]], rows) : el("p", {}, t("Nog geen betalingen.", "No payments yet.")),
      a.transactions.length === 25 ? more(t("Volgende", "Next"), `#/address/${id}/${page + 1}`) : null];
  }
  let turn = 0;
  async function show() {
    const mine = ++turn;
    const [, kind, id, page] = location.hash.split("/");
    let parts;
    try {
      parts = kind === "block" ? await block(encodeURIComponent(id), Number(page) || 0) : kind === "tx" ? await tx(encodeURIComponent(id)) : kind === "address" ? await address(encodeURIComponent(id), Number(page) || 0) : await home(kind === "before" ? Number(id) || 0 : 0);
    } catch (e) {
      parts = [el("h1", {}, t("Niet gevonden", "Not found")), el("p", {}, e.message === "not found" || e.message === "bad request" ? t("Dit blok, deze betaling of dit adres bestaat niet op deze keten.", "This block, payment or address does not exist on this chain.") : t("De node antwoordt nu niet. Probeer het zo opnieuw.", "The node does not answer right now. Try again soon.")), more(t("Naar de laatste blokken", "To the latest blocks"), "#/")];
    }
    if (mine === turn) view.replaceChildren(...parts.filter(Boolean));
  }
  document.getElementById("search").addEventListener("submit", async event => {
    event.preventDefault();
    const text = document.getElementById("query").value.trim();
    if (!text) return;
    try {
      const found = await api("search?q=" + encodeURIComponent(text));
      if (found.type === "token") location.href = "/dex#/token/" + found.id; else location.hash = `#/${found.type}/${found.id}`;
    } catch {
      location.hash = "#/block/x";
    }
  });
  addEventListener("hashchange", () => { scrollTo(0, 0); show(); });
  document.addEventListener("language", show);
  setInterval(() => { if (!location.hash.split("/")[1]) show(); }, 10000);
  show();
}
