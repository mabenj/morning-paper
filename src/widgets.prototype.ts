// PROTOTYPE, throwaway: round three of the paper page, on top of Skim as it is in page.ts.
// Question: with the news set in a Times-like serif, what should the weather, electricity and markets widgets look like?
// Three variants switched with ?variant= and the bar at the bottom: a Cards, b Hero, c Your day. "now" is the live page.
// The widgets want hourly figures the saved paper doesn't keep, so the prototype reads today's from FMI and sahkotin.fi.
// Run with `bun run prototype`. Not used by the app; the winner gets rewritten into page.ts and feeds.ts.
import type { OwnerView, PaperView } from "./page";
import { renderPaper } from "./page";

const esc = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const minus = (text: string) => text.replace(/(^|[\s(…])-(?=\d)/g, "$1−");

type Paper = PaperView & { id: number };

// ─── Live hourly figures (what production would have to save with the paper) ───

export type Live = {
  hours: { hour: number; temp: number; symbol: number; precip: number }[]; prices: (number | null)[]; quarters: number[];
  roads: { hour: number; level: number; surface: string }[] | null;
};

const UA = { headers: { "user-agent": "morning-paper/0.1 (prototype)" } };
const local = (date: string, hour: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y!, m! - 1, d!, hour);
};

export async function readLive(date: string): Promise<Live> {
  const live: Live = { hours: [], prices: Array(24).fill(null), quarters: [], roads: null };
  try {
    const url =
      "https://opendata.fmi.fi/wfs?service=WFS&version=2.0.0&request=getFeature" +
      "&storedquery_id=fmi::forecast::edited::weather::scandinavia::point::simple&place=Turku" +
      `&starttime=${local(date, 6).toISOString()}&endtime=${local(date, 23).toISOString()}&timestep=60&parameters=Temperature,WeatherSymbol3,Precipitation1h`;
    const xml = await (await fetch(url, UA)).text();
    const byTime = new Map<string, Record<string, number>>();
    const re = /<BsWfs:Time>([^<]+)<\/BsWfs:Time>\s*<BsWfs:ParameterName>([^<]+)<\/BsWfs:ParameterName>\s*<BsWfs:ParameterValue>([^<]+)<\/BsWfs:ParameterValue>/g;
    for (const [, t, name, v] of xml.matchAll(re)) if (!Number.isNaN(Number(v))) byTime.set(t!, { ...byTime.get(t!), [name!]: Number(v) });
    live.hours = [...byTime]
      .filter(([, p]) => p.Temperature !== undefined)
      .map(([t, p]) => ({ hour: new Date(t).getHours(), temp: p.Temperature!, symbol: p.WeatherSymbol3 ?? 3, precip: p.Precipitation1h ?? 0 }));
  } catch (e) { console.log("PROTOTYPE: no FMI hours", e); }
  try {
    const body = await (await fetch(`https://sahkotin.fi/prices?quarter&fix&vat&start=${local(date, 0).toISOString()}&end=${local(date, 24).toISOString()}`, UA)).json();
    const byHour = Array.from({ length: 24 }, () => [] as number[]);
    for (const p of body.prices as { date: string; value: number }[]) byHour[new Date(p.date).getHours()]!.push(p.value);
    live.quarters = (body.prices as { value: number }[]).map((p) => p.value);
    live.prices = byHour.map((l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null));
  } catch (e) { console.log("PROTOTYPE: no prices", e); }
  try {
    // Fintraffic's road weather forecasts for the road sections around Turku: now, +2 h, +4 h, +6 h and +12 h.
    const url = "https://tie.digitraffic.fi/api/weather/v2/forecast-sections/forecasts?xMin=22.1&yMin=60.4&xMax=22.4&yMax=60.52";
    const body = await (await fetch(url, { headers: { "Digitraffic-User": "morning-paper/0.1 (prototype)" } })).json();
    const LEVEL: Record<string, number> = { NORMAL_CONDITION: 0, POOR_CONDITION: 1, EXTREMELY_POOR_CONDITION: 2 };
    live.roads = (body.forecastSections as { forecasts: { time: string; overallRoadCondition?: string; roadCondition?: string }[] }[])
      .flatMap((section) => section.forecasts)
      .filter((f) => f.overallRoadCondition! in LEVEL)
      .map((f) => ({ hour: new Date(f.time).getHours(), level: LEVEL[f.overallRoadCondition!]!, surface: f.roadCondition ?? "" }));
  } catch (e) { console.log("PROTOTYPE: no road conditions", e); }
  return live;
}

// ─── What the widgets show ───

type Sky = "sun" | "partly" | "cloud" | "rain" | "snow";
const skyOf = (words: string): Sky =>
  /snow|sleet/.test(words) ? "snow" : /rain|shower|thunder/.test(words) ? "rain" : /partly/.test(words) ? "partly" : /clear/.test(words) ? "sun" : "cloud";
const skyOfSymbol = (s: number): Sky =>
  s === 1 ? "sun" : s === 2 ? "partly" : (s >= 41 && s <= 53) || s >= 71 && s <= 83 ? "snow" : (s >= 21 && s <= 33) || (s >= 61 && s <= 64) ? "rain" : "cloud";

function model(paper: Paper, live: Live) {
  const w = paper.lines?.weather?.brief;
  const s = paper.lines?.spot?.brief;
  const parts = (w?.under[0] ?? "").split(", ");
  const [low, high] = (w?.figure.match(/(-?\d+)…(-?\d+)/)?.slice(1) ?? ["", ""]).map((t) => minus(t));
  const now = new Date();
  const isToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}` === paper.date;
  const nowHour = isToday ? now.getHours() : null;
  const nowTemp = live.hours.find((h) => h.hour === nowHour)?.temp;
  const marketsText = paper.lines?.markets?.text ?? "";
  // "Friday 27 November" → "Fri 27 Nov"
  const closeOn = (marketsText.match(/close on ([^:]+):/)?.[1] ?? "").replace(/^(\w{3})\w* (\d+) (\w{3})\w*$/, "$1 $2 $3");
  const markets = marketsText.replace(/^[^:]*: /, "").split(" · ").flatMap((part) => {
    const m = part.match(/^(.+?) ([\d,.]+) ([+-][\d.]+%)(.*)$/);
    if (!m) return [];
    const name = m[1] === "OMX Helsinki 25" ? "OMXH25" : m[1]!;
    return [{ name, full: m[1]!, value: m[2]!, change: minus(m[3]!), up: !m[3]!.startsWith("-"), note: m[4]!.replace(/[()]/g, "").trim() }];
  });
  const prices = live.prices;
  const known = prices.flatMap((p, h) => (p === null ? [] : [{ h, p }]));
  const cheapest = known.length ? known.reduce((a, b) => (b.p < a.p ? b : a)) : null;
  const dearest = known.length ? known.reduce((a, b) => (b.p > a.p ? b : a)) : null;
  const avg = s ? Number(s.figure) : NaN;
  const hh = (h: number) => String(h).padStart(2, "0");
  return {
    place: w?.label ?? "Weather", low, high, conditions: parts[0] ?? "", detail: parts.slice(1).join(", "),
    sky: skyOf(parts[0] ?? ""), hours: live.hours, nowHour, nowTemp,
    avg: s?.figure ?? "—", avgN: avg, range: s?.under[1]?.split(", dearest ")[0] ?? "", dearSpan: s?.under[1]?.split(", dearest ")[1] ?? "",
    level: Number.isNaN(avg) ? "" : avg < 5 ? "Cheap" : avg <= 15 ? "Normal" : "Pricey",
    prices, quarters: live.quarters, cheapest, dearest, nowPrice: nowHour === null ? null : prices[nowHour] ?? null, hh,
    markets, closeOn,
    precip: precipLine(live.hours), daylight: daylight(paper.date), roads: roadsLine(live.roads), flag: flagDay(paper.date),
  };
}
type M = ReturnType<typeof model>;

// ─── Drawing ───

const CLOUD = "M7 17h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.3 10.35 3.4 3.4 0 0 0 7 17z";
function icon(sky: Sky, size = 24) {
  const sun = (cx: number, cy: number, r: number) =>
    `<circle cx="${cx}" cy="${cy}" r="${r}"/>` +
    [0, 45, 90, 135, 180, 225, 270, 315].map((a) => {
      const c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180);
      return `<path d="M${cx + c * (r + 2)} ${cy + s * (r + 2)}L${cx + c * (r + 3.6)} ${cy + s * (r + 3.6)}"/>`;
    }).join("");
  const body = {
    sun: sun(12, 12, 4.2),
    partly: `${sun(8.5, 8.5, 3)}<path d="${CLOUD}" transform="translate(2 1.5) scale(.88)" fill="var(--icon-bg, transparent)"/>`,
    cloud: `<path d="${CLOUD}"/>`,
    rain: `<path d="${CLOUD}" transform="translate(0 -3)"/><path d="M9 17.5l-1 3M13 17.5l-1 3M17 17.5l-1 3"/>`,
    snow: `<path d="${CLOUD}" transform="translate(0 -3)"/><path d="M8.5 18.5h.01M12 20h.01M15.5 18.5h.01M10.2 21.6h.01M13.8 21.6h.01" stroke-width="2.4"/>`,
  }[sky];
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/** A smooth line through the points (Catmull-Rom as Béziers). */
const smooth = (pts: { x: number; y: number }[]) =>
  pts.map((p, i) => {
    if (!i) return `M${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
    const a = pts[i - 2] ?? pts[i - 1]!, b = pts[i - 1]!, d = pts[i + 1] ?? p;
    const f = (n: number) => n.toFixed(2);
    return `C${f(b.x + (p.x - a.x) / 6)} ${f(b.y + (p.y - a.y) / 6)} ${f(p.x - (d.x - b.x) / 6)} ${f(p.y - (d.y - b.y) / 6)} ${f(p.x)} ${f(p.y)}`;
  }).join("");

