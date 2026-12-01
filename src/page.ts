// The paper's one fixed template. Everything from Claude goes through `esc`, never in as raw HTML.
import type { PaperItem } from "./app";
import type { ProfileChange, Vote } from "./store";
import { roadWords, type Brief, type FeedLine, type FeedLines } from "./feeds";
import type { LoginOutcome, TokenDates } from "./login";
import { dateWithoutYear, dayOf, localDay, localDayAndTime, longDate, shortDate, shortDayDate } from "./dates";
import { flagDay } from "./flagdays";
import { kickoffTime, scoreLine } from "./football";
import { dealTitle, type PaperDeals } from "./deals";
import { storyPlace } from "./prompt";

/** `lines` is null for a paper made before it had Feed lines. `deals` is null when the deal forums couldn't be read, and absent before the Deals. */
export type PaperView = {
  id?: number; date: string; madeAt: string; costUsd: number | null; lines: FeedLines | null; items: PaperItem[];
  deals?: PaperDeals | null;
  /** The date's name days, kept with the paper when it's made; papers made before that have none. */
  nameDays?: string[];
};
/** What the owner sees on top of the paper. Null for every other reader. */
export type OwnerView = {
  votes: Map<number, Vote>;
  /** The owner's standing vote on each Deal, by its place among the paper's Deals. */
  dealVotes: Map<number, Vote>;
  notes: string[];
  /** Monday's "Your profile this week": the weekly revision's reason. */
  thisWeek?: string | null;
} | null;

