// The paper's one fixed template. Everything from Claude goes through `esc`, never in as raw HTML.
import type { Item } from "./app";
import type { FeedLines } from "./feeds";

/** `lines` is null for a paper made before it had opening lines. */
export type PaperView = { date: string; madeAt: string; costUsd: number | null; lines: FeedLines | null; items: Item[] };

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
.lines { margin: 1rem 0 0; font: 0.9rem/1.45 system-ui, sans-serif; }
.lines p { margin: 0 0 0.35rem; }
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

function item(item: Item) {
  return `<article>
  <h3><a href="${esc(item.url)}" rel="noopener noreferrer">${esc(item.headline)}</a></h3>
  <p class="source">${esc(item.source)}</p>
  <p class="summary">${esc(item.summary)}</p>
  <p class="why">Why it matters: ${esc(item.whyItMatters)}</p>
  <p class="more"><a href="${esc(item.url)}" rel="noopener noreferrer">Read at ${esc(item.source)}</a></p>
</article>`;
}

/** Must-know items, then the rest by Topic, Topics in the order Claude first used them. */
function grouped(items: Item[]) {
  const byTopic = new Map<string, Item[]>();
  for (const i of items) if (!i.mustKnow) byTopic.set(i.topic, [...(byTopic.get(i.topic) ?? []), i]);
  return { mustKnow: items.filter((i) => i.mustKnow), byTopic };
}

function sections(items: Item[]) {
  const { mustKnow, byTopic } = grouped(items);
  return [
    mustKnow.length ? `<section><h2>Must-know</h2>${mustKnow.map(item).join("\n")}</section>` : "",
    ...[...byTopic].map(([topic, list]) => `<section><h2>${esc(topic)}</h2>${list.map(item).join("\n")}</section>`),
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
    ...(paper.lines ? ["", ...lineTexts(paper.lines)] : []),
    ...groups.filter(([, list]) => list.length).map(([name, list]) => `\n${name.toUpperCase()}\n${list.map(block).join("\n\n")}`),
  ].join("\n");
}

export function renderPaper(paper: PaperView | null) {
  const body = paper
    ? `<header><h1>Morning paper</h1><p>${esc(longDate(paper.date))}</p></header>
${openingLines(paper.lines)}
${sections(paper.items)}
<footer><p>${esc(credits(paper.lines))}</p><p>${esc(cost(paper.costUsd))}</p></footer>`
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