/** The day's temperatures as a line over 0…100 × 0…h, hours `from`…`to` across. */
function tempPath(hours: M["hours"], from: number, to: number, h: number, pad = 4) {
  if (hours.length < 2) return { line: "", area: "", y: () => h / 2, x: () => 0 };
  const temps = hours.map((p) => p.temp);
  const lo = Math.min(...temps) - 0.5, hi = Math.max(...temps) + 0.5;
  const x = (hour: number) => ((hour - from) / (to - from)) * 100;
  const y = (t: number) => pad + (1 - (t - lo) / (hi - lo)) * (h - 2 * pad);
  const pts = hours.map((p) => ({ x: x(p.hour), y: y(p.temp) }));
  const line = smooth(pts);
  return { line, area: `${line}L${pts.at(-1)!.x} ${h}L${pts[0]!.x} ${h}Z`, y, x };
}

/** 24 hourly price bars over 0…100 × 0…h; the day's four cheapest hours green, its four dearest warm. */
function priceBars(prices: (number | null)[], h: number, nowHour: number | null) {
  const max = Math.max(1, ...prices.map((p) => p ?? 0));
  const sorted = prices.filter((p): p is number => p !== null).sort((a, b) => a - b);
  const barClass = (p: number) => (p <= sorted[3]! ? "cheap" : p >= sorted.at(-4)! ? "dear" : "");
  return prices.map((p, i) => {
    if (p === null) return "";
    const bh = Math.max(1.5, (p / max) * h);
    return `<rect x="${(i * 100) / 24 + 0.5}" y="${(h - bh).toFixed(2)}" width="${100 / 24 - 1}" height="${bh.toFixed(2)}" rx=".6" class="${[barClass(p), i === nowHour ? "now" : ""].join(" ").trim()}"/>`;
  }).join("");
}

const svg = (h: number, body: string, height: string) =>
  `<svg class="chart" style="height:${height}" viewBox="0 0 100 ${h}" preserveAspectRatio="none" aria-hidden="true">${body}</svg>`;
const axis = (ticks: [string, number][]) => `<div class="axis">${ticks.map(([t, pct]) => `<span style="left:${pct}%">${t}</span>`).join("")}</div>`;
const t = (n: number) => minus(String(Math.round(n)));

// ─── Shared look: the serif news ───

const SERIF = `
:root { --serif: "Times New Roman", Times, Tinos, "Liberation Serif", "Noto Serif", serif;
  --cheap: #2f8f5b; --dear: #d9622b; --bar: #c9cdd2; --wcard: #ffffff; }
@media (prefers-color-scheme: dark) { :root { --cheap: #5cc58a; --dear: #f08a56; --bar: #3a403c; --wcard: #1a1d1b; } }
header h1, article h3, article .why, details > p { font-family: var(--serif); }
header h1 { font-size: 2.2rem; font-weight: 700; letter-spacing: -0.01em; }
article h3 { font-size: 1.34rem; line-height: 1.22; letter-spacing: 0; font-weight: 700; }
article .why { font-size: 1.1rem; line-height: 1.45; }
details > p { font-size: 1.06rem; line-height: 1.5; }
.chart { display: block; width: 100%; overflow: visible; }
.chart path, .chart line { vector-effect: non-scaling-stroke; }
.axis { position: relative; height: 1rem; margin-top: 0.25rem; font-size: 0.68rem; color: var(--muted); font-variant-numeric: tabular-nums; }
.axis span { position: absolute; transform: translateX(-50%); }
.axis span:first-child { transform: none; } .axis span:last-child { transform: translateX(-100%); }
rect { fill: var(--bar); } rect.cheap { fill: var(--cheap); } rect.dear { fill: var(--dear); }
.sky { color: #fff; background: linear-gradient(165deg, var(--s1), var(--s2)); --icon-bg: var(--s1); }
.sky[data-sky=sun] { --s1: #2f6fcf; --s2: #7fb6ef; } .sky[data-sky=partly] { --s1: #3f6ea6; --s2: #9dbddb; }
.sky[data-sky=cloud] { --s1: #56687d; --s2: #9aa8b7; } .sky[data-sky=rain] { --s1: #354556; --s2: #6c7f94; }
.sky[data-sky=snow] { --s1: #5c7c9e; --s2: #b3c6d9; }
@media (prefers-color-scheme: dark) { .sky { filter: brightness(0.78) saturate(0.95); } }
.sky .axis { color: rgba(255,255,255,.75); }
.up { color: var(--up); } .down { color: var(--down); }
`;

// ─── a Cards: three equal widgets in a row, a carousel on a phone ───