const esc = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const STYLE = `
:root { color-scheme: light dark; --bg: #f5f5f2; --card: #ffffff; --ink: #15171a; --soft: #3d4148; --muted: #6c717a; --line: #e5e5e0;
  --accent: #2f5d50; --accent-soft: #e4eee9; --up: #1f7a4d; --down: #b3261e; --tl: 42%;
  --cheap: #2f8f5b; --dear: #d9622b; --bar: #c9cdd2; --badge: #f3b13b; --badge-ink: #2b1d00;
  --serif: "Times New Roman", Times, Tinos, "Liberation Serif", "Noto Serif", serif; }
@media (prefers-color-scheme: dark) { :root { --bg: #101211; --card: #1a1d1b; --ink: #eceeea; --soft: #c5c9c4; --muted: #949a95; --line: #2a2e2b;
  --accent: #8cc7ad; --accent-soft: #1d2b25; --up: #6fcf97; --down: #f28b82; --tl: 72%; --cheap: #5cc58a; --dear: #f08a56; --bar: #3a403c; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink);
  font: 16px/1.55 ui-sans-serif, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; -webkit-font-smoothing: antialiased; }
main { max-width: 40rem; margin: 0 auto; padding: 1rem 1.1rem 4rem; }
a { color: inherit; }
button { font: inherit; cursor: pointer; }
.top { display: flex; justify-content: space-between; margin-bottom: 1.25rem; font-size: 0.85rem; font-weight: 600; }
.top a { text-decoration: none; color: var(--muted); }
.top a:first-child { color: var(--ink); }
header .date { margin: 0; font-size: 0.85rem; color: var(--muted); }
header h1 { margin: 0.1rem 0 0; font-size: 1.85rem; line-height: 1.15; letter-spacing: -0.025em; }
header h1.dateline { font-family: var(--serif); font-size: 2.1rem; font-weight: 700; letter-spacing: -0.01em; }
header .day { display: flex; align-items: center; gap: 0.45rem; margin: 0.35rem 0 0; font-size: 0.85rem; color: var(--soft); }
header .day svg { flex: none; border-radius: 2px; box-shadow: 0 0 0 1px var(--line); }
header p:not(.date) { margin: 0.4rem 0 0; color: var(--muted); }
h2 { margin: 1.6rem 0 0; padding-bottom: 0.4rem; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.06em; }
.figures { display: grid; grid-template-columns: repeat(3, 1fr); margin: 1.3rem 0 0; border-block: 1px solid var(--line); }
.figures div { min-width: 0; padding: 0.75rem 0.75rem 0.8rem 0; }
.figures div + div { padding-left: 0.75rem; border-left: 1px solid var(--line); }
.figures dt { font-size: 0.72rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; }
.figures dd { margin: 0.15rem 0 0; }
.figures strong { display: block; font-size: 1.3rem; font-weight: 650; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; white-space: nowrap; }
.figures span { display: block; margin-top: 0.1rem; font-size: 0.75rem; color: var(--muted); line-height: 1.35; overflow-wrap: anywhere; }
.up { color: var(--up); } .down { color: var(--down); }
.lines { margin: 1.3rem 0 0; padding: 0.6rem 0; border-block: 1px solid var(--line); font-size: 0.9rem; color: var(--soft); }
.lines p { margin: 0.2rem 0; }
.this-week { margin-top: 1.3rem; padding: 0.8rem 1rem; border-radius: 12px; background: var(--accent-soft); }
.this-week h2 { margin: 0; padding: 0; color: var(--accent); }
.this-week p { margin: 0.2rem 0 0; }
[style*="--hue"] { --topic: hsl(var(--hue) 45% var(--tl)); }
section[id] > h2 { display: flex; gap: 0.5rem; color: var(--topic, var(--ink)); }
section[id] > h2 span { color: var(--muted); font-weight: 500; }
article { padding: 0.95rem 0 1rem; border-top: 1px solid var(--line); }
article .meta { margin: 0 0 0.25rem; font-size: 0.8rem; color: var(--muted); }
article h3 { margin: 0 0 0.3rem; font-family: var(--serif); font-size: 1.34rem; line-height: 1.22; font-weight: 700; }
article h3 a { text-decoration: none; }
article .why { margin: 0; font-family: var(--serif); font-size: 1.1rem; line-height: 1.45; color: var(--soft); }
.update { margin: 0 0 0.25rem; font-size: 0.8rem; color: var(--accent); }
.update a { color: inherit; }
details { margin-top: 0.5rem; }
summary { display: inline-flex; align-items: center; gap: 0.3rem; font-size: 0.85rem; font-weight: 600; color: var(--muted); cursor: pointer; list-style: none; }
summary::-webkit-details-marker { display: none; }
article summary::after { content: "↓"; transition: transform 0.15s; }
article details[open] summary::after { transform: rotate(180deg); }
details > p { margin: 0.4rem 0 0; color: var(--soft); font-size: 0.95rem; }
article details > p { font-family: var(--serif); font-size: 1.06rem; line-height: 1.5; }
.actions { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-top: 0.6rem; }
.actions > a { font-size: 0.85rem; font-weight: 600; color: var(--accent); text-decoration: none; }
.vote { display: flex; gap: 0.35rem; }
.vote button { min-width: 2.75rem; min-height: 2.5rem; border-radius: 999px; border: 1px solid var(--line); background: transparent; font-size: 1rem; }
.vote button[aria-pressed="true"] { background: var(--accent-soft); border-color: var(--accent); }
/* The widgets: weather, electricity and markets. */
.widgets { display: grid; gap: 0.6rem; margin: 1.1rem 0 0.4rem; }
.band { padding: 0.85rem 1rem 0.7rem; border-radius: 20px; color: #fff; background: linear-gradient(165deg, var(--s1), var(--s2)); --s1: #56687d; --s2: #9aa8b7; }
.band[data-sky=sun] { --s1: #2f6fcf; --s2: #7fb6ef; } .band[data-sky=partly] { --s1: #3f6ea6; --s2: #9dbddb; }
.band[data-sky=rain] { --s1: #354556; --s2: #6c7f94; } .band[data-sky=snow] { --s1: #5c7c9e; --s2: #b3c6d9; }
@media (prefers-color-scheme: dark) { .band { filter: brightness(0.78) saturate(0.95); } }
.band-top { display: flex; align-items: center; gap: 0.75rem; }
.band-temp { font-size: 2.9rem; font-weight: 300; line-height: 1; letter-spacing: -0.05em; }
.band-meta { display: flex; flex-direction: column; min-width: 0; font-size: 0.8rem; line-height: 1.35; }
.band-meta b { font-size: 0.92rem; font-weight: 600; } .band-meta span { opacity: 0.85; } .band-meta .precip { opacity: 1; font-weight: 600; }
.band ol { display: flex; justify-content: space-between; margin: 0.7rem 0 0; padding: 0.55rem 0 0; list-style: none; border-top: 1px solid rgba(255,255,255,.28); }
.band li { display: flex; align-items: center; gap: 0.3rem; font-size: 0.76rem; }
.band li span { opacity: 0.75; } .band li b { font-weight: 600; }
@media (max-width: 480px) { .band li { flex-direction: column; gap: 0.15rem; } }
.band-foot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.35rem 1rem; margin-top: 0.6rem; padding-top: 0.55rem;
  border-top: 1px solid rgba(255,255,255,.28); font-size: 0.76rem; }
.band-foot span { display: inline-flex; align-items: center; gap: 0.35rem; }
.band-foot .bad { padding: 0.12rem 0.5rem; margin: -0.12rem 0; border-radius: 999px; background: var(--badge); color: var(--badge-ink); font-weight: 700; }
.band .tile-h, .band .tile-none { color: inherit; }
.tile { min-width: 0; padding: 0.9rem 0.95rem; border-radius: 20px; background: var(--card); border: 1px solid var(--line); }
.tile-h { display: flex; justify-content: space-between; gap: 1rem; margin: 0; font-size: 0.78rem; font-weight: 600; color: var(--muted); }
.tile-h span { font-weight: 500; }
.tile-big { margin: 0.4rem 0 0; font-size: 1.9rem; font-weight: 600; letter-spacing: -0.04em; line-height: 1; font-variant-numeric: tabular-nums; }
.tile-big small { font-size: 0.75rem; letter-spacing: 0; color: var(--muted); font-weight: 600; }
.tile-none { margin: 0.3rem 0 0; color: var(--muted); font-size: 0.9rem; }
.hist { margin-top: 0.8rem; padding-left: 1.4rem; }
.h-plot { position: relative; height: 6.5rem; }
.h-plot svg { display: block; width: 100%; height: 100%; overflow: visible; }
.h-plot line { vector-effect: non-scaling-stroke; stroke-width: 1; }
.h-plot .grid { stroke: var(--line); }
.h-plot .avg { stroke: var(--ink); stroke-width: 1.2; stroke-dasharray: 4 3; opacity: .7; }
.h-plot rect { fill: var(--bar); } .h-plot rect.cheap { fill: var(--cheap); } .h-plot rect.dear { fill: var(--dear); } .h-plot rect.now { fill: var(--ink); }
.h-y { position: absolute; left: -1.4rem; transform: translateY(-50%); font-size: 0.64rem; color: var(--muted); font-variant-numeric: tabular-nums; }
.h-avg { position: absolute; right: 0; transform: translateY(-120%); padding: 0 0.15rem; font-size: 0.62rem; font-weight: 700; color: var(--soft); background: var(--card); }
.h-now { position: absolute; transform: translate(-50%, -135%); padding: 0.05rem 0.3rem; border-radius: 5px; background: var(--ink); color: var(--card);
  font-size: 0.64rem; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.axis { position: relative; height: 1rem; margin-top: 0.25rem; font-size: 0.68rem; color: var(--muted); font-variant-numeric: tabular-nums; }
.axis span { position: absolute; transform: translateX(-50%); }
.axis span:first-child { transform: none; } .axis span:last-child { transform: translateX(-100%); }
.legend { display: flex; flex-wrap: wrap; gap: 0.3rem 0.8rem; margin: 0.5rem 0 0; font-size: 0.68rem; color: var(--muted); }
.legend i { display: inline-block; width: 0.55rem; height: 0.55rem; margin-right: 0.25rem; border-radius: 2px; vertical-align: -0.02rem; background: var(--cheap); }
.legend i.dear { background: var(--dear); } .legend i.now { background: var(--ink); }
.markets { margin: 0.45rem 0 0; padding: 0; list-style: none; }
.markets li { display: flex; justify-content: space-between; align-items: baseline; gap: 0.8rem; padding: 0.42rem 0; border-top: 1px solid var(--line); }
.markets li:first-child { border-top: 0; }
.markets span { font-size: 0.88rem; font-weight: 600; } .markets small { margin-left: 0.3rem; font-weight: 500; color: var(--muted); font-size: 0.72rem; }
.markets strong { font-size: 0.88rem; font-variant-numeric: tabular-nums; }
.markets li.missing { color: var(--muted); font-size: 0.85rem; }
.games { margin: 0.45rem 0 0; padding: 0; list-style: none; }
.games li { display: flex; gap: 0.8rem; padding: 0.5rem 0; border-top: 1px solid var(--line); }
.games li:first-child { border-top: 0; }
.games time { flex: none; font-size: 0.88rem; font-weight: 650; font-variant-numeric: tabular-nums; }
.games b { font-size: 0.92rem; font-weight: 600; } .games small { margin-left: 0.3rem; color: var(--muted); font-size: 0.72rem; }
.games span { display: block; font-size: 0.82rem; color: var(--soft); }
.games + .tile-h { margin-top: 0.6rem; }
.deals ul { margin: 0; padding: 0; list-style: none; }
.deals li { padding: 0.8rem 0; border-top: 1px solid var(--line); }
.deals li:first-child { border-top: 0; }
.deals a { font-weight: 600; color: inherit; }
.deals p { margin: 0.25rem 0 0; color: var(--soft); font-size: 0.92rem; }
.deals .vote { margin-top: 0.45rem; }
textarea, input { width: 100%; padding: 0.7rem; font: inherit; color: inherit; background: var(--card); border: 1px solid var(--line); border-radius: 12px; }
form > button, .login button { margin-top: 0.6rem; min-height: 2.6rem; padding: 0 1.2rem; border: 0; border-radius: 999px; background: var(--ink); color: var(--bg); font-weight: 600; }
.note { margin-top: 1.5rem; }
.note > p { margin: 0 0 0.7rem; color: var(--muted); font-size: 0.9rem; }
.note textarea { min-height: 5rem; }
.note li { margin: 0.25rem 0; }
main > p a, .note a, .this-week a, .login a { color: var(--accent); }
footer { margin-top: 2.5rem; font-size: 0.78rem; color: var(--muted); text-align: center; }
footer p { margin: 0.3rem 0; }
.archive { margin: 1.3rem 0 0; padding: 0; list-style: none; }
.archive li { display: flex; justify-content: space-between; align-items: baseline; padding: 0.8rem 0; border-top: 1px solid var(--line); }
.archive a { font-weight: 600; text-decoration: none; }
.archive .count { color: var(--muted); font-size: 0.85rem; }
.profile-text { margin-top: 1.3rem; padding: 1rem; border-radius: 12px; background: var(--card); border: 1px solid var(--line); white-space: pre-wrap; }
.profile textarea { min-height: 18rem; font: 0.9rem/1.45 ui-monospace, monospace; }
.profile input { margin-top: 0.5rem; }
.log { margin: 0; padding: 0; list-style: none; }
.log li { padding: 0.8rem 0; border-top: 1px solid var(--line); }
.log .when { margin: 0; color: var(--muted); font-size: 0.8rem; }
.log p { margin: 0.2rem 0; }
.log pre { white-space: pre-wrap; font: 0.85rem/1.4 ui-monospace, monospace; }
.login ol { padding-left: 1.2rem; }
.login li { margin: 0.6rem 0; }
.login a { overflow-wrap: anywhere; }
.login input { margin-top: 0.4rem; font-family: ui-monospace, monospace; }
`;

