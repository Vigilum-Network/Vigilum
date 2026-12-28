"use strict";
{
  const view = document.getElementById("view"), dao = location.pathname === "/dao"; // the page about votes has only one view
  let known = []; // names of addresses, from the settings of this server
  const link = (kind, id, text) => {
    const name = kind === "address" && known.find(n => n.address === id)?.name, a = el("a", { href: `#/${kind}/${id}`, className: "id" }, text || id);
    return name ? el("span", {}, el("span", { className: "tag name" }, name), " ", a) : a;
  };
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

  const KIND = { payment: () => t("Betaling", "Payment"), token: () => t("Tokens verstuurd", "Tokens sent"), order: () => t("Opdracht voor een pool", "Order for a pool"), vote: () => t("Stem", "Vote"), settlement: () => t("Afrekening van pools", "Settlement of pools"), launch: () => t("Nieuw token", "New token"), reward: () => t("Beloning", "Reward") };
  const kind = x => el("span", { className: "tag " + x.kind }, KIND[x.kind]());
  const tabs = (now, list) => el("nav", { className: "tabs" }, ...list.map(([key, text, href]) => { const a = el("a", { href }, text); if (key === now) a.setAttribute("aria-current", "page"); return a; }));
  const pages = (page, count, href) => count > 25 ? el("p", { className: "row" }, page ? el("a", { className: "go", href: href(page - 1) }, t("Vorige", "Previous")) : null, el("span", { className: "place" }, t(`Pagina ${number(page + 1)} van ${number(Math.ceil(count / 25))}`, `Page ${number(page + 1)} of ${number(Math.ceil(count / 25))}`)), (page + 1) * 25 < count ? el("a", { className: "go", href: href(page + 1) }, t("Volgende", "Next")) : null) : null;
  const tokenCell = x => el("span", { className: "token" }, badge(x), el("span", {}, el("a", { href: "#/token/" + x.id }, x.symbol), ` ${x.name} `, el("small", { className: "id" }, shortId(x.id)), x.pool ? el("div", {}, lockTag(x)) : null));

  /** The lists of the explorer, above the pages that are a list. */
  const lists = now => tabs(now, [["overview", t("Overzicht", "Overview"), "#/"], ["blocks", t("Blokken", "Blocks"), "#/blocks"], ["transactions", t("Transacties", "Transactions"), "#/transactions"], ["tokens", "Tokens", "#/tokens"], ["pot", "Fee pot", "#/pot"], ...known.map(n => [n.address, n.name, "#/address/" + n.address])]);
  const sub = (main, ...more) => el("span", {}, main, el("span", { className: "sub" }, ...more));
  const some = (list, count) => count ? el("span", {}, ...list.map(a => el("div", {}, link("address", a, shortId(a)))), count > list.length ? el("small", {}, t(`en nog ${number(count - list.length)}`, `and ${number(count - list.length)} more`)) : null) : "–";
  const what = x => el("span", {}, kind(x), ...x.tokens.flatMap(n => [" ", el("a", { href: "#/token/" + n.id, title: n.id }, n.symbol)]));
  const miner = b => b.miner ? link("address", b.miner, b.miner_name || shortId(b.miner)) : "–";
  const totals = () => el("p", { className: "mute" }, t("Totaal is alles wat de transactie uitbetaalt, met het wisselgeld erbij dat naar de afzender teruggaat. De keten zegt niet welk deel dat is. Bij tokens gaat maar een heel klein bedrag VGLM mee. De bedragen zijn afgerond: klik op een transactie voor alles.", "Total is all that the transaction pays out, with the change that goes back to the sender. The chain does not say which part that is. With tokens only a tiny amount of VGLM goes along. The amounts are rounded: click a transaction for everything."));
  /** A list of transactions. inBlock: they are all in the same block. */
  const moves = (list, inBlock) => table([[t("Transactie", "Transaction")], [t("Soort", "Kind")], [t("Van", "From"), "wide"], [t("Naar", "To"), "wide"], [t("Totaal", "Total"), "num"], [t("Kost", "Fee"), "num wide"]],
    list.map(x => [inBlock ? link("tx", x.txid, shortId(x.txid)) : sub(link("tx", x.txid, shortId(x.txid)), ago(x.time), t(", blok ", ", block "), link("block", x.height, number(x.height))), what(x),
      x.kind === "reward" ? t("nieuwe munten en tips", "new coins and tips") : x.kind === "settlement" ? "pools" : some(x.from, x.from_count), some(x.to, x.to_count), about(x.value), x.fee ? about(x.fee) : "–"]));
  // Rounded, for the short lists. The page of a transaction has the exact amount.
  const about = units => (units && units < 10000 ? "< " + number(0.0001, 4) : number(units / 1e8, units < 1e8 ? 4 : 2)) + " VGLM";
  async function home() {
    const [s, o, list, last10, days] = await Promise.all([api("status"), api("overview"), api("blocks"), api("latest"), api("network?range=fortnight")]), { transactions } = last10;
    const numbers = facts([
      [t("Laatste blok", "Latest block"), number(s.height), list.blocks[0]?.height ? ago(list.blocks[0].time) : null],
      [t("Transacties", "Transactions"), number(s.transactions), t(`${number(o.day_transactions)} in de laatste 24 uur`, `${number(o.day_transactions)} in the last 24 hours`)],
      [t("Tijd per blok", "Time per block"), o.seconds === null ? "–" : o.seconds < 120 ? number(o.seconds, 1) + " s" : o.seconds < 7200 ? number(o.seconds / 60) + " min" : number(o.seconds / 3600, 1) + t(" u", " h"), t(`laatste ${number(o.measured)} blokken; het doel is ${o.target} s`, `last ${number(o.measured)} blocks; the target is ${o.target} s`)],
      [t("Rekenkracht nu", "Computing power now"), powerNow(s), t(`${number(o.day_blocks)} blokken in 24 uur`, `${number(o.day_blocks)} blocks in 24 hours`)],
      [t("Uitgegeven", "Issued"), coins(s.issued, true), t(`${number(s.issued / s.max_supply * 100, 2)}% van ${coins(s.max_supply, true)}`, `${number(s.issued / s.max_supply * 100, 2)}% of ${coins(s.max_supply, true)}`)],
      ["Fee pot", coins(s.pot, true), t(`volgend blok geeft ${coins(s.next_reward)}`, `the next block gives ${coins(s.next_reward)}`)],
      ["Tokens", number(o.tokens), t(`${number(o.pools)} met een pool`, `${number(o.pools)} with a pool`)],
      [t("Wachten op een blok", "Waiting for a block"), number(s.mempool), s.mempool === 1 ? t("transactie", "transaction") : t("transacties", "transactions")],
    ]);
    const chart = el("section", { className: "chart", id: "days" }, el("h2", {}, t("Transacties in 14 dagen", "Transactions in 14 days")), el("p", { className: "big" }), el("p", { className: "small" }), el("div", { className: "plot" }), el("p", { className: "note" }), el("details", {}, el("summary", {}, t("Toon als tabel", "Show as a table")), el("div", { className: "scroll" })));
    const parts = [el("h1", {}, "Explorer"), lists("overview"), numbers, chart, el("div", { className: "two lists" },
      el("section", {}, el("h2", {}, t("Laatste blokken", "Latest blocks")), table([[t("Blok", "Block")], ["Miner"], [t("Transacties", "Transactions"), "num wide"], [t("Beloning", "Reward"), "num"]],
        list.blocks.slice(0, 10).map(b => [sub(link("block", b.height, number(b.height)), ago(b.time)), miner(b), number(b.txs), about(b.reward)])), more(t("Alle blokken", "All blocks"), "#/blocks")),
      el("section", {}, el("h2", {}, t("Laatste transacties", "Latest transactions")), transactions.length ? table([[t("Transactie", "Transaction")], [t("Soort", "Kind")], [t("Totaal", "Total"), "num"]],
        transactions.map(x => [sub(link("tx", x.txid, shortId(x.txid)), ago(x.time)), what(x), about(x.value)])) : el("p", {}, t("Nog geen transacties.", "No transactions yet.")), more(t("Alle transacties", "All transactions"), "#/transactions")))];
    return { parts, after: () => window.showDays?.(days) };
  }
  async function blocks(before) {
    const list = await api("blocks?before=" + before), last = list.blocks.at(-1);
    return [el("h1", {}, t("Blokken", "Blocks")), lists("blocks"),
      table([[t("Blok", "Block")], ["Miner"], [t("Transacties", "Transactions"), "num"], [t("Beloning", "Reward"), "num"], [t("Grootte", "Size"), "num wide"], ["Hash", "wide"]],
        list.blocks.map(b => [sub(link("block", b.height, number(b.height)), ago(b.time)), miner(b), number(b.txs), coins(b.reward), number(b.size / 1000, 1) + " kB", link("block", b.hash, short(b.hash))])),
      last && last.height > 0 ? more(t("Oudere blokken", "Older blocks"), "#/before/" + last.height) : null];
  }
  async function transactions(before) {
    const { transactions: list, next } = await api("transactions" + (before ? "?before=" + encodeURIComponent(before) : ""));
    return [el("h1", {}, t("Transacties", "Transactions")), lists("transactions"), totals(), list.length ? moves(list) : el("p", {}, t("In deze blokken staan geen transacties.", "There are no transactions in these blocks.")), next ? more(t("Oudere transacties", "Older transactions"), "#/transactions/" + next) : null];
  }
  /** Whom to show if there is place for one: the burn address first, because that is what a payment to it is about. */
  const receiver = to => { const burned = to.find(o => isBurn(o.address)), { address } = burned || to[0]; return link("address", address, burned ? t("burn-adres", "burn address") : shortId(address)); };
  async function block(id, page) {
    const b = await api(`block/${id}?page=${page}`);
    return [el("h1", {}, t("Blok ", "Block ") + number(b.height)), info([
      ["Hash", el("span", { className: "id" }, b.hash)], [t("Tijd", "Time"), when(b.time)], [t("Bevestigingen", "Confirmations"), number(b.confirmations)],
      ["Miner", b.miner ? el("span", {}, b.miner_name ? el("span", { className: "tag name" }, b.miner_name) : "", " ", link("address", b.miner)) : "–"], [t("Beloning, met tips", "Reward, with tips"), coins(b.reward)],
      [t("Moeilijkheid", "Difficulty"), number(b.difficulty, b.difficulty < 100 ? 4 : 0)],
      [t("Grootte", "Size"), number(b.size) + " bytes"], [t("Vorig blok", "Previous block"), b.previous ? link("block", b.previous) : t("geen (eerste blok)", "none (first block)")]]),
      el("h2", {}, t("Transacties: ", "Transactions: ") + number(b.txs)), moves(b.transactions, true),
      (page + 1) * 25 < b.txs && b.height > 0 ? more(t("Volgende", "Next"), `#/block/${id}/${page + 1}`) : null];
  }
  async function tx(id) {
    const x = await api("tx/" + id);
    const known = await names([...x.inputs, ...x.outputs].flatMap(i => [i.token?.id, i.order?.token, i.pool?.token].filter(Boolean)));
    const owner = i => i.token.address ? el("div", {}, link("address", i.token.address)) : null;
    const token = i => i.launch
      ? el("span", {}, t("Nieuw token: ", "New token: "), `${i.launch.symbol} (${i.launch.name}) `, el("span", { className: "id" }, i.launch.id))
      : el("span", {}, tokenAmount(i.token, known), owner(i), untilTag(i.token.until, i.token.address));
    const ORDER = { buy: t("Koop bij pool van ", "Buy from the pool of "), sell: t("Verkoop aan pool van ", "Sell to the pool of "),
                   add: t("Liquiditeit voor pool van ", "Liquidity for the pool of "), remove: t("Liquiditeit uit pool van ", "Liquidity from the pool of ") };
    const pool = i => i.pool?.token
      ? el("span", {}, t("Pool met ", "Pool with "), tokenAmount({ id: i.pool.token, units: i.pool.units }, known))
      : i.order?.token ? el("span", {}, ORDER[i.order.kind], tokenLink(known.get(i.order.token)),
          i.order.site ? el("div", {}, t("Kost van de site: ", "Fee of the site: "), number(i.order.site_rate / 100, 2) + t("% voor ", "% for "), link("address", i.order.site)) : "")
      : el("span", {}, i.pool ? t("Pool, zoals hij was", "Pool, as it was") : t("Opdracht voor een pool", "Order for a pool"));
    const place = i => i.pool || i.order ? pool(i) : i.token || i.launch ? token(i) : i.address ? el("span", {}, link("address", i.address), i.ballot ? el("div", {}, el("a", { href: "/dao" }, t(`Stem in stemming ${i.ballot.vote + 1}`, `Vote in vote ${i.ballot.vote + 1}`)), ": " + ANSWER[i.ballot.answer]()) : "", i.advice ? el("div", {}, el("a", { href: "/dao" }, t("Stem in een adviesvraag", "Vote in a question for advice")), t(`: antwoord ${i.advice.answer + 1}`, `: answer ${i.advice.answer + 1}`)) : "") : el("span", {}, i.lock ? t("Dit hoort bij een slot tot ", "This belongs to a lock until ") + when(i.lock) : i.data ? t("gegevens, geen munten", "data, no coins") : t("onbekend", "unknown"));
    return [el("h1", {}, x.claim ? t("Airdrop-claim", "Airdrop claim") : x.settlement ? t("Afrekening van pools", "Settlement of pools") : t("Betaling", "Payment")), info([
      ["ID", el("span", { className: "id" }, x.txid)],
      [t("Status", "Status"), state(x.confirmations)],
      ...(x.height !== null ? [[t("Blok", "Block"), link("block", x.height, number(x.height))], [t("Tijd", "Time"), when(x.time)]] : []),
      [t("Grootte", "Size"), number(x.size) + " bytes"], ...(x.fee !== null && !x.inputs[0].coinbase ? [[t("Kost", "Fee"), coins(x.fee) + (x.fee ? t(`, dat is ${number(x.fee / x.size, 1)} per byte (in stukjes van 0,00000001 VGLM)`, `, that is ${number(x.fee / x.size, 1)} per byte (in parts of 0.00000001 VGLM)`) : "")]] : []),
      ...(!x.inputs[0].coinbase && x.inputs.every(i => i.value !== null) ? [[t("Alles samen", "All together"), t(`${coins(x.inputs.reduce((n, i) => n + i.value, 0))} erin, ${coins(x.outputs.reduce((n, o) => n + o.value, 0))} eruit`, `${coins(x.inputs.reduce((n, i) => n + i.value, 0))} in, ${coins(x.outputs.reduce((n, o) => n + o.value, 0))} out`)]] : [])]),
      el("h2", {}, t("Van", "From")), table([[t("Adres", "Address")], [t("Bedrag", "Amount"), "num"]], x.inputs.map(i => i.coinbase ? [t("Nieuwe munten en tips voor de miner", "New coins and tips for the miner"), ""] : [place(i), i.value === null ? "?" : coins(i.value)])),
      el("h2", { className: "gap" }, t("Naar", "To")), table([[t("Adres", "Address")], [t("Bedrag", "Amount"), "num"], [t("Uitgegeven", "Spent"), "wide"]], x.outputs.map(o => [place(o), coins(o.value), o.spent_by ? link("tx", o.spent_by, short(o.spent_by)) : o.address ? t("nee", "no") : ""]))];
  }
  /** The address of a swap site: open for everybody, with what the money was for. */
  function treasury(a, id, page) {
    const { name, notes } = a.named, note = x => notes[x.txid]?.[root.lang] || "", missing = () => el("span", { className: "tag missing" }, t("Nog niet uitgelegd", "Not explained yet"));
    const what = x => x.change < 0 ? note(x) || missing() : x.kind === "settlement" ? t("Kost van ruilen", "Fee of swaps") : x.kind === "launch" ? t("Kost van een tokenstart", "Fee of a token launch") : note(x) || t("Betaling", "Payment");
    const rows = [...(page ? [] : a.pending.map(p => [t("wacht", "waiting"), what(p), link("tx", p.txid, shortId(p.txid)), change(p.change)])), ...a.transactions.map(x => [ago(x.time), what(x), link("tx", x.txid, shortId(x.txid)), change(x.change)])];
    return [el("h1", {}, name), lists(id), facts([[t("Zit er nu in", "In it now"), coins(a.balance)], [t("Ooit binnengekomen", "Ever came in"), coins(a.named.in)], [t("Ooit uitgegeven", "Ever spent"), coins(a.named.out)]]),
      info([[t("Adres", "Address"), el("span", { className: "id" }, a.address)], [t("Wie kan eraan?", "Who can spend it?"), t("De maker van de ruilsite, met een sleutel.", "The maker of the swap site, with a key.")]]),
      el("p", {}, t("Dit is een echte wallet. Hier komt de kost aan die de ruilsite vraagt. Alles wat erin en eruit gaat, komt rechtstreeks uit de keten.", "This is a real wallet. The fee that the swap site asks arrives here. Everything that comes in and goes out is read from the chain.")),
      el("p", {}, t("De uitleg bij een uitgave schrijft de maker zelf. De keten bewijst het bedrag en het adres, niet waarvoor het was.", "The maker writes what a payment was for. The chain proves the amount and the address, not the purpose.")),
      rows.length ? table([[t("Tijd", "Time")], [t("Wat", "What")], [t("Betaling", "Payment"), "wide"], [t("Bedrag", "Amount"), "num"]], rows) : el("p", {}, t("Nog geen betalingen.", "No payments yet.")),
      pages(page, a.named.count, p => `#/address/${id}/${p}`), el("p", {}, t("Niet hetzelfde als de ", "Not the same as the "), el("a", { href: "#/pot" }, "fee pot"), t(": die is van de keten, en daar kan niemand aan.", ": that belongs to the chain, and nobody can touch it."))];
  }
  /** The fee pot has no address, so it has a page of its own. */
  async function pot() {
    const p = await api("pot"), named = known[0];
    return [el("h1", {}, t("Fee pot, de spaarpot van de keten", "Fee pot, the savings of the chain")), lists("pot"),
      facts([[t("Zit er nu in", "In it now"), coins(p.pot)], [t("Het is nu jaar", "It is now year"), number(p.year)], [t("Gaat open na jaar", "Opens after year"), "54"]]),
      el("h2", {}, t("Waarom is dit geen wallet?", "Why is this not a wallet?")),
      el("p", {}, t("Een wallet is een sleutel. Wie de sleutel heeft, kan de munten uitgeven. De fee pot heeft geen sleutel en geen adres. Hij is een getal dat elke node zelf uitrekent, bij elk blok.", "A wallet is a key. Whoever has the key can spend the coins. The fee pot has no key and no address. It is a number that every node calculates itself, for every block.")),
      el("p", {}, t("Betaal je de verplichte kost, dan verdwijnen die munten uit de omloop en gaat het getal omhoog. Na jaar 54 mogen miners er per blok een vast deel uit nemen. Neemt een miner te veel, dan weigeren de andere nodes zijn blok.", "If you pay the mandatory fee, those coins leave circulation and the number goes up. After year 54 miners can take a fixed part of it with every block. If a miner takes too much, the other nodes refuse the block.")),
      table([["", ""], ["Fee pot", ""], [t("Een wallet", "A wallet"), ""]], [
        [t("Wat is het?", "What is it?"), t("een getal in de regels", "a number in the rules"), t("een sleutel met adressen", "a key with addresses")],
        [t("Wie kan eraan?", "Who can spend it?"), t("niemand, ook de maker niet", "nobody, not even the maker"), t("wie de sleutel heeft", "whoever has the key")],
        [t("Kan het gestolen worden?", "Can it be stolen?"), t("er is geen sleutel om te stelen", "there is no key to steal"), t("ja, met de sleutel", "yes, with the key")]]),
      el("h2", { className: "gap" }, t("Reken het na", "Check it yourself")),
      info([[t("In omloop", "In circulation"), coins(p.circulating)], ["+ Fee pot", coins(p.pot)], [t("= Ooit uitgegeven", "= Ever issued"), coins(p.issued)]]),
      el("h2", { className: "gap" }, t("Wat er na jaar 54 mee gebeurt", "What happens after year 54")),
      el("p", {}, t("95% gaat in gelijke delen per blok naar de miners van jaar 55 tot en met 108. 5% is voor wie munten had aan het einde van jaar 54. Dat deel vraag je zelf aan in jaar 55 tot en met 59; de rest gaat naar de miners.", "95% goes to the miners of years 55 to 108, in equal parts per block. 5% is for those who had coins at the end of year 54. You claim that part yourself in years 55 to 59; the rest goes to the miners.")),
      el("h2", { className: "gap" }, t("Laatste keren dat er iets veranderde", "Last times that something changed")),
      p.blocks.length ? table([[t("Blok", "Block")], [t("Tijd", "Time")], [t("Erbij", "Added"), "num"], [t("Daarna in de pot", "In the pot after that"), "num wide"]], p.blocks.map(b => [link("block", b.height, number(b.height)), ago(b.time), change(b.change), coins(b.pot)])) : el("p", {}, t("Nog niets.", "Nothing yet.")),
      named ? el("p", {}, t("Niet hetzelfde als ", "Not the same as "), el("a", { href: "#/address/" + named.address }, named.name), t(": dat is een echte wallet, van de maker van de ruilsite.", ": that is a real wallet, of the maker of the swap site.")) : null];
  }
  const VOTE_WITH = () => t("Open de Vigilum-wallet in je browser (0.11.3 of nieuwer) en kies Stemmen. Die knop is er alleen zolang een stemming loopt.", "Open the Vigilum wallet in your browser (0.11.3 or newer) and choose Vote. That button is only there while a vote runs.");
  const ANSWER = { halve: () => t("de helft", "half"), keep: () => t("hetzelfde", "the same"), double: () => t("het dubbele", "double") };
  const least = (a, b) => a < b ? a : b;
  /** What an answer makes of the cost, with the same limits as in src/consensus/vote.cpp. */
  const after = (answer, v) => answer === "halve" ? Math.max(Math.floor(v.token_fee / 2), v.lowest) : answer === "double" ? least(v.token_fee * 2, v.highest) : v.token_fee;
  const bar = (part, whole) => { const i = el("i"); i.style.width = whole ? least(100, 100 * part / whole) + "%" : "0"; return el("div", { className: "track" }, i); };
  /** The result of a vote that was counted. The node says what the cost became, this only says why. */
  const outcome = v => {
    const { halve, keep, double: twice, needed } = v.vote, sum = halve + keep + twice;
    return sum < needed || !sum ? t("Te weinig stemmen: niets verandert", "Too few votes: nothing changes") : ![halve, keep, twice].some(part => part * 3 >= sum * 2) ? t("Geen twee derde: niets verandert", "No two thirds: nothing changes")
      : v.next_token_fee === v.token_fee ? t(`Blijft ${coins(v.token_fee)}`, `Stays ${coins(v.token_fee)}`) : t(`Van ${coins(v.token_fee)} naar ${coins(v.next_token_fee)}`, `From ${coins(v.token_fee)} to ${coins(v.next_token_fee)}`);
  };
  const both = value => value[root.lang === "nl" ? "nl" : "en"];
  /** One question for advice, with the count and what was done with it. */
  function question(q, at) {
    const sum = q.votes.reduce((a, b) => a + b, 0), most = Math.max(...q.votes), first = q.votes.filter(v => v === most).length === 1 ? q.answers[q.votes.indexOf(most)] : null, enough = sum && sum >= q.needed;
    const STATE = { before: t("begint nog", "not started yet"), voting: t("je kunt stemmen", "you can vote"), holding: t("stemmen is voorbij, straks wordt er geteld", "voting is over, counting comes next"), counted: t("geteld", "counted") };
    const parts = [el("h3", {}, both(q.title), " ", el("span", { className: "tag" + (q.phase === "voting" ? " vote" : "") }, STATE[q.phase])), el("p", { className: "mute" }, t("Gevraagd door ", "Asked by ") + q.from), el("p", {}, both(q.text))];
    if (q.phase === "before") parts.push(el("ul", {}, ...q.answers.map(a => el("li", {}, both(a)))));
    else parts.push(el("div", { className: "answers" }, ...q.answers.map((a, n) => el("div", {}, el("div", { className: "line" }, el("strong", {}, both(a)), el("span", {}, `${coins(q.votes[n], true)} (${percent(q.votes[n], sum)})`)), bar(q.votes[n], sum))),
      el("div", { className: "quorum" }, el("div", { className: "line" }, el("strong", {}, t("10% doet mee? ", "10% takes part? "), enough ? t("Ja", "Yes") : q.phase === "counted" ? t("Nee", "No") : t("Nog niet", "Not yet")), el("span", {}, t(`${coins(sum, true)} van ${coins(q.needed, true)}`, `${coins(sum, true)} of ${coins(q.needed, true)}`))), bar(sum, q.needed))));
    if (q.phase === "counted") {
      parts.push(el("p", {}, el("strong", {}, !enough ? t("Te weinig stemmers om er iets uit te besluiten.", "Too few voters to conclude anything.") : first ? t("De meeste stemmen: ", "Most votes: ") + both(first) : t("Gelijk aantal stemmen.", "An equal number of votes."))));
      parts.push(el("p", {}, el("strong", {}, t(`Wat ${q.from} ermee doet: `, `What ${q.from} does with it: `)), q.done ? both(q.done) : t("nog geen antwoord.", "no answer yet."), q.done?.txid ? el("span", {}, " ", link("tx", q.done.txid, t("Bekijk de betaling", "See the payment"))) : ""));
    } else parts.push(info([...(q.phase === "before" ? [[t("Stemmen kan vanaf", "You can vote from"), at(q.start)]] : []), ...(q.phase !== "holding" ? [[t("Stemmen kan tot en met", "You can vote until"), at(q.voting_ends)]] : []), [t("Er wordt geteld na", "Votes are counted after"), at(q.count)]]));
    if (q.phase === "voting") {
      const ask = el("button", { type: "button", className: "main" }, t("Antwoord met je wallet", "Answer with your wallet"));
      ask.dataset.vigilum = "ask=vote&question=" + q.id;
      parts.push(root.dataset.vigilumWallet ? el("p", {}, ask) : "", el("p", {}, VOTE_WITH()));
    }
    parts.push(el("details", {}, el("summary", {}, t("Reken het na", "Check it yourself")), el("p", {}, t("De vingerafdruk van deze vraag. Verandert er één letter of datum, dan is het een andere vraag en tellen deze stemmen niet mee.", "The fingerprint of this question. If one letter or date changes, it is another question and these votes do not count for it.")), el("p", { className: "id" }, q.id),
      el("p", {}, t(`Tellen: alle munten in de eerste uitgang van een betaling met deze vingerafdruk, in blok ${number(q.start)} tot en met ${number(q.voting_ends)}, die niet uitgegeven zijn tot en met blok ${number(q.count)}.`, `Counting: all coins in the first output of a payment with this fingerprint, in blocks ${number(q.start)} up to and with ${number(q.voting_ends)}, that were not spent up to and with block ${number(q.count)}.`))));
    return el("div", { className: "question", id: "question-" + q.id.slice(0, 8) }, ...parts);
  }
  /** The votes about the cost of a token. The node counts them; this page shows what it says. */
  async function vote() {
    const [v, { questions }] = await Promise.all([api("vote"), api("questions")]), { vote: now, phase } = v;
    const at = block => { const left = block - v.height, date = new Date(Date.now() + left * 20000); return el("span", {}, t("blok ", "block ") + number(block), t(", ongeveer ", ", about ") + date.toLocaleString(root.lang === "nl" ? "nl-BE" : "en-GB", left > 4320 ? { dateStyle: "long" } : { dateStyle: "medium", timeStyle: "short" })); };
    const PHASE = { before: t("nog niet begonnen", "not started yet"), voting: t("bezig: je kunt stemmen", "open: you can vote"), holding: t("stemmen is voorbij, straks wordt er geteld", "voting is over, counting comes next"), counted: t("geteld", "counted"), waiting: t("geen, wacht op de volgende", "none, waiting for the next one") };
    const head = [el("h1", {}, t("DAO: stemmen op Vigilum", "DAO: votes on Vigilum")), el("p", { className: "lead" }, t("Je stemt met je eigen VGLM. Je geeft je munten nooit af.", "You vote with your own VGLM. You never give your coins away.")), facts([[t("Een token starten kost nu", "Launching a token costs now"), coins(v.token_fee)], [t("Stemming", "Vote"), now ? now.number + 1 + ": " + PHASE[phase] : t("niet op deze keten", "not on this chain")]])];
    const fixed = [el("h2", { className: "gap" }, t("Hier kan niemand over stemmen", "Nobody can vote about this")), el("ul", {}, ...[
      t("Het maximum van 54 000 000 VGLM, en de uitgifte in 54 jaar.", "The maximum of 54 000 000 VGLM, and the issuance in 54 years."), t("De fee pot en hoe die verdeeld wordt.", "The fee pot and how it is divided."),
      t("Munten van iemand afnemen, bevriezen of terugdraaien.", "Taking, freezing or reversing the coins of somebody."), t("De handtekeningen en de bloktijd van 20 seconden.", "The signatures and the block time of 20 seconds.")].map(text => el("li", {}, text))),
      el("p", {}, t("De kost van een token blijft altijd tussen 0,01 en 10 VGLM, wat de uitslag ook is.", "The cost of a token always stays between 0.01 and 10 VGLM, whatever the result."))];
    const order = ["voting", "holding", "before", "counted"], advice = [el("h2", { className: "gap", id: "advice" }, t("Adviesvragen", "Questions for advice")),
      el("p", {}, t("Hiermee geef je je mening. De keten voert niets uit: wie de vraag stelt, beslist zelf en schrijft hier wat er met de uitslag gebeurt. Een advies geeft geen recht op geld.", "Here you give your opinion. The chain does not carry out anything: whoever asks decides, and writes here what happens with the result. Advice gives no right to money.")),
      ...(questions.length ? [...questions].sort((a, b) => order.indexOf(a.phase) - order.indexOf(b.phase)).map(q => question(q, at)) : [el("p", {}, t("Er zijn nu geen vragen.", "There are no questions now."))])];
    if (!now) return [...head, ...advice, ...fixed];
    const open = phase === "voting", busy = open || phase === "holding", sum = now.halve + now.keep + now.double, parts = [...head];
    const advised = !busy && questions.some(q => q.phase !== "counted"); // then the questions come first
    if (v.next_token_fee !== v.token_fee) parts.push(el("p", { className: "box" }, t("De uitslag staat vast. De kost wordt ", "The result is final. The cost becomes "), el("strong", {}, coins(v.next_token_fee)), t(" vanaf ", " from "), at(now.change), "."));
    if (busy) {
      parts.push(el("h2", {}, t("De tokenkost: de stand", "The token cost: the count so far")), el("div", { className: "answers" }, ...Object.keys(ANSWER).map(key => el("div", { id: "answer-" + key }, el("div", { className: "line" }, el("strong", {}, `${ANSWER[key]()[0].toUpperCase()}${ANSWER[key]().slice(1)}: ${coins(after(key, v))}${key !== "keep" && after(key, v) === v.token_fee ? t(" (dat is de grens)", " (that is the limit)") : ""}`), el("span", {}, `${coins(now[key], true)} (${percent(now[key], sum)})`)), bar(now[key], sum))),
        el("div", { className: "quorum" }, el("div", { className: "line" }, el("strong", {}, t("Genoeg stemmers?", "Enough voters?"), " ", sum && sum >= now.needed ? t("Ja", "Yes") : t("Nog niet", "Not yet")), el("span", {}, t(`${coins(sum, true)} van de nodige ${coins(now.needed, true)}`, `${coins(sum, true)} of the needed ${coins(now.needed, true)}`))), bar(sum, now.needed))),
        el("p", {}, t("Er verandert alleen iets als minstens 10% van alle VGLM in omloop meedoet en minstens twee derde van de stemmen hetzelfde wil.", "Something changes only if at least 10% of all VGLM in circulation takes part and at least two thirds of the votes want the same.")),
        info([[t("Stemmen kan tot en met", "You can vote until"), at(now.voting_ends)], [t("Er wordt geteld na", "Votes are counted after"), at(now.count)], [t("Een nieuwe kost geldt vanaf", "A new cost starts at"), at(now.change)]]));
    } else parts.push(...advised ? [...advice, el("h2", { className: "gap" }, t("De tokenkost", "The token cost"))] : [], info([[phase === "before" ? t("De eerste stemming begint in", "The first vote starts in") : t("De volgende stemming begint in", "The next vote starts in"), at(phase === "before" ? now.start : now.next)]]));
    if (open) {
      const ask = el("button", { type: "button", className: "main" }, t("Stem met je wallet", "Vote with your wallet"));
      ask.dataset.vigilum = "ask=vote";
      parts.push(el("h2", { className: "gap" }, t("Zelf stemmen over de tokenkost", "Vote about the token cost yourself")), root.dataset.vigilumWallet ? el("p", {}, ask) : "", el("p", {}, VOTE_WITH()),
        el("p", {}, t("Je munten blijven van jou: je wallet stuurt ze naar jezelf, met je antwoord erbij. Geef ze niet uit tot er geteld is, anders telt je stem niet. Een stem kost alleen de gewone netwerkkost.", "Your coins stay yours: your wallet sends them to yourself, with your answer. Do not spend them until the votes are counted, or your vote does not count. A vote costs only the ordinary network fee.")));
    }
    parts.push(el("h2", { className: "gap" }, t("Eerdere uitslagen over de tokenkost", "Earlier results about the token cost")), v.past.length ? table([[t("Stemming", "Vote")], [t("Uitslag", "Result")], [t("Helft", "Half"), "num wide"], [t("Hetzelfde", "Same"), "num wide"], [t("Dubbel", "Double"), "num wide"], [t("Meegedaan / nodig", "Took part / needed"), "num wide"]],
      v.past.map(p => [link("block", p.vote.count, number(p.vote.number + 1)), outcome(p), ...["halve", "keep", "double"].map(key => coins(p.vote[key], true)), `${number((p.vote.halve + p.vote.keep + p.vote.double) / 1e8)} / ${number(p.vote.needed / 1e8)}`])) : el("p", {}, t("Er is nog niet geteld.", "Nothing has been counted yet.")));
    parts.push(...advised ? [] : advice, ...fixed, el("h2", { className: "gap" }, t("Goed om te weten", "Good to know")), el("ul", {}, ...[
      t("Wie veel VGLM heeft, beslist meer. Dat geldt ook voor de maker van Vigilum.", "Whoever has much VGLM decides more. That is also true for the maker of Vigilum."),
      t("Iedereen kan zien welke munten stemmen. De munten in één stem hebben dezelfde eigenaar.", "Everybody can see which coins vote. The coins in one vote have the same owner."),
      t("Munten in een pool of op een exchange stemmen niet voor jou.", "Coins in a pool or at an exchange do not vote for you."),
      t("Over de tokenkost telt elke node zelf, uit de keten. Met een eigen node kijk je alles na: vigilum-cli getvoteinfo.", "About the token cost every node counts for itself, from the chain. With your own node you can check everything: vigilum-cli getvoteinfo.")].map(text => el("li", {}, text))));
    return parts;
  }
  async function address(id, page) {
    const a = await api(`address/${id}?page=${page}`);
    if (a.named) return treasury(a, id, page);
    const known = await names([...a.tokens, ...a.locks, ...a.pending.flatMap(p => p.tokens), ...a.transactions.flatMap(p => p.tokens)].map(i => i.token));
    const changes = p => el("div", {}, ...p.tokens.map(i => tokenAmount(i, known, true)), p.change || !p.tokens.length ? change(p.change) : null);
    const rows = [...(page ? [] : a.pending.map(p => [link("tx", p.txid, short(p.txid)), t("wacht", "waiting"), changes(p)])),
      ...a.transactions.map(x => [link("tx", x.txid, short(x.txid)), link("block", x.height, number(x.height)), changes(x)])];
    const burn = isBurn(id);
    return [el("h1", {}, burn ? t("Burn-adres", "Burn address") : t("Adres", "Address")), burn ? el("p", { className: "box" }, t("Wat hier staat, is voor altijd weg. Een gewoon adres wordt berekend uit een sleutel. Dit adres is gewoon het getal nul: niemand heeft er een sleutel voor, ook de makers van Vigilum niet. Projecten sturen hier tokens heen om ze te verbranden. Stuur hier nooit VGLM heen.", "What is here is gone for ever. An ordinary address is calculated from a key. This address is simply the number zero: nobody has a key for it, not even the makers of Vigilum. Projects send tokens here to burn them. Never send VGLM here.")) : null, info([[t("Adres", "Address"), el("span", { className: "id" }, a.address)], [t("Saldo", "Balance"), coins(a.balance)], ...(a.ballots.length ? [[t("Hiervan met een stem", "Of this, with a vote"), el("div", {}, ...a.ballots.map(b => el("div", {}, coins(b.value), ": ", el("a", { href: "/dao" }, t(`stemming ${b.vote + 1}`, `vote ${b.vote + 1}`)), ", ", ANSWER[b.answer]())))]] : []), ...(a.advice.length ? [[t("Hiervan met een advies", "Of this, with advice"), el("div", {}, ...a.advice.map(b => el("div", {}, coins(b.value), ": ", el("a", { href: "/dao" }, t(`antwoord ${b.answer + 1}`, `answer ${b.answer + 1}`)))))]] : []), ...(a.tokens.length ? [["Tokens", el("div", {}, ...a.tokens.map(i => tokenAmount(i, known)))]] : []), [t("Ooit ontvangen", "Ever received"), coins(a.received)], ...a.until && !burn ? [[t("Slot", "Lock"), a.until > Date.now() / 1000 ? t(`Vast tot ${when(a.until)}. Niemand kan hier vroeger aan.`, `Locked until ${when(a.until)}. Nobody can touch this earlier.`) : t("Open sinds ", "Open since ") + when(a.until)]] : [],
      ...a.locks.length ? [[t("Vastgezet", "Locked"), el("div", {}, ...a.locks.map(l => el("div", {}, tokenAmount(l, known), t("tot ", "until ") + when(l.until) + " ", link("address", l.address, shortId(l.address)))))]] : []]),
      burn ? null : el("p", {}, t("Alle betalingen zijn openbaar. Gebruik daarom voor elke ontvangst een nieuw adres.", "All payments are public. So use a new address each time you receive coins.")),
      rows.length ? table([[t("Betaling", "Payment")], [t("Blok", "Block")], [t("Verandering", "Change"), "num"]], rows) : el("p", {}, t("Nog geen betalingen.", "No payments yet.")),
      a.transactions.length === 25 ? more(t("Volgende", "Next"), `#/address/${id}/${page + 1}`) : null];
  }
  async function tokens(page, text) {
    const word = text && await api("search?q=" + encodeURIComponent(text)).catch(() => null), other = word && (word.type === "pot" ? ["#/pot", "Fee pot"] : word.type === "vote" ? ["/dao", t("de stemmingen", "the votes")] : word.name ? ["#/address/" + word.id, word.name] : null);
    const list = await api(`tokens?page=${page}&q=${encodeURIComponent(text)}`);
    if (other && !list.tokens.length) { location.replace(other[0]); return null; }
    const next = list.tokens.length === 25 ? `#/tokens/${page + 1}` + (text && "/" + text) : null;
    return [el("h1", {}, text ? t(`Tokens met symbool ${text}`, `Tokens with symbol ${text}`) : "Tokens"), lists("tokens"), other ? el("p", {}, t("Zocht je geen token, maar ", "Were you not looking for a token, but for "), el("a", { href: other[0] }, other[1]), "?") : null, sameName(),
      list.tokens.length ? table([["Token"], [t("Prijs", "Price"), "num"], [t("Adressen", "Addresses"), "num"], [t("Volume 24 uur, VGLM", "Volume 24 hours, VGLM"), "num wide"], [t("VGLM in de pool", "VGLM in the pool"), "num wide"]], list.tokens.map(x => [tokenCell(x), x.pool ? priceText(x.pool, x) : t("geen pool", "no pool"), number(x.holder_count), x.pool ? swapped(x.volume) : "–", x.pool ? coins(x.pool.coins, true) : "–"])) : el("p", {}, t("Geen token gevonden.", "No token found.")),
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
          m.kind === "order" ? t("de pool", "the pool") : m.to.length ? el("span", {}, receiver(m.to), m.to_count > 1 ? t(` en ${number(m.to_count - 1)} meer`, ` and ${number(m.to_count - 1)} more`) : "") : t("de pool", "the pool")])),
        pages(page, list.count, p => `${base}/transactions/${p}`), el("p", {}, t("Het aantal telt wisselgeld mee dat naar de betaler terugging.", "The amount includes change that went back to the payer."))];
    } else if (tab === "pool") {
      part = !x.pool ? [el("p", {}, t("Dit token heeft nog geen pool. Wie de eerste liquiditeit geeft, bepaalt de eerste prijs.", "This token has no pool yet. Whoever adds the first liquidity sets the first price."))] : [
        priceBox(), el("h2", { className: "gap" }, t("Wie vulde de pool?", "Who filled the pool?")), table([[t("Eigenaar", "Owner")], [t("Deel van de pool", "Part of the pool"), "num"]], x.share_holders.map(h => [el("span", {}, link("address", h.address, shortId(h.address)), " ", untilTag(h.until, h.address)), percent(h.units, x.pool.shares)])),
        el("p", {}, t("Wie een groot deel heeft dat niet vaststaat, kan dat elk moment opnemen. Dan verschuift de prijs sneller bij elke ruil.", "Whoever has a large part that is not locked can take it out at any moment. Then the price moves faster with every swap."))];
    } else {
      const list = await api(`token/${id}/holders?page=${page}`), row = (rank, who, units) => {
        const bar = el("i"); bar.style.width = Number(BigInt(units) * 1000n / BigInt(x.supply)) / 10 + "%";
        return [rank, who, amount(units), el("span", { className: "part" }, percent(units, x.supply), el("span", { className: "track" }, bar))];
      };
      part = [table([["#"], [t("Adres", "Address")], [t("Aantal", "Amount"), "num"], [t("Deel van alles", "Part of all"), "num"]], [...x.pool && !page ? [row("", el("a", { href: base + "/pool" }, t("De pool", "The pool")), x.pool.units)] : [], ...list.holders.map((h, i) => row(number(page * 25 + i + 1), el("span", {}, link("address", h.address, shortId(h.address)), " ", untilTag(h.until, h.address)), h.units))]),
        pages(page, list.count, p => `${base}/holders/${p}`), el("p", {}, t("Een houder is een adres. Eén persoon kan veel adressen hebben, dus het echte deel kan groter zijn en er kunnen minder mensen zijn. Wie veel heeft, kan alles in één keer verkopen.", "A holder is an address. One person can have many addresses, so the real part can be larger and there can be fewer people. Whoever has much can sell it all at once."))];
    }
    const parts = [el("p", {}, el("a", { href: "#/tokens" }, t("Alle tokens", "All tokens"))), el("h1", { className: "token" }, badge(x), el("span", {}, x.symbol + " ", el("small", {}, x.name))),
      facts([[t("Adressen", "Addresses"), number(x.holder_count), t("één persoon kan er meer hebben", "one person can have more than one")], [t("Transacties", "Transactions"), number(x.move_count)], x.pool ? priceFact(x) : ["Pool", t("geen", "none")], [t("In de pool", "In the pool"), x.pool ? coins(x.pool.coins, true) : "–"]]),
      info([[t("Kenmerk", "Id"), el("span", { className: "id" }, id)], [t("Alle stuks", "All units"), `${amount(x.supply)} ${x.symbol}. ` + t("Bijmaken kan nooit.", "More can never be made.")],
        [t("Verbrand", "Burned"), el("span", {}, el("strong", {}, x.burned > 0 ? `${amount(x.burned)} ${x.symbol} (${percent(x.burned, x.supply)})` : t("nog niets", "nothing yet")), x.burned > 0 ? t(`. Er blijven ${amount(BigInt(x.supply) - BigInt(x.burned))} over.`, `. ${amount(BigInt(x.supply) - BigInt(x.burned))} are left.`) : ".",
          x.burn_address ? el("span", {}, " ", link("address", x.burn_address, t("Wat is het burn-adres?", "What is the burn address?"))) : "")], [t("Cijfers na de komma", "Decimals"), number(x.decimals)], [t("Gestart", "Launched"), el("span", {}, link("tx", x.txid, shortId(x.txid)), t(" in blok ", " in block "), link("block", x.height, number(x.height)))]]),
      riskBox(x), sameName(), tabs(tab, [["holders", t("Adressen", "Addresses"), base + "/holders"], ["transactions", t("Transacties", "Transactions"), base + "/transactions"], ["pool", "Pool", base + "/pool"]]), ...part];
    return { parts, after: () => { if (tab === "pool" && x.pool) showPrice(x); } };
  }
  let turn = 0;
  async function show() {
    const mine = ++turn;
    const [, kind = dao ? "vote" : undefined, id, page, rest] = location.hash.split("/");
    if (dao && kind !== "vote") return location.assign("/explorer" + location.hash); // blocks, payments and addresses are there
    if (!dao && kind === "vote") return location.replace("/dao");
    if (!dao) document.getElementById("query").placeholder = t("Blok, betaling, adres, token of naam", "Block, payment, address, token or name");
    let parts, after;
    try {
      if (kind === "token") {
        const made = await token(encodeURIComponent(id), ["transactions", "pool"].includes(page) ? page : "holders", Number(rest) || 0);
        if (!made) return;
        ({ parts, after } = made);
      } else parts = kind === "pot" ? await pot() : kind === "vote" ? await vote() : kind === "tokens" ? await tokens(Number(id) || 0, decodeURIComponent(page || "")) : kind === "block" ? await block(encodeURIComponent(id), Number(page) || 0) : kind === "tx" ? await tx(encodeURIComponent(id)) : kind === "address" ? await address(encodeURIComponent(id), Number(page) || 0) : kind === "transactions" ? await transactions(id) : kind === "before" ? await blocks(Number(id) || 0) : kind === "blocks" ? await blocks(999999999) : await home();
      if (!Array.isArray(parts)) ({ parts, after } = parts); // with something to do when the page is there
    } catch (e) {
      parts = [el("h1", {}, t("Niet gevonden", "Not found")), el("p", {}, e.message === "not found" || e.message === "bad request" ? t("Dit blok, deze betaling, dit adres of dit token bestaat niet op deze keten.", "This block, payment, address or token does not exist on this chain.") : t("De node antwoordt nu niet. Probeer het zo opnieuw.", "The node does not answer right now. Try again soon.")), more(t("Naar de laatste blokken", "To the latest blocks"), "#/")];
    }
    if (mine !== turn || !parts) return;
    view.replaceChildren(...parts.filter(Boolean));
    after?.();
  }
  document.getElementById("search")?.addEventListener("submit", async event => {
    event.preventDefault();
    const text = document.getElementById("query").value.trim();
    if (!text) return;
    if (/^[A-Za-z0-9]{1,10}$/.test(text) && !/^[0-9]+$/.test(text)) { location.hash = "#/tokens/0/" + text.toUpperCase(); return; } // the symbol of a token
    try {
      const found = await api("search?q=" + encodeURIComponent(text));
      if (found.type === "vote") location.assign("/dao"); else if (found.type === "pot") location.hash = "#/pot"; else if (found.type === "token") location.hash = "#/token/" + found.id; else location.hash = `#/${found.type}/${found.id}`;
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
  // A reader who is looking at a value in the chart, or at its table, keeps the page as it is.
  setInterval(() => { if ((!location.hash.split("/")[1] || dao) && !document.querySelector("#days .tip:not([hidden]), #days details[open]")) show(); }, 10000);
  api("names").then(answer => { known = answer.names; }).catch(() => {}).then(show);
}
