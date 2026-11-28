// The item check: an item reaches the paper only with a URL the run actually found or fetched, and at most three are Must-know.
import type { EngineRun, Item } from "./app";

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
