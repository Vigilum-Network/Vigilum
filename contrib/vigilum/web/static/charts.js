"use strict";
// Draws charts. On the pages about the network: over time, or for each block. Every value is also in a table below its chart.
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
  const power = rate => {
    let unit = 0;
    while (rate >= 1000 && unit < 5) { rate /= 1000; ++unit; }
    return `${number(rate, unit && rate < 100 ? 1 : 0)} ${["H/s", "kH/s", "MH/s", "GH/s", "TH/s", "PH/s"][unit]}`;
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
      headline: (p, s) => { const now = p.findLast(x => x.value !== null).value; return [attempts(now), harder(now, s.start_work)]; },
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
      headline: (p, s) => [attempts(p.at(-1).value), harder(p.at(-1).value, s.start_work)],
    },
  };

  const drawn = {}; // which chart is where
  const leaves = {}; // hides the value that is shown in a chart
  const data = {};
  function draw(id) {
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

  const all = () => { for (const id of Object.keys(data)) if (document.getElementById(id)) draw(id); };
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