const FAILED: Record<keyof FeedLines, string> = {
  weather: "Weather: no forecast this morning.",
  spot: "Spot price: no prices this morning.",
  markets: "Markets: no figures this morning.",
};

/** The Feed lines, each as its Feed gave it, or one short line saying it failed. */
const lineTexts = (lines: FeedLines) =>
  (Object.keys(FAILED) as (keyof FeedLines)[]).map((key) => lines[key]?.text ?? FAILED[key]);

/** How the row of figures names a Feed, and what it says when the Feed failed. */
const NO_FIGURE: Record<keyof FeedLines, { label: string; why: string }> = {
  weather: { label: "Weather", why: "No forecast this morning." },
  spot: { label: "Electricity", why: "No prices this morning." },
  markets: { label: "Markets", why: "No figures this morning." },
};

/** A figure as it's set: a true minus sign where the source wrote a hyphen. */
const minus = (text: string) => text.replace(/(^|[\s(])-(?=\d)/g, "$1−");

function figure(brief: Brief) {
  const trend = brief.trend ? ` class="${brief.trend}"` : "";
  return `<div><dt>${esc(brief.label)}</dt><dd><strong${trend}>${esc(minus(brief.figure))}</strong>${brief.under.map((u) => ` <span>${esc(minus(u))}</span>`).join("")}</dd></div>`;
}

/** The Feeds as a row of three figures; a paper saved before the short forms shows its lines in full instead. */
function feedLines(lines: FeedLines | null) {
  if (!lines) return "";
  const keys = Object.keys(NO_FIGURE) as (keyof FeedLines)[];
  if (keys.some((key) => lines[key] && !lines[key]!.brief)) {
    return `<section class="lines">${lineTexts(lines).map((t) => `<p>${esc(t)}</p>`).join("\n")}</section>`;
  }
  const cells = keys.map((key) => {
    const brief = lines[key]?.brief;
    return brief ? figure(brief) : `<div><dt>${NO_FIGURE[key].label}</dt><dd><strong>—</strong> <span>${NO_FIGURE[key].why}</span></dd></div>`;
  });
  return `<dl class="figures">\n${cells.join("\n")}\n</dl>`;
}

// ---- The widgets ------------------------------------------------------------------------------

type Sky = "sun" | "partly" | "cloud" | "rain" | "snow";
/** The icon for a sky in words, as the weather sources give it ("light snow showers", "partly cloudy"). */
const skyOf = (words: string): Sky =>
  /snow|sleet/.test(words) ? "snow" : /rain|shower|thunder/.test(words) ? "rain" : /partly/.test(words) ? "partly" : /clear|fair/.test(words) ? "sun" : "cloud";

const CLOUD = "M7 17h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.3 10.35 3.4 3.4 0 0 0 7 17z";
const svgIcon = (size: number, body: string) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
function skyIcon(sky: Sky, size: number) {
  const sun = (cx: number, cy: number, r: number) =>
    `<circle cx="${cx}" cy="${cy}" r="${r}"/>` +
    [0, 45, 90, 135, 180, 225, 270, 315].map((a) => {
      const c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180), f = (n: number) => n.toFixed(2);
      return `<path d="M${f(cx + c * (r + 2))} ${f(cy + s * (r + 2))}L${f(cx + c * (r + 3.6))} ${f(cy + s * (r + 3.6))}"/>`;
    }).join("");
  return svgIcon(size, {
    sun: sun(12, 12, 4.2),
    partly: `${sun(8.5, 8.5, 3)}<path d="${CLOUD}" transform="translate(2 1.5) scale(.88)"/>`,
    cloud: `<path d="${CLOUD}"/>`,
    rain: `<path d="${CLOUD}" transform="translate(0 -3)"/><path d="M9 17.5l-1 3M13 17.5l-1 3M17 17.5l-1 3"/>`,
    snow: `<path d="${CLOUD}" transform="translate(0 -3)"/><path d="M8.5 18.5h.01M12 20h.01M15.5 18.5h.01M10.2 21.6h.01M13.8 21.6h.01" stroke-width="2.4"/>`,
  }[sky]);
}
const SUN_ICON = svgIcon(16, `<path d="M17 18a5 5 0 0 0-10 0M12 3v6M4.2 10.2l1.4 1.4M1 18h2M21 18h2M18.4 11.6l1.4-1.4M3 22h18"/>`);
const ROAD_ICON = svgIcon(16, `<path d="M8 3L4 21M16 3l4 18M12 4v3M12 10.5v3M12 17v3"/>`);
/** Finland's flag; its colours as styles, so no page rule recolours it. */
const FLAG = `<svg width="22" height="14" viewBox="0 0 18 11" aria-hidden="true"><rect width="18" height="11" style="fill:#fff"/><rect x="5" width="3" height="11" style="fill:#002f6c"/><rect y="4" width="18" height="3" style="fill:#002f6c"/></svg>`;

