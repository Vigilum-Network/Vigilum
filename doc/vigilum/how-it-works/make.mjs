// Makes how-vigilum-works.html. The numbers of the issuance are calculated here with the rule of src/consensus/issuance.cpp.
import fs from "fs";
const PER_YEAR = 1577880n, MAX = 5400000000000000n;
const total = r => { let t = 0n; for (let y = 0; y < 54; y++) { t += r * PER_YEAR; r = r * 96n / 100n; } return t; };
let lo = 1n, hi = 10n ** 9n; while (lo < hi) { const m = (lo + hi + 1n) / 2n; if (total(m) <= MAX) lo = m; else hi = m - 1n; }
const years = []; let r = lo, sum = 0n;
for (let y = 1; y <= 54; y++) { const n = r * PER_YEAR + (y === 54 ? MAX - total(lo) : 0n); sum += n; years.push({ y, r, n, sum }); r = r * 96n / 100n; }
if (sum !== MAX || lo !== 153866842n) throw Error("issuance " + lo + " " + sum);
const coins = v => (v / 100000000n).toString().replace(/\B(?=(\d{3})+$)/g, ",");
const round = v => coins(v + 50000000n);
const W = 640, H = 190, L = 44, B = 24, T = 12, top = 2500000, bw = (W - L) / 54;
const Y = v => T + (H - T - B) * (1 - v / top);
let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="New coins per year: ${round(years[0].n)} in year 1, falling 4% each year to ${round(years[53].n)} in year 54, then none.">`;
for (const g of [0, 1, 2]) svg += `<line x1="${L}" x2="${W}" y1="${Y(g * 1e6)}" y2="${Y(g * 1e6)}" class="${g ? "grid" : "axis"}"/><text x="${L - 6}" y="${Y(g * 1e6) + 3}" text-anchor="end">${g ? g + "M" : "0"}</text>`;
for (const { y, n } of years) { const v = Number(n / 100000000n); svg += `<path d="M${L + (y - 1) * bw + 1},${Y(0)}V${Y(v) + 2}q0,-2 2,-2h${bw - 6}q2,0 2,2V${Y(0)}z" class="bar"/>`; }
for (const y of [1, 10, 20, 30, 40, 54]) svg += `<text x="${L + (y - .5) * bw}" y="${H - 8}" text-anchor="middle">${y}</text>`;
svg += `<text x="${L + 1.6 * bw}" y="${Y(2427834) + 4}" class="lab">Year 1: ${round(years[0].n)} VGLM</text><text x="${W}" y="${Y(278994) - 22}" text-anchor="end" class="lab">Year 54: ${round(years[53].n)} VGLM</text></svg>`;
const table = [1, 2, 10, 20, 30, 40, 54].map(y => { const q = years[y - 1]; const s = ((q.r + 5000n) / 10000n).toString().padStart(5, "0"); return `<tr><td>${y}</td><td>${s.slice(0, -4)}.${s.slice(-4)}</td><td>${round(q.n)}</td><td>${round(q.sum)}</td></tr>`; }).join("");
const page = fs.readFileSync("text.html", "utf8").replace("{{CHART}}", svg).replace("{{TABLE}}", table);
if (page.includes("{{")) throw Error("placeholder");
fs.writeFileSync("how-vigilum-works.html", page);
// The same text as a page of the website, that has its own header, footer and style. Its rules allow no style in the page.
const body = page.slice(page.indexOf("</div></div>") + 12, page.indexOf("</body>")).trim().replace(/ style="[^"]*"/g, "").replace(/<table[\s\S]*?<\/table>/g, t => `<div class="scroll">${t}</div>`);
const [, title, under] = page.match(/<h1>(.*?)<\/h1><p>(.*?)<\/p>/);
const head = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,viewport-fit=cover"><meta name="theme-color" content="#020a18"><link rel="icon" href="/icon.png"><link rel="stylesheet" href="/style.css"><script src="/site.js"></script><title>${title}</title><meta name="description" content="The rules of Vigilum in plain language: mining, coins and fees, signatures, tokens, voting and risks."></head><body>`;
fs.writeFileSync("../../../contrib/vigilum/web/static/document.html", `${head}
<!-- header -->
<main><section class="band doc"><div class="in"><h1>${title}</h1><p class="mute">${under}</p>
${body}</div></section></main>
<!-- footer -->
</body></html>
`);
console.log(table.replace(/<\/tr>/g, "\n").replace(/<[^>]+>/g, " "));
