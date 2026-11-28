// PROTOTYPE, throwaway: three designs of the paper page, switched with ?variant= and the bar at the bottom.
// Question: what should the paper look like so it reads as designed, and stays simple?
// Run with `bun run prototype`. Not used by the app; the winner gets rewritten into page.ts.
import type { PaperItem } from "./app";
import type { OwnerView, PaperView } from "./page";
import { renderPaper } from "./page";
import { dateWithoutYear, longDate } from "./dates";

const esc = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

type Numbered = PaperItem & { n: number };
type Paper = PaperView & { id: number };

function grouped(items: PaperItem[]) {
  const all = items.map((it, i) => ({ ...it, n: i + 1 }));
  const byTopic = new Map<string, Numbered[]>();
  for (const i of all) if (!i.mustKnow) byTopic.set(i.topic, [...(byTopic.get(i.topic) ?? []), i]);
  return { mustKnow: all.filter((i) => i.mustKnow), byTopic };
}

const lang = (item: PaperItem) => (item.language && item.language !== "en" ? ` lang="${esc(item.language)}"` : "");
const minutes = (items: PaperItem[]) =>
  Math.max(1, Math.round(items.reduce((sum, i) => sum + `${i.headline} ${i.summary} ${i.whyItMatters}`.split(/\s+/).length, 0) / 220));
const open = (paper: Paper, item: Numbered) => `/papers/${paper.id}/items/${item.n - 1}/open`;

/** The Feed lines split into a label and the rest: "Turku today: -7…1 °C, …" → ["Turku today", "-7…1 °C, …"]. */
function feeds(paper: PaperView) {
  const l = paper.lines;
  const split = (text: string | undefined) => {
    if (!text) return null;
    const at = text.indexOf(": ");
    return at < 0 ? { label: "", value: text } : { label: text.slice(0, at), value: text.slice(at + 2) };
  };
  const weather = split(l?.weather?.text);
  const spot = split(l?.spot?.text);
  const marketsLine = split(l?.markets?.text);
  const markets = (marketsLine?.value ?? "").split(" · ").filter(Boolean).map((part) => {
    const m = part.match(/^(.*?) ([\d,.]+) ([+-−][\d.]+%)(.*)$/);
    return m ? { name: m[1]!, value: m[2]!, change: m[3]!, note: m[4]!.trim(), up: !m[3]!.startsWith("-") } : { name: part, value: "", change: "", note: "", up: true };
  });
  const temp = weather?.value.match(/^(-?\d+…-?\d+ °C),?\s*(.*)$/);
  const spotAvg = spot?.value.match(/average ([\d.]+)/)?.[1];
  const spotRange = spot?.value.match(/^([\d.]+–[\d.]+) c\/kWh/)?.[1];
  const spotDear = spot?.value.match(/dearest (.*)$/)?.[1]?.replace(/\.$/, "");
  const credits = l ? Object.values(l).flatMap((line) => line?.credits ?? []) : [];
  return {
    weather, spot, marketsLine, markets, credits,
    temp: temp?.[1]?.replace(/-/g, "−") ?? null, sky: temp?.[2]?.replace(/\.$/, "") ?? weather?.value ?? null,
    place: weather?.label.replace(/ today$/, "") ?? null,
    spotAvg, spotRange, spotDear,
  };
}

const voteForm = (paper: Paper, item: Numbered, owner: OwnerView, up = "👍", down = "👎") => {
  if (!owner) return "";
  const vote = owner.votes.get(item.n - 1);
  const b = (value: string, label: string, face: string) =>
    `<button name="vote" value="${value}" aria-label="${label}" aria-pressed="${vote === value}">${face}</button>`;
  return `<form class="vote" method="post" action="/papers/${paper.id}/items/${item.n - 1}/vote">${b("up", "More like this", up)}${b("down", "Less like this", down)}</form>`;
};