const hh = (hour: number) => String(hour).padStart(2, "0");
const degrees = (t: number) => `${minus(String(Math.round(t)))}°`;
const capital = (text: string) => (text[0]?.toUpperCase() ?? "") + text.slice(1);

type Hours = NonNullable<FeedLine["day"]>["hours"];

/** "Dry all day", "Snow from 15, about 3 mm", "Rain until 11": when the day's precipitation falls. */
export function precipitation(hours: Hours) {
  const wet = hours.filter((h) => h.precip >= 0.1);
  const total = hours.reduce((sum, h) => sum + h.precip, 0);
  if (!wet.length || total < 0.2) return "Dry all day";
  const kind = (sky: string) => (/sleet/.test(sky) ? "Sleet" : /snow/.test(sky) ? "Snow" : "Rain");
  const kinds = [...new Set(wet.map((h) => kind(h.sky)))];
  const what = kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} and ${kinds.at(-1)!.toLowerCase()}` : kinds[0]!;
  const from = wet[0]!.hour, to = wet.at(-1)!.hour + 1, first = hours[0]!.hour, last = hours.at(-1)!.hour + 1;
  const when = from <= first && to >= last ? "all day" : from <= first ? `until ${hh(to)}` : to >= last ? `from ${hh(from)}` : `${hh(from)}–${hh(to)}`;
  return `${what} ${when}, about ${total < 1 ? "1" : Math.round(total)} mm`;
}

/** The weather as a band: now (or the day's high), the day every three hours, the daylight and the roads. */
function weatherBand(line: FeedLine | null, roads: FeedLine | null | undefined, now: Date | null) {
  const road = roads?.state ? `<span class="${roads.state.level ? "bad" : ""}">${ROAD_ICON}${esc(roadWords(roads.state))}</span>` : "";
  const day = line?.day;
  if (!day) {
    return `<section class="band empty" aria-label="Weather"><p class="tile-h">Weather</p><p class="tile-none">No forecast this morning.</p>${road ? `<div class="band-foot">${road}</div>` : ""}</section>`;
  }
  const sky = skyOf(day.conditions);
  const current = now ? day.hours.find((h) => h.hour === now.getHours()) : undefined;
  const wind = `wind up to ${Math.round(day.windMs)} m/s`;
  const steps = day.hours.filter((h) => h.hour % 3 === 0);
  const light = day.daylight;
  const sun = light
    ? `<span>${SUN_ICON}Sun ${light.rise}–${light.set} · ${Math.floor(light.minutes / 60)} h ${light.minutes % 60} min, ${
        light.change === 0 ? "as yesterday" : `${Math.abs(light.change)} min ${light.change < 0 ? "shorter" : "longer"}`}</span>`
    : "";
  return `<section class="band" data-sky="${sky}" aria-label="Weather">
  <div class="band-top">${skyIcon(sky, 44)}
    <div class="band-temp">${degrees(current?.temp ?? day.high)}</div>
    <div class="band-meta"><b>${esc(day.place ? `${day.place} · ${capital(day.conditions)}` : capital(day.conditions))}</b><span>H ${degrees(day.high)} L ${degrees(day.low)} · ${wind}</span><span class="precip">${esc(precipitation(day.hours))}</span></div>
  </div>
  ${steps.length ? `<ol>${steps.map((h) => `<li><span>${hh(h.hour)}</span>${skyIcon(skyOf(h.sky), 18)}<b>${degrees(h.temp)}</b></li>`).join("")}</ol>` : ""}
  ${sun || road ? `<div class="band-foot">${sun}${road}</div>` : ""}
