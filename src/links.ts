// The link check: an item reaches the paper only with a URL the run actually found or fetched, and at most three are Must-know.
// A Deal's link may also be one the deals Feed gave.
import type { EngineRun, Item } from "./app";
import { dealKey, type Deal, type ShownDeal } from "./deals";

const FIELDS = ["headline", "source", "url", "topic", "summary", "whyItMatters"] as const;

/** The paper opens with at most this many Must-know items; any after them go under their Topic. */
const MAX_MUST_KNOW = 3;

const normal = (url: string) => {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    parsed.hash = "";
    return parsed.href.replace(/\/$/, "");
  } catch {
    return null;
  }
};

/** Every URL the run saw: search results, pages fetched with success, and links in those pages' text. */
function seen(run: EngineRun) {
  const urls = new Set<string>();
  const add = (url: string) => {
    const n = normal(url);
    if (n) urls.add(n);
  };
  run.found.forEach(add);
  for (const page of run.fetched) {
    if (!page.ok) continue;
    add(page.url);
    for (const [link] of page.text.matchAll(/https?:\/\/[^\s<>"'()\[\]]+/g)) add(link.replace(/[.,;:!?]+$/, ""));
  }
  return urls;
}

/** Claude's language code for an item, or English when it gave none that looks like one. */
const languageOf = (code: unknown) => (typeof code === "string" && /^[a-z]{2,3}$/i.test(code) ? code.toLowerCase() : "en");

export type Dropped = { item: Partial<Item>; reason: string };

/** Keeps the items in the item shape whose link the run saw, and no more than three of them as Must-know. */
export function checkItems(run: EngineRun): { kept: Item[]; dropped: Dropped[] } {
  const items = (run.output as { items?: unknown } | null)?.items;
  const urls = seen(run);
  const kept: Item[] = [];
  const dropped: Dropped[] = [];
  for (const raw of Array.isArray(items) ? items : []) {
    const item = raw as Item;
    if (!item || FIELDS.some((f) => typeof item[f] !== "string") || typeof item.mustKnow !== "boolean") {
      dropped.push({ item, reason: "not in the item shape" });
    } else if (!normal(item.url) || !urls.has(normal(item.url)!)) {
      dropped.push({ item, reason: "not found or fetched in this run" });
    } else {
      const mustKnow = item.mustKnow && kept.filter((k) => k.mustKnow).length < MAX_MUST_KNOW;
      kept.push({ ...item, mustKnow, language: languageOf(item.language) });
    }
  }
  return { kept, dropped };
}

const DEAL_FIELDS = ["product", "price", "store", "why", "url"] as const;

export type DroppedDeal = { deal: Partial<Deal>; reason: string };

/**
 * Keeps the Deals in the deal shape that link to io-tech, with a link the deals Feed gave (`given`) or the run saw,
 * that no earlier paper showed, and that aren't the same deal as one kept before them.
 */
export function checkDeals(run: EngineRun, given: string[], shown: ShownDeal[]): { kept: Deal[]; dropped: DroppedDeal[] } {
  const shownOn = new Map(shown.flatMap(({ date, deal }) => {
    const link = dealKey(deal.url);
    return "key" in link ? [[link.key, date] as const] : [];
  }));
  const deals = (run.output as { deals?: unknown } | null)?.deals;
  const urls = seen(run);
  for (const url of given) urls.add(normal(url) ?? url);
  const kept: Deal[] = [];
  const keptKeys = new Set<string>();
  const dropped: DroppedDeal[] = [];
  for (const raw of Array.isArray(deals) ? deals : []) {
    const deal = raw as Deal;
    const link = deal && typeof deal.url === "string" ? dealKey(deal.url) : null;
    if (!deal || !link || DEAL_FIELDS.some((f) => typeof deal[f] !== "string") || !deal.product.trim()) {
      dropped.push({ deal, reason: "not in the deal shape" });
    } else if ("unfit" in link) {
      dropped.push({ deal, reason: link.unfit });
    } else if (shownOn.has(link.key)) {
      dropped.push({ deal, reason: `shown in the paper of ${shownOn.get(link.key)}` });
    } else if (keptKeys.has(link.key)) {
      dropped.push({ deal, reason: "the same deal as one above" });
    } else if (!urls.has(normal(deal.url)!)) {
      dropped.push({ deal, reason: "not found or fetched in this run, nor given by the deals Feed" });
    } else {
      keptKeys.add(link.key);
      kept.push(Object.fromEntries(DEAL_FIELDS.map((f) => [f, deal[f].trim()])) as Deal);
    }
  }
  return { kept, dropped };
}
