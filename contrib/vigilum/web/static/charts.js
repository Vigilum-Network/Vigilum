"use strict";
// Draws charts. On the pages about the network: over time, or for each block. For a token: its price over time. Every value is also in a table below its chart.
{
  const NS = "http://www.w3.org/2000/svg";
  const TOP = 14, BOTTOM = 24, LEFT = 62, HEIGHT = 190, CLIP = 600;
  const node = (name, attributes, parent, text) => {
    const e = document.createElementNS(NS, name);
    for (const [key, value] of Object.entries(attributes)) e.setAttribute(key, value);
    if (text !== undefined) e.textContent = text;
    parent?.append(e);
    return e;
  };
  const time = seconds => {
    const s = Math.round(seconds), h = t("u", "h");
    if (s < 60) return `${s} s`;
    if (s < 3600) return `${Math.floor(s / 60)} min` + (s % 60 ? ` ${s % 60} s` : "");
    return `${number(Math.floor(s / 3600))} ${h}` + (Math.floor(s % 3600 / 60) ? ` ${Math.floor(s % 3600 / 60)} min` : "");
  };
  /** Ahead of the schedule, or behind it. */
  const lead = seconds => {
    const s = Math.abs(Math.round(seconds)), days = Math.floor(s / 86400), long = days >= 2 ? `${number(days)} ${t("dagen", "days")}` + (Math.floor(s % 86400 / 3600) ? ` ${Math.floor(s % 86400 / 3600)} ${t("u", "h")}` : "") : time(s);
    return !s ? t("op schema", "on schedule") : `${long} ${seconds > 0 ? t("voor", "ahead") : t("achter", "behind")}`;
  };
  const leadAxis = s => {
    const a = Math.abs(s), [size, unit] = a >= 172800 && a % 86400 === 0 ? [86400, "d"] : a >= 3600 && a % 3600 === 0 ? [3600, t("u", "h")] : a >= 60 ? [60, "min"] : [1, "s"];
    return s ? `${s > 0 ? "+" : "−"}${number(a / size)} ${unit}` : "0";
  };
  const LEADS = [5, 10, 20, 60, 120, 300, 600, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 432000, 864000, 1728000, 4320000];
  const ahead = { line: true, signed: true, format: lead, axis: leadAxis, column: () => t("Voor of achter", "Ahead or behind") };
  const attempts = value => number(value, value < 100 && value % 1 ? 1 : 0);
  const harder = (now, first) => { const ratio = now / first; return ratio >= 1 ? t(`pogingen per blok; ${number(ratio, ratio < 10 ? 1 : 0)} keer zo moeilijk als blok 1`, `attempts per block; ${number(ratio, ratio < 10 ? 1 : 0)} times as hard as block 1`) : t("pogingen per blok; makkelijker dan blok 1", "attempts per block; easier than block 1"); };
  /** Of all blocks, not only those in the chart. One block can be higher than the average in a bar. */
  const hardest = s => s.hardest ? "\n" + t("Hoogste ooit: ", "Highest ever: ") + attempts(s.hardest.work) + t(", blok ", ", block ") + number(s.hardest.height) + ", " + new Date(s.hardest.time * 1000).toLocaleDateString(root.lang === "nl" ? "nl-BE" : "en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
  const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
  const step = (max, seconds) => {
    if (seconds) return [5, 10, 20, 30, 60, 120, 180, 300].find(s => max / s <= 4) || 600;
    const ten = 10 ** Math.floor(Math.log10(max / 3 || 1));
    return [1, 2, 5, 10].map(n => n * ten).find(s => max / s <= 4);
  };

  const clock = (seconds, step) => new Date(seconds * 1000).toLocaleString(root.lang === "nl" ? "nl-BE" : "en-GB", step < 10000 ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short" });
  const period = (p, step) => new Date(p.time * 1000).toLocaleString(root.lang === "nl" ? "nl-BE" : "en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + t(", tijdens ", ", during ") + time(step);
  const total = list => list.reduce((a, b) => a + b, 0);
  // Over time: every point is a part of the period, also if no block came in it.
  const inTime = {
    power: {
      line: true, format: power, column: () => t("Rekenkracht", "Computing power"),
      points: s => s.points.map(p => ({ time: p.time, value: p.rate })),
      headline: (p, s) => [power(total(s.points.map(x => x.rate * x.seconds)) / total(s.points.map(x => x.seconds))), t(`gemiddeld in deze periode, stille uren tellen mee; hoogste ${power(Math.max(...p.map(x => x.value)))}`, `average in this period, quiet hours included; highest ${power(Math.max(...p.map(x => x.value)))}`)],
    },
    count: {
      format: value => number(value), whole: true, column: () => t("Transacties", "Transactions"),
      points: s => s.points.map(p => ({ time: p.time, value: p.payments })),
      headline: (p, s) => [number(total(p.map(x => x.value))), t(`transacties in ${number(total(s.points.map(x => x.blocks)))} blokken`, `transactions in ${number(total(s.points.map(x => x.blocks)))} blocks`)],
    },
    blocktime: {
      seconds: true, format: time, column: () => t("Tijd per blok", "Time per block"), target: s => s.target,
      points: s => s.points.map(p => ({ time: p.time, value: p.blocks ? p.seconds / p.blocks : null, none: t("geen blokken", "no blocks") })),
      headline: (p, s) => { const some = s.points.filter(x => x.blocks); return [time(total(some.map(x => x.seconds)) / total(some.map(x => x.blocks))), t(`gemiddeld, zonder de tijd dat er geen blokken kwamen; het doel is ${time(s.target)}`, `average, without the time when no blocks came; the target is ${time(s.target)}`)]; },
    },
    paytime: {
      seconds: true, format: time, column: () => t("Wachttijd", "Waiting time"),
      points: s => s.points.map(p => ({ time: p.time, value: p.measured ? p.waited / p.measured : null, count: p.measured, none: t("geen betalingen", "no payments") })),
      headline: (p, s) => { const n = total(s.points.map(x => x.measured)); return [time(total(s.points.map(x => x.waited)) / n), t(`gemiddeld tot in een blok, over ${number(n)} gemeten ${n === 1 ? "betaling" : "betalingen"}`, `average until in a block, over ${number(n)} measured ${n === 1 ? "payment" : "payments"}`)]; },
    },
    schedule: {
      ...ahead, points: s => s.points.map(p => ({ time: p.time, value: p.lead, none: t("nog geen blokken", "no blocks yet") })),
      headline: p => [lead(p.at(-1).value), t("op dit moment, tegenover één blok per 20 seconden sinds blok 1", "right now, compared with one block per 20 seconds since block 1")],
    },
    difficulty: {
      format: attempts, column: () => t("Pogingen per blok", "Attempts per block"),
      points: s => s.points.map(p => ({ time: p.time, value: p.blocks ? p.work / p.blocks : null, none: t("geen blokken", "no blocks") })),
      headline: (p, s) => { const now = p.findLast(x => x.value !== null).value; return [attempts(now), harder(now, s.start_work) + hardest(s)]; },
    },
  };
  const charts = {
    count: {
      format: value => number(value), whole: true, column: () => t("Transacties", "Transactions"),
      points: s => s.transactions.map(b => ({ height: b.height, value: b.count })),
      headline: p => [number(total(p.map(x => x.value))), t(`transacties in de laatste ${p.length} blokken`, `transactions in the last ${p.length} blocks`)],
    },
    blocktime: {
      seconds: true, format: time, column: () => t("Tijd", "Time"),
      points: s => s.intervals.map(b => ({ height: b.height, value: b.seconds })),
      target: s => s.target,
      note: (p, s) => p.length === 60 && mean(p.map(x => x.value)) < s.target / 2 ? t("Het netwerk is nog aan het opstarten: blokken komen te snel, dus minen wordt automatisch moeilijker.", "The network is still starting up: blocks come too fast, so mining gets harder automatically.") : "",
      headline: (p, s) => [time(mean(p.map(x => x.value))), t(`gemiddeld over de laatste ${p.length} blokken; het doel is ${time(s.target)}`, `average of the last ${p.length} blocks; the target is ${time(s.target)}`)],
    },
    paytime: {
      seconds: true, format: time, column: () => t("Wachttijd", "Waiting time"),
      points: s => s.payments.map(b => ({ height: b.height, value: b.seconds, count: b.count })),
      headline: p => {
        const count = p.reduce((a, b) => a + b.count, 0);
        return [time(p.reduce((a, b) => a + b.value * b.count, 0) / count), t(`gemiddeld tot in een blok, over ${number(count)} gemeten ${count === 1 ? "betaling" : "betalingen"}`, `average until in a block, over ${number(count)} measured ${count === 1 ? "payment" : "payments"}`)];
      },
    },
    power: {
      line: true, format: power, column: () => t("Rekenkracht", "Computing power"),
      points: s => s.hashrate.map(b => ({ height: b.height, value: b.rate })),
      headline: p => [power(p.at(-1).value), t("geschat uit de laatste 30 blokken, voor alle miners samen", "estimated from the last 30 blocks, for all miners together")],
    },
    schedule: {
      ...ahead, points: s => s.schedule.map(b => ({ height: b.height, value: b.lead })),
      headline: p => [lead(p.at(-1).value), t("bij het laatste blok, tegenover één blok per 20 seconden sinds blok 1", "at the latest block, compared with one block per 20 seconds since block 1")],
    },
    difficulty: {
      line: true, format: attempts, column: () => t("Pogingen", "Attempts"),
      points: s => s.schedule.map(b => ({ height: b.height, value: b.work })),
      headline: (p, s) => [attempts(p.at(-1).value), harder(p.at(-1).value, s.start_work) + hardest(s)],
    },
  };

  const drawn = {}; // which chart is where
  const leaves = {}; // hides the value that is shown in a chart
  const data = {};
  function draw(id) {
    if (drawn[id].per) return drawCandles(id);
    const chart = drawn[id], stats = data[id], box = document.getElementById(id), points = chart.points(stats), seen = points.filter(p => p.value !== null);
    const plot = box.querySelector(".plot");
    plot.hidden = !seen.length;
    const width = Math.floor(plot.clientWidth);
    const [big, small] = seen.length ? chart.headline(points, stats) : ["–", t("Nog niets gemeten.", "Nothing measured yet.")];
    box.querySelector(".big").textContent = big;
    box.querySelector(".small").textContent = small;
    box.querySelector(".note").textContent = seen.length && chart.note?.(points, stats) || "";
    box.querySelector("details").hidden = !seen.length;
    plot.replaceChildren();
    if (!seen.length || !width) return;

    const target = chart.target?.(stats);
    const highest = Math.max(...seen.map(p => p.value), target || 0, chart.seconds ? 10 : chart.signed ? 0 : chart.least ?? 1);
    const lowest = chart.signed ? Math.min(0, ...seen.map(p => p.value)) : 0;
    const clipped = chart.seconds && highest > CLIP;
    const every = chart.signed ? LEADS.find(s => (highest - lowest) / s <= 4) || Math.ceil((highest - lowest) / 4 / 8640000) * 8640000 : chart.whole ? Math.max(1, step(highest)) : step(clipped ? CLIP : highest, chart.seconds);
    const max = Math.ceil((clipped ? CLIP : highest) / every) * every || (chart.signed && lowest ? 0 : every), min = Math.floor(lowest / every) * every;
    if (clipped) box.querySelector(".small").textContent += t(`. Staven stoppen bij ${time(max)}`, `. Bars stop at ${time(max)}`);
    const inner = width - LEFT - 8, bottom = HEIGHT - BOTTOM;
    const y = value => bottom - (Math.min(value, max) - min) / (max - min) * (bottom - TOP);
    const slot = inner / (chart.line ? Math.max(points.length - 1, 1) : points.length);
    const x = i => LEFT + (chart.line ? i * slot : (i + .5) * slot);

    const svg = node("svg", { viewBox: `0 0 ${width} ${HEIGHT}`, width, height: HEIGHT, tabindex: 0, role: "img" }, null);
    svg.setAttribute("aria-label", `${box.querySelector("h2, h3").innerText}: ${big}, ${small}`);
    for (let value = min; value <= max; value += every) {
      node("line", { x1: LEFT, x2: width - 8, y1: y(value), y2: y(value), class: value ? "grid" : "axis" }, svg);
      node("text", { x: LEFT - 8, y: y(value) + 4, "text-anchor": "end" }, svg, (chart.axis || chart.format)(value));
    }
    const label = chart.label || (p => p.time ? period(p, stats.step) : `${t("blok", "block")} ${number(p.height)}`);
    const edge = p => p.time ? clock(p.time, stats.step) : label(p);
    node("text", { x: LEFT, y: HEIGHT - 5 }, svg, edge(points[0]));
    if (points.length > 1) node("text", { x: width - 8, y: HEIGHT - 5, "text-anchor": "end" }, svg, edge(points.at(-1)));
    if (points.length > 20) for (const i of width > 440 ? [1, 2, 3].map(k => Math.round(points.length * k / 4)) : [points.length >> 1]) node("text", { x: x(i), y: HEIGHT - 5, "text-anchor": "middle" }, svg, edge(points[i]));

    const marks = [];
    if (chart.line) {
      const from = points.findIndex(p => p.value !== null), path = points.map((p, i) => i < from ? "" : `${i > from ? "L" : "M"}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(""); // before the first block there is no line
      node("path", { d: `${path}L${x(points.length - 1)} ${y(0)}L${x(from)} ${y(0)}Z`, class: "area" }, svg);
      node("path", { d: path, class: "line" }, svg);
    } else {
      const wide = Math.min(24, Math.max(1, slot - 2));
      points.forEach((p, i) => {
        if (!p.value) { marks.push(null); return; } // nothing to draw, but you can still read it
        const h = Math.max(1, bottom - y(p.value)), r = Math.min(4, wide / 2, h);
        marks.push(node("path", { class: "bar", d: `M${x(i) - wide / 2} ${bottom}v${r - h}q0 ${-r} ${r} ${-r}h${wide - 2 * r}q${r} 0 ${r} ${r}v${h - r}z` }, svg));
      });
    }
    if (target) {
      node("line", { x1: LEFT, x2: width - 8, y1: y(target), y2: y(target), class: "target" }, svg);
      node("text", { x: width - 8, y: y(target) - 5, "text-anchor": "end", class: "name" }, svg, `${t("doel", "target")} ${time(target)}`);
    }
    const hair = node("line", { y1: TOP, y2: bottom, class: "hair", visibility: "hidden" }, svg);
    const dot = chart.line ? node("circle", { r: 4, class: "dot", cx: x(points.length - 1), cy: y(points.at(-1).value) }, svg) : null;
    const tip = document.createElement("div");
    tip.className = "tip";
    tip.hidden = true;
    const value = document.createElement("b"), where = document.createElement("span");
    tip.append(value, where);
    plot.append(svg, tip);

    let at = points.length - 1;
    const pick = i => {
      marks[at]?.classList.remove("on");
      at = Math.max(0, Math.min(points.length - 1, i));
      marks[at]?.classList.add("on");
      const p = points[at];
      value.textContent = p.tip || (p.value === null ? p.none : chart.format(p.value));
      where.textContent = label(p) + (p.more ? `, ${p.more}` : "") + (p.count ? `, ${number(p.count)} ${p.count === 1 ? t("betaling", "payment") : t("betalingen", "payments")}` : "") + (target ? `, ${t("doel", "target")} ${time(target)}` : "");
      tip.hidden = false;
      tip.style.left = Math.max(0, Math.min(width - tip.offsetWidth, x(at) - tip.offsetWidth / 2)) + "px";
      if (dot) {
        for (const [key, v] of [["x1", x(at)], ["x2", x(at)], ["visibility", "visible"]]) hair.setAttribute(key, v);
        dot.setAttribute("cx", x(at));
        dot.setAttribute("cy", y(p.value ?? 0));
      }
    };
    const leave = () => {
      marks[at]?.classList.remove("on");
      tip.hidden = true;
      hair.setAttribute("visibility", "hidden");
      dot?.setAttribute("cx", x(points.length - 1));
      dot?.setAttribute("cy", y(points.at(-1).value));
    };
    const point = e => {
      const px = e.clientX - svg.getBoundingClientRect().left - LEFT;
      pick(chart.line ? Math.round(px / slot) : Math.floor(px / slot));
    };
    svg.addEventListener("pointerdown", point);
    svg.addEventListener("pointermove", point);
    svg.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") leave(); });
    svg.addEventListener("focus", () => { if (tip.hidden) pick(points.length - 1); });
    svg.addEventListener("blur", leave);
    leaves[id] = leave;
    svg.addEventListener("keydown", e => {
      const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (move) { e.preventDefault(); pick(at + move); }
    });

    const table = document.createElement("table"), row = (cells, kind) => {
      const tr = table.insertRow();
      for (const text of cells) { const c = document.createElement(kind); c.textContent = text; tr.append(c); }
    };
    row([chart.first ? chart.first() : points[0].time ? t("Vanaf", "From") : t("Blok", "Block"), chart.column(), ...(id === "paytime" ? [t("Betalingen", "Payments")] : [])], "th");
    for (const p of chart.first ? points : [...points].reverse()) row([p.time ? new Date(p.time * 1000).toLocaleString(root.lang === "nl" ? "nl-BE" : "en-GB", { dateStyle: "short", timeStyle: "short" }) : number(p.height), p.tip || (p.value === null ? "–" : chart.format(p.value)), ...(id === "paytime" ? [number(p.count)] : [])], "td");
    box.querySelector(".scroll").replaceChildren(table);
  }

  // --- The price of a token: candles over time ---
  const RIGHT = 74, TICKS = [300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 432000, 864000, 1728000, 2592000, 5184000, 7776000, 15552000, 31536000];
  const moment = (seconds, options) => new Date(seconds * 1000).toLocaleString(root.lang === "nl" ? "nl-BE" : "en-GB", options);
  /** One candle for each part of the period. Without a change the price stays where it was. */
  const fill = ({ start, step, count, before, candles }, per) => {
    const found = new Map(candles.map(c => [c.time, c])), list = [];
    let last = before;
    for (let i = 0; i < count; ++i) {
      const time = start + i * step, c = found.get(time);
      if (c) last = c.close;
      list.push(last === null ? null : { time, changed: Boolean(c), volume: (c ? c.volume : 0) / 1e8, ...Object.fromEntries(["open", "high", "low", "close"].map(k => [k, (c ? c[k] : last) * per])) });
    }
    return list;
  };
  function drawCandles(id) {
    const chart = drawn[id], prices = data[id], box = document.getElementById(id), list = fill(prices, chart.per), seen = list.filter(Boolean), { start, step, count } = prices;
    const plot = box.querySelector(".plot"), width = Math.floor(plot.clientWidth), VOLUME = 64, height = (width < 500 ? 270 : 340) + VOLUME, bottom = height - BOTTOM - VOLUME, inner = width - RIGHT;
    const first = seen[0], last = seen.at(-1), change = last ? (last.close / first.open - 1) * 100 : 0, signed = v => (v > 0 ? "+" : v < 0 ? "−" : "") + number(Math.abs(v), Math.abs(v) < 1000 ? 1 : 0) + "%";
    box.querySelector(".big").textContent = chart.big;
    box.querySelector(".small").textContent = last ? chart.small(chart.format(last.close), signed(change), time(step)) : "";
    const most = Math.max(0, ...seen.map(c => c.volume)), much = v => v >= 100 || v === 0 ? number(v, 0) : v >= 1 ? number(v, 2) : chart.format(v);
    box.querySelector(".volume").textContent = last ? chart.volume(much(seen.reduce((sum, c) => sum + c.volume, 0))) : "";
    plot.replaceChildren();
    if (!last || !width) return;

    let high = Math.max(...seen.map(c => c.high)), low = Math.min(...seen.map(c => c.low));
    // The pool rounds in whole units, so a price can move by almost nothing. That is no change, and no reason to zoom in.
    const same = (a, b) => Math.abs(a - b) <= b * 1e-6, room = Math.max((high - low) * .08, high * .005);
    high += room;
    low = Math.max(0, low - room);
    const rough = (high - low) / 5, ten = 10 ** Math.floor(Math.log10(rough)), every = [1, 2, 5, 10].map(n => n * ten).find(s => s >= rough), places = Math.max(0, -Math.floor(Math.log10(every) + 1e-9));
    const y = value => TOP + (high - value) / (high - low) * (bottom - TOP), x = seconds => (seconds - start) / (count * step) * inner, slot = inner / count;
    const svg = node("svg", { viewBox: `0 0 ${width} ${height}`, width, height, tabindex: 0, role: "img" }, null);
    svg.setAttribute("aria-label", `${box.querySelector("h2").innerText}: ${box.querySelector(".small").textContent}`);

    const at = y(last.close);
    for (let n = Math.ceil(low / every); n * every <= high; ++n) {
      const value = n * every;
      node("line", { x1: 0, x2: inner, y1: y(value), y2: y(value), class: "grid" }, svg);
      if (Math.abs(y(value) - at) > 17) node("text", { x: inner + 9, y: y(value) + 4 }, svg, number(value, places));
    }
    // The hours and days are those of the reader.
    const zone = -new Date(start * 1000).getTimezoneOffset() * 60, apart = TICKS.find(s => s / step * slot >= 74) || TICKS.at(-1);
    for (let when = Math.ceil((start + zone) / apart) * apart - zone; when < start + count * step; when += apart) {
      const px = x(when), midnight = (when + zone) % 86400 === 0;
      node("line", { x1: px, x2: px, y1: TOP, y2: height - BOTTOM, class: "grid" }, svg);
      if (px > 20 && px < inner - 16) node("text", { x: px, y: height - 6, "text-anchor": "middle", class: midnight && apart < 86400 ? "name" : "" }, svg, moment(when, midnight ? apart > 2592000 ? { month: "short", year: "numeric" } : { day: "numeric", month: "short" } : { hour: "2-digit", minute: "2-digit" }));
    }

    const wide = Math.min(16, Math.max(1.5, slot * .68)), middle = i => (i + .5) * slot;
    list.forEach((c, i) => {
      if (!c) return;
      const kind = !c.changed || same(c.open, c.close) && same(c.high, c.low) ? "flat" : c.close >= c.open ? "up" : "down", top = y(Math.max(c.open, c.close)), tall = Math.max(1.5, y(Math.min(c.open, c.close)) - top);
      if (kind !== "flat") node("line", { x1: middle(i), x2: middle(i), y1: y(c.high), y2: y(c.low), class: "wick " + kind }, svg);
      node("rect", { x: middle(i) - wide / 2, y: kind === "flat" ? top - .75 : top, width: wide, height: kind === "flat" ? 1.5 : tall, class: "candle " + kind }, svg);
    });
    // How much was swapped has a scale of its own, below the price.
    const base = height - BOTTOM, room2 = VOLUME - 22;
    node("line", { x1: 0, x2: inner, y1: base, y2: base, class: "axis" }, svg);
    node("text", { x: 2, y: bottom + 16, class: "name" }, svg, t("Volume", "Volume"));
    if (most) node("text", { x: inner + 9, y: base - room2 + 5 }, svg, much(most));
    list.forEach((c, i) => {
      if (c?.volume) { const tall = Math.max(2, c.volume / most * room2); node("rect", { x: middle(i) - wide / 2, y: base - tall, width: wide, height: tall, class: "volume" }, svg); }
    });
    const side = last.close >= first.open ? "up" : "down";
    node("line", { x1: 0, x2: inner, y1: at, y2: at, class: "now " + side }, svg);
    node("rect", { x: inner + 2, y: at - 11, width: RIGHT - 2, height: 22, rx: 5, class: "candle " + side }, svg);
    node("text", { x: inner + 9, y: at + 4, class: "tag" }, svg, chart.format(last.close));

    const hair = node("line", { y1: TOP, y2: height - BOTTOM, class: "hair", visibility: "hidden" }, svg), tip = document.createElement("div"), main = document.createElement("b"), rest = document.createElement("span"), traded = document.createElement("span"), where = document.createElement("span");
    tip.className = "tip";
    tip.hidden = true;
    tip.append(main, rest, traded, where);
    plot.append(svg, tip);
    const from = list.indexOf(first);
    let picked = count - 1;
    const pick = i => {
      picked = Math.max(from, Math.min(count - 1, i));
      const c = list[picked], f = chart.format;
      main.textContent = f(c.close) + " VGLM" + (c.changed ? ` (${signed((c.close / c.open - 1) * 100)})` : "");
      rest.textContent = c.changed ? `${t("Open", "Open")} ${f(c.open)} · ${t("Hoog", "High")} ${f(c.high)} · ${t("Laag", "Low")} ${f(c.low)}` : t("Geen verandering", "No change");
      traded.textContent = `${t("Volume", "Volume")} ${much(c.volume)} VGLM`;
      where.textContent = moment(c.time, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + t(", tijdens ", ", during ") + time(step);
      tip.hidden = false;
      tip.style.left = Math.max(0, Math.min(width - tip.offsetWidth, middle(picked) - tip.offsetWidth / 2)) + "px";
      for (const [key, v] of [["x1", middle(picked)], ["x2", middle(picked)], ["visibility", "visible"]]) hair.setAttribute(key, v);
    };
    const leave = () => { tip.hidden = true; hair.setAttribute("visibility", "hidden"); };
    const point = e => pick(Math.floor((e.clientX - svg.getBoundingClientRect().left) / slot));
    svg.addEventListener("pointerdown", point);
    svg.addEventListener("pointermove", point);
    svg.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") leave(); });
    svg.addEventListener("focus", () => { if (tip.hidden) pick(count - 1); });
    svg.addEventListener("blur", leave);
    leaves[id] = leave;
    svg.addEventListener("keydown", e => {
      const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (move) { e.preventDefault(); pick(picked + move); }
    });

    const table = document.createElement("table"), row = (cells, kind) => { const tr = table.insertRow(); for (const text of cells) { const c = document.createElement(kind); c.textContent = text; tr.append(c); } };
    row([t("Vanaf", "From"), t("Open", "Open"), t("Hoog", "High"), t("Laag", "Low"), t("Slot", "Close"), t("Volume, VGLM", "Volume, VGLM")], "th");
    for (const c of seen.filter(c => c.changed).reverse()) row([moment(c.time, { dateStyle: "short", timeStyle: "short" }), ...["open", "high", "low", "close"].map(k => chart.format(c[k])), much(c.volume)], "td");
    box.querySelector(".scroll").replaceChildren(table);
  }

  const all = () => { for (const id of Object.keys(data)) if (document.getElementById(id)) draw(id); };
  /** The transactions of the last 14 days, on the first page of the explorer. */
  window.showDays = stats => window.showChart("days", inTime.count, stats, true);
  /** Draw a chart in the element with this id, or draw it again with other data. */
  window.showChart = (id, chart, values, force = false) => {
    // A reader who is looking at a value keeps the chart as it is.
    if (!force && document.querySelector(`#${id} .tip:not([hidden]), #${id} details[open]`)) return;
    drawn[id] = chart;
    data[id] = values;
    draw(id);
  };
  document.addEventListener("language", all);
  document.addEventListener("pointerdown", e => {
    for (const [id, leave] of Object.entries(leaves)) if (!document.querySelector(`#${id} .plot`)?.contains(e.target)) leave();
  });
  let width = 0;
  addEventListener("resize", () => { if (innerWidth !== width) { width = innerWidth; all(); } });
  const place = document.querySelector(".charts[data-range]");
  if (place) {
    const load = async force => {
      const range = place.dataset.range;
      try {
        const stats = await api(range === "blocks" ? "stats" : "network?range=" + range), list = range === "blocks" ? charts : inTime;
        if (range !== place.dataset.range) return; // the reader chose another one in the meantime
        for (const id of Object.keys(inTime)) if (document.getElementById(id)) window.showChart(id, list[id], stats, force === true);
      } catch { /* the text above the charts says that the node does not answer */ }
    };
    place.addEventListener("range", () => load(true));
    load();
    setInterval(load, 15000);
  }
}