function cards(m: M) {
  const tp = tempPath(m.hours, 6, 23, 34);
  const nowX = m.nowHour !== null && m.nowHour >= 6 && m.nowHour <= 23 ? tp.x(m.nowHour) : null;
  const weather = `<section class="card sky" data-sky="${m.sky}">
  <div class="card-h"><span>${esc(m.place)}</span>${icon(m.sky, 22)}</div>
  <div class="big">${m.nowTemp !== undefined ? t(m.nowTemp) : esc(m.high)}°</div>
  <p class="sub">${esc(m.conditions[0]?.toUpperCase() + m.conditions.slice(1))}<br>H ${esc(m.high)}° · L ${esc(m.low)}°</p>
  <div class="foot">${svg(34, `<path d="${tp.area}" fill="rgba(255,255,255,.18)"/><path d="${tp.line}" fill="none" stroke="#fff" stroke-width="2"/>${nowX === null ? "" : `<line x1="${nowX}" x2="${nowX}" y1="0" y2="34" stroke="rgba(255,255,255,.7)" stroke-dasharray="2 2"/>`}`, "2.4rem")}
  ${axis([["06", 0], ["12", 35.3], ["18", 70.6], ["23", 100]])}</div>
</section>`;
  const power = `<section class="card">
  <div class="card-h"><span>Electricity</span><span class="chip ${m.level === "Cheap" ? "cheap" : m.level === "Pricey" ? "dear" : ""}">${m.level}</span></div>
  <div class="big">${esc(m.avg)}<small>c/kWh</small></div>
  <p class="sub">Day's average<br>${m.nowPrice !== null ? `Now ${m.nowPrice.toFixed(1)} c · ` : ""}dearest ${esc(m.dearSpan)}</p>
  <div class="foot">${svg(34, priceBars(m.prices, 34, m.nowHour), "2.4rem")}${axis([["00", 0], ["06", 25], ["12", 50], ["18", 75], ["24", 100]])}</div>
</section>`;
  const markets = `<section class="card">
  <div class="card-h"><span>Markets</span><span>${esc(m.closeOn)}</span></div>
  <ul class="tickers">${m.markets.map((x) => `<li><span class="n">${esc(x.name)}</span><span class="v">${esc(x.value)}</span><span class="pill ${x.up ? "up" : "down"}">${esc(x.change)}</span></li>`).join("")}</ul>
</section>`;
  return {
    css: `
.wx { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.6rem; margin: 1.3rem 0 0.4rem; }
@media (max-width: 600px) { .wx { grid-template-columns: none; grid-auto-flow: column; grid-auto-columns: 74%; overflow-x: auto;
  scroll-snap-type: x mandatory; margin-inline: -1.1rem; padding: 0 1.1rem 0.2rem; scroll-padding-inline: 1.1rem; scrollbar-width: none; }
  .wx::-webkit-scrollbar { display: none; } .wx > * { scroll-snap-align: start; } }
.card { display: flex; flex-direction: column; min-width: 0; min-height: 12.2rem; padding: 0.85rem 0.9rem 0.75rem; border-radius: 20px;
  background: var(--wcard); border: 1px solid var(--line); box-shadow: 0 1px 2px rgba(0,0,0,.04), 0 4px 14px rgba(0,0,0,.04); }
.card.sky { border: 0; background: linear-gradient(165deg, var(--s1), var(--s2)); }
.card-h { display: flex; justify-content: space-between; align-items: center; font-size: 0.78rem; font-weight: 600; color: var(--muted); }
.sky .card-h { color: rgba(255,255,255,.9); }
.big { margin: 0.45rem 0 0.15rem; font-size: 2.5rem; font-weight: 600; line-height: 1; letter-spacing: -0.045em; font-variant-numeric: tabular-nums; }
.big small { margin-left: 0.25rem; font-size: 0.8rem; font-weight: 600; letter-spacing: 0; color: var(--muted); }
.sub { margin: 0; font-size: 0.78rem; line-height: 1.4; color: var(--muted); }
.sky .sub { color: rgba(255,255,255,.88); }
.foot { margin-top: auto; padding-top: 0.6rem; }
.chip { padding: 0.15rem 0.5rem; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-size: 0.7rem; }
.chip.cheap { color: var(--cheap); background: color-mix(in srgb, var(--cheap) 14%, transparent); }
.chip.dear { color: var(--dear); background: color-mix(in srgb, var(--dear) 14%, transparent); }
rect.now { stroke: var(--ink); stroke-width: .5; }
.tickers { margin: 0.5rem 0 0; padding: 0; list-style: none; }
.tickers li { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 0 0.5rem; padding: 0.32rem 0; border-top: 1px solid var(--line); }
.tickers li:first-child { border-top: 0; }
.tickers .n { font-size: 0.82rem; font-weight: 600; }
.tickers .v { grid-row: 2; font-size: 0.7rem; color: var(--muted); font-variant-numeric: tabular-nums; }
.pill { grid-row: span 2; padding: 0.2rem 0.45rem; border-radius: 7px; font-size: 0.78rem; font-weight: 650; font-variant-numeric: tabular-nums; }
.pill.up { color: #fff; background: var(--up); } .pill.down { color: #fff; background: var(--down); }
@media (prefers-color-scheme: dark) { .pill.up, .pill.down { color: #101211; } }
`,
    html: `<div class="wx">${weather}${power}${markets}</div>`,
  };
}

// ─── b Hero: weather as one large widget with the day in steps, electricity and markets as two tiles under it ───