</section>`;
}

/** The day's prices as a histogram: a bar a slot, the four cheapest hours green and the four dearest warm, a dashed average, now in ink. */
function electricity(line: FeedLine | null, now: Date | null) {
  const slots = line?.slots;
  if (!slots?.length) return `<section class="tile" aria-label="Electricity"><p class="tile-h">Electricity today</p><p class="tile-none">No prices this morning.</p></section>`;
  const cents = slots.map((s) => s.cents);
  const mean = cents.reduce((a, b) => a + b, 0) / cents.length;
  const top = Math.max(5, Math.ceil(Math.max(...cents) / 5) * 5);
  const bottom = Math.min(0, Math.floor(Math.min(...cents) / 5) * 5);
  const H = 50;
  const y = (v: number) => ((top - v) / (top - bottom)) * H;
  const pct = (v: number) => ((y(v) / H) * 100).toFixed(1);
  const byHour = new Map<number, number[]>();
  for (const s of slots) byHour.set(s.hour, [...(byHour.get(s.hour) ?? []), s.cents]);
  const ranked = [...byHour].map(([hour, list]) => ({ hour, mean: list.reduce((a, b) => a + b, 0) / list.length })).sort((a, b) => a.mean - b.mean);
  const cheap = new Set(ranked.slice(0, 4).map((h) => h.hour));
  const dear = new Set(ranked.slice(-4).map((h) => h.hour));
  const minutes = (s: { hour: number; minute: number }) => s.hour * 60 + s.minute;
  const nowAt = now ? slots.findLastIndex((s) => minutes(s) <= now.getHours() * 60 + now.getMinutes()) : -1;
  const n = slots.length;
  const gap = n > 48 ? 0.12 : 0.45;
  const bars = slots.map((s, i) => {
    const cls = i === nowAt ? "now" : cheap.has(s.hour) ? "cheap" : dear.has(s.hour) ? "dear" : "";
    const y0 = y(Math.max(0, s.cents)), y1 = y(Math.min(0, s.cents));
    return `<rect x="${((i * 100) / n + gap).toFixed(3)}" y="${y0.toFixed(2)}" width="${(100 / n - 2 * gap).toFixed(3)}" height="${Math.max(0.6, y1 - y0).toFixed(2)}"${cls ? ` class="${cls}"` : ""}/>`;
  }).join("");
  const rule = (v: number, cls: string) => `<line x1="0" x2="100" y1="${y(v).toFixed(2)}" y2="${y(v).toFixed(2)}" class="${cls}"/>`;
  const marks = [top, top / 2, ...(bottom < 0 ? [0, bottom] : [])];
  const nowLabel = nowAt < 0 ? "" : `<span class="h-now" style="left:${(((nowAt + 0.5) / n) * 100).toFixed(2)}%;top:${pct(Math.max(0, slots[nowAt]!.cents))}%">${slots[nowAt]!.cents.toFixed(1)}</span>`;
  const axis = ["00", "06", "12", "18", "24"].map((t, i) => `<span style="left:${i * 25}%">${t}</span>`).join("");
  return `<section class="tile" aria-label="Electricity">
  <p class="tile-h">Electricity today</p>
  <div class="tile-big">${mean.toFixed(2)}<small> c/kWh average</small></div>
  <div class="hist"><div class="h-plot">
    <svg viewBox="0 0 100 ${H}" preserveAspectRatio="none" aria-hidden="true">${marks.map((v) => rule(v, "grid")).join("")}${bars}${rule(mean, "avg")}</svg>
    ${marks.map((v) => `<span class="h-y" style="top:${pct(v)}%">${minus(String(v))}</span>`).join("")}
    <span class="h-avg" style="top:${pct(mean)}%">avg</span>${nowLabel}
  </div><div class="axis">${axis}</div></div>
  <p class="legend"><span><i></i>Cheapest hours</span><span><i class="dear"></i>Dearest</span>${nowAt < 0 ? "" : `<span><i class="now"></i>Now</span>`}</p>
</section>`;
}

/** The Markets as a list: each figure's full name and which way it went at the close. */
function markets(line: FeedLine | null) {
  const figures = line?.figures;
  if (!figures) return `<section class="tile" aria-label="Markets"><p class="tile-h">Markets</p><p class="tile-none">No figures this morning.</p></section>`;
  const newest = figures.map((f) => f.date).sort().at(-1);
  const rows = figures.map((f) => {
    const notes = [f.note, f.date === newest ? "" : shortDate(f.date)].filter(Boolean).join(", ");
    return `<li><span>${esc(f.name)}${notes ? `<small>${esc(notes)}</small>` : ""}</span><strong class="${f.change.startsWith("-") ? "down" : "up"}">${esc(minus(f.change))}</strong></li>`;
  });
  const missing = (line.missing ?? []).map((m) => `<li class="missing">${esc(m)}</li>`);
  return `<section class="tile" aria-label="Markets">
  <p class="tile-h">Markets${newest ? ` <span>At the close, ${esc(shortDayDate(newest))}</span>` : ""}</p>
  <ul class="markets">${[...rows, ...missing].join("")}</ul>
