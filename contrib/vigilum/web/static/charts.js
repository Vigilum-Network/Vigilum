"use strict";
// Draws charts. On the front page: three of the network. Every value is also in a table below its chart.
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
  const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
  const step = (max, seconds) => {
    if (seconds) return [5, 10, 20, 30, 60, 120, 180, 300].find(s => max / s <= 4) || 600;
    const ten = 10 ** Math.floor(Math.log10(max / 3 || 1));
    return [1, 2, 5, 10].map(n => n * ten).find(s => max / s <= 4);
  };

  const charts = {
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
  };

  const leaves = {}; // hides the value that is shown in a chart
  const data = {};
  function draw(id) {
    const chart = charts[id], stats = data[id], box = document.getElementById(id), points = chart.points(stats);
    const plot = box.querySelector(".plot"), width = Math.floor(plot.clientWidth);
    const [big, small] = points.length ? chart.headline(points, stats) : ["–", t("Nog niets gemeten.", "Nothing measured yet.")];
    box.querySelector(".big").textContent = big;
    box.querySelector(".small").textContent = small;
    box.querySelector(".note").textContent = points.length && chart.note?.(points, stats) || "";
    box.querySelector("details").hidden = !points.length;
    plot.replaceChildren();
    if (!points.length || !width) return;

    const target = chart.target?.(stats);
    const highest = Math.max(...points.map(p => p.value), target || 0, chart.seconds ? 10 : chart.least ?? 1);
    const clipped = chart.seconds && highest > CLIP;
    const every = step(clipped ? CLIP : highest, chart.seconds);
    const max = Math.ceil((clipped ? CLIP : highest) / every) * every;
    if (clipped) box.querySelector(".small").textContent += t(`. Staven stoppen bij ${time(max)}`, `. Bars stop at ${time(max)}`);
    const inner = width - LEFT - 8, bottom = HEIGHT - BOTTOM;
    const y = value => bottom - Math.min(value, max) / max * (bottom - TOP);
    const slot = inner / (chart.line ? Math.max(points.length - 1, 1) : points.length);
    const x = i => LEFT + (chart.line ? i * slot : (i + .5) * slot);

    const svg = node("svg", { viewBox: `0 0 ${width} ${HEIGHT}`, width, height: HEIGHT, tabindex: 0, role: "img" }, null);
    svg.setAttribute("aria-label", `${box.querySelector("h2, h3").innerText}: ${big}, ${small}`);
    for (let value = 0; value <= max; value += every) {
      node("line", { x1: LEFT, x2: width - 8, y1: y(value), y2: y(value), class: value ? "grid" : "axis" }, svg);
      node("text", { x: LEFT - 8, y: y(value) + 4, "text-anchor": "end" }, svg, chart.format(value));
    }
    const label = p => `${t("blok", "block")} ${number(p.height)}`;
    node("text", { x: LEFT, y: HEIGHT - 5 }, svg, label(points[0]));
    if (points.length > 1) node("text", { x: width - 8, y: HEIGHT - 5, "text-anchor": "end" }, svg, label(points.at(-1)));

    const marks = [];
    if (chart.line) {
      const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join("");
      node("path", { d: `${path}L${x(points.length - 1)} ${bottom}L${LEFT} ${bottom}Z`, class: "area" }, svg);
      node("path", { d: path, class: "line" }, svg);
    } else {
      const wide = Math.min(24, Math.max(1, slot - 2));
      points.forEach((p, i) => {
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
      value.textContent = chart.format(p.value);
      where.textContent = label(p) + (p.count ? `, ${number(p.count)} ${p.count === 1 ? t("betaling", "payment") : t("betalingen", "payments")}` : "") + (target ? `, ${t("doel", "target")} ${time(target)}` : "");
      tip.hidden = false;
      tip.style.left = Math.max(0, Math.min(width - tip.offsetWidth, x(at) - tip.offsetWidth / 2)) + "px";
      if (dot) {
        for (const [key, v] of [["x1", x(at)], ["x2", x(at)], ["visibility", "visible"]]) hair.setAttribute(key, v);
        dot.setAttribute("cx", x(at));
        dot.setAttribute("cy", y(p.value));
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
    row([t("Blok", "Block"), chart.column(), ...(id === "paytime" ? [t("Betalingen", "Payments")] : [])], "th");
    for (const p of [...points].reverse()) row([number(p.height), chart.format(p.value), ...(id === "paytime" ? [number(p.count)] : [])], "td");
    box.querySelector(".scroll").replaceChildren(table);
  }

  const all = () => { for (const id of Object.keys(data)) if (document.getElementById(id)) draw(id); };
  /** Draw a chart in the element with this id, or draw it again with other data. */
  window.showChart = (id, chart, values) => {
    // A reader who is looking at a value keeps the chart as it is.
    if (document.querySelector(`#${id} .tip:not([hidden]), #${id} details[open]`)) return;
    charts[id] = chart;
    data[id] = values;
    draw(id);
  };
  document.addEventListener("language", all);
  document.addEventListener("pointerdown", e => {
    for (const [id, leave] of Object.entries(leaves)) if (!document.querySelector(`#${id} .plot`)?.contains(e.target)) leave();
  });
  let width = 0;
  addEventListener("resize", () => { if (innerWidth !== width) { width = innerWidth; all(); } });
  if (document.getElementById("blocktime")) {
    const load = async () => {
      try {
        const stats = await api("stats");
        for (const id of Object.keys(charts)) window.showChart(id, charts[id], stats);
      } catch { /* the text above the charts says that the node does not answer */ }
    };
    load();
    setInterval(load, 15000);
  }
}