function hero(m: M) {
  const steps = [6, 9, 12, 15, 18, 21].map((h) => m.hours.find((x) => x.hour === h)).filter((x) => x !== undefined);
  const weather = `<section class="hero sky" data-sky="${m.sky}">
  <div class="hero-top">
    <div><p class="place">${esc(m.place)}</p><div class="temp">${m.nowTemp !== undefined ? t(m.nowTemp) : esc(m.high)}°</div>
    <p class="cond">${esc(m.conditions[0]?.toUpperCase() + m.conditions.slice(1))}</p><p class="hl">H ${esc(m.high)}°  L ${esc(m.low)}°</p></div>
    ${icon(m.sky, 64)}
  </div>
  <ol class="steps">${steps.map((s) => `<li${s.hour === m.nowHour ? ' class="is-now"' : ""}><span>${m.hh(s.hour)}</span>${icon(skyOfSymbol(s.symbol), 22)}<b>${t(s.temp)}°</b></li>`).join("")}</ol>
  <p class="detail">${esc(m.detail[0]?.toUpperCase() + m.detail.slice(1))}</p>
</section>`;
  const lo = m.cheapest?.p ?? 0, hi = m.dearest?.p ?? 1;
  const at = (p: number) => Math.min(100, Math.max(0, ((p - lo) / (hi - lo)) * 100));
  const power = `<section class="tile">
  <p class="tile-h">Electricity</p>
  <div class="tile-big">${esc(m.avg)}<small> c/kWh</small></div>
  <p class="tile-sub">Average today · ${m.level.toLowerCase()}</p>
  <div class="track"><i class="mark avg" style="left:${at(m.avgN)}%"></i>${m.nowPrice !== null ? `<i class="mark nowp" style="left:${at(m.nowPrice)}%"></i>` : ""}</div>
  <div class="track-ends"><span>${lo.toFixed(1)}</span><span>${hi.toFixed(1)}</span></div>
  <dl class="facts"><div><dt>Cheapest</dt><dd>${m.cheapest ? `${m.hh(m.cheapest.h)}–${m.hh(m.cheapest.h + 1)}` : "—"}</dd></div><div><dt>Dearest</dt><dd>${esc(m.dearSpan)}</dd></div>${m.nowPrice !== null ? `<div><dt>Now</dt><dd>${m.nowPrice.toFixed(1)} c</dd></div>` : ""}</dl>
</section>`;
  const [fx, ...rest] = [...m.markets].reverse();
  const indices = rest.reverse();
  const markets = `<section class="tile">
  <p class="tile-h">Markets <span>${esc(m.closeOn)}</span></p>
  <div class="grid4">${indices.map((x) => `<div><span class="n">${esc(x.name)}</span><b class="${x.up ? "up" : "down"}">${x.up ? "▲" : "▼"} ${esc(x.change.replace(/^[+−]/, ""))}</b></div>`).join("")}</div>
  ${fx ? `<p class="fx">${esc(fx.name)} <b>${esc(fx.value)}</b> <span class="${fx.up ? "up" : "down"}">${esc(fx.change)}</span></p>` : ""}
</section>`;
  return {
    css: `
.hero { margin: 1.3rem 0 0.6rem; padding: 1.1rem 1.2rem 0.9rem; border-radius: 24px; }
.hero-top { display: flex; justify-content: space-between; align-items: flex-start; }
.hero .place { margin: 0; font-size: 0.9rem; font-weight: 600; }
.hero .temp { font-size: 4.2rem; font-weight: 300; line-height: 1; letter-spacing: -0.05em; margin: 0.1rem 0 0.2rem; }
.hero .cond, .hero .hl { margin: 0; font-size: 0.92rem; font-weight: 500; }
.hero .hl { opacity: 0.85; white-space: pre; }
.hero .icon { margin-top: 0.3rem; opacity: 0.95; }
.steps { display: grid; grid-template-columns: repeat(6, 1fr); margin: 1rem 0 0; padding: 0.75rem 0 0; list-style: none; border-top: 1px solid rgba(255,255,255,.28); }
.steps li { display: flex; flex-direction: column; align-items: center; gap: 0.3rem; font-size: 0.78rem; }
.steps li span { opacity: 0.8; } .steps li b { font-size: 0.95rem; font-weight: 600; }
.steps li.is-now span { opacity: 1; font-weight: 700; }
.hero .detail { margin: 0.7rem 0 0; font-size: 0.78rem; opacity: 0.85; }
.tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; margin-bottom: 0.4rem; }
.tile { min-width: 0; padding: 0.9rem 0.95rem; border-radius: 20px; background: var(--wcard); border: 1px solid var(--line); }
.tile-h { display: flex; justify-content: space-between; margin: 0; font-size: 0.78rem; font-weight: 600; color: var(--muted); }
.tile-h span { font-weight: 500; }
.tile-big { margin: 0.4rem 0 0; font-size: 1.9rem; font-weight: 600; letter-spacing: -0.04em; line-height: 1; font-variant-numeric: tabular-nums; }
.tile-big small { font-size: 0.75rem; letter-spacing: 0; color: var(--muted); font-weight: 600; }
.tile-sub { margin: 0.25rem 0 0; font-size: 0.75rem; color: var(--muted); }
.track { position: relative; height: 6px; margin: 0.9rem 0 0; border-radius: 3px; background: linear-gradient(90deg, var(--cheap), #e0b43a, var(--dear)); }
.mark { position: absolute; top: 50%; width: 12px; height: 12px; border-radius: 50%; transform: translate(-50%, -50%); background: var(--wcard); border: 2.5px solid var(--ink); }
.mark.nowp { width: 8px; height: 8px; border-width: 0; background: var(--ink); }
.track-ends { display: flex; justify-content: space-between; margin-top: 0.3rem; font-size: 0.68rem; color: var(--muted); font-variant-numeric: tabular-nums; }
.facts { display: flex; flex-wrap: wrap; gap: 0.3rem 0.9rem; margin: 0.55rem 0 0; }
.facts dt { font-size: 0.66rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; }
.facts dd { margin: 0; font-size: 0.85rem; font-weight: 600; font-variant-numeric: tabular-nums; }
.grid4 { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem 0.5rem; margin-top: 0.6rem; }
.grid4 div { display: flex; flex-direction: column; min-width: 0; }
.grid4 .n { font-size: 0.72rem; color: var(--muted); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.grid4 b { font-size: 1rem; font-weight: 650; font-variant-numeric: tabular-nums; white-space: nowrap; }
.fx { margin: 0.7rem 0 0; padding-top: 0.55rem; border-top: 1px solid var(--line); font-size: 0.78rem; color: var(--muted); }
.fx b { color: var(--ink); font-variant-numeric: tabular-nums; }
`,
    html: `${weather}<div class="tiles">${power}${markets}</div>`,
  };
}

// ─── c Your day: one widget, temperature and price on one time axis, markets as a ticker under it ───

function yourDay(m: M) {
  const tp = tempPath(m.hours.map((h) => ({ ...h, hour: h.hour + 0.5 })), 0, 24, 46, 6);
  const nowX = m.nowHour === null ? null : ((m.nowHour + new Date().getMinutes() / 60) / 24) * 100;
  const hiHour = m.hours.length ? m.hours.reduce((a, b) => (b.temp > a.temp ? b : a)) : null;
  const loHour = m.hours.length ? m.hours.reduce((a, b) => (b.temp < a.temp ? b : a)) : null;
  const label = (h: { hour: number; temp: number } | null, cls: string) =>
    h ? `<span class="tlabel ${cls}" style="left:${(((h.hour + 0.5) / 24) * 100).toFixed(1)}%;top:${((tp.y(h.temp) / 46) * 100).toFixed(1)}%">${t(h.temp)}°</span>` : "";
  const nowLine = nowX === null ? "" : `<div class="nowline" style="left:${nowX.toFixed(2)}%"><span>Now</span></div>`;
  return {
    css: `
.day { margin: 1.3rem 0 0.5rem; padding: 1rem 1.05rem 0.4rem; border-radius: 22px; background: var(--wcard); border: 1px solid var(--line);
  box-shadow: 0 1px 2px rgba(0,0,0,.04), 0 6px 18px rgba(0,0,0,.05); }
.day-top { display: grid; grid-template-columns: 1fr 1fr; gap: 0.8rem; }
.day-top > div { display: flex; gap: 0.6rem; align-items: center; min-width: 0; }
.day-top .ic { flex: none; display: grid; place-items: center; width: 2.4rem; height: 2.4rem; border-radius: 12px; }
.day-top .ic.w { color: #fff; } .day-top .ic.p { background: color-mix(in srgb, var(--dear) 14%, transparent); color: var(--dear); }
.day-top b { display: block; font-size: 1.2rem; font-weight: 650; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; line-height: 1.15; }
.day-top small { display: block; font-size: 0.74rem; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.plot { position: relative; margin: 1rem 0 0; }
.lane { position: relative; }
.lane-name { position: absolute; left: 0; top: -0.1rem; font-size: 0.64rem; text-transform: uppercase; letter-spacing: 0.06em; font-weight: 600; color: var(--muted); }
.lane + .lane { margin-top: 0.5rem; }
.lane.temp { padding-top: 0.9rem; } .lane.price { padding-top: 0.9rem; }
.tlabel { position: absolute; transform: translate(-50%, -135%); font-size: 0.72rem; font-weight: 650; font-variant-numeric: tabular-nums; }
.tlabel.lo { transform: translate(-50%, 35%); }
.lane.temp .box { position: relative; }
.nowline { position: absolute; top: 0.6rem; bottom: 1.2rem; width: 0; border-left: 1.5px solid var(--ink); opacity: 0.55; }
.nowline span { position: absolute; top: -0.85rem; left: 0; transform: translateX(-50%); font-size: 0.62rem; font-weight: 700; }
.ticker { display: flex; gap: 1.1rem; margin: 0.55rem -1.05rem 0; padding: 0.7rem 1.05rem; border-top: 1px solid var(--line); overflow-x: auto; scrollbar-width: none; }
.ticker::-webkit-scrollbar { display: none; }
.ticker span { flex: none; font-size: 0.8rem; font-weight: 600; white-space: nowrap; }
.ticker b { margin-left: 0.3rem; font-variant-numeric: tabular-nums; }
.ticker .when { color: var(--muted); font-weight: 500; }
`,
    html: `<section class="day">
  <div class="day-top">
    <div><span class="ic w sky" data-sky="${m.sky}">${icon(m.sky, 22)}</span><span><b>${esc(m.low)}…${esc(m.high)} °C</b><small>${esc(m.place)} · ${esc(m.conditions)}</small></span></div>
    <div><span class="ic p"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M13 3L5 14h6l-1 7 8-11h-6z"/></svg></span><span><b>${esc(m.avg)} c</b><small>per kWh on average · ${m.level.toLowerCase()}</small></span></div>
  </div>
  <div class="plot">
    <div class="lane temp"><span class="lane-name">Temperature</span><div class="box">${svg(46, `<path d="${tp.area}" fill="color-mix(in srgb, var(--accent) 12%, transparent)"/><path d="${tp.line}" fill="none" stroke="var(--accent)" stroke-width="2.2"/>`, "4.2rem")}${label(hiHour, "hi")}${label(loHour, "lo")}</div></div>
    <div class="lane price"><span class="lane-name">Electricity, c/kWh</span>${svg(30, priceBars(m.prices, 30, null), "2.8rem")}</div>
    ${axis([["00", 0], ["06", 25], ["12", 50], ["18", 75], ["24", 100]])}
    ${nowLine}
  </div>
  <div class="ticker"><span class="when">Close ${esc(m.closeOn)}</span>${m.markets.map((x) => `<span>${esc(x.name)}<b class="${x.up ? "up" : "down"}">${esc(x.change)}</b></span>`).join("")}</div>
</section>`,
  };
}

