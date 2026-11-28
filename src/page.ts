// The paper's one fixed template. Everything from Claude goes through `esc`, never in as raw HTML.
import type { PaperItem, ProfileChange, Vote } from "./app";
import type { FeedLines } from "./feeds";
import type { LoginOutcome, TokenDates } from "./login";

/** `lines` is null for a paper made before it had opening lines. */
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
:root { color-scheme: light dark; --ink: #1d1d1b; --muted: #666; --rule: #ddd; --bg: #fbfaf7; --link: #1a4f8a; }
@media (prefers-color-scheme: dark) { :root { --ink: #e8e6e1; --muted: #a09d96; --rule: #3a3936; --bg: #161615; --link: #8db8ea; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 17px/1.5 Georgia, "Iowan Old Style", serif; }
main { max-width: 40rem; margin: 0 auto; padding: 1rem 1rem 3rem; }
header h1 { margin: 0; font-size: 1.9rem; letter-spacing: -0.01em; }
header p, footer { color: var(--muted); font: 0.85rem/1.4 system-ui, sans-serif; }
h2 { margin: 2rem 0 0.25rem; padding-bottom: 0.25rem; border-bottom: 1px solid var(--rule);
  font: 600 0.8rem/1 system-ui, sans-serif; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); }
article { padding: 0.9rem 0; border-bottom: 1px solid var(--rule); }
article h3 { margin: 0 0 0.2rem; font-size: 1.15rem; line-height: 1.3; }
article h3 a { color: inherit; text-decoration: none; }
.source { margin: 0 0 0.4rem; color: var(--muted); font: 0.8rem/1.3 system-ui, sans-serif; }
.summary { margin: 0 0 0.4rem; }
.why { margin: 0 0 0.4rem; font-style: italic; }
.more a { color: var(--link); font: 0.85rem/1.3 system-ui, sans-serif; }
.update { margin: 0 0 0.3rem; color: var(--muted); font: 0.8rem/1.3 system-ui, sans-serif; }
.update strong { color: var(--ink); text-transform: uppercase; letter-spacing: 0.06em; }
.update a { color: var(--link); }
nav { display: flex; gap: 1.2rem; margin-bottom: 0.6rem; font: 0.85rem/1.3 system-ui, sans-serif; }
nav a, main > p a { color: var(--link); }
.archive { padding: 0; list-style: none; }
.archive li { padding: 0.7rem 0; border-bottom: 1px solid var(--rule); }
.archive .count { color: var(--muted); font: 0.8rem/1.3 system-ui, sans-serif; }
.vote { display: flex; gap: 0.75rem; margin: 0.6rem 0 0; }
.vote button { min-width: 3.5rem; min-height: 2.75rem; border: 1px solid var(--rule); border-radius: 0.5rem;
  background: transparent; font-size: 1.3rem; cursor: pointer; }
.vote button[aria-pressed="true"] { border-color: var(--link); background: color-mix(in srgb, var(--link) 18%, transparent); }
.note textarea { width: 100%; min-height: 5rem; padding: 0.5rem; font: inherit; color: inherit;
  background: transparent; border: 1px solid var(--rule); border-radius: 0.5rem; }
.note button { margin-top: 0.5rem; min-height: 2.75rem; padding: 0 1.25rem; font: 1rem system-ui, sans-serif; cursor: pointer; }
.note li { margin: 0.25rem 0; }
.login a { overflow-wrap: anywhere; color: var(--link); }
.login input { width: 100%; min-height: 2.75rem; padding: 0.5rem; font: 1rem ui-monospace, monospace; color: inherit;
  background: transparent; border: 1px solid var(--rule); border-radius: 0.5rem; }
.login button { margin-top: 0.5rem; min-height: 2.75rem; padding: 0 1.25rem; font: 1rem system-ui, sans-serif; cursor: pointer; }
.lines { margin: 1rem 0 0; font: 0.9rem/1.45 system-ui, sans-serif; }
.lines p { margin: 0 0 0.35rem; }
.profile-text { white-space: pre-wrap; }
.profile textarea { width: 100%; min-height: 18rem; padding: 0.5rem; font: 0.9rem/1.45 ui-monospace, monospace; color: inherit;
  background: transparent; border: 1px solid var(--rule); border-radius: 0.5rem; }
.profile input { width: 100%; margin-top: 0.5rem; min-height: 2.75rem; padding: 0 0.5rem; font: inherit; color: inherit;
  background: transparent; border: 1px solid var(--rule); border-radius: 0.5rem; }
.profile button { margin-top: 0.5rem; min-height: 2.75rem; padding: 0 1.25rem; font: 1rem system-ui, sans-serif; cursor: pointer; }
.log { padding: 0; list-style: none; }
.log li { padding: 0.7rem 0; border-bottom: 1px solid var(--rule); }
.log .when { margin: 0; color: var(--muted); font: 0.8rem/1.3 system-ui, sans-serif; }
.log p { margin: 0.2rem 0; }
.log pre { white-space: pre-wrap; font: 0.85rem/1.4 ui-monospace, monospace; }
`;

const FAILED: Record<keyof FeedLines, string> = {
  weather: "Weather: no forecast this morning.",
  spot: "Spot price: no prices this morning.",
  markets: "Markets: no figures this morning.",
};

/** The opening lines, each as its feed gave it, or one short line saying it failed. */
const lineTexts = (lines: FeedLines) =>
  (Object.keys(FAILED) as (keyof FeedLines)[]).map((key) => lines[key]?.text ?? FAILED[key]);

function openingLines(lines: FeedLines | null) {
  if (!lines) return "";
  return `<section class="lines">${lineTexts(lines).map((t) => `<p>${esc(t)}</p>`).join("\n")}</section>`;
}

const credits = (lines: FeedLines | null) => {
  const all = lines ? Object.values(lines).flatMap((line) => line?.credits ?? []) : [];
  return all.length ? `Data: ${all.join(" · ")}` : "";
};


/** "2026-03-13/2" → the earlier paper's date and the item's anchor on it. */
const earlier = (id: string) => {
  const [date, n] = id.split("/");
  return { date, href: `/archive/${date}#item-${n}` };
};

function update(item: PaperItem) {
  if (!item.update) return "";
  const { date, href } = earlier(item.update.id);
  return `\n  <p class="update"><strong>Update</strong> to <a href="${esc(href)}">${esc(item.update.headline)}</a> (${esc(shortDate(date))})</p>`;
}

/** The paper an item is drawn in: its saved id, if any, and what the owner sees. */
type ItemContext = { paperId?: number; owner: OwnerView };

function item(item: PaperItem, n: number, ctx: ItemContext) {
  const position = n - 1;
  const base = ctx.paperId === undefined ? null : `/papers/${ctx.paperId}/items/${position}`;
  // Links go through the app, which counts the owner's opens and redirects to the article.
  const href = base ? `${base}/open` : esc(item.url);
  const vote = ctx.owner?.votes.get(position);
  const button = (value: Vote, label: string, emoji: string) =>
    `<button name="vote" value="${value}" aria-label="${label}" aria-pressed="${vote === value}">${emoji}</button>`;
  const buttons = ctx.owner && base
    ? `\n  <form class="vote" method="post" action="${base}/vote">${button("up", "More like this", "👍")}${button("down", "Less like this", "👎")}</form>`
    : "";
  return `<article id="item-${n}">
  <h3><a href="${href}" rel="noopener noreferrer">${esc(item.headline)}</a></h3>${update(item)}
  <p class="source">${esc(item.source)}</p>
  <p class="summary">${esc(item.summary)}</p>
  <p class="why">Why it matters: ${esc(item.whyItMatters)}</p>
  <p class="more"><a href="${href}" rel="noopener noreferrer">Read at ${esc(item.source)}</a></p>${buttons}
</article>`;
}

/** Must-know items, then the rest by Topic, Topics in the order Claude first used them. */
function grouped<T extends { mustKnow: boolean; topic: string }>(items: T[]) {
  const byTopic = new Map<string, T[]>();
  for (const i of items) if (!i.mustKnow) byTopic.set(i.topic, [...(byTopic.get(i.topic) ?? []), i]);
  return { mustKnow: items.filter((i) => i.mustKnow), byTopic };
}

/** The sections of the page; each item keeps its place in the paper (1, 2, …) as its anchor. */
function sections(items: PaperItem[], ctx: ItemContext) {
  const { mustKnow, byTopic } = grouped(items.map((it, i) => ({ ...it, n: i + 1 })));
  const list = (group: (PaperItem & { n: number })[]) => group.map((it) => item(it, it.n, ctx)).join("\n");
  return [
    mustKnow.length ? `<section><h2>Must-know</h2>${list(mustKnow)}</section>` : "",
    ...[...byTopic].map(([topic, group]) => `<section><h2>${esc(topic)}</h2>${list(group)}</section>`),
  ].join("\n");
}

const longDate = (date: string) =>
  new Date(`${date}T12:00:00Z`)
    .toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .replace(",", "");

const shortDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).replace(",", "");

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
    return page(`<header><h1>Morning paper</h1></header><p>No paper today.${earlier}</p>`);
  }
  const thisWeek = owner?.thisWeek
    ? `<section class="this-week"><h2>Your profile this week</h2><p>${esc(owner.thisWeek)} <a href="/profile">See the profile</a></p></section>\n`
    : "";
  return page(`<header><h1>Morning paper</h1><p>${esc(longDate(paper.date))}</p></header>
${thisWeek}${openingLines(paper.lines)}
${sections(paper.items, { paperId: paper.id, owner })}
${owner && paper.id !== undefined ? noteBox(paper.id, owner.notes) + VOTE_SCRIPT + PROFILE_LINK : ""}
<footer><p>${esc(credits(paper.lines))}</p><p>${esc(cost(paper.costUsd))}</p></footer>`);
}

