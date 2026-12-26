// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// Voting about the cost of a token. The coins stay in this wallet: it pays them to itself, with the answer.
import * as core from "./core.js";
import { button, coins, el, field, form, go, review, root, show, t, wallet } from "./ui.js";
import { box, choice, loading } from "./tokens.js";

const NAMES = { halve: () => t("De helft", "Half"), keep: () => t("Hetzelfde", "The same"), double: () => t("Het dubbele", "Double") };
const least = (a, b) => a < b ? a : b;
/** What an answer makes of the cost: the same limits as in src/consensus/vote.cpp. */
const result = (answer, cost) => answer === "halve" ? (cost / 2n > core.MIN_LAUNCH_FEE ? cost / 2n : core.MIN_LAUNCH_FEE) : answer === "double" ? least(cost * 2n, core.LAUNCH_FEE) : cost;
const total = voting => Object.values(voting).reduce((sum, value) => sum + value, 0n);
const list = voting => Object.entries(voting).map(([answer, value]) => `${NAMES[answer]()}: ${coins(value)}`).join(", ");
/** For the first screen. */
export const voteLine = ({ voting }) => total(voting) ? t("Hiervan stemt nu mee: ", "Of this, voting now: ") + coins(total(voting)) : "";
/** When a block comes, about: 20 seconds each. */
const when = (block, height) => {
  const left = block - height, date = new Date(Date.now() + left * 20000).toLocaleString(root.lang === "nl" ? "nl-BE" : "en-GB", left > 4320 ? { dateStyle: "long" } : { dateStyle: "medium", timeStyle: "short" });
  return t(`blok ${block}, ongeveer ${date}`, `block ${block}, about ${date}`);
};

export async function voteScreen(asked = null, from = null) {
  const loaded = await loading(async () => ({ data: await wallet.refresh(), info: await wallet.votes() }));
  if (!loaded) return;
  const { info, info: { vote, phase, cost, height } } = loaded, { voting } = loaded.data, mine = total(voting), again = () => voteScreen(asked, from);
  const facts = [[t("Een token starten kost nu", "Launching a token costs now"), coins(cost), "strong"], ...info.nextCost !== cost ? [[t("Vanaf blok ", "From block ") + vote.change, coins(info.nextCost), "strong"]] : []];
  if (!vote) facts.push([t("Stemmen", "Voting"), t("kan niet op deze keten", "is not possible on this chain")]);
  else if (phase === "voting") facts.push([t("Stemmen kan tot en met", "You can vote until"), when(vote.voting_ends, height)], [t("Er wordt geteld na", "Votes are counted after"), when(vote.count, height)]);
  else if (phase === "holding") facts.push([t("Stemmen", "Voting"), t("is voorbij, er moet nog geteld worden", "is over, the votes still have to be counted")], [t("Er wordt geteld na", "Votes are counted after"), when(vote.count, height)]);
  else facts.push([t("De volgende stemming begint in", "The next vote starts in"), when(phase === "before" ? vote.start : vote.next, height)]);
  if (mine) facts.push([t("Jij stemt nu met", "You vote now with"), list(voting), "strong"]);
  const takeBack = async () => {
    const plan = await wallet.prepareVote(null);
    review(plan, [[t("Je trekt in", "You take back"), list(voting), "strong"], [t("Kosten", "Fee"), coins(plan.fee)], ...several(plan)], [], t("Je stem is weg zodra dit in een blok staat. Je kunt de munten dan weer gewoon gebruiken.", "Your vote is gone as soon as this is in a block. Then you can use the coins as usual."), again);
  };
  const back = mine ? form([], t("Trek mijn stem in", "Take back my vote"), takeBack) : null;
  if (phase !== "voting") return show(el("h1", {}, t("Stemmen", "Vote")), box(facts), mine ? el("p", {}, t("Laat de munten staan tot er geteld is. Je wallet gebruikt ze niet voor andere betalingen.", "Leave the coins where they are until the votes are counted. Your wallet does not use them for other payments.")) : null, back, button(t("Terug", "Back"), go.home));

  const answer = choice(t("Wat moet er met de kost gebeuren?", "What should happen to the cost?"), Object.keys(NAMES).map(key => [key, `${NAMES[key]()}: ${coins(result(key, cost))}${key !== "keep" && result(key, cost) === cost ? t(" (dat is de grens)", " (that is the limit)") : ""}`]));
  answer.input.value = Object.hasOwn(NAMES, asked) ? asked : "keep";
  const many = field(t("Met hoeveel VGLM stem je?", "With how much VGLM do you vote?"), { type: "text", inputMode: "decimal" }), all = el("input", { type: "checkbox", onchange: () => { many.input.disabled = all.checked; } });
  show(el("h1", {}, t("Stemmen", "Vote")), from ? el("p", { className: "box" }, t("Gevraagd door ", "Asked by "), el("strong", {}, from), t(". Kies zelf wat je antwoord is.", ". Choose your answer yourself.")) : null, box(facts), el("p", {}, t("Je munten blijven van jou. Je wallet stuurt ze naar jezelf, met je antwoord erbij.", "Your coins stay yours. Your wallet sends them to yourself, with your answer.")),
    form([answer.label, many.label, el("label", { className: "line" }, all, t("Met alles wat ik heb", "With everything I have"))], mine ? t("Vervang mijn stem", "Replace my vote") : t("Verder", "Next"), async () => {
      const amount = all.checked ? null : core.parseAmount(many.input.value);
      if (!all.checked && !amount) throw new Error("bad-amount");
      const plan = await wallet.prepareVote(answer.input.value, amount), key = answer.input.value;
      review(plan, [[t("Jouw antwoord", "Your answer"), `${NAMES[key]()}: ${coins(result(key, cost))}`, "strong"], [t("Je stemt met", "You vote with"), coins(plan.votes), "strong"], ...mine ? [[t("Dit vervangt", "This replaces"), list(voting)]] : [], [t("Kosten", "Fee"), coins(plan.fee)], ...several(plan), [t("Laat staan tot na", "Leave them until after"), when(plan.vote.count, height)]],
        [el("p", {}, t("Tot er geteld is, gebruikt je wallet deze munten niet voor andere betalingen. Je kunt je stem altijd intrekken.", "Until the votes are counted, your wallet does not use these coins for other payments. You can always take back your vote.")),
          el("p", { className: "soft" }, t("Iedereen kan zien welke munten stemmen, en dat de munten in één stem van dezelfde eigenaar zijn.", "Everybody can see which coins vote, and that the coins in one vote have the same owner."))],
        t("Je stem telt zodra hij in een blok staat.", "Your vote counts as soon as it is in a block."), again);
    }, go.home), back);
}
/** Only said if there is more than one. */
const several = plan => plan.parts.length > 1 ? [[t("Aantal transacties", "Number of transactions"), t(`${plan.parts.length}, omdat je veel kleine munten hebt`, `${plan.parts.length}, because you have many small coins`)]] : [];
