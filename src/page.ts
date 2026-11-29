// The paper's one fixed template. Everything from Claude goes through `esc`, never in as raw HTML.
import type { PaperItem } from "./app";
import type { ProfileChange, Vote } from "./store";
import type { Brief, FeedLines } from "./feeds";
import type { LoginOutcome, TokenDates } from "./login";
import { dateWithoutYear, localDay, localDayAndTime, longDate } from "./dates";
import { storyPlace } from "./prompt";

/** `lines` is null for a paper made before it had Feed lines. */
export type PaperView = { id?: number; date: string; madeAt: string; costUsd: number | null; lines: FeedLines | null; items: PaperItem[] };
/** What the owner sees on top of the paper. Null for every other reader. */
export type OwnerView = {
  votes: Map<number, Vote>;
  notes: string[];
  /** Monday's "Your profile this week": the weekly revision's reason. */
  thisWeek?: string | null;
} | null;

const esc = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const STYLE = `
:root { color-scheme: light dark; --bg: #f5f5f2; --card: #ffffff; --ink: #15171a; --soft: #3d4148; --muted: #6c717a; --line: #e5e5e0;
  --accent: #2f5d50; --accent-soft: #e4eee9; --up: #1f7a4d; --down: #b3261e; --tl: 42%; }
@media (prefers-color-scheme: dark) { :root { --bg: #101211; --card: #1a1d1b; --ink: #eceeea; --soft: #c5c9c4; --muted: #949a95; --line: #2a2e2b;
  --accent: #8cc7ad; --accent-soft: #1d2b25; --up: #6fcf97; --down: #f28b82; --tl: 72%; } }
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
.topics { position: sticky; top: 0; z-index: 2; display: flex; gap: 0.35rem; margin: 0 -1.1rem; padding: 0.7rem 1.1rem;
  overflow-x: auto; scrollbar-width: none; background: color-mix(in srgb, var(--bg) 90%, transparent); backdrop-filter: blur(10px); }
.topics::-webkit-scrollbar { display: none; }
.topics a { flex: none; display: flex; align-items: center; gap: 0.4rem; padding: 0.3rem 0.7rem; border-radius: 999px;
  border: 1px solid var(--line); background: var(--card); font-size: 0.85rem; text-decoration: none; white-space: nowrap; }
.topics a::before { content: ""; flex: none; width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--topic, var(--ink)); }
[style*="--hue"] { --topic: hsl(var(--hue) 45% var(--tl)); }
section[id] { scroll-margin-top: 3.6rem; }
section[id] > h2 { display: flex; gap: 0.5rem; color: var(--topic, var(--ink)); }
section[id] > h2 span { color: var(--muted); font-weight: 500; }
article { padding: 0.95rem 0 1rem; border-top: 1px solid var(--line); }
article .meta { margin: 0 0 0.25rem; font-size: 0.8rem; color: var(--muted); }
article h3 { margin: 0 0 0.3rem; font-size: 1.12rem; line-height: 1.3; letter-spacing: -0.012em; font-weight: 650; }
article h3 a { text-decoration: none; }
article .why { margin: 0; color: var(--soft); }
.update { margin: 0 0 0.25rem; font-size: 0.8rem; color: var(--accent); }
.update a { color: inherit; }
details { margin-top: 0.5rem; }
summary { display: inline-flex; align-items: center; gap: 0.3rem; font-size: 0.85rem; font-weight: 600; color: var(--muted); cursor: pointer; list-style: none; }
summary::-webkit-details-marker { display: none; }
article summary::after { content: "↓"; transition: transform 0.15s; }
article details[open] summary::after { transform: rotate(180deg); }
details > p { margin: 0.4rem 0 0; color: var(--soft); font-size: 0.95rem; }
.actions { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-top: 0.6rem; }
.actions > a { font-size: 0.85rem; font-weight: 600; color: var(--accent); text-decoration: none; }
.vote { display: flex; gap: 0.35rem; }
.vote button { min-width: 2.75rem; min-height: 2.5rem; border-radius: 999px; border: 1px solid var(--line); background: transparent; font-size: 1rem; }
.vote button[aria-pressed="true"] { background: var(--accent-soft); border-color: var(--accent); }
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

const credits = (lines: FeedLines | null) => {
  const all = lines ? Object.values(lines).flatMap((line) => line?.credits ?? []) : [];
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

/** The paper an item is drawn in: its saved id, if any, and what the owner sees. */
type ItemContext = { paperId?: number; owner: OwnerView };

/** The `n`th item of the paper (1-based) as an article: its headline and why it matters, the summary folded away. */
function article(item: PaperItem, n: number, ctx: ItemContext, showTopic: boolean) {
  const position = n - 1;
  const base = ctx.paperId === undefined ? null : `/papers/${ctx.paperId}/items/${position}`;
  // Links go through the app, which counts the owner's opens and redirects to the article.
  const href = base ? `${base}/open` : esc(item.url);
  const vote = ctx.owner?.votes.get(position);
  const button = (value: Vote, label: string, emoji: string) =>
    `<button name="vote" value="${value}" aria-label="${label}" aria-pressed="${vote === value}">${emoji}</button>`;
  const buttons = ctx.owner && base
    ? `<form class="vote" method="post" action="${base}/vote">${button("up", "More like this", "👍")}${button("down", "Less like this", "👎")}</form>`
    : "";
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

/** A bar of links to the sections, then the sections; each item keeps its place in the paper (1, 2, …) as its anchor. */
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
  const bar = `<nav class="topics" aria-label="Topics">${groups.map((g) => `<a href="#${g.id}"${g.style}>${esc(g.name)}</a>`).join("")}</nav>`;
  return [bar, ...groups.map((g) => `<section id="${g.id}"${g.style}><h2>${esc(g.name)} <span>${g.count}</span></h2>${g.html}</section>`)].join("\n");
}

/** "8 stories, 4 minutes": reading at about 220 words a minute. */
function length(items: PaperItem[]) {
  const words = items.reduce((sum, i) => sum + `${i.headline} ${i.whyItMatters} ${i.summary}`.split(/\s+/).length, 0);
  const minutes = Math.max(1, Math.round(words / 220));
  return `${items.length} ${items.length === 1 ? "story" : "stories"}, ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

