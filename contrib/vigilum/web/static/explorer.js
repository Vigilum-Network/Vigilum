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
  const tokenLink = name => el("a", { href: "/explorer#/token/" + name.id, title: name.id }, tokenTitle(name));
  /** Load the names of tokens first, because a page is made in one go. A token that is not in a block yet has none. */
  const names = async ids => new Map(await Promise.all([...new Set(ids)].map(async id => [id, await tokenName(id).catch(() => ({ id, symbol: shortId(id), decimals: 0 }))])));
  const tokenAmount = ({ token, id, units }, known, sign = false) => el("div", { className: !sign ? "" : units.startsWith("-") ? "minus" : "plus" }, (sign && !units.startsWith("-") ? "+" : "") + decimal(units, known.get(token || id).decimals) + " ", tokenLink(known.get(token || id)));
  const more = (text, href) => el("p", {}, el("a", { href, className: "go" }, text));

  // Nodes that are online never replace more than 180 blocks by themselves.
  const state = n => n === 0 ? t("Gezien, wacht op een blok (gemiddeld 20 seconden)", "Seen, waiting for a block (20 seconds on average)")
    : number(n) + (n === 1 ? t(" bevestiging", " confirmation") : t(" bevestigingen", " confirmations")) + (n > 180 ? t(": ook veilig voor grote bedragen", ": also safe for large amounts") : n >= 9 ? t(": genoeg voor kleine bedragen", ": enough for small amounts") : t(": wacht nog even", ": wait a little longer"));

  const KIND = { payment: () => t("Betaling", "Payment"), token: () => t("Tokens verstuurd", "Tokens sent"), order: () => t("Opdracht voor een pool", "Order for a pool"), settlement: () => t("Afrekening van pools", "Settlement of pools"), launch: () => t("Nieuw token", "New token") };
  const kind = x => el("span", { className: "tag " + x.kind }, KIND[x.kind]());
  const tabs = (now, list) => el("nav", { className: "tabs" }, ...list.map(([key, text, href]) => { const a = el("a", { href }, text); if (key === now) a.setAttribute("aria-current", "page"); return a; }));
  const pages = (page, count, href) => count > 25 ? el("p", { className: "row" }, page ? el("a", { className: "go", href: href(page - 1) }, t("Vorige", "Previous")) : null, el("span", { className: "place" }, t(`Pagina ${number(page + 1)} van ${number(Math.ceil(count / 25))}`, `Page ${number(page + 1)} of ${number(Math.ceil(count / 25))}`)), (page + 1) * 25 < count ? el("a", { className: "go", href: href(page + 1) }, t("Volgende", "Next")) : null) : null;
  const tokenCell = x => el("span", { className: "token" }, flake(x.id), el("span", {}, el("a", { href: "#/token/" + x.id }, x.symbol), ` ${x.name} `, el("small", { className: "id" }, shortId(x.id))));

  async function home(before) {
    const [s, list, last10] = await Promise.all([api("status"), api("blocks" + (before ? "?before=" + before : "")), before ? null : api("latest")]);
    const numbers = facts([
      [t("Laatste blok", "Latest block"), number(s.height)],
      [t("Uitgegeven", "Issued"), coins(s.issued, true)],
      [t("Rekenkracht", "Computing power"), number(s.hashrate, s.hashrate < 100 ? 1 : 0) + " H/s"],
      [t("Wachtende betalingen", "Waiting payments"), number(s.mempool)],
    ]);
    if (!before) {
      const { transactions } = last10;
      return [el("h1", {}, "Explorer"), numbers, el("div", { className: "two lists" },
        el("section", {}, el("h2", {}, t("Laatste blokken", "Latest blocks")), table([[t("Blok", "Block")], [t("Tijd", "Time")], [t("Betalingen", "Payments"), "num"]], list.blocks.slice(0, 10).map(b => [link("block", b.height, number(b.height)), ago(b.time), number(b.txs)])), more(t("Alle blokken", "All blocks"), "#/before/" + (list.blocks[0].height + 1))),
        el("section", {}, el("h2", {}, t("Laatste betalingen", "Latest payments")), transactions.length ? table([[t("Betaling", "Payment")], [t("Soort", "Kind")], [t("Tijd", "Time"), "num"]], transactions.map(x => [link("tx", x.txid, shortId(x.txid)), kind(x), ago(x.time)])) : el("p", {}, t("Nog geen betalingen.", "No payments yet.")), more(t("Alle tokens", "All tokens"), "#/tokens")))];
    }
    const rows = list.blocks.map(b => [link("block", b.height, number(b.height)), ago(b.time), number(b.txs), number(b.size / 1000, 1) + " kB", link("block", b.hash, short(b.hash))]);
    const last = list.blocks.at(-1);
    return [el("h1", {}, t("Blokken", "Blocks")),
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
    const ORDER = { buy: t("Koop bij pool van ", "Buy from the pool of "), sell: t("Verkoop aan pool van ", "Sell to the pool of "),
                   add: t("Liquiditeit voor pool van ", "Liquidity for the pool of "), remove: t("Liquiditeit uit pool van ", "Liquidity from the pool of ") };
    const pool = i => i.pool?.token
      ? el("span", {}, t("Pool met ", "Pool with "), tokenAmount({ id: i.pool.token, units: i.pool.units }, known))
      : i.order?.token ? el("span", {}, ORDER[i.order.kind], tokenLink(known.get(i.order.token)),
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
  async function tokens(page, text) {
    const list = await api(`tokens?page=${page}&q=${encodeURIComponent(text)}`), next = list.tokens.length === 25 ? `#/tokens/${page + 1}` + (text && "/" + text) : null;
    return [el("h1", {}, text ? t(`Tokens met symbool ${text}`, `Tokens with symbol ${text}`) : "Tokens"), sameName(),
      list.tokens.length ? table([["Token"], [t("Prijs", "Price"), "num"], [t("Houders", "Holders"), "num"], [t("VGLM in de pool", "VGLM in the pool"), "num wide"]], list.tokens.map(x => [tokenCell(x), x.pool ? priceText(x.pool, x) : t("geen pool", "no pool"), number(x.holder_count), x.pool ? coins(x.pool.coins, true) : "–"])) : el("p", {}, t("Geen token gevonden.", "No token found.")),
      el("p", {}, t("De volgorde is alleen hoeveel VGLM er in de pool zit. Dat zegt niet of een token te vertrouwen is.", "The order is only how much VGLM is in the pool. That does not say whether a token can be trusted.")), next ? more(t("Volgende", "Next"), next) : null];
  }
  /** One token, with three lists: who has it, what happened to it, and its pool. */
  async function token(id, tab, page) {
    const x = await api("token/" + id);
    if (x.shares_of) { location.replace(`#/token/${x.shares_of}/pool`); return null; }
    const base = "#/token/" + id, amount = units => decimal(units, x.decimals);
    let part;
    if (tab === "transactions") {
      const list = await api(`token/${id}/transactions?page=${page}`);
      part = [table([[t("Betaling", "Payment")], [t("Soort", "Kind")], [t("Tijd", "Time")], [x.symbol, "num"], [t("Naar", "To"), "wide"]], list.transactions.map(m => [link("tx", m.txid, shortId(m.txid)), kind(m), ago(m.time), m.units === "0" ? "–" : amount(m.units),
          m.kind === "order" ? t("de pool", "the pool") : m.to.length ? el("span", {}, link("address", m.to[0].address, shortId(m.to[0].address)), m.to_count > 1 ? t(` en ${number(m.to_count - 1)} meer`, ` and ${number(m.to_count - 1)} more`) : "") : t("de pool", "the pool")])),
        pages(page, list.count, p => `${base}/transactions/${p}`), el("p", {}, t("Het aantal telt wisselgeld mee dat naar de betaler terugging.", "The amount includes change that went back to the payer."))];
    } else if (tab === "pool") {
      part = !x.pool ? [el("p", {}, t("Dit token heeft nog geen pool. Wie de eerste liquiditeit geeft, bepaalt de eerste prijs.", "This token has no pool yet. Whoever adds the first liquidity sets the first price."))] : [
        priceBox(), el("h2", { className: "gap" }, t("Wie vulde de pool?", "Who filled the pool?")), table([[t("Eigenaar", "Owner")], [t("Deel van de pool", "Part of the pool"), "num"]], x.share_holders.map(h => [link("address", h.address, shortId(h.address)), percent(h.units, x.pool.shares)])),
        el("p", {}, t("Wie een groot deel heeft, kan dat elk moment opnemen. Dan verschuift de prijs sneller bij elke ruil.", "Whoever has a large part can take it out at any moment. Then the price moves faster with every swap."))];
    } else {
      const list = await api(`token/${id}/holders?page=${page}`), row = (rank, who, units) => {
        const bar = el("i"); bar.style.width = Number(BigInt(units) * 1000n / BigInt(x.supply)) / 10 + "%";
        return [rank, who, amount(units), el("span", { className: "part" }, percent(units, x.supply), el("span", { className: "track" }, bar))];
      };
      part = [table([["#"], [t("Adres", "Address")], [t("Aantal", "Amount"), "num"], [t("Deel van alles", "Part of all"), "num"]], [...x.pool && !page ? [row("", el("a", { href: base + "/pool" }, t("De pool", "The pool")), x.pool.units)] : [], ...list.holders.map((h, i) => row(number(page * 25 + i + 1), link("address", h.address, shortId(h.address)), h.units))]),
        pages(page, list.count, p => `${base}/holders/${p}`), el("p", {}, t("Een houder is een adres. Eén persoon kan veel adressen hebben, dus het echte deel kan groter zijn en er kunnen minder mensen zijn. Wie veel heeft, kan alles in één keer verkopen.", "A holder is an address. One person can have many addresses, so the real part can be larger and there can be fewer people. Whoever has much can sell it all at once."))];
    }
    const parts = [el("p", {}, el("a", { href: "#/tokens" }, t("Alle tokens", "All tokens"))), el("h1", { className: "token" }, flake(id), el("span", {}, x.symbol + " ", el("small", {}, x.name))),
      facts([[t("Houders", "Holders"), number(x.holder_count)], [t("Transacties", "Transactions"), number(x.move_count)], x.pool ? priceFact(x) : ["Pool", t("geen", "none")], [t("In de pool", "In the pool"), x.pool ? coins(x.pool.coins, true) : "–"]]),
      info([[t("Kenmerk", "Id"), el("span", { className: "id" }, id)], [t("Alle stuks", "All units"), `${amount(x.supply)} ${x.symbol}. ` + t("Bijmaken kan nooit.", "More can never be made.")], [t("Cijfers na de komma", "Decimals"), number(x.decimals)], [t("Gestart", "Launched"), el("span", {}, link("tx", x.txid, shortId(x.txid)), t(" in blok ", " in block "), link("block", x.height, number(x.height)))]]),
      sameName(), tabs(tab, [["holders", t("Houders", "Holders"), base + "/holders"], ["transactions", t("Transacties", "Transactions"), base + "/transactions"], ["pool", "Pool", base + "/pool"]]), ...part];
    return { parts, after: () => { if (tab === "pool" && x.pool) showPrice(x); } };
  }
  let turn = 0;
  async function show() {
    const mine = ++turn;
    const [, kind, id, page, rest] = location.hash.split("/");
    document.getElementById("query").placeholder = t("Blok, betaling, adres of token", "Block, payment, address or token");
    let parts, after;
    try {
      if (kind === "token") {
        const made = await token(encodeURIComponent(id), ["transactions", "pool"].includes(page) ? page : "holders", Number(rest) || 0);
        if (!made) return;
        ({ parts, after } = made);
      } else parts = kind === "tokens" ? await tokens(Number(id) || 0, decodeURIComponent(page || "")) : kind === "block" ? await block(encodeURIComponent(id), Number(page) || 0) : kind === "tx" ? await tx(encodeURIComponent(id)) : kind === "address" ? await address(encodeURIComponent(id), Number(page) || 0) : await home(kind === "before" ? Number(id) || 0 : 0);
    } catch (e) {
      parts = [el("h1", {}, t("Niet gevonden", "Not found")), el("p", {}, e.message === "not found" || e.message === "bad request" ? t("Dit blok, deze betaling, dit adres of dit token bestaat niet op deze keten.", "This block, payment, address or token does not exist on this chain.") : t("De node antwoordt nu niet. Probeer het zo opnieuw.", "The node does not answer right now. Try again soon.")), more(t("Naar de laatste blokken", "To the latest blocks"), "#/")];
    }
    if (mine !== turn) return;
    view.replaceChildren(...parts.filter(Boolean));
    after?.();
  }
  document.getElementById("search").addEventListener("submit", async event => {
    event.preventDefault();
    const text = document.getElementById("query").value.trim();
    if (!text) return;
    if (/^[A-Za-z0-9]{1,10}$/.test(text) && !/^[0-9]+$/.test(text)) { location.hash = "#/tokens/0/" + text.toUpperCase(); return; } // the symbol of a token
    try {
      const found = await api("search?q=" + encodeURIComponent(text));
      if (found.type === "token") location.hash = "#/token/" + found.id; else location.hash = `#/${found.type}/${found.id}`;
    } catch {
      location.hash = "#/block/x";
    }
  });
  let where = location.hash;
  addEventListener("hashchange", async () => {
    const same = where.split("/")[1] === "token" && where.split("/")[2] === location.hash.split("/")[2]; // another list of the same token
    where = location.hash;
    if (!same) scrollTo(0, 0);
    await show();
  });
  document.addEventListener("language", show);
  setInterval(() => { if (!location.hash.split("/")[1]) show(); }, 10000);
  show();
}
