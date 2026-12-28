"use strict";
// A swap site. It never sees a key and signs nothing: a button with data-vigilum opens the extension of the visitor, and that
// calculates and shows everything again. What this site asks is in /site.json, and becomes a part of the order.
(async () => {
  const site = await (await fetch("/site.json")).json();
  const rate = site.rate / 100, FEE = () => number(rate, 2) + "%", explorer = path => `${near(site.explorer)}/explorer#/${path}`;
  for (const node of document.querySelectorAll(".site")) node.textContent = site.name;
  document.title = site.name;
  document.getElementById("explorer").href = explorer("");
  document.getElementById("home").href = near(site.explorer) + "/";
  const treasury = document.getElementById("treasury");
  if (site.address) treasury.href = explorer("address/" + site.address); else treasury.remove();
  const view = document.getElementById("view");
  const ASK = (text, ask, main = false) => { const b = el("button", { type: "button", className: main ? "main" : "" }, text); b.dataset.vigilum = ask; return b; };
  const elsewhere = () => t("Je bekijkt deze site vanaf een ander toestel. Ruilen kan alleen op de pc waar Vigilum draait, met de extensie.", "You are looking at this site from another device. Swapping is only possible on the PC that runs Vigilum, with the extension.");
  const needWallet = () => far ? el("div", { className: "nowallet box" }, el("p", {}, elsewhere())) : el("div", { className: "nowallet box" }, el("p", {}, t("De Vigilum-extensie is hier nog niet actief. Je kunt alles bekijken, maar nog niet ruilen.", "The Vigilum extension is not active here yet. You can look at everything, but not swap.")), el("button", { type: "button", onclick: help }, t("Zet de extensie aan", "Turn on the extension")));
  // Without the extension the buttons cannot do anything, so say what is missing.
  function help() {
    if (far) {
      const note = el("dialog", { className: "help", onclose: () => note.remove() }, el("p", {}, elsewhere()), el("button", { type: "button", className: "main", onclick: () => note.close() }, t("Sluiten", "Close")));
      document.body.append(note);
      note.showModal();
      return;
    }
    const steps = list => el("ol", {}, ...list.map(text => el("li", {}, text)));
    const box = el("dialog", { className: "help", onclose: () => box.remove() }, el("h2", {}, t("Zet je wallet aan voor deze site", "Turn on your wallet for this site")),
      el("p", {}, t("De extensie werkt alleen op sites die jij toelaat. Dat doe je één keer.", "The extension only works on sites that you allow. You do that once.")),
      steps([
        t("Open de extensie Vigilum terwijl je op deze pagina bent.", "Open the Vigilum extension while you are on this page."),
        t("Kies Instellingen, en dan Toegestane sites.", "Choose Settings, and then Allowed sites."),
        t(`Kijk of er ${location.origin} staat. Druk op Toestaan.`, `Check that it says ${location.origin}. Press Allow.`),
        t("Herlaad deze pagina.", "Reload this page."),
      ]),
      el("h3", {}, t("Heb je de extensie nog niet?", "Do you not have the extension yet?")),
      steps([
        t("Open op je computer in Chrome het adres chrome://extensions, of in Edge edge://extensions.", "On your computer, open the address chrome://extensions in Chrome, or edge://extensions in Edge."),
        t("Zet de ontwikkelaarsmodus aan, klik op “Uitgepakte extensie laden” en kies de map “extensie” van Vigilum.", "Turn on developer mode, click “Load unpacked” and choose the folder “extensie” of Vigilum."),
        t("Open de extensie, maak een wallet en schrijf je 24 woorden op papier.", "Open the extension, make a wallet and write down your 24 words on paper."),
      ]),
      el("p", { className: "mute" }, t("Op een telefoon werkt de extensie nog niet. Geef je 24 woorden nooit aan een site, ook niet aan deze.", "The extension does not work on a phone yet. Never give your 24 words to a site, not to this one either.")),
      el("button", { type: "button", className: "main", onclick: () => box.close() }, t("Sluiten", "Close")));
    document.body.append(box);
    box.showModal();
  }
  document.addEventListener("click", event => { if (!root.dataset.vigilumWallet && event.target.closest("[data-vigilum]")) help(); });
  const failed = e => [band(el("h1", {}, e.message === "not found" ? t("Niet gevonden", "Not found") : t("Geen antwoord", "No answer")), el("p", {}, e.message === "not found" ? t("Dit token bestaat niet op deze keten.", "This token does not exist on this chain.") : t("De node antwoordt nu niet. Probeer het zo opnieuw.", "The node does not answer right now. Try again soon.")), el("p", {}, el("a", { href: "#/", className: "go" }, t("Alle tokens", "All tokens"))))];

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

  // The same as in src/consensus/pool.cpp: a fee under 0.0004 VGLM is not charged.
  const siteFee = coins => { const fee = coins * BigInt(site.rate) / 10000n; return fee < 40000n ? 0n : fee; };
  const vglm = value => decimal(value, 8, 2) + " VGLM";
  /** The form to swap. get: gives the token as it is now, or null. */
  function trade(get, ...above) {
    const kind = el("select"), pair = el("div", { className: "pair" }), amount = el("input", { inputMode: "decimal", autocomplete: "off", placeholder: "0" }), result = el("div"), go = ASK(t("Bekijk in je wallet", "Review in your wallet"), "", true);
    const label = (text, input) => el("label", {}, text, input);
    kind.append(el("option", { value: "buy" }, t("Kopen met VGLM", "Buy with VGLM")), el("option", { value: "sell" }, t("Verkopen voor VGLM", "Sell for VGLM")));
    const give = label("", amount), have = ASK("", ""); // this site does not know your addresses, so only the wallet can tell what you have
    have.className = "link";
    result.setAttribute("aria-live", "polite");
    let drawn = null; // the pictures only change with the token and the direction
    const draw = (x, buys) => {
      if (drawn === (drawn = `${x?.id} ${x?.logo} ${buys}`)) return;
      const sides = [el("span", {}, el("img", { src: "/icon.png", alt: "", width: 44, height: 44 }), el("b", {}, "VGLM")), el("span", {}, x ? badge(x) : null, el("b", {}, x ? x.symbol : ""))];
      pair.replaceChildren(...buys ? sides : sides.reverse());
      if (x) pair.children[0].after(el("i", { ariaHidden: "true" }, "→"));
    };
    const calculate = () => {
      const x = get(), buys = kind.value === "buy", units = x ? parse(amount.value, buys ? 8 : x.decimals) : 0n;
      draw(x, buys);
      give.firstChild.textContent = t("Je geeft, in ", "You give, in ") + (buys || !x ? "VGLM" : x.symbol);
      go.disabled = have.disabled = !x?.pool;
      have.textContent = buys || !x ? t("Hoeveel VGLM heb ik? Toon het in mijn wallet", "How much VGLM do I have? Show it in my wallet") : t(`Hoeveel ${x.symbol} heb ik? Toon het in mijn wallet`, `How much ${x.symbol} do I have? Show it in my wallet`);
      if (!x?.pool) return result.replaceChildren(el("p", { className: "mute" }, t("Kies een token met een pool.", "Choose a token with a pool.")));
      go.dataset.vigilum = `ask=${kind.value}&token=${x.id}` + (units ? "&amount=" + amount.value.trim() : "") + (site.rate ? `&site=${site.address}&rate=${site.rate}` : "");
      have.dataset.vigilum = `ask=${kind.value}&token=${x.id}` + (site.rate ? `&site=${site.address}&rate=${site.rate}` : "");
      const lock = buys ? [el("p", {}, lockTag(x))] : [];
      if (!units) return result.replaceChildren(...lock, el("p", { className: "mute" }, amount.value.trim() ? t("Vul een getal in.", "Enter a number.") : t(`Prijs nu: ${priceText(x.pool, x)}`, `Price now: ${priceText(x.pool, x)}`)));
      const net = Number(withoutFee(units)), worse = 100 * net / (net + Number(buys ? x.pool.coins : x.pool.units)), waiting = x.waiting.filter(o => o.kind === "buy" || o.kind === "sell").length;
      const got = quote(x.pool, buys, units, x.waiting), fee = siteFee(buys ? units : got), token = value => `${decimal(value, x.decimals)} ${x.symbol}`;
      result.replaceChildren(...lock, info([[t("Je krijgt, verwacht", "You get, expected"), el("b", {}, buys ? token(got) : vglm(got - fee))], [t("Prijs verschuift", "Price moves by"), number(worse, 2) + "%"],
          [t("Kost van de pool, 0,30%", "Fee of the pool, 0.30%"), buys ? vglm(units - withoutFee(units)) : token(units - withoutFee(units))], ...site.rate ? [[t(`Kost van ${site.name}, ${FEE()}`, `Fee of ${site.name}, ${FEE()}`), vglm(fee)]] : [],
          ...buys ? [[t("Je betaalt samen", "You pay in total"), vglm(units + fee)]] : []]),
        ...worse > 1 ? [el("p", { className: "minus" }, t("Dit is groot voor deze pool. Een miner kan daar misbruik van maken. Kleinere delen zijn veiliger.", "This is large for this pool. A miner can take advantage of that. Smaller parts are safer."))] : [],
        el("p", { className: "mute" }, (waiting ? t(`Wachtende ruilen zijn meegeteld (${waiting}). `, `Waiting swaps are included (${waiting}). `) : "") + t("De netwerkkost komt er nog bij. Je wallet rekent alles na en toont het minimum dat je krijgt.", "The network fee is added to this. Your wallet calculates everything again and shows the least that you get.")));
    };
    kind.oninput = amount.oninput = calculate;
    return { calculate, box: el("section", { className: "calc" }, el("form", { onsubmit: e => e.preventDefault() }, ...above, label(t("Wat wil je doen?", "What do you want to do?"), kind), pair, give, have), result, go) };
  }

  // What was burned does not count: nobody can ever use it.
  const supplyFact = x => {
    const whole = units => decimal(units / 10n ** BigInt(x.decimals), 0), made = BigInt(x.supply), left = made - BigInt(x.burned || 0);
    return [["Supply", whole(left), left < made ? t(`er zijn er ${whole(made)} gemaakt; bijmaken kan nooit`, `${whole(made)} were made; more can never be made`) : t("bijmaken kan nooit", "more can never be made")]];
  };
  const band = (...parts) => el("section", { className: "band" }, el("div", { className: "in" }, ...parts));
  const cell = x => el("span", { className: "token" }, badge(x), el("span", {}, el("a", { href: "#/token/" + x.id }, x.symbol), ` ${x.name} `, el("small", { className: "id" }, shortId(x.id)), x.pool ? el("div", {}, lockTag(x)) : null));
  // Green or red, and always with a sign: a colour alone says nothing to who cannot see it.
  const moved = change => {
    if (typeof change !== "number") return "–";
    const text = number(Math.min(Math.abs(change), 9999), Math.abs(change) < 100 ? 1 : 0), none = !/[1-9]/.test(text);
    return el("span", { className: none ? "" : change > 0 ? "rise" : "fall" }, `${none ? "" : change > 9999 ? "> +" : change > 0 ? "+" : "−"}${text}%`);
  };
  async function list(text, page, first) {
    const { tokens } = await api(`tokens?page=${page}&q=${encodeURIComponent(text)}`);
    const input = el("input", { maxLength: 64, value: text, autocomplete: "off", spellcheck: false, placeholder: t("Symbool of kenmerk", "Symbol or id") });
    input.setAttribute("aria-label", input.placeholder);
    const search = el("form", { onsubmit: e => { e.preventDefault(); location.hash = "#/search/" + encodeURIComponent(input.value.trim()); } }, input, el("button", {}, t("Zoek", "Search")));
    const found = [search, tokens.length ? table([["Token"], [t("Prijs", "Price"), "num"], [t("24 uur", "24 hours"), "num wide"], [t("Adressen", "Addresses"), "num wide"], [t("Volume 24 uur, VGLM", "Volume 24 hours, VGLM"), "num wide"], [t("VGLM in de pool", "VGLM in the pool"), "num wide"]], tokens.map(x => [cell(x), x.pool ? el("span", {}, priceText(x.pool, x), typeof x.change === "number" ? el("small", { className: "narrow" }, moved(x.change), t(" in 24 uur", " in 24 hours")) : null) : t("nog geen pool", "no pool yet"), moved(x.change), number(x.holder_count), x.pool ? swapped(x.volume) : "–", x.pool ? coins(x.pool.coins, true) : "–"]))
        : el("p", {}, text ? t("Geen token met dit symbool of kenmerk.", "No token with this symbol or id.") : t("Er zijn nog geen tokens.", "There are no tokens yet.")),
      tokens.length === 25 && !text ? el("p", {}, el("a", { className: "go", href: `#/page/${page + 1}` }, t("Volgende", "Next"))) : null,
      tokens.some(x => typeof x.change === "number") ? el("p", {}, t("24 uur: hoeveel meer of minder VGLM een token nu kost dan 24 uur geleden. Een streepje betekent dat het toen nog geen pool had. Het zegt niets over morgen.", "24 hours: how much more or less VGLM a token costs now than 24 hours ago. A dash means that it had no pool then. It says nothing about tomorrow.")) : null,
      el("p", {}, t("De volgorde is alleen hoeveel VGLM er in de pool zit. Dat zegt niet of een token te vertrouwen is.", "The order is only how much VGLM is in the pool. That does not say whether a token can be trusted.")), sameName()];
    if (!first) return { parts: [band(el("h1", {}, "Tokens"), ...found)] };

    const pooled = tokens.filter(x => x.pool), select = el("select", {}, ...pooled.map(x => el("option", { value: x.id }, `${x.symbol} (${x.name}) ${shortId(x.id)}`)));
    let x = null;
    const card = trade(() => x, el("label", {}, "Token", select)), load = async () => { const id = select.value; const now = id ? await api("token/" + id) : null; if (id === select.value) { x = now; card.calculate(); } };
    select.oninput = () => { x = null; load().catch(() => {}); };
    update = load;
    const picture = el("picture", {}, Object.assign(el("source"), { media: "(max-width:980px)", srcset: "/owltall.webp" }), el("img", { className: "back", src: "/owl.webp", width: 1920, height: 1080, alt: t("Een sneeuwuil op het ijs, onder het noorderlicht", "A snowy owl on the ice, under the northern lights") }));
    const cost = (what, part, who) => [what, part, who];
    return { fill: () => load().catch(() => {}), parts: [
      el("section", { className: "hero swap" }, picture, el("div", { className: "in" }, el("div", { className: "deal" }, el("h1", {}, t("Ruil tokens op Vigilum", "Swap tokens on Vigilum")), el("p", {}, t("Jij ondertekent in je eigen wallet. Deze site krijgt je munten en sleutels nooit in handen.", "You sign in your own wallet. This site never holds your coins or keys.")), needWallet(), card.box))),
      Object.assign(band(el("h2", {}, "Tokens"), ...found), { id: "tokens" }),
      Object.assign(band(el("h2", {}, t("Wat kost een ruil?", "What does a swap cost?")), table([[t("Kost", "Cost")], [t("Hoeveel", "How much"), "num"], [t("Voor wie", "For whom")]], [
        cost(t("Pool", "Pool"), number(0.3, 2) + "%", t("wie de pool gevuld heeft", "those who filled the pool")), cost(site.name, FEE(), t("de maker van Vigilum, voor het project", "the maker of Vigilum, for the project")), cost(t("Netwerk", "Network"), t("vanaf ongeveer 0,0005 VGLM", "from about 0.0005 VGLM"), t("de kostenpot en de miners", "the fee pot and the miners"))]),
        el("p", {}, t(`Lukt je ruil niet, dan krijg je je inleg terug en betaal je alleen de netwerkkost. Ruil je rechtstreeks in de extensie, dan is er geen kost van ${site.name}. Andere ruilsites kunnen minder vragen: `, `If your swap fails, you get back what you put in and only pay the network fee. If you swap directly in the extension, there is no fee of ${site.name}. Other swap sites can ask less: `), el("a", { href: site.explorer + "/#swap" }, t("bekijk de lijst", "see the list")), "."),
        site.address ? el("p", {}, t(`De kost van ${site.name} komt altijd aan bij `, `The fee of ${site.name} always goes to `), el("a", { href: explorer("address/" + site.address) }, site.name + " Treasury"), t(". Iedereen kan daar volgen wat erin en eruit gaat, en waarvoor. De ", ". Anyone can follow there what comes in and goes out, and what for. The "), el("a", { href: explorer("pot") }, t("kostenpot van de keten", "fee pot of the chain")), t(" is iets anders: daar kan niemand aan.", " is something else: nobody can touch that.")) : null), { id: "costs" }),
      Object.assign(band(el("h2", {}, t("Zelf een token starten", "Launch your own token")), el("p", {}, t("Alle stuks worden meteen gemaakt; bijmaken kan nooit. Daarna start je een pool en kies je de eerste prijs. Zet je de pool niet vast, dan krijgt je token een waarschuwing.", "All units are made at once; more can never be made. After that you start a pool and choose the first price. If you do not lock the pool, your token gets a warning.")),
        table([[t("Kost van een start", "Cost of a launch")], [t("Hoeveel", "How much"), "num"], [t("Voor wie", "For whom")]], [cost(t("Keten", "Chain"), coins(site.chain), t("de kostenpot", "the fee pot")), ...site.launch ? [cost(site.name, coins(site.launch), t("de maker van Vigilum, voor het project", "the maker of Vigilum, for the project")), cost(el("b", {}, t("Samen", "Together")), el("b", {}, coins(site.chain + site.launch)), t("plus een kleine netwerkkost", "plus a small network fee"))] : []]),
        el("p", {}, t("Start je een token rechtstreeks in de extensie, dan betaal je alleen de keten.", "If you launch a token directly in the extension, you only pay the chain.")), ASK(t("Token starten", "Launch a token"), "ask=launch" + (site.launch ? `&site=${site.address}&fee=${site.launch}` : ""), true)), { id: "launch" }),
    ] };
  }

  let update = null; // refreshes the numbers of the token on the screen, and leaves the form alone
  async function token(id) {
    let x = await api("token/" + id);
    if (x.shares_of) { location.replace("#/token/" + x.shares_of); return null; }
    const about = el("div", { className: "about-token" }), live = el("div"), below = el("div"), card = trade(() => x), calculate = card.calculate;
    const change = () => { const b = ASK(t("Ben jij de maker? Pas de tekst aan", "Are you the maker? Change the text"), "ask=bio&token=" + id); b.className = "link"; return b; };
    const logo = () => { const b = ASK(t("Pas het logo aan", "Change the logo"), "ask=logo&token=" + id); b.className = "link"; return b; };
    const fill = () => {
      const supply = x.supply;
      const row = (h, whole) => [el("span", {}, el("a", { href: explorer("address/" + h.address), className: "id" }, shortId(h.address)), " ", untilTag(h.until, h.address)), percent(h.units, whole)];
      about.replaceChildren(...x.bio ? [el("p", { className: "bio" }, x.bio), el("p", { className: "mute" }, t(`Geschreven door de maker van dit token. ${site.name} heeft dit niet gecontroleerd. `, `Written by the maker of this token. ${site.name} did not check this. `), change(), " · ", logo())] : [el("p", { className: "mute" }, t("De maker heeft niets over dit token geschreven. ", "The maker wrote nothing about this token. "), change(), " · ", logo())]);
      live.replaceChildren(riskBox(x) || "", x.pool ? facts([priceFact(x), [t("Volume, 24 uur", "Volume, 24 hours"), swapped(x.volume)], [t("VGLM in de pool", "VGLM in the pool"), coins(x.pool.coins, true)], [t(`${x.symbol} in de pool`, `${x.symbol} in the pool`), decimal(BigInt(x.pool.units) / 10n ** BigInt(x.decimals), 0)], ...supplyFact(x), [t("Adressen", "Addresses"), number(x.holder_count), t("één persoon kan er meer hebben", "one person can have more than one")], ...x.burned > 0 ? [[t("Verbrand", "Burned"), percent(x.burned, x.supply), t("voor altijd weg", "gone for ever")]] : []])
        : el("p", {}, t("Dit token heeft nog geen pool. Wie de eerste liquiditeit geeft, bepaalt de eerste prijs.", "This token has no pool yet. Whoever adds the first liquidity sets the first price.")));
      const owned = [t("Eigenaar", "Owner")], part = [t("Deel", "Part"), "num"], shares = x.pool ? BigInt(x.pool.shares) : 0n;
      below.replaceChildren(el("h2", { className: "gap" }, t("Wie heeft het meeste?", "Who has the most?")),
        el("p", {}, t("Wie veel tokens heeft, kan ze in één keer verkopen en de pool bijna leeghalen. Eén persoon kan meer adressen hebben, dus het echte deel kan groter zijn.", "Whoever has many tokens can sell them at once and almost empty the pool. One person can have more addresses, so the real part can be larger.")),
        el("div", { className: "two" }, el("div", {}, el("h3", {}, t("Tokens", "Tokens")), table([owned, part], [...x.pool ? [[t("De pool", "The pool"), percent(x.pool.units, supply)]] : [], ...x.holders.map(h => row(h, supply))])),
          x.pool ? el("div", {}, el("h3", {}, t("Aandelen in de pool", "Shares in the pool")), table([owned, part], x.share_holders.map(h => row(h, shares)))) : null), el("p", {}, el("a", { href: explorer("token/" + id) }, t("Alle houders en transacties in de explorer", "All holders and transactions in the explorer"))));
      if (x.pool) showPrice(x);
      calculate();
    };
    update = async () => { x = await api("token/" + id); fill(); };
    const pooling = [el("h2", { className: "gap" }, t("Liquiditeit", "Liquidity")), el("p", {}, t("Wie VGLM en tokens in de pool legt, deelt in de 0,30% die elke ruil kost. Je kunt hiermee verlies maken: verandert de prijs, dan kan je deel minder waard zijn dan wat je erin legde.", "Whoever puts VGLM and tokens in the pool gets a part of the 0.30% that every swap costs. You can lose money with this: if the price changes, your part can be worth less than what you put in.")),
      el("div", { className: "row" }, ASK(x.pool ? t("Toevoegen", "Add") : t("Pool starten", "Start the pool"), `ask=add&token=${id}`), x.pool ? ASK(t("Opnemen", "Remove"), `ask=remove&token=${id}`) : null, x.pool ? ASK(t("Pool vastzetten", "Lock the pool"), `ask=lock&token=${id}`) : null),
      x.pool ? el("p", {}, t("Vastzetten is niet verplicht. Zet je minstens 80% van de pool 30 dagen of langer vast, dan verdwijnt de waarschuwing dat de pool leeggehaald kan worden. Niemand kan het slot vroeger openen, ook jij niet.", "Locking is not required. If you lock at least 80% of the pool for 30 days or longer, the warning that the pool can be emptied goes away. Nobody can open the lock earlier, not even you.")) : null];
    return { fill, parts: [band(el("p", {}, el("a", { href: "#/tokens" }, t("Alle tokens", "All tokens"))), el("h1", { className: "token" }, badge(x), el("span", {}, x.symbol + " ", el("small", {}, x.name))), about, info([[t("Kenmerk", "Id"), el("span", { className: "id" }, id)], [t("Gestart in", "Launched in"), el("a", { href: explorer("tx/" + x.txid) }, t("blok ", "block ") + number(x.height))]]), sameName(), live, needWallet(),
      x.pool ? el("div", { className: "trade" }, priceBox(), card.box) : null, below, ...pooling)] };
  }

  let turn = 0;
  async function show() {
    const mine = ++turn;
    update = null;
    const [, kind, id] = location.hash.split("/");
    let parts, fill;
    try {
      Object.assign(site, await (await fetch("/site.json")).json()); // the cost of a launch can change after a vote
      if (kind === "token") {
        const made = await token(encodeURIComponent(id));
        if (!made) return;
        ({ parts, fill } = made);
      } else ({ parts, fill } = await list(kind === "search" ? decodeURIComponent(id || "") : "", kind === "page" ? Number(id) || 0 : 0, !["search", "page"].includes(kind)));
    } catch (e) { parts = failed(e); }
    if (mine !== turn) return;
    view.replaceChildren(...parts.filter(Boolean));
    fill?.();
    if (["tokens", "costs", "launch"].includes(kind)) document.getElementById(kind).scrollIntoView();
  }
  let where = location.hash;
  const home = hash => ["", "tokens", "costs", "launch"].includes(hash.split("/")[1] || "");
  addEventListener("hashchange", () => {
    const stay = home(where) && home(location.hash), to = location.hash.split("/")[1];
    where = location.hash;
    if (stay) return to ? document.getElementById(to)?.scrollIntoView() : scrollTo(0, 0); // keep what is in the form
    scrollTo(0, 0);
    show();
  });
  document.addEventListener("language", show);
  setInterval(() => { update?.().catch(() => {}); }, 10000);
  show();
})();
