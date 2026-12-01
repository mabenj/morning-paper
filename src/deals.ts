// The deals Feed: the fresh threads of io-tech's "Hyvät tarjoukset" forums, from their RSS, for Claude to pick Deals from.
import type { Feeds } from "./app";
import { DAY_MS, dayOf, shortDate } from "./dates";

/** A forum thread from the deals Feed. `latest` is its latest post's time; the RSS doesn't give the thread's start. */
export type DealThread = { id: string; forum: string; title: string; url: string; latest: string; replies: number; opening: string };

/** A forum deal Claude picked for the Paper, shown apart from the Items. */
export type Deal = { product: string; price: string; store: string; why: string; url: string };

/** A Deal an earlier paper showed, with that paper's date. */
export type ShownDeal = { date: string; deal: Deal };

export const DEALS_CREDIT = "deals from io-tech.fi";

/** The four deal forums, each with its category as the forum labels it. */
const FORUMS = [
  { path: "tekniikkatarjoukset.101", label: "Tekniikka" },
  { path: "pelitarjoukset.102", label: "Pelit" },
  { path: "ruoka-ja-taloustarviketarjoukset.103", label: "Ruoka" },
  { path: "muut-tarjoukset.104", label: "Muut" },
];

/** The pinned "★ Hyvät … tarjoukset ★" threads, one per forum, whose latest page Claude fetches in the Run. */
const PINNED = ["354489", "354491", "354492", "354493"];
export const PINNED_LINKS = PINNED.map((id) => `https://bbs.io-tech.fi/threads/${id}/latest`);

/** A thread is fresh while its latest post is this recent. */
const FRESH_MS = 2 * DAY_MS;

/** The opening post is cut to this many characters for the prompt: enough for the deal's template. */
const OPENING_CHARS = 400;

const decode = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const collapse = (text: string) => text.replace(/[\s\u200b]+/g, " ").trim();
const cdata = (text: string) => text.replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1");

/** One element's text in an RSS item. */
const field = (item: string, tag: string) => {
  const raw = item.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`))?.[1];
  return raw === undefined ? null : cdata(raw.trim());
};

function threadsOf(rss: string, forum: string): DealThread[] {
  return [...rss.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]): DealThread[] => {
    const [id, title, url, date] = [field(item!, "guid"), field(item!, "title"), field(item!, "link"), field(item!, "pubDate")];
    const latest = new Date(date ?? "");
    if (!id || !title || !url || Number.isNaN(latest.getTime())) return [];
    // The forum the thread is in, from its category's link; the forum asked is a fallback.
    const category = item!.match(/<category domain="[^"]*\/forums\/([^"/]+)\/"/)?.[1];
    const label = FORUMS.find((f) => f.path === category)?.label ?? forum;
    const opening = collapse(decode((field(item!, "content:encoded") ?? "").replace(/<br\s*\/?>/g, " ").replace(/<[^>]+>/g, "")));
    return [{
      id, forum: label, title: collapse(decode(title)), url: decode(url), latest: latest.toISOString(),
      replies: Number(field(item!, "slash:comments")) || 0,
      opening: opening.length > OPENING_CHARS ? `${opening.slice(0, OPENING_CHARS)}…` : opening,
    }];
  });
}

/**
 * The deal threads with a post in the last two days, newest post first, the pinned threads aside.
 * Each forum's RSS is asked for its newest threads by start date, so old threads bumped by a reply mostly stay out.
 * Throws when no forum could be read.
 */
export async function readDealThreads(feeds: Feeds, now: Date, problems: string[]) {
  const answers = await Promise.all(
    FORUMS.map(async ({ path, label }) => {
      try {
        const response = await feeds.get(`https://bbs.io-tech.fi/forums/${path}/index.rss?order=post_date`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return { threads: threadsOf(await response.text(), label) };
      } catch (error) {
        return { error: `${label}: ${error instanceof Error ? error.message : String(error)}` };
      }
    }),
  );
  const failed = answers.flatMap((a) => (a.error ? [a.error] : []));
  if (failed.length === answers.length) throw new Error(failed[0]!.replace(/^\S+: /, ""));
  if (failed.length) problems.push(`Deals: some forums failed (${failed.join("; ")})`);

  const since = now.getTime() - FRESH_MS;
  const byId = new Map<string, DealThread>();
  for (const thread of answers.flatMap((a) => a.threads ?? [])) {
    if (!byId.has(thread.id) && !PINNED.includes(thread.id) && Date.parse(thread.latest) >= since) byId.set(thread.id, thread);
  }
  return [...byId.values()].sort((a, b) => b.latest.localeCompare(a.latest));
}

/** A thread on one line for the prompt, with its opening post under it. */
export function threadLines(t: DealThread) {
  const latest = new Date(t.latest);
  const time = latest.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const replies = `${t.replies} ${t.replies === 1 ? "reply" : "replies"}`;
  return `[${t.forum}] ${t.title} ${t.url} (latest post ${shortDate(dayOf(latest))} ${time}, ${replies})\n  ${t.opening}`;
}

/**
 * What makes two Deal links the same Deal, as `key`: a deal thread is one Deal whichever of its pages or posts a link
 * names, and a post in a pinned thread is a Deal of its own. A link that can't be a Deal says why instead: one that
 * isn't io-tech's, or a pinned thread's page with no post, which shows whatever was posted there last.
 */
export function dealKey(url: string): { key: string } | { unfit: string } {
  const parsed = URL.parse(url);
  if (!parsed || parsed.hostname !== "bbs.io-tech.fi") return { unfit: "not a link to io-tech's forums" };
  const thread = parsed.pathname.match(/^\/threads\/(?:[^/]*\.)?(\d+)(?:\/|$)/)?.[1];
  if (thread && !PINNED.includes(thread)) return { key: `thread ${thread}` };
  const post = parsed.pathname.match(/^\/posts\/(\d+)/)?.[1] ?? `${parsed.pathname}${parsed.hash}`.match(/[/#]post-(\d+)/)?.[1];
  if (post) return { key: `post ${post}` };
  if (thread) return { unfit: "a pinned thread's page, not the deal's post" };
  return { key: `${parsed.pathname.replace(/\/$/, "")}${parsed.search}` };
}

/** A Deal on one line: "Braun Series 9 · 186,75 € · Notino.fi". */
export const dealTitle = (d: Deal) => [d.product, d.price, d.store].filter(Boolean).join(" · ");

/** A Paper's Deals: the picked Deals, their text for the Dry-run, and io-tech's credit when there are any. */
export type PaperDeals = { text: string; credits: string[]; deals: Deal[] };

export function paperDeals(deals: Deal[]): PaperDeals {
  const lines = deals.map((d) => `  ${dealTitle(d)}${d.why ? `: ${d.why}` : ""}\n  ${d.url}`);
  return { text: `Deals:\n${lines.join("\n")}`, credits: deals.length ? [DEALS_CREDIT] : [], deals };
}