const cost = (usd: number | null) => (usd === null ? "" : `This paper's run cost $${usd.toFixed(2)} at API prices.`);

/** The paper as plain text, for the dry-run. */
export function paperText(paper: PaperView) {
  const block = (i: PaperItem) =>
    `* ${i.headline} (${i.source})${i.update ? `\n  Update to: ${i.update.headline} (${i.update.id})` : ""}\n  ${i.summary}\n  Why it matters: ${i.whyItMatters}\n  ${i.url}`;
  const { mustKnow, byTopic } = grouped(paper.items);
  const groups: [string, PaperItem[]][] = [["Must-know", mustKnow], ...byTopic];
  return [
    `Morning paper, ${longDate(paper.date)}`,
    ...(paper.lines ? ["", ...lineTexts(paper.lines)] : []),
    ...groups.filter(([, list]) => list.length).map(([name, list]) => `\n${name.toUpperCase()}\n${list.map(block).join("\n\n")}`),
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
export function renderPaper(paper: PaperView | null, latest: string | null = null, owner: OwnerView = null) {
  if (!paper) {
    const earlier = latest ? ` <a href="/archive/${esc(latest)}">The latest is ${esc(longDate(latest))}'s.</a>` : "";
    return page(`<header><h1>No paper today</h1></header>${earlier ? `<p>${earlier.trim()}</p>` : ""}`);
  }
  const thisWeek = owner?.thisWeek
    ? `<section class="this-week"><h2>Your profile this week</h2><p>${esc(owner.thisWeek)} <a href="/profile">See the profile</a></p></section>\n`
    : "";
  return page(`<header><p class="date">${esc(longDate(paper.date))}</p><h1>${esc(length(paper.items))}</h1></header>
${feedLines(paper.lines)}
${thisWeek}
${sections(paper.items, { paperId: paper.id, owner })}
${owner && paper.id !== undefined ? noteBox(paper.id, owner.notes) + VOTE_SCRIPT + PROFILE_LINK : ""}
<footer><p>${esc(credits(paper.lines))}</p><p>${esc(cost(paper.costUsd))}</p></footer>`);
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