// ─── Round four: built on b Hero. No Topic pills, the date as the heading, electricity as a histogram, a smaller weather widget ───

/** The day's prices as a histogram: bars (hourly or by the quarter), a dashed average, the bar for now in ink. */
function histogram(m: M, quarters: boolean, height: string) {
  const values: (number | null)[] = quarters && m.quarters.length ? m.quarters : m.prices;
  const n = values.length;
  const known = values.filter((v): v is number => v !== null).sort((a, b) => a - b);
  if (!known.length) return `<p class="tile-sub">No prices.</p>`;
  const top = Math.max(5, Math.ceil(Math.max(known.at(-1)!, m.avgN || 0) / 5) * 5);
  // Colour by the hour, as the text names hours: the day's four cheapest hours green, its four dearest warm.
  const hours = m.prices.flatMap((p, h) => (p === null ? [] : [{ h, p }])).sort((a, b) => a.p - b.p);
  const cheapH = new Set(hours.slice(0, 4).map((x) => x.h)), dearH = new Set(hours.slice(-4).map((x) => x.h));
  const hourOf = (i: number) => Math.floor((i * 24) / n);
  const H = 50;
  const nowAt = m.nowHour === null ? null : quarters && n === 96 ? m.nowHour * 4 + Math.floor(new Date().getMinutes() / 15) : m.nowHour;
  const gap = quarters ? 0.12 : 0.45;
  const bars = values.map((v, i) => {
    if (v === null) return "";
    const bh = Math.max(0.6, (Math.max(0, v) / top) * H);
    const cls = i === nowAt ? "now" : cheapH.has(hourOf(i)) ? "cheap" : dearH.has(hourOf(i)) ? "dear" : "";
    return `<rect x="${((i * 100) / n + gap).toFixed(3)}" y="${(H - bh).toFixed(2)}" width="${(100 / n - 2 * gap).toFixed(3)}" height="${bh.toFixed(2)}" class="${cls}"/>`;
  }).join("");
  const y = (v: number) => (1 - v / top) * 100;
  const grid = [top, top / 2].map((v) => `<line x1="0" x2="100" y1="${(y(v) * H) / 100}" y2="${(y(v) * H) / 100}" class="grid"/>`).join("");
  const avg = Number.isNaN(m.avgN) ? "" : `<line x1="0" x2="100" y1="${(y(m.avgN) * H) / 100}" y2="${(y(m.avgN) * H) / 100}" class="avg"/>`;
  const nowLabel = nowAt === null || values[nowAt] == null ? "" :
    `<span class="h-now" style="left:${(((nowAt + 0.5) / n) * 100).toFixed(2)}%;top:${y(values[nowAt]!).toFixed(1)}%">${values[nowAt]!.toFixed(1)}</span>`;
  return `<div class="hist">
  <div class="h-plot" style="height:${height}">
    <svg viewBox="0 0 100 ${H}" preserveAspectRatio="none" aria-hidden="true">${grid}${bars}${avg}</svg>
    <span class="h-y" style="top:0%">${top}</span><span class="h-y" style="top:50%">${top / 2}</span>
    ${avg ? `<span class="h-avg" style="top:${y(m.avgN).toFixed(1)}%">avg</span>` : ""}${nowLabel}
  </div>
  ${axis([["00", 0], ["06", 25], ["12", 50], ["18", 75], ["24", 100]])}
</div>`;
}

const HIST_CSS = `
.hist { margin-top: 0.8rem; padding-left: 1.4rem; }
.h-plot { position: relative; }
.h-plot svg { display: block; width: 100%; height: 100%; overflow: visible; }
.h-plot line { vector-effect: non-scaling-stroke; }
.h-plot .grid { stroke: var(--line); stroke-width: 1; }
.h-plot .avg { stroke: var(--ink); stroke-width: 1.2; stroke-dasharray: 4 3; opacity: .7; }
.h-plot rect.now { fill: var(--ink); }
.h-y { position: absolute; left: -1.4rem; transform: translateY(-50%); font-size: 0.64rem; color: var(--muted); font-variant-numeric: tabular-nums; }
.h-avg { position: absolute; right: 0; transform: translateY(-120%); font-size: 0.62rem; font-weight: 700; color: var(--soft); background: var(--wcard); padding: 0 0.15rem; }
.h-now { position: absolute; transform: translate(-50%, -135%); padding: 0.05rem 0.3rem; border-radius: 5px; background: var(--ink); color: var(--wcard);
  font-size: 0.64rem; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.e-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0.3rem 1rem; }
.e-facts { display: flex; gap: 0.9rem; margin: 0; }
.e-facts dt { font-size: 0.64rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; }
.e-facts dd { margin: 0; font-size: 0.85rem; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.e-legend { display: flex; gap: 0.8rem; margin: 0.5rem 0 0; font-size: 0.68rem; color: var(--muted); }
.e-legend i { display: inline-block; width: 0.55rem; height: 0.55rem; margin-right: 0.25rem; border-radius: 2px; background: var(--cheap); vertical-align: -0.02rem; }
.e-legend i.d { background: var(--dear); } .e-legend i.n { background: var(--ink); }
`;

const span = (m: M, h: number) => `${m.hh(h)}–${m.hh(h + 1)}`;
const powerFacts = (m: M) => `<dl class="e-facts">${m.nowPrice !== null ? `<div><dt>Now</dt><dd>${m.nowPrice.toFixed(1)}</dd></div>` : ""}<div><dt>Cheapest</dt><dd>${m.cheapest ? span(m, m.cheapest.h) : "—"}</dd></div><div><dt>Dearest</dt><dd>${esc(m.dearSpan.replace(" and ", ", "))}</dd></div></dl>`;
const legend = `<p class="e-legend"><span><i></i>Cheapest hours</span><span><i class="d"></i>Dearest</span><span><i class="n"></i>Now</span></p>`;