const noteForm = (paper: Paper, owner: OwnerView, title: string, hint: string) => {
  if (!owner) return "";
  const saved = owner.notes.length ? `<ul class="saved">${owner.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  return `<section class="note" id="note"><h2>${title}</h2><p>${hint}</p>${saved}
<form method="post" action="/papers/${paper.id}/note"><textarea name="note" aria-label="Note" placeholder="More local news, less funding rounds"></textarea>
<button>Save note</button></form><p class="profile-link"><a href="/profile">Your Interest profile and how it changed</a></p></section>`;
};

const VOTE_SCRIPT = `<script>
document.addEventListener("submit", async (event) => {
  const form = event.target, tapped = event.submitter;
  if (!form.classList.contains("vote") || !tapped) return;
  event.preventDefault();
  const response = await fetch(form.action, { method: "POST", body: new URLSearchParams({ vote: tapped.value }) });
  if (response.ok) for (const button of form.querySelectorAll("button")) button.setAttribute("aria-pressed", button === tapped);
});
</script>`;

const doc = (style: string, body: string, owner: OwnerView) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Morning paper</title>
<style>${style}</style>
</head>
<body>${body}${owner ? VOTE_SCRIPT : ""}</body>
</html>`;

// ─── A · Broadsheet: a newspaper front page. Masthead, a lead story, sections under ruled small-caps heads. ───

const BROADSHEET = `
:root { color-scheme: light dark; --paper: #f5f0e6; --ink: #1c1a16; --muted: #6d665a; --rule: #d6cdbb; --accent: #9b2c1f; }
@media (prefers-color-scheme: dark) { :root { --paper: #191713; --ink: #ebe5d8; --muted: #a39b8b; --rule: #3b362d; --accent: #e07a5f; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink);
  font: 18px/1.55 "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif;
  -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
.page { max-width: 46rem; margin: 0 auto; padding: 1.25rem 1.25rem 4rem; }
a { color: inherit; }
.sc { font-variant: all-small-caps; letter-spacing: 0.08em; }
.mast { text-align: center; border-bottom: 1px solid var(--ink); padding-bottom: 0.6rem; }
.mast .top { display: flex; justify-content: space-between; font-size: 0.8rem; color: var(--muted);
  border-bottom: 3px double var(--ink); padding-bottom: 0.4rem; }
.mast h1 { margin: 0.6rem 0 0.2rem; font-size: clamp(2.4rem, 9vw, 3.8rem); line-height: 1; font-weight: 700; letter-spacing: -0.02em; }
.mast .dateline { margin: 0; font-size: 0.85rem; color: var(--muted); }
.ears { display: grid; grid-template-columns: 1fr; border-bottom: 1px solid var(--rule); font-size: 0.88rem; }
.ears > div { padding: 0.7rem 0; border-top: 1px solid var(--rule); }
.ears > div:first-child { border-top: 0; }
.ears h2 { margin: 0 0 0.15rem; font-size: 0.8rem; font-weight: 600; color: var(--accent); }
.ears p { margin: 0; }
.ears table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.ears td { padding: 0.05rem 0; }
.ears td.num { text-align: right; }
.ears .note-sm { color: var(--muted); font-size: 0.75rem; }
@media (min-width: 46rem) {
  .ears { grid-template-columns: 1fr 1fr 1.4fr; }
  .ears > div { border-top: 0; padding: 0.8rem 1rem; border-left: 1px solid var(--rule); }
  .ears > div:first-child { border-left: 0; padding-left: 0; }
  .ears > div:last-child { padding-right: 0; }
}
.lead { padding: 1.6rem 0 1.4rem; border-bottom: 1px solid var(--ink); }
.kicker { margin: 0 0 0.35rem; color: var(--accent); font-size: 0.8rem; font-weight: 600; }
.lead h3 { margin: 0 0 0.5rem; font-size: clamp(1.7rem, 5.5vw, 2.4rem); line-height: 1.12; letter-spacing: -0.01em; }
.lead h3 a, .story h3 a { text-decoration: none; }
.lead h3 a:hover, .story h3 a:hover { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.15em; }
.lead .deck { margin: 0 0 0.8rem; font-size: 1.1rem; font-style: italic; color: var(--muted); }
.lead .summary::first-letter { float: left; font-size: 3.4em; line-height: 0.85; padding: 0.06em 0.08em 0 0; font-weight: 700; color: var(--accent); }
.byline { margin: 0 0 0.5rem; font-size: 0.78rem; color: var(--muted); }
.also { display: grid; gap: 0; border-bottom: 1px solid var(--ink); }
.also .story { border-top: 1px solid var(--rule); }
.also .story:first-child { border-top: 0; }
@media (min-width: 46rem) {
  .also { grid-template-columns: 1fr 1fr; }
  .also .story { border-top: 0; padding-right: 1.1rem; }
  .also .story + .story { border-left: 1px solid var(--rule); padding: 1.1rem 0 1.1rem 1.1rem; }
}
.section-head { display: flex; align-items: center; gap: 0.8rem; margin: 2.2rem 0 0.2rem; font-size: 0.9rem; font-weight: 600; }
.section-head::before, .section-head::after { content: ""; flex: 1; border-top: 1px solid var(--rule); }
.story { padding: 1.1rem 0; border-bottom: 1px solid var(--rule); }
.story:last-child { border-bottom: 0; }
.story h3 { margin: 0 0 0.25rem; font-size: 1.28rem; line-height: 1.22; }
.summary { margin: 0 0 0.5rem; hyphens: auto; }
.why { margin: 0; font-style: italic; }
.why b { font-style: normal; font-variant: all-small-caps; letter-spacing: 0.08em; color: var(--accent); }
.update { margin: 0 0 0.3rem; font-size: 0.8rem; color: var(--muted); }
.vote { display: flex; gap: 0.5rem; margin-top: 0.7rem; }
.vote button { min-width: 3rem; min-height: 2.5rem; border: 1px solid var(--rule); border-radius: 2px; background: transparent; font-size: 1.1rem; cursor: pointer; filter: grayscale(1); }
.vote button[aria-pressed="true"] { filter: none; border-color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, transparent); }
.note { margin-top: 2.5rem; padding-top: 1rem; border-top: 3px double var(--ink); }
.note h2 { margin: 0; font-size: 1.1rem; }
.note p { margin: 0.2rem 0 0.6rem; color: var(--muted); font-size: 0.9rem; }
.note textarea { width: 100%; min-height: 5rem; padding: 0.6rem; font: inherit; color: inherit; background: transparent; border: 1px solid var(--rule); }
.note button { margin-top: 0.5rem; min-height: 2.6rem; padding: 0 1.2rem; font: inherit; font-size: 0.95rem; color: var(--paper); background: var(--ink); border: 0; cursor: pointer; }
.profile-link a { color: var(--accent); }
footer { margin-top: 2.5rem; padding-top: 0.8rem; border-top: 1px solid var(--rule); font-size: 0.75rem; color: var(--muted); text-align: center; }
footer nav { display: flex; justify-content: center; gap: 1.5rem; margin-bottom: 0.5rem; font-size: 0.85rem; }
`;

function broadsheet(paper: Paper, owner: OwnerView) {
  const f = feeds(paper);
  const { mustKnow, byTopic } = grouped(paper.items);
  const [lead, ...also] = mustKnow;
  const story = (it: Numbered, kicker = "") => `<article class="story" id="item-${it.n}">
${kicker ? `<p class="kicker sc">${esc(kicker)}</p>` : ""}${it.update ? `<p class="update"><span class="sc">Update</span> to <a href="/archive/${esc(it.update.id.split("/")[0]!)}">${esc(it.update.headline)}</a></p>` : ""}
<h3${lang(it)}><a href="${open(paper, it)}" rel="noopener noreferrer">${esc(it.headline)}</a></h3>
<p class="byline sc">${esc(it.source)}</p>
<p class="summary"${lang(it)}>${esc(it.summary)}</p>
<p class="why"><b>Why it matters</b> <span${lang(it)}>${esc(it.whyItMatters)}</span></p>${voteForm(paper, it, owner)}
</article>`;
  const ears = paper.lines ? `<section class="ears">
<div><h2 class="sc">Weather${f.place ? `, ${esc(f.place)}` : ""}</h2><p>${f.temp ? `<strong>${esc(f.temp)}</strong>, ${esc(f.sky ?? "")}` : esc(f.weather?.value ?? "No forecast this morning.")}</p></div>
<div><h2 class="sc">Electricity</h2><p>${f.spotAvg ? `Average <strong>${esc(f.spotAvg)} c/kWh</strong>, range ${esc(f.spotRange ?? "")}. Dearest ${esc(f.spotDear ?? "")}.` : esc(f.spot?.value ?? "No prices this morning.")}</p></div>
<div><h2 class="sc">${esc(f.marketsLine?.label.replace(/^Markets at the close on /, "Markets, ") ?? "Markets")}</h2>${f.markets.length ? `<table>${f.markets.map((m) => `<tr><td>${esc(m.name)}${m.note ? ` <span class="note-sm">${esc(m.note)}</span>` : ""}</td><td class="num">${esc(m.value)}</td><td class="num">${esc(m.change.replace("-", "−"))}</td></tr>`).join("")}</table>` : "<p>No figures this morning.</p>"}</div>
</section>` : "";
  const body = `<div class="page">
<header class="mast">
<div class="top"><span class="sc">${esc(f.place ?? "")}</span><span class="sc">${paper.items.length} stories · ${minutes(paper.items)} min read</span></div>
<h1>The Morning Paper</h1>
<p class="dateline sc">${esc(longDate(paper.date))}</p>
</header>
${ears}
${owner?.thisWeek ? `<p class="kicker sc" style="margin-top:1rem">Your profile this week</p><p>${esc(owner.thisWeek)} <a href="/profile">See the profile</a></p>` : ""}
${lead ? `<section class="lead" id="item-${lead.n}">
<p class="kicker sc">Must-know · ${esc(lead.topic)}</p>
<h3${lang(lead)}><a href="${open(paper, lead)}" rel="noopener noreferrer">${esc(lead.headline)}</a></h3>
<p class="deck"${lang(lead)}>${esc(lead.whyItMatters)}</p>
<p class="byline sc">${esc(lead.source)}</p>
<p class="summary"${lang(lead)}>${esc(lead.summary)}</p>${voteForm(paper, lead, owner)}
</section>` : ""}
${also.length ? `<section class="also">${also.map((it) => story(it, `Must-know · ${it.topic}`)).join("\n")}</section>` : ""}
${[...byTopic].map(([topic, list]) => `<h2 class="section-head sc">${esc(topic)}</h2>\n${list.map((it) => story(it)).join("\n")}`).join("\n")}
${noteForm(paper, owner, "Letters to the editor", "Tell the next papers what you want more or less of.")}
<footer><nav><a href="/archive">Archive</a>${owner ? `<a href="/profile">Profile</a>` : ""}</nav>
<p>${esc(f.credits.length ? `Data: ${f.credits.join(" · ")}` : "")}</p>${paper.costUsd !== null ? `<p>This paper's run cost $${paper.costUsd.toFixed(2)} at API prices.</p>` : ""}</footer>
</div>`;
  return doc(BROADSHEET, body, owner);
}

// ─── B · Briefing: an app-like morning briefing. Glanceable cards up top, topic chips, stories as cards. ───

const BRIEFING = `
:root { color-scheme: light dark; --bg: #f4f4f1; --card: #ffffff; --ink: #16181d; --muted: #6a6f78; --line: #e6e6e1;
  --accent: #2f5d50; --accent-soft: #e5efe9; --up: #1f7a4d; --down: #b3261e; }
@media (prefers-color-scheme: dark) { :root { --bg: #111312; --card: #1b1e1c; --ink: #eceeea; --muted: #9aa09b; --line: #2a2e2b;
  --accent: #8cc7ad; --accent-soft: #1f2d27; --up: #6fcf97; --down: #f28b82; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink);
  font: 16px/1.55 ui-sans-serif, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; -webkit-font-smoothing: antialiased; }
.page { max-width: 42rem; margin: 0 auto; padding: 1.5rem 1rem 5rem; }
a { color: inherit; }
.eyebrow { margin: 0; color: var(--muted); font-size: 0.8rem; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
header h1 { margin: 0.15rem 0 0.2rem; font-size: 2rem; line-height: 1.15; letter-spacing: -0.025em; font-weight: 700; }
header .sub { margin: 0; color: var(--muted); }
.glance { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(13rem, 1fr); gap: 0.6rem; margin: 1.25rem -1rem 0;
  padding: 0 1rem 0.25rem; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none; }
.glance::-webkit-scrollbar { display: none; }
.tile { scroll-snap-align: start; background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 0.85rem 1rem; }
.tile h2 { margin: 0 0 0.35rem; font-size: 0.75rem; color: var(--muted); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
.tile .big { margin: 0; font-size: 1.5rem; font-weight: 650; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.tile .big small { font-size: 0.85rem; font-weight: 500; color: var(--muted); letter-spacing: 0; }
.tile p { margin: 0.15rem 0 0; font-size: 0.85rem; color: var(--muted); }
.tile.markets { grid-row: span 1; }
.tile ul { margin: 0; padding: 0; list-style: none; font-size: 0.85rem; font-variant-numeric: tabular-nums; }
.tile li { display: flex; justify-content: space-between; gap: 0.75rem; padding: 0.1rem 0; }
.tile li .ch { font-weight: 600; }
.tile li .ch.up { color: var(--up); } .tile li .ch.down { color: var(--down); }
.chips { position: sticky; top: 0; z-index: 2; display: flex; gap: 0.4rem; margin: 1.25rem -1rem 0; padding: 0.6rem 1rem;
  overflow-x: auto; scrollbar-width: none; background: color-mix(in srgb, var(--bg) 88%, transparent); backdrop-filter: blur(10px); }
.chips::-webkit-scrollbar { display: none; }
.chips a { flex: none; padding: 0.3rem 0.75rem; border-radius: 999px; border: 1px solid var(--line); background: var(--card);
  font-size: 0.85rem; text-decoration: none; white-space: nowrap; }
.chips a.mk { background: var(--ink); color: var(--bg); border-color: var(--ink); }
.group { margin-top: 1.5rem; scroll-margin-top: 3.5rem; }
.group > h2 { display: flex; align-items: baseline; gap: 0.5rem; margin: 0 0 0.6rem; font-size: 1.05rem; letter-spacing: -0.01em; }
.group > h2 span { color: var(--muted); font-weight: 500; font-size: 0.9rem; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 1rem 1.1rem 0.9rem; margin-bottom: 0.6rem; }
.card .meta { display: flex; align-items: center; gap: 0.5rem; margin: 0 0 0.4rem; font-size: 0.8rem; color: var(--muted); }
.card .num { display: inline-grid; place-items: center; width: 1.5rem; height: 1.5rem; border-radius: 999px; background: var(--ink); color: var(--card); font-size: 0.75rem; font-weight: 700; }
.card h3 { margin: 0 0 0.4rem; font-size: 1.14rem; line-height: 1.3; letter-spacing: -0.012em; font-weight: 650; }
.card h3 a { text-decoration: none; }
.card .summary { margin: 0 0 0.7rem; color: color-mix(in srgb, var(--ink) 86%, var(--bg)); }
.card .why { margin: 0; padding: 0.6rem 0.8rem; border-radius: 10px; background: var(--accent-soft); font-size: 0.92rem; }
.card .why b { display: block; font-size: 0.72rem; letter-spacing: 0.05em; text-transform: uppercase; color: var(--accent); }
.card .update { margin: 0 0 0.4rem; font-size: 0.8rem; color: var(--accent); font-weight: 600; }
.card footer { display: flex; align-items: center; justify-content: space-between; margin-top: 0.8rem; }
.card footer .read { font-size: 0.88rem; font-weight: 600; color: var(--accent); text-decoration: none; }
.vote { display: flex; gap: 0.35rem; }
.vote button { min-width: 2.75rem; min-height: 2.5rem; border-radius: 999px; border: 1px solid var(--line); background: transparent; font-size: 1.05rem; cursor: pointer; }
.vote button[aria-pressed="true"] { background: var(--accent-soft); border-color: var(--accent); }
.note { margin-top: 2rem; background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 1.1rem; }
.note h2 { margin: 0; font-size: 1.05rem; }
.note p { margin: 0.2rem 0 0.7rem; color: var(--muted); font-size: 0.9rem; }
.note textarea { width: 100%; min-height: 5rem; padding: 0.7rem; font: inherit; color: inherit; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; }
.note button { margin-top: 0.6rem; min-height: 2.6rem; padding: 0 1.2rem; border: 0; border-radius: 999px; background: var(--accent); color: var(--card); font: inherit; font-weight: 600; cursor: pointer; }
.profile-link a { color: var(--accent); }
.foot { margin-top: 2rem; font-size: 0.78rem; color: var(--muted); text-align: center; }
.foot nav { display: flex; justify-content: center; gap: 1.2rem; margin-bottom: 0.4rem; font-size: 0.9rem; }
`;

function briefing(paper: Paper, owner: OwnerView) {
  const f = feeds(paper);
  const { mustKnow, byTopic } = grouped(paper.items);
  const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const card = (it: Numbered, numbered: boolean) => `<article class="card" id="item-${it.n}">
<p class="meta">${numbered ? `<span class="num">${mustKnow.indexOf(it) + 1}</span>` : ""}<span>${esc(it.source)}</span>${numbered ? `<span>·</span><span>${esc(it.topic)}</span>` : ""}</p>
${it.update ? `<p class="update">Update · ${esc(it.update.headline)}</p>` : ""}<h3${lang(it)}><a href="${open(paper, it)}" rel="noopener noreferrer">${esc(it.headline)}</a></h3>
<p class="summary"${lang(it)}>${esc(it.summary)}</p>
<p class="why"><b>Why it matters</b><span${lang(it)}>${esc(it.whyItMatters)}</span></p>
<footer><a class="read" href="${open(paper, it)}" rel="noopener noreferrer">Read the story →</a>${voteForm(paper, it, owner)}</footer>
</article>`;
  const hour = new Date(paper.madeAt).getHours();
  const body = `<div class="page">
<header>
<p class="eyebrow">Morning paper</p>
<h1>${hour < 12 ? "Good morning." : "Your paper."}</h1>
<p class="sub">${esc(dateWithoutYear(paper.date))} · ${paper.items.length} stories · about ${minutes(paper.items)} minutes</p>
</header>
${paper.lines ? `<div class="glance">
<section class="tile"><h2>${esc(f.place ?? "Weather")}</h2><p class="big">${esc(f.temp ?? "—")}</p><p>${esc(f.sky ?? "No forecast this morning.")}</p></section>
<section class="tile"><h2>Electricity</h2><p class="big">${esc(f.spotAvg ?? "—")} <small>c/kWh avg</small></p><p>${f.spotRange ? `${esc(f.spotRange)} · dearest ${esc(f.spotDear ?? "")}` : "No prices this morning."}</p></section>
<section class="tile markets"><h2>Markets</h2><ul>${f.markets.map((m) => `<li><span>${esc(m.name.replace("OMX Helsinki 25", "OMXH25"))}</span><span class="ch ${m.up ? "up" : "down"}">${esc(m.change.replace("-", "−"))}</span></li>`).join("")}</ul></section>
</div>` : ""}
${owner?.thisWeek ? `<section class="note"><h2>Your profile this week</h2><p>${esc(owner.thisWeek)} <a href="/profile">See the profile</a></p></section>` : ""}
<nav class="chips">${mustKnow.length ? `<a class="mk" href="#must-know">Must-know</a>` : ""}${[...byTopic.keys()].map((t) => `<a href="#${slug(t)}">${esc(t)}</a>`).join("")}</nav>
${mustKnow.length ? `<section class="group" id="must-know"><h2>Must-know <span>${mustKnow.length}</span></h2>${mustKnow.map((it) => card(it, true)).join("\n")}</section>` : ""}
${[...byTopic].map(([topic, list]) => `<section class="group" id="${slug(topic)}"><h2>${esc(topic)} <span>${list.length}</span></h2>${list.map((it) => card(it, false)).join("\n")}</section>`).join("\n")}
${noteForm(paper, owner, "Steer tomorrow's paper", "Tell the next papers what you want more or less of.")}
<div class="foot"><nav><a href="/archive">Archive</a>${owner ? `<a href="/profile">Profile</a>` : ""}</nav>
<p>${esc(f.credits.length ? `Data: ${f.credits.join(" · ")}` : "")}</p>${paper.costUsd !== null ? `<p>Run cost $${paper.costUsd.toFixed(2)} at API prices.</p>` : ""}</div>
</div>`;
  return doc(BRIEFING, body, owner);
}

// ─── C · Margin: editorial minimal. Big date, a mono data strip, topics in the margin, one highlighter colour. ───

const MARGIN = `
:root { color-scheme: light dark; --bg: #fdfdfb; --ink: #111111; --muted: #737373; --rule: #e4e4e0; --mark: #ffe45c; --mark-ink: #111; }
@media (prefers-color-scheme: dark) { :root { --bg: #0e0e0e; --ink: #f1f1ee; --muted: #8c8c88; --rule: #262624; --mark: #7a6a12; --mark-ink: #fff8cc; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 17px/1.6 Charter, "Bitstream Charter", "Sitka Text", Cambria, Georgia, serif; -webkit-font-smoothing: antialiased; }
.page { max-width: 50rem; margin: 0 auto; padding: 2rem 1.25rem 5rem; }
a { color: inherit; }
.sans { font-family: "Helvetica Neue", "Inter", "Segoe UI", Arial, sans-serif; }
.mono { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
header { display: grid; gap: 0.25rem; }
header .date { margin: 0; font-size: clamp(3.4rem, 15vw, 6rem); line-height: 0.9; font-weight: 800; letter-spacing: -0.055em; }
header .what { margin: 0.4rem 0 0; font-size: 0.8rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
.strip { margin: 1.8rem 0 0; border-top: 2px solid var(--ink); border-bottom: 1px solid var(--rule); font-size: 0.78rem; line-height: 1.5; }
.strip div { display: grid; grid-template-columns: 6.5rem 1fr; gap: 0.75rem; padding: 0.45rem 0; border-top: 1px solid var(--rule); }
.strip div:first-child { border-top: 0; }
.strip dt { color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
.strip dd { margin: 0; }
.strip .up { color: inherit; } .strip .down { color: var(--muted); }
.row { display: grid; grid-template-columns: 1fr; gap: 0.2rem 2rem; padding: 1.6rem 0; border-bottom: 1px solid var(--rule); }
.row .side { display: flex; gap: 0.75rem; align-items: baseline; font-size: 0.72rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
.row .side .n { color: var(--ink); font-weight: 700; }
@media (min-width: 44rem) {
  .row { grid-template-columns: 9.5rem 1fr; }
  .row .side { flex-direction: column; gap: 0.2rem; padding-top: 0.3rem; }
  .strip div { grid-template-columns: 9.5rem 1fr; gap: 2rem; }
}
.row h3 { margin: 0 0 0.5rem; font-size: 1.45rem; line-height: 1.18; font-weight: 750; letter-spacing: -0.02em; }
.row h3 a { text-decoration: none; }
.row h3 a:hover { text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 0.12em; }
.row.mk h3 a { background: linear-gradient(transparent 58%, var(--mark) 58%); color: var(--mark-ink); color: inherit; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
.row .summary { margin: 0 0 0.6rem; hyphens: auto; }
.row .why { margin: 0; color: var(--muted); }
.row .why::before { content: "→ "; color: var(--ink); }
.row .src { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin: 0.8rem 0 0; font-size: 0.8rem; }
.row .src a { text-underline-offset: 0.2em; }
.row .update { margin: 0 0 0.35rem; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
.part { margin: 3rem 0 0; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.08em; padding-bottom: 0.5rem; border-bottom: 2px solid var(--ink); }
.vote { display: flex; gap: 0.3rem; }
.vote button { min-width: 2.6rem; min-height: 2.3rem; border: 1px solid var(--rule); background: transparent; border-radius: 0; font-size: 1rem; cursor: pointer; filter: grayscale(1); opacity: 0.75; }
.vote button[aria-pressed="true"] { filter: none; opacity: 1; background: var(--mark); border-color: var(--mark); }
.note { margin-top: 3rem; }
.note h2 { margin: 0; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.08em; padding-bottom: 0.5rem; border-bottom: 2px solid var(--ink); }
.note p { color: var(--muted); }
.note textarea { width: 100%; min-height: 5rem; padding: 0.7rem; font: inherit; color: inherit; background: transparent; border: 1px solid var(--ink); border-radius: 0; }
.note button { margin-top: 0.6rem; min-height: 2.6rem; padding: 0 1.3rem; border: 0; background: var(--ink); color: var(--bg); font: 600 0.85rem/1 "Helvetica Neue", Arial, sans-serif; text-transform: uppercase; letter-spacing: 0.06em; cursor: pointer; }
.foot { margin-top: 3rem; font-size: 0.72rem; color: var(--muted); }
.foot nav { display: flex; gap: 1.5rem; margin-bottom: 0.5rem; font-size: 0.8rem; color: var(--ink); text-transform: uppercase; letter-spacing: 0.06em; }
`;

function margin(paper: Paper, owner: OwnerView) {
  const f = feeds(paper);
  const { mustKnow, byTopic } = grouped(paper.items);
  const d = new Date(`${paper.date}T12:00:00Z`);
  let shown = 0;
  const row = (it: Numbered, side: string, mk: boolean) => `<article class="row${mk ? " mk" : ""}" id="item-${it.n}">
<div class="side sans"><span class="n">${String(++shown).padStart(2, "0")}</span><span>${esc(side)}</span></div>
<div>${it.update ? `<p class="update sans">Update to ${esc(it.update.headline)}</p>` : ""}<h3 class="sans"${lang(it)}><a href="${open(paper, it)}" rel="noopener noreferrer">${esc(it.headline)}</a></h3>
<p class="summary"${lang(it)}>${esc(it.summary)}</p>
<p class="why"${lang(it)}>${esc(it.whyItMatters)}</p>
<div class="src sans"><a href="${open(paper, it)}" rel="noopener noreferrer">${esc(it.source)} ↗</a>${voteForm(paper, it, owner, "+", "−")}</div></div>
</article>`;
  const body = `<div class="page">
<header>
<p class="date sans">${d.getUTCDate()}.${d.getUTCMonth() + 1}.</p>
<p class="what sans">${esc(longDate(paper.date).split(" ")[0]!)} · Morning paper · ${paper.items.length} stories · ${minutes(paper.items)} min</p>
</header>
${paper.lines ? `<dl class="strip mono">
<div><dt>${esc(f.place ?? "Weather")}</dt><dd>${esc(f.weather?.value ?? "No forecast this morning.")}</dd></div>
<div><dt>Electricity</dt><dd>${esc(f.spot?.value ?? "No prices this morning.")}</dd></div>
<div><dt>Markets</dt><dd>${f.markets.map((m) => `${esc(m.name.replace("OMX Helsinki 25", "OMXH25"))} <span class="${m.up ? "up" : "down"}">${esc(m.change.replace("-", "−"))}</span>`).join(" &nbsp;·&nbsp; ") || "No figures this morning."}</dd></div>
</dl>` : ""}
${owner?.thisWeek ? `<p class="part sans">Your profile this week</p><p>${esc(owner.thisWeek)} <a href="/profile">See the profile</a></p>` : ""}
${mustKnow.length ? `<h2 class="part sans">Must-know</h2>${mustKnow.map((it) => row(it, it.topic, true)).join("\n")}` : ""}
<h2 class="part sans">The rest</h2>
${[...byTopic].map(([topic, list]) => list.map((it) => row(it, topic, false)).join("\n")).join("\n")}
${noteForm(paper, owner, "Note to the editor", "Tell the next papers what you want more or less of.")}
<div class="foot sans"><nav><a href="/archive">Archive</a>${owner ? `<a href="/profile">Profile</a>` : ""}</nav>
<p>${esc(f.credits.length ? `Data: ${f.credits.join(" · ")}` : "")}${paper.costUsd !== null ? ` · run cost $${paper.costUsd.toFixed(2)}` : ""}</p></div>
</div>`;
  return doc(MARGIN, body, owner);
}

// ─── Shared by the B family: a stable hue per Topic, so a Topic keeps its colour day to day. ───

const HUES = [212, 28, 158, 346, 276, 48, 190, 8, 122, 248];
// Prototype shortcut: each render sets the paper's Topics, and a Topic's hue is its place among them, so none clash.
let topicOrder: string[] = [];
const useTopics = (paper: PaperView) => { topicOrder = [...new Set(paper.items.map((i) => i.topic))]; };
const hue = (topic: string) => HUES[Math.max(0, topicOrder.indexOf(topic)) % HUES.length]!;
const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const change = (m: { change: string }) => m.change.replace("-", "−");
const short = (name: string) => name.replace("OMX Helsinki 25", "OMXH25");

const B_BASE = `
:root { color-scheme: light dark; --bg: #f5f5f2; --card: #ffffff; --ink: #15171a; --soft: #3d4148; --muted: #6c717a; --line: #e5e5e0;
  --accent: #2f5d50; --accent-soft: #e4eee9; --up: #1f7a4d; --down: #b3261e; --l: 42%; --s: 94%; }
@media (prefers-color-scheme: dark) { :root { --bg: #101211; --card: #1a1d1b; --ink: #eceeea; --soft: #c5c9c4; --muted: #949a95; --line: #2a2e2b;
  --accent: #8cc7ad; --accent-soft: #1d2b25; --up: #6fcf97; --down: #f28b82; --l: 72%; --s: 20%; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink);
  font: 16px/1.55 ui-sans-serif, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; -webkit-font-smoothing: antialiased; }
a { color: inherit; }
.t { --tc: hsl(var(--h) 45% var(--l)); --tb: hsl(var(--h) 45% var(--s)); }
.up { color: var(--up); } .down { color: var(--down); }
.vote { display: flex; gap: 0.35rem; }
.vote button { min-width: 2.6rem; min-height: 2.4rem; border-radius: 999px; border: 1px solid var(--line); background: transparent; font-size: 1rem; cursor: pointer; }
.vote button[aria-pressed="true"] { background: var(--accent-soft); border-color: var(--accent); }
.note { margin-top: 2rem; }
.note h2 { margin: 0; font-size: 1.05rem; }
.note p { margin: 0.2rem 0 0.7rem; color: var(--muted); font-size: 0.9rem; }
.note textarea { width: 100%; min-height: 5rem; padding: 0.7rem; font: inherit; color: inherit; background: var(--card); border: 1px solid var(--line); border-radius: 12px; }
.note button { margin-top: 0.6rem; min-height: 2.6rem; padding: 0 1.2rem; border: 0; border-radius: 999px; background: var(--ink); color: var(--bg); font: inherit; font-weight: 600; cursor: pointer; }
.profile-link a { color: var(--accent); }
.foot { margin-top: 2.5rem; font-size: 0.78rem; color: var(--muted); text-align: center; }
.foot nav { display: flex; justify-content: center; gap: 1.2rem; margin-bottom: 0.4rem; font-size: 0.9rem; color: var(--ink); }
`;

const footer = (paper: Paper, owner: OwnerView, credits: string[]) => `<div class="foot"><nav><a href="/archive">Archive</a>${owner ? `<a href="/profile">Profile</a>` : ""}</nav>
<p>${esc(credits.length ? `Data: ${credits.join(" · ")}` : "")}</p>${paper.costUsd !== null ? `<p>Run cost $${paper.costUsd.toFixed(2)} at API prices.</p>` : ""}</div>`;

// ─── B2 · Skim: B without the boxes. Headline and why-it-matters only; the summary opens on a tap. ───

const SKIM = B_BASE + `
.page { max-width: 40rem; margin: 0 auto; padding: 1.75rem 1.1rem 5rem; }
header .date { margin: 0; font-size: 0.85rem; color: var(--muted); }
header h1 { margin: 0.1rem 0 0; font-size: 1.85rem; line-height: 1.15; letter-spacing: -0.025em; }
.stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0; margin: 1.3rem 0 0; border-block: 1px solid var(--line); }
.stat { padding: 0.75rem 0.75rem 0.8rem 0; }
.stat + .stat { padding-left: 0.75rem; border-left: 1px solid var(--line); }
.stat dt { font-size: 0.72rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; }
.stat dd { margin: 0.15rem 0 0; font-size: 1.3rem; font-weight: 650; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; white-space: nowrap; }
.stat dd small { display: block; margin-top: 0.1rem; font-size: 0.75rem; font-weight: 450; color: var(--muted); letter-spacing: 0; white-space: normal; line-height: 1.35; }
.chips { position: sticky; top: 0; z-index: 2; display: flex; gap: 0.35rem; margin: 0 -1.1rem; padding: 0.7rem 1.1rem;
  overflow-x: auto; scrollbar-width: none; background: color-mix(in srgb, var(--bg) 90%, transparent); backdrop-filter: blur(10px); }
.chips::-webkit-scrollbar { display: none; }
.chips a { flex: none; display: flex; align-items: center; gap: 0.4rem; padding: 0.3rem 0.7rem; border-radius: 999px; font-size: 0.85rem; text-decoration: none; white-space: nowrap; background: var(--card); border: 1px solid var(--line); }
.chips a::before { content: ""; flex: none; width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--tc, var(--ink)); }
.group { margin-top: 1.4rem; scroll-margin-top: 3.6rem; }
.group > h2 { display: flex; align-items: center; gap: 0.5rem; margin: 0; padding-bottom: 0.4rem; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--tc, var(--ink)); }
.group > h2 span { color: var(--muted); font-weight: 500; }
.story { padding: 0.95rem 0 1rem; border-top: 1px solid var(--line); }
.story .meta { margin: 0 0 0.25rem; font-size: 0.8rem; color: var(--muted); }
.story h3 { margin: 0 0 0.3rem; font-size: 1.12rem; line-height: 1.3; letter-spacing: -0.012em; font-weight: 650; }
.story h3 a { text-decoration: none; }
.story .why { margin: 0; color: var(--soft); }
.story .update { margin: 0 0 0.25rem; font-size: 0.78rem; font-weight: 600; color: var(--accent); }
.story details { margin-top: 0.5rem; }
.story summary { display: inline-flex; align-items: center; gap: 0.3rem; font-size: 0.85rem; font-weight: 600; color: var(--muted); cursor: pointer; list-style: none; }
.story summary::-webkit-details-marker { display: none; }
.story summary::after { content: "↓"; transition: transform 0.15s; }
.story details[open] summary::after { transform: rotate(180deg); }
.story details p { margin: 0.4rem 0 0; color: var(--soft); font-size: 0.95rem; }
.story .actions { display: flex; align-items: center; justify-content: space-between; margin-top: 0.6rem; }
.story .read { font-size: 0.85rem; font-weight: 600; color: var(--accent); text-decoration: none; }
`;

function skim(paper: Paper, owner: OwnerView) {
  useTopics(paper);
  const f = feeds(paper);
  const { mustKnow, byTopic } = grouped(paper.items);
  const story = (it: Numbered, showTopic: boolean) => `<article class="story" id="item-${it.n}">
<p class="meta">${esc(it.source)}${showTopic ? ` · ${esc(it.topic)}` : ""}</p>
${it.update ? `<p class="update">Update · ${esc(it.update.headline)}</p>` : ""}<h3${lang(it)}><a href="${open(paper, it)}" rel="noopener noreferrer">${esc(it.headline)}</a></h3>
<p class="why"${lang(it)}>${esc(it.whyItMatters)}</p>
<details><summary>What happened</summary><p${lang(it)}>${esc(it.summary)}</p></details>
<div class="actions"><a class="read" href="${open(paper, it)}" rel="noopener noreferrer">Read at ${esc(it.source)} ↗</a>${voteForm(paper, it, owner)}</div>
</article>`;
  const omx = f.markets[0];
  const body = `<div class="page">
<header><p class="date">${esc(longDate(paper.date))}</p><h1>${paper.items.length} stories, ${minutes(paper.items)} minutes</h1></header>
${paper.lines ? `<dl class="stats">
<div class="stat"><dt>${esc(f.place ?? "Weather")}</dt><dd>${esc(f.temp ?? "—")}<small>${esc(f.sky ?? "No forecast")}</small></dd></div>
<div class="stat"><dt>Electricity</dt><dd>${esc(f.spotAvg ?? "—")}<small>c/kWh average, dearest ${esc(f.spotDear ?? "—")}</small></dd></div>
<div class="stat"><dt>${omx ? esc(short(omx.name)) : "Markets"}</dt><dd class="${omx?.up ? "up" : "down"}">${omx ? esc(change(omx)) : "—"}<small>${f.markets.slice(1, 3).map((m) => `${esc(short(m.name))} ${esc(change(m))}`).join(", ")}</small></dd></div>
</dl>` : ""}
${owner?.thisWeek ? `<p>${esc(owner.thisWeek)} <a href="/profile">See the profile</a></p>` : ""}
<nav class="chips">${mustKnow.length ? `<a href="#must-know">Must-know</a>` : ""}${[...byTopic.keys()].map((t) => `<a class="t" style="--h:${hue(t)}" href="#${slug(t)}">${esc(t)}</a>`).join("")}</nav>
${mustKnow.length ? `<section class="group" id="must-know"><h2>Must-know <span>${mustKnow.length}</span></h2>${mustKnow.map((it) => story(it, true)).join("\n")}</section>` : ""}
${[...byTopic].map(([topic, list]) => `<section class="group t" style="--h:${hue(topic)}" id="${slug(topic)}"><h2>${esc(topic)} <span>${list.length}</span></h2>${list.map((it) => story(it, false)).join("\n")}</section>`).join("\n")}
${noteForm(paper, owner, "Steer tomorrow's paper", "Tell the next papers what you want more or less of.")}
${footer(paper, owner, f.credits)}
</div>`;
  return doc(SKIM, body, owner);
}

// ─── B3 · Sidebar: on a wide screen the day's figures and the Topics sit in a sticky left column. ───

const SIDEBAR = B_BASE + `
.shell { max-width: 72rem; margin: 0 auto; padding: 1.5rem 1rem 5rem; display: grid; gap: 1.5rem; }
.shell > * { min-width: 0; }
@media (min-width: 60rem) { .shell { grid-template-columns: 17rem 1fr; gap: 2.5rem; padding-top: 2.5rem; }
  aside { position: sticky; top: 2.5rem; align-self: start; max-height: calc(100vh - 3rem); overflow: auto; } }
aside .day { display: flex; align-items: baseline; gap: 0.6rem; }
aside .day b { font-size: 3rem; line-height: 1; font-weight: 750; letter-spacing: -0.04em; }
aside .day span { color: var(--muted); font-size: 0.9rem; line-height: 1.3; }
aside .count { margin: 0.4rem 0 0; font-size: 0.85rem; color: var(--muted); }
.panel { margin-top: 1rem; background: var(--card); border-radius: 16px; padding: 0.3rem 1rem; box-shadow: 0 1px 2px rgb(0 0 0 / 0.04); }
.panel div { padding: 0.65rem 0; border-top: 1px solid var(--line); }
.panel div:first-child { border-top: 0; }
.panel dt { font-size: 0.72rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; }
.panel dd { margin: 0.1rem 0 0; font-size: 0.9rem; }
.panel dd b { font-size: 1.15rem; font-variant-numeric: tabular-nums; }
.panel ul { margin: 0.2rem 0 0; padding: 0; list-style: none; font-size: 0.85rem; font-variant-numeric: tabular-nums; }
.panel li { display: flex; justify-content: space-between; }
.topics { display: flex; gap: 0.35rem; margin: 1rem -1rem 0; padding: 0 1rem; overflow-x: auto; scrollbar-width: none; }
.topics a { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; padding: 0.35rem 0.75rem; border-radius: 999px; background: var(--card); font-size: 0.85rem; text-decoration: none; white-space: nowrap; }
.topics a::before { content: ""; flex: none; width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--tc, var(--ink)); }
.topics a span { color: var(--muted); }
@media (min-width: 60rem) { .topics { flex-direction: column; margin: 1rem 0 0; padding: 0; overflow: visible; }
  .topics a { border-radius: 10px; background: transparent; padding: 0.35rem 0.5rem; }
  .topics a:hover { background: var(--card); }
  .topics a span { margin-left: auto; } }
.group { scroll-margin-top: 1rem; }
.group + .group { margin-top: 1.8rem; }
.group > h2 { display: flex; align-items: center; gap: 0.5rem; margin: 0 0 0.7rem; font-size: 1.1rem; letter-spacing: -0.01em; }
.group > h2::before { content: ""; width: 0.6rem; height: 0.6rem; border-radius: 50%; background: var(--tc, var(--ink)); }
.cards { display: grid; gap: 0.75rem; }
@media (min-width: 80rem) { .cards { grid-template-columns: 1fr 1fr; } }
.card { display: flex; flex-direction: column; background: var(--card); border-radius: 18px; padding: 1.1rem 1.2rem 1rem; box-shadow: 0 1px 2px rgb(0 0 0 / 0.04), 0 6px 20px rgb(0 0 0 / 0.04); }
.card .pill { align-self: flex-start; margin: 0 0 0.6rem; padding: 0.15rem 0.55rem; border-radius: 999px; font-size: 0.75rem; font-weight: 600; color: var(--tc); background: var(--tb); }
.card .src { margin: 0 0 0.3rem; font-size: 0.8rem; color: var(--muted); }
.card h3 { margin: 0 0 0.45rem; font-size: 1.15rem; line-height: 1.3; letter-spacing: -0.012em; font-weight: 650; }
.card h3 a { text-decoration: none; }
.card .summary { margin: 0 0 0.7rem; color: var(--soft); }
.card .why { margin: auto 0 0; padding-left: 0.75rem; border-left: 3px solid var(--tc, var(--accent)); font-size: 0.92rem; }
.card .update { margin: 0 0 0.3rem; font-size: 0.78rem; font-weight: 600; color: var(--accent); }
.card .actions { display: flex; align-items: center; justify-content: space-between; margin-top: 0.9rem; }
.card .read { font-size: 0.85rem; font-weight: 600; text-decoration: none; }
`;

function sidebar(paper: Paper, owner: OwnerView) {
  useTopics(paper);
  const f = feeds(paper);
  const { mustKnow, byTopic } = grouped(paper.items);
  const d = new Date(`${paper.date}T12:00:00Z`);
  const card = (it: Numbered, pill: boolean) => `<article class="card t" style="--h:${hue(it.topic)}" id="item-${it.n}">
${pill ? `<p class="pill">${esc(it.topic)}</p>` : ""}<p class="src">${esc(it.source)}</p>
${it.update ? `<p class="update">Update · ${esc(it.update.headline)}</p>` : ""}<h3${lang(it)}><a href="${open(paper, it)}" rel="noopener noreferrer">${esc(it.headline)}</a></h3>
<p class="summary"${lang(it)}>${esc(it.summary)}</p>
<p class="why"${lang(it)}>${esc(it.whyItMatters)}</p>
<div class="actions"><a class="read" href="${open(paper, it)}" rel="noopener noreferrer">Read ↗</a>${voteForm(paper, it, owner)}</div>
</article>`;
  const body = `<div class="shell">
<aside>
<div class="day"><b>${d.getUTCDate()}</b><span>${esc(longDate(paper.date).split(" ")[0]!)}<br>${esc(d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }))}</span></div>
<p class="count">${paper.items.length} stories · about ${minutes(paper.items)} minutes</p>
${paper.lines ? `<dl class="panel">
<div><dt>${esc(f.place ?? "Weather")}</dt><dd><b>${esc(f.temp ?? "—")}</b> ${esc(f.sky ?? "")}</dd></div>
<div><dt>Electricity</dt><dd><b>${esc(f.spotAvg ?? "—")}</b> c/kWh average · ${esc(f.spotRange ?? "")}, dearest ${esc(f.spotDear ?? "")}</dd></div>
<div><dt>Markets</dt><dd><ul>${f.markets.map((m) => `<li><span>${esc(short(m.name))}</span><span class="${m.up ? "up" : "down"}">${esc(change(m))}</span></li>`).join("")}</ul></dd></div>
</dl>` : ""}
<nav class="topics">${mustKnow.length ? `<a href="#must-know">Must-know <span>${mustKnow.length}</span></a>` : ""}${[...byTopic].map(([t, l]) => `<a class="t" style="--h:${hue(t)}" href="#${slug(t)}">${esc(t)} <span>${l.length}</span></a>`).join("")}</nav>
</aside>
<main>
${owner?.thisWeek ? `<p>${esc(owner.thisWeek)} <a href="/profile">See the profile</a></p>` : ""}
${mustKnow.length ? `<section class="group" id="must-know"><h2>Must-know</h2><div class="cards">${mustKnow.map((it) => card(it, true)).join("\n")}</div></section>` : ""}
${[...byTopic].map(([topic, list]) => `<section class="group t" style="--h:${hue(topic)}" id="${slug(topic)}"><h2>${esc(topic)}</h2><div class="cards">${list.map((it) => card(it, false)).join("\n")}</div></section>`).join("\n")}
${noteForm(paper, owner, "Steer tomorrow's paper", "Tell the next papers what you want more or less of.")}
${footer(paper, owner, f.credits)}
</main>
</div>`;
  return doc(SIDEBAR, body, owner);
}

// ─── B4 · Lead: news first. The top story as a dark hero card, the figures further down, Topics as lists. ───

const LEAD = B_BASE + `
.page { max-width: 44rem; margin: 0 auto; padding: 1.25rem 1rem 5rem; }
.top { display: flex; justify-content: space-between; align-items: baseline; gap: 1rem; }
.top b { font-size: 1rem; letter-spacing: -0.01em; }
.top span { color: var(--muted); font-size: 0.85rem; text-align: right; }
.weather { margin: 0.2rem 0 0; color: var(--muted); font-size: 0.85rem; }
.hero { margin-top: 1.1rem; padding: 1.4rem 1.3rem 1.2rem; border-radius: 22px; background: #16201c; color: #f1f4f1; }
@media (prefers-color-scheme: dark) { .hero { background: #24332c; } }
.hero .kicker { margin: 0 0 0.6rem; font-size: 0.75rem; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #9fd3bb; }
.hero h2 { margin: 0 0 0.6rem; font-size: clamp(1.45rem, 5vw, 1.9rem); line-height: 1.18; letter-spacing: -0.025em; }
.hero h2 a { text-decoration: none; }
.hero .summary { margin: 0 0 0.8rem; color: #c9d3cd; }
.hero .why { margin: 0; font-weight: 550; }
.hero .actions { display: flex; align-items: center; justify-content: space-between; margin-top: 1.1rem; }
.hero .read { padding: 0.55rem 1rem; border-radius: 999px; background: #f1f4f1; color: #16201c; font-size: 0.85rem; font-weight: 650; text-decoration: none; }
.hero .vote button { border-color: rgb(255 255 255 / 0.2); }
.hero .vote button[aria-pressed="true"] { background: rgb(255 255 255 / 0.15); border-color: #9fd3bb; }
.second { display: grid; gap: 0.7rem; margin-top: 0.7rem; }
@media (min-width: 40rem) { .second { grid-template-columns: 1fr 1fr; } }
.mini { display: flex; flex-direction: column; padding: 1rem 1.1rem; border-radius: 18px; background: var(--card); border-top: 4px solid var(--tc); }
.mini .kicker { margin: 0 0 0.35rem; font-size: 0.72rem; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--tc); }
.mini h3 { margin: 0 0 0.4rem; font-size: 1.05rem; line-height: 1.3; letter-spacing: -0.01em; }
.mini h3 a { text-decoration: none; }
.mini .why { margin: 0 0 0.8rem; font-size: 0.9rem; color: var(--soft); }
.mini .actions { display: flex; align-items: center; justify-content: space-between; margin-top: auto; }
.mini .src { font-size: 0.8rem; color: var(--muted); text-decoration: none; }
.numbers { display: grid; grid-template-columns: 1fr 1.3fr; gap: 0.7rem; margin-top: 1.6rem; }
.numbers h2 { grid-column: 1 / -1; margin: 0; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
.num { padding: 0.9rem 1rem; border-radius: 16px; background: var(--card); }
.num h3 { margin: 0; font-size: 0.75rem; color: var(--muted); font-weight: 600; }
.num .big { margin: 0.2rem 0 0; font-size: 1.6rem; font-weight: 700; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
.num .big small { font-size: 0.8rem; font-weight: 500; color: var(--muted); letter-spacing: 0; }
.num p { margin: 0.1rem 0 0; font-size: 0.82rem; color: var(--muted); }
.num ul { margin: 0.3rem 0 0; padding: 0; list-style: none; font-size: 0.85rem; font-variant-numeric: tabular-nums; }
.num li { display: flex; justify-content: space-between; }
.group { margin-top: 2rem; }
.group > h2 { display: flex; align-items: center; gap: 0.5rem; margin: 0 0 0.2rem; font-size: 1.1rem; letter-spacing: -0.01em; }
.group > h2::before { content: ""; width: 0.6rem; height: 0.6rem; border-radius: 50%; background: var(--tc); }
.item { padding: 0.9rem 0; border-bottom: 1px solid var(--line); }
.item:last-child { border-bottom: 0; }
.item h3 { margin: 0 0 0.3rem; font-size: 1.08rem; line-height: 1.3; letter-spacing: -0.01em; font-weight: 650; }
.item h3 a { text-decoration: none; }
.item .summary { margin: 0 0 0.4rem; color: var(--soft); font-size: 0.95rem; }
.item .why { margin: 0; font-size: 0.92rem; }
.item .why b { color: var(--tc); }
.item .update { margin: 0 0 0.25rem; font-size: 0.78rem; font-weight: 600; color: var(--accent); }
.item .actions { display: flex; align-items: center; justify-content: space-between; margin-top: 0.55rem; }
.item .src { font-size: 0.8rem; color: var(--muted); text-decoration: none; }
`;

function lead(paper: Paper, owner: OwnerView) {
  useTopics(paper);
  const f = feeds(paper);
  const { mustKnow, byTopic } = grouped(paper.items);
  const [first, ...rest] = mustKnow;
  const read = (it: Numbered, cls: string, text: string) => `<a class="${cls}" href="${open(paper, it)}" rel="noopener noreferrer">${text}</a>`;
  const body = `<div class="page">
<div class="top"><b>Morning paper</b><span>${esc(longDate(paper.date))}</span></div>
${f.temp ? `<p class="weather">${esc(f.place ?? "")} ${esc(f.temp)}, ${esc(f.sky ?? "")}</p>` : ""}
${owner?.thisWeek ? `<p>${esc(owner.thisWeek)} <a href="/profile">See the profile</a></p>` : ""}
${first ? `<section class="hero" id="item-${first.n}">
<p class="kicker">Must-know · ${esc(first.topic)}</p>
<h2${lang(first)}><a href="${open(paper, first)}" rel="noopener noreferrer">${esc(first.headline)}</a></h2>
<p class="summary"${lang(first)}>${esc(first.summary)}</p>
<p class="why"${lang(first)}>${esc(first.whyItMatters)}</p>
<div class="actions">${read(first, "read", `Read at ${esc(first.source)} ↗`)}${voteForm(paper, first, owner)}</div>
</section>` : ""}
${rest.length ? `<div class="second">${rest.map((it) => `<article class="mini t" style="--h:${hue(it.topic)}" id="item-${it.n}">
<p class="kicker">Must-know · ${esc(it.topic)}</p>
<h3${lang(it)}><a href="${open(paper, it)}" rel="noopener noreferrer">${esc(it.headline)}</a></h3>
<p class="why"${lang(it)}>${esc(it.whyItMatters)}</p>
<div class="actions">${read(it, "src", `${esc(it.source)} ↗`)}${voteForm(paper, it, owner)}</div>
</article>`).join("\n")}</div>` : ""}
${paper.lines ? `<section class="numbers"><h2>The numbers</h2>
<div class="num"><h3>Electricity today</h3><p class="big">${esc(f.spotAvg ?? "—")} <small>c/kWh</small></p><p>average · ${esc(f.spotRange ?? "")}<br>dearest ${esc(f.spotDear ?? "")}</p></div>
<div class="num"><h3>${esc(f.marketsLine?.label.replace(/^Markets at the close on /, "Close, ") ?? "Markets")}</h3><ul>${f.markets.map((m) => `<li><span>${esc(short(m.name))}</span><span class="${m.up ? "up" : "down"}">${esc(change(m))}</span></li>`).join("")}</ul></div>
</section>` : ""}
${[...byTopic].map(([topic, list]) => `<section class="group t" style="--h:${hue(topic)}"><h2>${esc(topic)}</h2>${list.map((it) => `<article class="item" id="item-${it.n}">
${it.update ? `<p class="update">Update · ${esc(it.update.headline)}</p>` : ""}<h3${lang(it)}><a href="${open(paper, it)}" rel="noopener noreferrer">${esc(it.headline)}</a></h3>
<p class="summary"${lang(it)}>${esc(it.summary)}</p>
<p class="why"><b>Why it matters:</b> <span${lang(it)}>${esc(it.whyItMatters)}</span></p>
<div class="actions">${read(it, "src", `${esc(it.source)} ↗`)}${voteForm(paper, it, owner)}</div>
</article>`).join("\n")}</section>`).join("\n")}
${noteForm(paper, owner, "Steer tomorrow's paper", "Tell the next papers what you want more or less of.")}
${footer(paper, owner, f.credits)}
</div>`;
  return doc(LEAD, body, owner);
}

// ─── The switcher ───

export const VARIANTS = [
  { key: "b", name: "Briefing", render: briefing },
  { key: "b2", name: "Skim", render: skim },
  { key: "b3", name: "Sidebar", render: sidebar },
  { key: "b4", name: "Lead", render: lead },
  { key: "now", name: "Current", render: (p: Paper, o: OwnerView) => renderPaper(p, null, o) },
  // Rejected in the first round, kept for the record: a Broadsheet, c Margin.
  { key: "a", name: "Broadsheet", render: broadsheet },
  { key: "c", name: "Margin", render: margin },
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
  const keys = ${JSON.stringify(VARIANTS.map((v) => v.key).filter((k) => k !== "a" && k !== "c"))}, current = ${JSON.stringify(current)};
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

/** The paper in the chosen variant, with the switcher bar. */
export function renderVariant(key: string, paper: Paper, owner: OwnerView) {
  const variant = VARIANTS.find((v) => v.key === key) ?? VARIANTS[0]!;
  return variant.render(paper, owner).replace("</body>", `${SWITCHER(variant.key)}</body>`);
}