</section>`;
}

/**
 * The day's notable games (kickoff, teams, competition and Claude's reason), then last night's scores. Absent when it
 * has none of them; a note when the Feed failed.
 */
function football(line: FeedLine | null | undefined) {
  if (line === null) return `<section class="tile" aria-label="Football"><p class="tile-h">Football today</p><p class="tile-none">No fixtures this morning.</p></section>`;
  const [picks, scores, missing] = [line?.picks ?? [], line?.scores ?? [], line?.missing ?? []];
  if (!picks.length && !scores.length && !missing.length) return "";
  const games = picks.map((p) =>
    `<li><time>${esc(kickoffTime(p.kickoff))}</time><div><b>${esc(p.home)} – ${esc(p.away)}</b> <small>${esc(p.competition)}</small>${p.reason ? `<span>${esc(p.reason)}</span>` : ""}</div></li>`);
  const results = scores.map((s) => `<li><div><b>${esc(scoreLine(s))}</b> <small>${esc(s.competition)}</small></div></li>`);
  const yesterday = scores.length || missing.length
    ? `<p class="tile-h">Yesterday</p>${results.length ? `<ul class="games">${results.join("")}</ul>` : ""}${missing.map((m) => `<p class="tile-none">${esc(m)}</p>`).join("")}`
    : "";
  return `<section class="tile" aria-label="Football">
  ${picks.length ? `<p class="tile-h">Football today</p>\n  <ul class="games">${games.join("")}</ul>` : `<p class="tile-h">Football</p>`}
  ${yesterday}
</section>`;
}

/** The widgets, for a paper made since they came in; `now` is set when the paper is today's. */
function widgets(lines: FeedLines, now: Date | null) {
  return `<div class="widgets">
${weatherBand(lines.weather, lines.roads, now)}
${electricity(lines.spot, now)}
${markets(lines.markets)}
${football(lines.football)}
</div>`;
}

const credits = ({ lines, deals }: PaperView) => {
  const all = [...(lines ? Object.values(lines).flatMap((line) => line?.credits ?? []) : []), ...(deals?.credits ?? [])];
  return all.length ? `Data: ${all.join(" · ")}` : "";
};


/** An earlier item's id → that paper's date and the item's anchor on it. */
const earlier = (id: string) => {
  const { date, n } = storyPlace(id);
  return { date, href: `/archive/${date}#item-${n}` };
};

/** For an Update, the line under its headline that links the earlier item. */
function updateLine(item: PaperItem) {
  if (!item.update) return "";
  const { date, href } = earlier(item.update.id);
  return `\n  <p class="update"><strong>Update</strong> to <a href="${esc(href)}">${esc(item.update.headline)}</a> (${esc(dateWithoutYear(date))})</p>`;
}

/** The owner's 👍/👎 on the item or Deal at `base`, with their standing vote pressed. */
function voteForm(base: string, vote: Vote | undefined) {
  const button = (value: Vote, label: string, emoji: string) =>
    `<button name="vote" value="${value}" aria-label="${label}" aria-pressed="${vote === value}">${emoji}</button>`;
  return `<form class="vote" method="post" action="${base}/vote">${button("up", "More like this", "👍")}${button("down", "Less like this", "👎")}</form>`;
}

/** The paper an item is drawn in: its saved id, if any, and what the owner sees. */
type ItemContext = { paperId?: number; owner: OwnerView };

/** The `n`th item of the paper (1-based) as an article: its headline and why it matters, the summary folded away. */
function article(item: PaperItem, n: number, ctx: ItemContext, showTopic: boolean) {
  const position = n - 1;
  const base = ctx.paperId === undefined ? null : `/papers/${ctx.paperId}/items/${position}`;
  // Links go through the app, which counts the owner's opens and redirects to the article.
  const href = base ? `${base}/open` : esc(item.url);
  const buttons = ctx.owner && base ? voteForm(base, ctx.owner.votes.get(position)) : "";
  // The page is in English; Claude's text in another language is marked so, for hyphenation and screen readers.
  const lang = item.language === "en" ? "" : ` lang="${esc(item.language)}"`;
  return `<article id="item-${n}">
  <p class="meta">${esc(item.source)}${showTopic ? ` · ${esc(item.topic)}` : ""}</p>
  <h3${lang}><a href="${href}" rel="noopener noreferrer">${esc(item.headline)}</a></h3>${updateLine(item)}
  <p class="why"${lang}>${esc(item.whyItMatters)}</p>
  <details><summary>What happened</summary><p${lang}>${esc(item.summary)}</p></details>
  <div class="actions"><a href="${href}" rel="noopener noreferrer">Read at ${esc(item.source)} ↗</a>${buttons}</div>
</article>`;
}

/** Must-know items, then the rest by Topic, Topics in the order Claude first used them. */
function grouped<T extends { mustKnow: boolean; topic: string }>(items: T[]) {
  const byTopic = new Map<string, T[]>();
  for (const i of items) if (!i.mustKnow) byTopic.set(i.topic, [...(byTopic.get(i.topic) ?? []), i]);
  return { mustKnow: items.filter((i) => i.mustKnow), byTopic };
}

/** Topic colours, spread round the wheel. */
const HUES = [212, 28, 158, 346, 276, 48, 190, 8, 122, 248];