/** A shorter weather widget: now and the day in one band, the three-hour steps under it. */
function weatherBand(m: M, every = 3) {
  const steps = m.hours.filter((h) => h.hour % every === 0 && h.hour >= 6);
  const cap = (s: string) => (s[0]?.toUpperCase() ?? "") + s.slice(1);
  return `<section class="band sky" data-sky="${m.sky}">
  <div class="band-top">
    ${icon(m.sky, 44)}
    <div class="band-temp">${m.nowTemp !== undefined ? t(m.nowTemp) : esc(m.high)}°</div>
    <div class="band-meta"><b>${esc(m.place)} · ${esc(cap(m.conditions))}</b><span>H ${esc(m.high)}° L ${esc(m.low)}° · ${esc(m.detail.split(", ").filter((d) => d.startsWith("wind")).join(", ").replace(/, gusts.*$/, ""))}</span><span class="precip">${esc(m.precip)}</span></div>
  </div>
  <ol class="band-steps">${steps.map((s) => `<li${s.hour === m.nowHour ? ' class="is-now"' : ""}><span>${m.hh(s.hour)}</span>${icon(skyOfSymbol(s.symbol), 18)}<b>${t(s.temp)}°</b></li>`).join("")}</ol>
  <div class="band-foot">
    <span>${SUNSET_ICON}${esc(m.daylight)}</span>
    ${m.roads ? `<span class="roads${m.roads.level ? " bad" : ""}">${ROAD_ICON}${esc(m.roads.text)}</span>` : ""}
  </div>
</section>`;
}
const BAND_CSS = `
.band { margin: 1.1rem 0 0.6rem; padding: 0.85rem 1rem 0.7rem; border-radius: 20px; }
.band-top { display: flex; align-items: center; gap: 0.75rem; }
.band-temp { font-size: 2.9rem; font-weight: 300; line-height: 1; letter-spacing: -0.05em; }
.band-meta { display: flex; flex-direction: column; min-width: 0; font-size: 0.8rem; line-height: 1.35; }
.band-meta b { font-size: 0.92rem; font-weight: 600; } .band-meta span { opacity: 0.85; }
.band-steps { display: flex; justify-content: space-between; margin: 0.7rem 0 0; padding: 0.55rem 0 0; list-style: none; border-top: 1px solid rgba(255,255,255,.28); }
.band-steps li { display: flex; align-items: center; gap: 0.3rem; font-size: 0.76rem; }
.band-steps li span { opacity: 0.75; } .band-steps li b { font-weight: 600; }
.band-steps li.is-now span { opacity: 1; font-weight: 700; }
@media (max-width: 480px) { .band-steps li { flex-direction: column; gap: 0.15rem; } }
.band-meta .precip { opacity: 1; font-weight: 600; }
.band-foot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.35rem 1rem; margin-top: 0.6rem; padding-top: 0.55rem;
  border-top: 1px solid rgba(255,255,255,.28); font-size: 0.76rem; }
.band-foot span { display: inline-flex; align-items: center; gap: 0.35rem; }
.band-foot .roads.bad { padding: 0.12rem 0.5rem; margin: -0.12rem 0; border-radius: 999px; background: #f3b13b; color: #2b1d00; font-weight: 700; }
`;

/** Markets as one strip of five figures. */
const marketStrip = (m: M) => `<section class="tile mstrip">
  <p class="tile-h">Markets <span>Close ${esc(m.closeOn)}</span></p>
  <div class="mrow">${m.markets.map((x) => `<div><span class="n">${esc(x.name)}</span><b class="${x.up ? "up" : "down"}">${x.up ? "▲" : "▼"} ${esc(x.change.replace(/^[+−]/, ""))}</b><span class="v">${esc(x.value)}</span></div>`).join("")}</div>
</section>`;
const STRIP_CSS = `
.mrow { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 0.4rem; margin-top: 0.55rem; }
.mrow div { display: flex; flex-direction: column; min-width: 0; }
.mrow .n { font-size: 0.7rem; color: var(--muted); font-weight: 600; white-space: nowrap; }
.mrow b { font-size: clamp(0.78rem, 3.4vw, 0.95rem); font-weight: 650; font-variant-numeric: tabular-nums; white-space: nowrap; }
.mrow .v { font-size: 0.66rem; color: var(--muted); font-variant-numeric: tabular-nums; }
`;

/** The B tile for markets, as in round three. */
function marketGrid(m: M) {
  const [fx, ...rest] = [...m.markets].reverse();
  return `<section class="tile">
  <p class="tile-h">Markets <span>${esc(m.closeOn)}</span></p>
  <div class="grid4">${rest.reverse().map((x) => `<div><span class="n">${esc(x.name)}</span><b class="${x.up ? "up" : "down"}">${x.up ? "▲" : "▼"} ${esc(x.change.replace(/^[+−]/, ""))}</b></div>`).join("")}</div>
  ${fx ? `<p class="fx">${esc(fx.name)} <b>${esc(fx.value)}</b> <span class="${fx.up ? "up" : "down"}">${esc(fx.change)}</span></p>` : ""}
</section>`;
}

/** b1 Stack: a weather band, a full-width price chart by the quarter hour, the markets as one strip. */
function stack(m: M, markets: (m: M) => string = marketStrip, marketsCss = STRIP_CSS) {
  const power = `<section class="tile">
  <p class="tile-h">Electricity today</p>
  <div class="tile-big">${esc(m.avg)}<small> c/kWh average</small></div>
  ${histogram(m, true, "6.5rem")}${legend}
</section>`;
  return { css: hero(m).css + BAND_CSS + HIST_CSS + MKT_CSS + marketsCss + `.tile + .tile { margin-top: 0.6rem; }`, html: `${weatherBand(m)}${power}${markets(m)}` };
}

// ─── Round five: b1 Stack without the price facts, and three clearer markets widgets ───

const mHead = (m: M) => `<p class="tile-h">Markets <span>At the close, ${esc(m.closeOn)}</span></p>`;
const signed = (x: M["markets"][number]) => `<b class="${x.up ? "up" : "down"}">${esc(x.change)}</b>`;
const MKT_CSS = `
.mlist { margin: 0.45rem 0 0; padding: 0; list-style: none; }
.mlist li { display: grid; grid-template-columns: 1fr 4.4rem; align-items: baseline; gap: 0.8rem; padding: 0.42rem 0; border-top: 1px solid var(--line); font-variant-numeric: tabular-nums; }
.mlist li:first-child { border-top: 0; }
.mlist .n { font-size: 0.88rem; font-weight: 600; } .mlist .n small { margin-left: 0.3rem; font-weight: 500; color: var(--muted); font-size: 0.72rem; }
.mlist .v { font-size: 0.85rem; color: var(--muted); text-align: right; }
.mlist b { font-size: 0.88rem; text-align: right; }
.mbars li { grid-template-columns: 6.2rem 1fr 4rem; align-items: center; }
.mbar { position: relative; height: 0.55rem; }
.mbar::before { content: ""; position: absolute; left: 50%; top: -0.2rem; bottom: -0.2rem; border-left: 1px solid var(--muted); opacity: 0.5; }
.mbar i { position: absolute; top: 0; bottom: 0; border-radius: 2px; }
.mbar i.up { left: 50%; background: var(--up); } .mbar i.down { right: 50%; background: var(--down); }
.mlead { display: grid; grid-template-columns: auto 1fr; gap: 1.2rem; align-items: center; margin-top: 0.5rem; }
.mlead .big-n { font-size: 0.78rem; color: var(--muted); font-weight: 600; }
.mlead .big-c { font-size: 1.9rem; font-weight: 650; letter-spacing: -0.03em; line-height: 1.05; font-variant-numeric: tabular-nums; }
.mlead .big-v { font-size: 0.75rem; color: var(--muted); font-variant-numeric: tabular-nums; }
.mlead ul { margin: 0; padding: 0 0 0 1.2rem; list-style: none; border-left: 1px solid var(--line); }
.mlead li { display: flex; justify-content: space-between; gap: 0.6rem; padding: 0.12rem 0; font-size: 0.85rem; font-variant-numeric: tabular-nums; }
.mlead li span { color: var(--soft); }
`;

/** List: each figure on its own row, full name, close and signed change. */
const marketList = (m: M) => `<section class="tile">${mHead(m)}
<ul class="mlist">${m.markets.map((x) => `<li><span class="n">${esc(x.full)}${x.note ? `<small>${esc(x.note)}</small>` : ""}</span>${signed(x)}</li>`).join("")}</ul></section>`;

