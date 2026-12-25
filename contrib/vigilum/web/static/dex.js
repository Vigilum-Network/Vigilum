"use strict";
// Tokens, pools and prices. This page never sees a key and signs nothing: a button with data-vigilum opens the extension of
// the visitor, and that calculates and shows everything again.
{
  const view = document.getElementById("view");
  const ASK = (text, ask, main = false) => { const b = el("button", { type: "button", className: main ? "main" : "" }, text); b.dataset.vigilum = ask; return b; };
  const percent = (part, whole) => whole ? number(Number(BigInt(part) * 1000000n / BigInt(whole)) / 10000, 2) + "%" : "–";
  const digits = value => value === 0 ? "0" : number(value, value >= 1000 ? 0 : Math.min(12, Math.max(2, 3 - Math.floor(Math.log10(value))))).replace(/([.,]\d*?)0+$/, "$1").replace(/[.,]$/, "");
  /** Tokens can be worth very little. Then the price is for a thousand or a million of them. */
  const scale = (pool, decimals) => { let per = 1; while (per < 1e9 && pool.coins / 1e8 / (Number(pool.units) / 10 ** decimals) * per < 0.01) per *= 1000; return per; };
  const price = (pool, decimals, per) => pool.coins / 1e8 / (Number(pool.units) / 10 ** decimals) * per;
  const priceText = (pool, token) => { const per = scale(pool, token.decimals); return `${digits(price(pool, token.decimals, per))} VGLM` + (per > 1 ? t(" per ", " per ") + number(per) : ""); };
  const needWallet = () => el("div", { className: "nowallet box" }, el("p", {}, t("Om te ruilen heb je de Vigilum-extensie nodig, in een browser op je computer. Zonder extensie kun je hier alleen kijken.", "To swap you need the Vigilum extension, in a browser on your computer. Without it you can only look here.")), el("button", { type: "button", onclick: help }, t("Hoe installeer ik die?", "How do I install it?")));
  // Without the extension the buttons cannot do anything, so say what is missing.
  function help() {
    const box = el("dialog", { className: "help", onclose: () => box.remove() }, el("h2", {}, t("Eerst de extensie", "The extension first")),
      el("p", {}, t("Ruilen en een token starten onderteken je in de Vigilum-extensie. Die is in deze browser niet actief. Op een telefoon werkt ze nog niet.", "You sign swaps and launches in the Vigilum extension. It is not active in this browser. It does not work on a phone yet.")),
      el("ol", {}, ...[
        t("Open op je computer in Chrome het adres chrome://extensions, of in Edge edge://extensions.", "On your computer, open the address chrome://extensions in Chrome, or edge://extensions in Edge."),
        t("Zet de ontwikkelaarsmodus aan.", "Turn on developer mode."),
        t("Klik op “Uitgepakte extensie laden” en kies de map “extensie” van Vigilum.", "Click “Load unpacked” and choose the folder “extensie” of Vigilum."),
        t("Open de extensie, maak een wallet en schrijf je 24 woorden op papier.", "Open the extension, make a wallet and write down your 24 words on paper."),
        t("Herlaad deze pagina, op http://localhost:8054/dex.", "Reload this page, at http://localhost:8054/dex."),
      ].map(text => el("li", {}, text))),
      el("p", { className: "mute" }, t("Staat ze er al? Druk dan bij Vigilum op het pijltje om te herladen, en herlaad ook deze pagina.", "Is it there already? Then press the reload arrow at Vigilum, and reload this page too.")),
      el("button", { type: "button", className: "main", onclick: () => box.close() }, t("Sluiten", "Close")));
    document.body.append(box);
    box.showModal();
  }
  document.addEventListener("click", event => { if (!root.dataset.vigilumWallet && event.target.closest("[data-vigilum]")) help(); });
  const sameName = () => el("p", {}, t("Namen zijn niet uniek. Iedereen kan een token met dezelfde naam maken. Vergelijk het hele kenmerk met dat van de maker. De sneeuwvlok wordt uit het kenmerk getekend, maar twee vlokken kunnen op elkaar lijken.", "Names are not unique. Anyone can make a token with the same name. Compare the whole id with that of its maker. The snowflake is drawn from the id, but two flakes can look alike."));
  const failed = e => [el("h1", {}, e.message === "not found" ? t("Niet gevonden", "Not found") : t("Geen antwoord", "No answer")), el("p", {}, e.message === "not found" ? t("Dit token bestaat niet op deze keten.", "This token does not exist on this chain.") : t("De node antwoordt nu niet. Probeer het zo opnieuw.", "The node does not answer right now. Try again soon.")), el("p", {}, el("a", { href: "#/", className: "go" }, t("Alle tokens", "All tokens")))];

  // What a swap gives, as in src/consensus/pool.cpp. Only to show: the wallet does it again.
  const withoutFee = a => a - a / 10000n * 30n - (a % 10000n * 30n + 9999n) / 10000n;
  function quote(pool, buys, amount, orders) {
    const all = kind => orders.reduce((sum, o) => sum + (o.kind === kind ? withoutFee(BigInt(o.amount)) : 0n), 0n);
    const net = withoutFee(amount), top = BigInt(pool.coins) + all("buy") + (buys ? net : 0n), bottom = BigInt(pool.units) + all("sell") + (buys ? 0n : net);
    return net > 0n ? buys ? net * bottom / top : net * top / bottom : 0n;
  }
  const parse = (text, decimals) => {
    const match = /^(\d{1,19})(?:[.,](\d{1,8}))?$/.exec(text.trim());
    return match && (match[2] || "").length <= decimals ? BigInt(match[1] + (match[2] || "").padEnd(decimals, "0")) : 0n;
  };

  async function list(text, page) {
    const { tokens } = await api(`tokens?page=${page}&q=${encodeURIComponent(text)}`);
    const input = el("input", { maxLength: 64, value: text, autocomplete: "off", spellcheck: false, placeholder: t("Symbool of kenmerk", "Symbol or id") });
    input.setAttribute("aria-label", input.placeholder);
    const search = el("form", { onsubmit: e => { e.preventDefault(); location.hash = "#/search/" + encodeURIComponent(input.value.trim()); } }, input, el("button", { className: "main" }, t("Zoek", "Search")));
    return [el("h1", {}, t("Ruilen", "Swap")), el("p", {}, t("Elke pool is VGLM met één token. Alle ruilen in een blok krijgen dezelfde prijs. Een ruil kost 0,30%, voor wie de pool gevuld heeft.", "Each pool is VGLM with one token. All swaps in a block get the same price. A swap costs 0.30%, for those who filled the pool.")),
      needWallet(), search,
      tokens.length ? table([["Token"], [t("Prijs", "Price"), "num"], [t("VGLM in de pool", "VGLM in the pool"), "num wide"]], tokens.map(x => [
        el("span", { className: "token" }, flake(x.id), el("span", {}, el("a", { href: "#/token/" + x.id }, x.symbol), ` ${x.name} `, el("small", { className: "id" }, shortId(x.id)))), x.pool ? priceText(x.pool, x) : t("nog geen pool", "no pool yet"), x.pool ? coins(x.pool.coins, true) : ""]))
        : el("p", {}, text ? t("Geen token met dit symbool of kenmerk.", "No token with this symbol or id.") : t("Er zijn nog geen tokens.", "There are no tokens yet.")),
      tokens.length === 25 ? el("p", {}, el("a", { className: "go", href: `#/page/${page + 1}` }, t("Volgende", "Next"))) : null,
      el("p", {}, t("De volgorde is alleen hoeveel VGLM er in de pool zit. Dat zegt niet of een token te vertrouwen is.", "The order is only how much VGLM is in the pool. That does not say whether a token can be trusted.")), sameName(),
      el("h2", { className: "gap" }, t("Zelf een token starten", "Launch your own token")), el("p", {}, t("Dat kost 10 VGLM. Alle stuks worden meteen gemaakt; bijmaken kan nooit.", "That costs 10 VGLM. All units are made at once; more can never be made.")), ASK(t("Token starten", "Launch a token"), "ask=launch")];
  }

  let update = null; // refreshes the numbers of the token on the screen, and leaves the form alone
  async function token(id) {
    let x = await api("token/" + id);
    if (x.shares_of) { location.replace("#/token/" + x.shares_of); return null; }
    const live = el("div"), below = el("div");
    const kind = el("select", {}, el("option", { value: "buy" }, t(`${x.symbol} kopen met VGLM`, `Buy ${x.symbol} with VGLM`)), el("option", { value: "sell" }, t(`${x.symbol} verkopen voor VGLM`, `Sell ${x.symbol} for VGLM`)));
    const amount = el("input", { inputMode: "decimal", autocomplete: "off", placeholder: "1" }), result = el("div"), go = ASK(t("Ruil in je wallet", "Swap in your wallet"), "", true);
    result.setAttribute("aria-live", "polite");
    const calculate = () => {
      const buys = kind.value === "buy", give = parse(amount.value, buys ? 8 : x.decimals);
      go.dataset.vigilum = `ask=${kind.value}&token=${id}` + (give ? "&amount=" + amount.value.trim() : "");
      if (!x.pool || !give) return result.replaceChildren(el("p", { className: "mute" }, t("Vul in hoeveel je geeft, in ", "Enter how much you give, in ") + (buys ? "VGLM." : x.symbol + ".")));
      const net = Number(withoutFee(give)), worse = 100 * net / (net + Number(buys ? x.pool.coins : x.pool.units)), swaps = x.waiting.filter(o => o.kind === "buy" || o.kind === "sell").length;
      const get = value => buys ? `${decimal(value, x.decimals)} ${x.symbol}` : decimal(value, 8, 2) + " VGLM";
      result.replaceChildren(info([[t("Je krijgt, verwacht", "You get, expected"), el("b", {}, get(quote(x.pool, buys, give, x.waiting)))], [t("Prijs verschuift", "Price moves by"), number(worse, 2) + "%"]]),
        ...worse > 1 ? [el("p", { className: "minus" }, t("Dit is groot voor deze pool. Een miner kan daar misbruik van maken. Kleinere delen zijn veiliger.", "This is large for this pool. A miner can take advantage of that. Smaller parts are safer."))] : [],
        el("p", { className: "mute" }, (swaps ? t(`Wachtende ruilen zijn meegeteld (${swaps}). `, `Waiting swaps are included (${swaps}). `) : "") + t("Het bedrag kan nog veranderen. Het minimum dat je in je wallet ondertekent, staat vast.", "The amount can still change. The minimum that you sign in your wallet is fixed.")));
    };
    kind.oninput = amount.oninput = calculate;
    const label = (text, input) => el("label", {}, text, input);
    const fill = () => {
      const supply = x.supply, per = x.pool ? scale(x.pool, x.decimals) : 1;
      const row = (h, whole) => [el("a", { href: "/explorer#/address/" + h.address, className: "id" }, shortId(h.address)), percent(h.units, whole)];
      live.replaceChildren(x.pool ? el("dl", { className: "facts" }, ...[[t("Prijs", "Price") + (per > 1 ? t(" per ", " per ") + `${number(per)} ${x.symbol}` : ""), `${digits(price(x.pool, x.decimals, per))} VGLM`], [t("VGLM in de pool", "VGLM in the pool"), coins(x.pool.coins, true)], [t(`${x.symbol} in de pool`, `${x.symbol} in the pool`), decimal(BigInt(x.pool.units) / 10n ** BigInt(x.decimals), 0)], [t("Alle tokens", "All tokens"), decimal(supply, x.decimals)]].map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v))))
        : el("p", {}, t("Dit token heeft nog geen pool. Wie de eerste liquiditeit geeft, bepaalt de eerste prijs.", "This token has no pool yet. Whoever adds the first liquidity sets the first price.")));
      const owned = [t("Eigenaar", "Owner")], part = [t("Deel", "Part"), "num"], shares = x.pool ? BigInt(x.pool.shares) : 0n;
      below.replaceChildren(el("h2", { className: "gap" }, t("Wie heeft het meeste?", "Who has the most?")),
        el("p", {}, t("Wie veel tokens heeft, kan ze in één keer verkopen en de pool bijna leeghalen. Eén persoon kan meer adressen hebben, dus het echte deel kan groter zijn.", "Whoever has many tokens can sell them at once and almost empty the pool. One person can have more addresses, so the real part can be larger.")),
        el("div", { className: "two" }, el("div", {}, el("h3", {}, t("Tokens", "Tokens")), table([owned, part], [...x.pool ? [[t("De pool", "The pool"), percent(x.pool.units, supply)]] : [], ...x.holders.map(h => row(h, supply))])),
          x.pool ? el("div", {}, el("h3", {}, t("Aandelen in de pool", "Shares in the pool")), table([owned, part], x.share_holders.map(h => row(h, shares)))) : null));
      if (x.pool) showChart("price", {
        line: true, least: 0, format: value => digits(value), column: () => t("Prijs", "Price"),
        points: s => s.history.map(h => ({ height: h.height, value: price(h, x.decimals, per) })),
        headline: p => [`${digits(p.at(-1).value)} VGLM`, t(`per ${number(per)} ${x.symbol}. Elk punt is een blok waarin de pool veranderde`, `per ${number(per)} ${x.symbol}. Each point is a block that changed the pool`)],
      }, x);
      calculate();
    };
    update = async () => { x = await api("token/" + id); fill(); };
    const chart = x.pool ? el("section", { className: "chart gap", id: "price" }, el("h2", {}, t("Prijs", "Price")), el("p", { className: "big" }), el("p", { className: "small" }), el("div", { className: "plot" }), el("p", { className: "note" }),
      el("p", { className: "what" }, t("Een prijs van vroeger zegt niets over later.", "A past price says nothing about later.")), el("details", {}, el("summary", {}, t("Toon als tabel", "Show as a table")), el("div", { className: "scroll" }))) : null;
    const pooling = [el("h2", { className: "gap" }, t("Liquiditeit", "Liquidity")), el("p", {}, t("Wie VGLM en tokens in de pool legt, deelt in de 0,30% die elke ruil kost. Je kunt hiermee verlies maken: verandert de prijs, dan kan je deel minder waard zijn dan wat je erin legde.", "Whoever puts VGLM and tokens in the pool gets a part of the 0.30% that every swap costs. You can lose money with this: if the price changes, your part can be worth less than what you put in.")),
      el("div", { className: "row" }, ASK(x.pool ? t("Toevoegen", "Add") : t("Pool starten", "Start the pool"), `ask=add&token=${id}`), x.pool ? ASK(t("Opnemen", "Remove"), `ask=remove&token=${id}`) : null)];
    return { fill, parts: [el("p", {}, el("a", { href: "#/" }, t("Alle tokens", "All tokens"))), el("h1", { className: "token" }, flake(id), el("span", {}, x.symbol + " ", el("small", {}, x.name))), info([[t("Kenmerk", "Id"), el("span", { className: "id" }, id)], [t("Gestart in", "Launched in"), el("a", { href: "/explorer#/tx/" + x.txid }, t("blok ", "block ") + number(x.height))]]), sameName(), live, needWallet(),
      x.pool ? el("div", { className: "trade" }, chart, el("section", { className: "calc" }, el("h2", {}, t("Ruilen", "Swap")), el("form", { onsubmit: e => { e.preventDefault(); } }, label(t("Wat wil je doen?", "What do you want to do?"), kind), label(t("Hoeveel geef je?", "How much do you give?"), amount)), result, go)) : null, below, ...pooling] };
  }

  let turn = 0;
  async function show() {
    const mine = ++turn;
    update = null;
    const [, kind, id] = location.hash.split("/");
    let parts, fill;
    try {
      if (kind === "token") {
        const made = await token(encodeURIComponent(id));
        if (!made) return;
        ({ parts, fill } = made);
      } else parts = await list(kind === "search" ? decodeURIComponent(id || "") : "", kind === "page" ? Number(id) || 0 : 0);
    } catch (e) { parts = failed(e); }
    if (mine !== turn) return;
    view.replaceChildren(...parts.filter(Boolean));
    fill?.();
  }
  addEventListener("hashchange", () => { scrollTo(0, 0); show(); });
  document.addEventListener("language", show);
  setInterval(() => { update?.().catch(() => {}); }, 10000);
  show();
}