/** Each Topic's hue: taken from its name, so it stays the same from day to day, and moved on to the next free hue when two Topics of a paper would share one. */
function topicHues(topics: string[]) {
  const taken = new Set<number>();
  const hues = new Map<string, number>();
  for (const topic of [...topics].sort()) {
    let at = [...topic].reduce((sum, c) => sum + c.charCodeAt(0), 0) % HUES.length;
    while (taken.has(at) && taken.size < HUES.length) at = (at + 1) % HUES.length;
    taken.add(at);
    hues.set(topic, HUES[at]!);
  }
  return hues;
}

const anchor = (topic: string) => topic.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "topic";

/** The sections, Must-know first; each item keeps its place in the paper (1, 2, …) as its anchor. */
function sections(items: PaperItem[], ctx: ItemContext) {
  const { mustKnow, byTopic } = grouped(items.map((it, i) => ({ ...it, n: i + 1 })));
  const hues = topicHues([...byTopic.keys()]);
  const list = (group: (PaperItem & { n: number })[], showTopic: boolean) => group.map((it) => article(it, it.n, ctx, showTopic)).join("\n");
  const groups = [
    ...(mustKnow.length ? [{ id: "must-know", name: "Must-know", style: "", html: list(mustKnow, true), count: mustKnow.length }] : []),
    ...[...byTopic].map(([topic, group]) => ({
      id: anchor(topic), name: topic, style: ` style="--hue: ${hues.get(topic)}"`, html: list(group, false), count: group.length,
    })),
  ];
  return [...groups.map((g) => `<section id="${g.id}"${g.style}><h2>${esc(g.name)} <span>${g.count}</span></h2>${g.html}</section>`)].join("\n");
}

/**
 * The Deals widget at the foot of the paper, each Deal linking to its io-tech thread through the app, which counts the owner's opens.
 * Absent when there are none; a note when the Feed failed.
 */
function dealsWidget(deals: PaperDeals | null | undefined, ctx: ItemContext) {
  if (deals === null) return `<section class="deals" aria-label="Deals"><h2>Deals</h2><p class="tile-none">The deal forums couldn't be read this morning.</p></section>`;
  if (!deals?.deals.length) return "";
  const items = deals.deals.map((d, position) => {
    const base = ctx.paperId === undefined ? null : `/papers/${ctx.paperId}/deals/${position}`;
    const buttons = ctx.owner && base ? voteForm(base, ctx.owner.dealVotes.get(position)) : "";
    return `<li id="deal-${position + 1}"><a href="${base ? `${base}/open` : esc(d.url)}" rel="noopener noreferrer">${esc(dealTitle(d))}</a>${d.why ? `<p>${esc(d.why)}</p>` : ""}${buttons}</li>`;
  });
  return `<section class="deals" aria-label="Deals"><h2>Deals</h2><ul>${items.join("")}</ul></section>`;
}

const cost = (usd: number | null) => (usd === null ? "" : `This paper's run cost $${usd.toFixed(2)} at API prices.`);

/** What the calendar says of the paper's date, for the line under it: the flag day, if it is one, and the name days. */
function dayFacts(paper: PaperView) {
  const flag = flagDay(paper.date);
  return { flag, facts: [...(flag ? [`Flag day · ${flag}`] : []), ...(paper.nameDays?.length ? [`Nimipäivä: ${paper.nameDays.join(", ")}`] : [])] };
}

/** The football widget as the dry-run prints it: the games and scores, a note when the Feed failed, nothing when it has none. */
const footballText = (line: FeedLine | null | undefined) =>
  line === null ? ["Football: no fixtures this morning."] : line?.picks?.length || line?.scores?.length || line?.missing?.length ? [line.text] : [];

/** The Deals as the dry-run prints them, after the items: a note when the Feed failed, nothing when there are none. */
const dealsText = (deals: PaperDeals | null | undefined) =>
  deals === null ? ["", "Deals: the deal forums couldn't be read this morning."] : deals?.deals.length ? ["", deals.text] : [];

/** The paper as plain text, for the dry-run. */
export function paperText(paper: PaperView) {
  const block = (i: PaperItem) =>
    `* ${i.headline} (${i.source})${i.update ? `\n  Update to: ${i.update.headline} (${i.update.id})` : ""}\n  ${i.summary}\n  Why it matters: ${i.whyItMatters}\n  ${i.url}`;
  const { mustKnow, byTopic } = grouped(paper.items);
  const groups: [string, PaperItem[]][] = [["Must-know", mustKnow], ...byTopic];
  const { facts } = dayFacts(paper);
  return [
    `Morning paper, ${longDate(paper.date)}`,
    ...(facts.length ? [facts.join(" · ")] : []),
    ...(paper.lines ? ["", ...lineTexts(paper.lines), ...(paper.lines.roads ? [paper.lines.roads.text] : []), ...footballText(paper.lines.football)] : []),
    ...groups.filter(([, list]) => list.length).map(([name, list]) => `\n${name.toUpperCase()}\n${list.map(block).join("\n\n")}`),
    ...dealsText(paper.deals),
  ].join("\n");
}