/** Bars: each change as a bar either side of zero, so up and down read at a glance. */
function marketBars(m: M) {
  const pct = (x: M["markets"][number]) => Math.abs(parseFloat(x.change.replace("−", "-")));
  const max = Math.max(0.5, ...m.markets.map(pct));
  return `<section class="tile">${mHead(m)}
<ul class="mlist mbars">${m.markets.map((x) => `<li><span class="n">${esc(x.name)}</span><span class="mbar"><i class="${x.up ? "up" : "down"}" style="width:${((pct(x) / max) * 50).toFixed(1)}%"></i></span>${signed(x)}</li>`).join("")}</ul></section>`;
}

/** Lead: Helsinki large, the others as a short list beside it. */
function marketLead(m: M) {
  const [lead, ...rest] = m.markets;
  if (!lead) return "";
  return `<section class="tile">${mHead(m)}
<div class="mlead"><div><div class="big-n">${esc(lead.full)}</div><div class="big-c ${lead.up ? "up" : "down"}">${esc(lead.change)}</div><div class="big-v">${esc(lead.value)}</div></div>
<ul>${rest.map((x) => `<li><span>${esc(x.name)}</span>${signed(x)}</li>`).join("")}</ul></div></section>`;
}

/** b2 Pair: weather and markets as two tiles side by side, the price chart full width under them. */
function pair(m: M) {
  const steps = m.hours.filter((h) => [9, 12, 15, 18].includes(h.hour));
  const cap = (s: string) => (s[0]?.toUpperCase() ?? "") + s.slice(1);
  const weather = `<section class="tile sky wtile" data-sky="${m.sky}">
  <div class="w-top"><p class="tile-h">${esc(m.place)}</p>${icon(m.sky, 30)}</div>
  <div class="tile-big w-temp">${m.nowTemp !== undefined ? t(m.nowTemp) : esc(m.high)}°</div>
  <p class="w-sub">${esc(cap(m.conditions))} · H ${esc(m.high)}° L ${esc(m.low)}°</p>
  <ol class="w-steps">${steps.map((s) => `<li><span>${m.hh(s.hour)}</span><b>${t(s.temp)}°</b></li>`).join("")}</ol>
</section>`;
  const power = `<section class="tile">
  <div class="e-head"><p class="tile-h">Electricity today</p>${powerFacts(m)}</div>
  <div class="tile-big">${esc(m.avg)}<small> c/kWh average</small></div>
  ${histogram(m, true, "6rem")}${legend}
</section>`;
  return {
    css: hero(m).css + HIST_CSS + `
.tiles { margin-top: 1.1rem; }
.wtile { border: 0; display: flex; flex-direction: column; background: linear-gradient(165deg, var(--s1), var(--s2)); }
.wtile .tile-h, .wtile .w-sub { color: rgba(255,255,255,.9); }
.w-top { display: flex; justify-content: space-between; align-items: flex-start; }
.w-temp { font-size: 2.5rem; font-weight: 300; margin-top: 0.1rem; }
.w-sub { margin: 0.2rem 0 0; font-size: 0.75rem; }
.w-steps { display: flex; justify-content: space-between; margin: auto 0 0; padding: 0.5rem 0 0; list-style: none; border-top: 1px solid rgba(255,255,255,.28); }
.w-steps li { display: flex; flex-direction: column; align-items: center; font-size: 0.7rem; } .w-steps span { opacity: .75; } .w-steps b { font-size: 0.85rem; font-weight: 600; }
`,
    html: `<div class="tiles">${weather}${marketGrid(m)}</div>${power}`,
  };
}

/** b3 Tiles: as b, with the weather band and the price chart inside the electricity tile. */
function tiles(m: M) {
  const power = `<section class="tile">
  <p class="tile-h">Electricity <span>today</span></p>
  <div class="tile-big">${esc(m.avg)}<small> c avg</small></div>
  <p class="tile-sub">${m.nowPrice !== null ? `Now ${m.nowPrice.toFixed(1)} · ` : ""}cheapest ${m.cheapest ? span(m, m.cheapest.h) : "—"}</p>
  ${histogram(m, false, "4.6rem")}
</section>`;
  return { css: hero(m).css + BAND_CSS + HIST_CSS + `.tiles .hist { padding-left: 1.2rem; } .tiles .h-y { left: -1.2rem; }`, html: `${weatherBand(m)}<div class="tiles">${power}${marketGrid(m)}</div>` };
}

const ROUND_FOUR = `
header h1.dateline { font-family: var(--serif); font-size: 2.1rem; font-weight: 700; letter-spacing: -0.01em; }
header .flag { display: flex; align-items: center; gap: 0.45rem; margin: 0.35rem 0 0; font-size: 0.85rem; color: var(--soft); }
header .flag svg { flex: none; border-radius: 2px; box-shadow: 0 0 0 1px var(--line); }
`;


// ─── Round six: daylight, when the rain or snow comes, road conditions and flag days ───

const SUNSET_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M17 18a5 5 0 0 0-10 0M12 3v6M4.2 10.2l1.4 1.4M1 18h2M21 18h2M18.4 11.6l1.4-1.4M3 22h18"/></svg>`;
const ROAD_ICON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M8 3L4 21M16 3l4 18M12 4v3M12 10.5v3M12 17v3"/></svg>`;
const FLAG_ICON = `<svg width="22" height="14" viewBox="0 0 18 11" aria-hidden="true"><rect width="18" height="11" style="fill:#fff"/><rect x="5" width="3" height="11" style="fill:#002f6c"/><rect y="4" width="18" height="3" style="fill:#002f6c"/></svg>`;

/** "Snow from 15, about 3 mm", from the hourly forecast between 06 and 23. */
function precipLine(hours: Live["hours"]) {
  const wet = hours.filter((h) => h.precip >= 0.1);
  const total = Math.round(hours.reduce((sum, h) => sum + h.precip, 0) * 10) / 10;
  if (!wet.length || total < 0.2) return "Dry all day";
  const kinds = wet.map((h) => skyOfSymbol(h.symbol) === "snow" ? ((h.symbol >= 71 && h.symbol <= 83) ? "Sleet" : "Snow") : "Rain");
  const kind = [...new Set(kinds)].length > 1 ? (kinds.includes("Snow") ? "Snow and rain" : "Rain and sleet") : kinds[0]!;
  const from = wet[0]!.hour, to = wet.at(-1)!.hour + 1, first = hours[0]?.hour ?? 6, last = (hours.at(-1)?.hour ?? 23) + 1;
  const hh = (h: number) => String(h).padStart(2, "0");
  const when = from <= first && to >= last ? "all day" : from <= first ? `until ${hh(to)}` : to >= last ? `from ${hh(from)}` : `${hh(from)}–${hh(to)}`;
  return `${kind} ${when}, about ${total < 1 ? "<1" : Math.round(total)} mm`;
}

/** Sunrise and sunset by the usual solar formulas (as in NOAA's calculator), for Turku. */
function sunTimes(day: Date, lat = 60.4518, lon = 22.2666) {
  const rad = Math.PI / 180, dayMs = 86400000, J2000 = 2451545, J0 = 0.0009, e = rad * 23.4397;
  const d = day.valueOf() / dayMs - 0.5 + 2440588 - J2000;
  const lw = rad * -lon, phi = rad * lat;
  const n = Math.round(d - J0 - lw / (2 * Math.PI));
  const ds = J0 + lw / (2 * Math.PI) + n;
  const M = rad * (357.5291 + 0.98560028 * ds);
  const L = M + rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + rad * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const transit = (a: number) => J2000 + a + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const w = Math.acos((Math.sin(rad * -0.833) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec)));
  const noon = transit(ds), set = transit(J0 + (w + lw) / (2 * Math.PI) + n), rise = noon - (set - noon);
  const date = (j: number) => new Date((j + 0.5 - 2440588) * dayMs);
  return { rise: date(rise), set: date(set) };
}