const PROFILE_LINK = `\n<p><a href="/profile">Your Interest profile and how it changed</a></p>`;

const when = (at: string) => {
  const d = new Date(at);
  const day = d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).replace(",", "");
  return `${day}, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
};

const changeBy = (change: ProfileChange) =>
  change.kind === "seed" ? "Imported from the seed profile" : change.kind === "owner" ? `Edited by ${change.who}` : "Weekly revision";

/** The owner's profile page: the Interest profile as text, a form to edit it, and every change to it. */
export function renderProfile(profile: string | null, log: ProfileChange[]) {
  const entries = log.map(
    (c) => `<li><p class="when">${esc(when(c.at))} · ${esc(changeBy(c))}</p>${c.reason ? `<p>${esc(c.reason)}</p>` : ""}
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
    (p) => `<li><a href="/archive/${esc(p.date)}">${esc(longDate(p.date))}</a> <span class="count">${p.items} items</span></li>`,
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

/** A moment's local day, e.g. "Sunday 14 March 2027". */
export const day = (date: Date) =>
  date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).replace(",", "");

/** The owner's Claude login page: the state of the saved login, and either a link and code box or a start button. */
export function renderLogin(view: { link: string | null; outcome: LoginOutcome | null; token: TokenDates | null }) {
  const status = view.token
    ? `Claude's login was made on ${esc(day(view.token.made))} and is good until ${esc(day(view.token.ends))}.`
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
<nav><a href="/">Today</a> <a href="/archive">Archive</a></nav>
${body}
</main></body>
</html>`;
}