/** The owner's Note box: free text that steers the next papers. */
function noteBox(paperId: number, notes: string[]) {
  const saved = notes.length ? `<p>Your Notes on this paper:</p><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  return `<section class="note" id="note"><h2>Note</h2>
<p>Tell the next papers what you want more or less of.</p>${saved}
<form method="post" action="/papers/${paperId}/note"><textarea name="note" aria-label="Note" placeholder="More local news, less funding rounds"></textarea>
<button>Save Note</button></form></section>`;
}

/** Taps save in the background and light the button, so the page keeps its place. Without JS the forms post as usual. */
const VOTE_SCRIPT = `<script>
document.addEventListener("submit", async (event) => {
  const form = event.target, tapped = event.submitter;
  if (!form.classList.contains("vote") || !tapped) return;
  event.preventDefault();
  const response = await fetch(form.action, { method: "POST", body: new URLSearchParams({ vote: tapped.value }) });
  if (response.ok) for (const button of form.querySelectorAll("button")) button.setAttribute("aria-pressed", button === tapped);
});
</script>`;

/** A paper; with none, "No paper today" and a link to the latest earlier paper, if there is one. */
export function renderPaper(paper: PaperView | null, latest: string | null = null, owner: OwnerView = null, now = new Date()) {
  if (!paper) {
    const earlier = latest ? ` <a href="/archive/${esc(latest)}">The latest is ${esc(longDate(latest))}'s.</a>` : "";
    return page(`<header><h1>No paper today</h1></header>${earlier ? `<p>${earlier.trim()}</p>` : ""}`);
  }
  const thisWeek = owner?.thisWeek
    ? `<section class="this-week"><h2>Your profile this week</h2><p>${esc(owner.thisWeek)} <a href="/profile">See the profile</a></p></section>\n`
    : "";
  const { flag, facts } = dayFacts(paper);
  return page(`<header><h1 class="dateline">${esc(longDate(paper.date))}</h1>${facts.length ? `<p class="day">${flag ? FLAG : ""}${esc(facts.join(" · "))}</p>` : ""}</header>
${"roads" in (paper.lines ?? {}) ? widgets(paper.lines!, paper.date === dayOf(now) ? now : null) : feedLines(paper.lines)}
${thisWeek}
${sections(paper.items, { paperId: paper.id, owner })}
${dealsWidget(paper.deals, { paperId: paper.id, owner })}
${owner && paper.id !== undefined ? noteBox(paper.id, owner.notes) + VOTE_SCRIPT + PROFILE_LINK : ""}
<footer><p>${esc(credits(paper))}</p><p>${esc(cost(paper.costUsd))}</p></footer>`);
}

const PROFILE_LINK = `\n<p><a href="/profile">Your Interest profile and how it changed</a></p>`;

const changeBy = (change: ProfileChange) =>
  change.kind === "seed" ? "Imported from the seed profile" : change.kind === "owner" ? `Edited by ${change.who}` : "Weekly revision";

/** The owner's profile page: the Interest profile as text, a form to edit it, and every change to it. */
export function renderProfile(profile: string | null, log: ProfileChange[]) {
  const entries = log.map(
    (c) => `<li><p class="when">${esc(localDayAndTime(new Date(c.at)))} · ${esc(changeBy(c))}</p>${c.reason ? `<p>${esc(c.reason)}</p>` : ""}
<details><summary>The profile after this change</summary><pre>${esc(c.text.trim())}</pre></details></li>`,
  );
  return page(`<header><h1>Interest profile</h1><p>What the paper thinks you care about. Claude reads it every morning, and revises it each Sunday night from your Feedback.</p></header>
<section class="profile">${profile ? `<div class="profile-text">${esc(profile.trim())}</div>` : "<p>No profile yet.</p>"}
<h2>Edit</h2>
<form method="post" action="/profile"><textarea name="profile" aria-label="Interest profile">${esc(profile ?? "")}</textarea>
<input name="reason" aria-label="What changed" placeholder="What changed (optional)">
<button>Save profile</button></form></section>
<section><h2>Log</h2>${entries.length ? `<ol class="log">${entries.join("\n")}</ol>` : "<p>No changes yet.</p>"}</section>`);
}

/** The archive: every paper by date, newest first. */
export function renderArchive(papers: { date: string; items: number }[]) {
  const rows = papers.map(
    (p) => `<li><a href="/archive/${esc(p.date)}">${esc(longDate(p.date))}</a> <span class="count">${p.items} ${p.items === 1 ? "story" : "stories"}</span></li>`,
  );
  return page(`<header><h1>Archive</h1></header>
${rows.length ? `<ul class="archive">${rows.join("\n")}</ul>` : "<p>No papers yet.</p>"}`);
}

const OUTCOMES: Record<LoginOutcome, string> = {
  saved: "Logged in. The next paper uses the new login.",
  "wrong-code": "That code didn't work, so this login attempt has ended. Start again for a new link.",
  "timed-out": "The login took more than ten minutes, so it was stopped. Start again for a new link.",
  "no-link": "Claude Code didn't show a login link. Try again in a moment.",
};

/** The owner's Claude login page: the state of the saved login, and either a link and code box or a start button. */
export function renderLogin(view: { link: string | null; outcome: LoginOutcome | null; token: TokenDates | null }) {
  const status = view.token
    ? `Claude's login was made on ${esc(localDay(view.token.made))} and is good until ${esc(localDay(view.token.ends))}.`
    : "There is no Claude login yet, so no paper can be made.";
  const said = view.outcome ? `<p class="outcome"><strong>${esc(OUTCOMES[view.outcome])}</strong></p>` : "";
  const steps = view.link
    ? `<ol>
<li>Open <a href="${esc(view.link)}" rel="noopener noreferrer" target="_blank">${esc(view.link)}</a> and approve on claude.ai.</li>
<li>Paste the code claude.ai shows you here, within ten minutes of starting:
<form method="post" action="/claude-login/code"><input name="code" aria-label="Code" autocomplete="off" required>
<button>Finish login</button></form></li>
</ol>`
    : `<form method="post" action="/claude-login/start"><button>${view.token ? "Log in again" : "Log in"}</button></form>
<p>This starts Claude Code's login and shows a claude.ai link to approve. A login lasts a year.</p>`;
  return page(`<header><h1>Claude login</h1></header>
${said}<p>${status}</p>
<section class="login">${steps}</section>`);
}

function page(body: string) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Morning paper</title>
<style>${STYLE}</style>
</head>
<body><main>
<nav class="top"><a href="/">Morning paper</a><a href="/archive">Archive</a></nav>
${body}
</main></body>
</html>`;
}