/** "Sun 08:51–15:21 · 6 h 30 min, 4 min shorter" */
function daylight(date: string) {
  const [y, mo, d] = date.split("-").map(Number);
  const today = sunTimes(new Date(y!, mo! - 1, d!, 12)), before = sunTimes(new Date(y!, mo! - 1, d! - 1, 12));
  const length = (s: { rise: Date; set: Date }) => Math.round((s.set.valueOf() - s.rise.valueOf()) / 60000);
  const clock = (t: Date) => `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
  const mins = length(today), change = mins - length(before);
  return `Sun ${clock(today.rise)}–${clock(today.set)} · ${Math.floor(mins / 60)} h ${mins % 60} min, ${change === 0 ? "as yesterday" : `${Math.abs(change)} min ${change < 0 ? "shorter" : "longer"}`}`;
}

const SURFACES: Record<string, string> = {
  ICE: "ice", FROST: "frost", SNOW: "snow", WET_SALTY: "wet and salted", WET: "wet", MOIST: "damp", MOIST_SALTY: "damp and salted",
  PROBABLY_MOIST: "probably damp", PROBABLY_MOIST_SALTY: "probably damp", DRY: "dry",
};

/** "Roads normal", or "Roads poor from 15 · ice" when any section around Turku turns poor. */
function roadsLine(roads: Live["roads"]) {
  if (!roads?.length) return null;
  const level = Math.max(...roads.map((r) => r.level));
  if (!level) return { level, text: "Roads normal" };
  const bad = roads.filter((r) => r.level === level);
  const counts = new Map<string, number>();
  for (const r of bad) counts.set(r.surface, (counts.get(r.surface) ?? 0) + 1);
  const surface = SURFACES[[...counts].sort((a, b) => b[1] - a[1])[0]![0]] ?? "";
  const from = Math.min(...bad.map((r) => r.hour));
  return { level, text: `Roads ${level === 2 ? "very poor" : "poor"} from ${String(from).padStart(2, "0")}${surface ? ` · ${surface}` : ""}` };
}

/** Finland's official and established flag days, as the Ministry of the Interior lists them (intermin.fi/liputus). One-off days, such as elections and state visits, aren't here. */
const FLAG_DAYS: Record<string, string> = {
  "5.2": "J. L. Runeberg Day", "28.2": "Kalevala Day, the day of Finnish culture", "19.3": "Minna Canth Day, the day of equality",
  "9.4": "Mikael Agricola Day, the day of the Finnish language", "27.4": "National Veterans' Day", "1.5": "May Day, the day of Finnish labour",
  "9.5": "Europe Day", "12.5": "J. V. Snellman Day, the day of Finnishness", "4.6": "Flag Day of the Finnish Defence Forces",
  "6.7": "Eino Leino Day, the day of poetry and summer", "1.10": "Miina Sillanpää Day, the day of civic participation",
  "10.10": "Aleksis Kivi Day, the day of Finnish literature", "24.10": "United Nations Day", "6.11": "Finnish Swedish Heritage Day",
  "20.11": "Day of the Rights of the Child", "6.12": "Independence Day", "8.12": "Jean Sibelius Day, the day of Finnish music",
};
function flagDay(date: string) {
  const [y, mo, d] = date.split("-").map(Number) as [number, number, number];
  const weekday = new Date(y, mo - 1, d).getDay();
  const nthSunday = (n: number) => weekday === 0 && Math.ceil(d / 7) === n;
  if (mo === 5 && nthSunday(2)) return "Mother's Day";
  if (mo === 5 && nthSunday(3)) return "Remembrance Day for the fallen";
  if (mo === 11 && nthSunday(2)) return "Father's Day";
  if (mo === 6 && weekday === 6 && d >= 20 && d <= 26) return "Midsummer Day, the day of the Finnish flag";
  if (mo === 8 && weekday === 6 && d > 24) return "Day of Finnish Nature";
  return FLAG_DAYS[`${d}.${mo}`] ?? null;
}

/** ?demo=1: the bad-day states, to see how they look. */
const DEMO = {
  precip: "Snow from 15, about 3 mm",
  roads: { level: 1, text: "Roads poor from 15 · ice" },
  flag: "Independence Day",
};

// ─── The switcher ───

export const VARIANTS = [
  { key: "b1", name: "Stack · List", build: (m: M) => stack(m, marketList, ""), round: 5 },
  { key: "b1b", name: "Stack · Bars", build: (m: M) => stack(m, marketBars, ""), round: 5 },
  { key: "b1c", name: "Stack · Lead", build: (m: M) => stack(m, marketLead, ""), round: 5 },
  { key: "b1-r4", name: "Stack (round 4)", build: (m: M) => stack(m), round: 4 },
  { key: "b2", name: "Pair", build: pair, round: -4 },
  { key: "b3", name: "Tiles", build: tiles, round: -4 },
  { key: "b", name: "Hero (round 3)", build: hero, round: -3 },
  { key: "now", name: "Current", build: null, round: 0 },
  // Round three's others, kept for the record and left out of the arrows.
  { key: "a", name: "Cards", build: cards, round: -3 },
  { key: "c", name: "Your day", build: yourDay, round: -3 },
];

const SWITCHER = (current: string) => `
<div id="proto-switcher" style="position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:9999;display:flex;align-items:center;gap:4px;
  padding:4px;border-radius:999px;background:#111;color:#fff;font:600 13px/1 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35);outline:2px solid #ff3d7f;">
  <button data-step="-1" aria-label="Previous variant" style="all:unset;cursor:pointer;padding:9px 13px;border-radius:999px">←</button>
  <span style="padding:0 6px;white-space:nowrap">PROTOTYPE · ${VARIANTS.filter((v) => v.key === current).map((v) => (v.key === "now" ? v.name : `${v.key.toUpperCase()} · ${v.name}`)).join("")}</span>
  <button data-step="1" aria-label="Next variant" style="all:unset;cursor:pointer;padding:9px 13px;border-radius:999px">→</button>
</div>
<script>
(() => {
  const keys = ${JSON.stringify(VARIANTS.filter((v) => v.round >= 0).map((v) => v.key))}, current = ${JSON.stringify(current)};
  const go = (step) => {
    const url = new URL(location.href);
    url.searchParams.set("variant", keys[(keys.indexOf(current) + step + keys.length) % keys.length]);
    location.replace(url);
  };
  for (const b of document.querySelectorAll("#proto-switcher button")) b.addEventListener("click", () => go(Number(b.dataset.step)));
  addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea, [contenteditable]")) return;
    if (e.key === "ArrowLeft") go(-1);
    if (e.key === "ArrowRight") go(1);
  });
})();
</script>`;

/** The live page with its row of figures swapped for the variant's widgets and the news set in serif, plus the switcher bar. */
export function renderVariant(key: string, paper: Paper, owner: OwnerView, live: Live, demo = false) {
  const variant = VARIANTS.find((v) => v.key === key) ?? VARIANTS[0]!;
  let html = renderPaper(paper, null, owner);
  if (variant.build) {
    const m = model(paper, live);
    if (demo) Object.assign(m, DEMO);
    const { css, html: widgets } = variant.build(m);
    html = html.replace(/<dl class="figures">[\s\S]*?<\/dl>/, widgets).replace("</style>", `${SERIF}${css}${variant.round >= 4 ? ROUND_FOUR : ""}</style>`);
    if (variant.round >= 4) {
      html = html
        .replace(/<nav class="topics"[\s\S]*?<\/nav>/, "")
        .replace(/<p class="date">([^<]*)<\/p><h1>[^<]*<\/h1>/, (_, date: string) =>
          `<h1 class="dateline">${date}</h1>${m.flag ? `<p class="flag">${FLAG_ICON}Flag day · ${esc(m.flag)}</p>` : ""}`);
    }
  }
  return html.replace("</body>", `${SWITCHER(variant.key)}</body>`);
}
