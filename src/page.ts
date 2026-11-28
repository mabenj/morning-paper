// The paper's one fixed template. Everything from Claude goes through `esc`, never in as raw HTML.
import type { Item, Vote } from "./app";

export type PaperView = { id?: number; date: string; madeAt: string; costUsd: number | null; items: Item[] };
/** What the owner sees on top of the paper. Null for every other reader. */
export type OwnerView = { votes: Map<number, Vote>; notes: string[] } | null;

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
.vote { display: flex; gap: 0.75rem; margin: 0.6rem 0 0; }
.vote button { min-width: 3.5rem; min-height: 2.75rem; border: 1px solid var(--rule); border-radius: 0.5rem;
  background: transparent; font-size: 1.3rem; cursor: pointer; }
.note textarea { width: 100%; min-height: 5rem; padding: 0.5rem; font: inherit; color: inherit;
  background: transparent; border: 1px solid var(--rule); border-radius: 0.5rem; }
.note button { margin-top: 0.5rem; min-height: 2.75rem; padding: 0 1.25rem; font: 1rem system-ui, sans-serif; cursor: pointer; }
.note li { margin: 0.25rem 0; }
.vote button[aria-pressed="true"] { border-color: var(--link); background: color-mix(in srgb, var(--link) 18%, transparent); }
`;

/** How one item is drawn: its link, and for the owner its 👍/👎. */
type ItemContext = { paperId?: number; positions: Map<Item, number>; owner: OwnerView };

function item(item: Item, ctx: ItemContext) {
  const position = ctx.positions.get(item)!;
  const base = ctx.paperId === undefined ? null : `/papers/${ctx.paperId}/items/${position}`;
  // Links go through the app, which counts the owner's opens and redirects to the article.
  const href = base ? `${base}/open` : esc(item.url);
  const vote = ctx.owner?.votes.get(position);
  const button = (value: Vote, label: string, emoji: string) =>
    `<button name="vote" value="${value}" aria-label="${label}" aria-pressed="${vote === value}">${emoji}</button>`;
  const buttons = ctx.owner && base
    ? `\n  <form class="vote" method="post" action="${base}/vote">${button("up", "More like this", "👍")}${button("down", "Less like this", "👎")}</form>`
    : "";
  return `<article${base ? ` id="item-${ctx.paperId}-${position}"` : ""}>
  <h3><a href="${href}" rel="noopener noreferrer">${esc(item.headline)}</a></h3>
  <p class="source">${esc(item.source)}</p>
  <p class="summary">${esc(item.summary)}</p>
  <p class="why">Why it matters: ${esc(item.whyItMatters)}</p>
  <p class="more"><a href="${href}" rel="noopener noreferrer">Read at ${esc(item.source)}</a></p>${buttons}
</article>`;
}

/** Must-know items, then the rest by Topic, Topics in the order Claude first used them. */
function grouped(items: Item[]) {
  const byTopic = new Map<string, Item[]>();
  for (const i of items) if (!i.mustKnow) byTopic.set(i.topic, [...(byTopic.get(i.topic) ?? []), i]);
  return { mustKnow: items.filter((i) => i.mustKnow), byTopic };
}

function sections(paper: PaperView, owner: OwnerView) {
  const ctx: ItemContext = { paperId: paper.id, positions: new Map(paper.items.map((i, n) => [i, n])), owner };
  const list = (items: Item[]) => items.map((i) => item(i, ctx)).join("\n");
  const { mustKnow, byTopic } = grouped(paper.items);
  return [
    mustKnow.length ? `<section><h2>Must-know</h2>${list(mustKnow)}</section>` : "",
    ...[...byTopic].map(([topic, items]) => `<section><h2>${esc(topic)}</h2>${list(items)}</section>`),
  ].join("\n");
}

const longDate = (date: string) =>
  new Date(`${date}T12:00:00Z`)
    .toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .replace(",", "");

const cost = (usd: number | null) => (usd === null ? "" : `This paper's run cost $${usd.toFixed(2)} at API prices.`);

/** The paper as plain text, for the dry-run. */
export function paperText(paper: PaperView) {
  const block = (i: Item) => `* ${i.headline} (${i.source})\n  ${i.summary}\n  Why it matters: ${i.whyItMatters}\n  ${i.url}`;
  const { mustKnow, byTopic } = grouped(paper.items);
  const groups: [string, Item[]][] = [["Must-know", mustKnow], ...byTopic];
  return [
    `Morning paper, ${longDate(paper.date)}`,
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

export function renderPaper(paper: PaperView | null, owner: OwnerView = null) {
  const body = paper
    ? `<header><h1>Morning paper</h1><p>${esc(longDate(paper.date))}</p></header>
${sections(paper, owner)}
${owner && paper.id !== undefined ? noteBox(paper.id, owner.notes) + VOTE_SCRIPT : ""}
<footer><p>${esc(cost(paper.costUsd))}</p></footer>`
    : `<header><h1>Morning paper</h1></header><p>No paper today.</p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Morning paper</title>
<style>${STYLE}</style>
</head>
<body><main>
${body}
</main></body>
</html>`;
}
