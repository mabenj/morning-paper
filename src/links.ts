// The link check: an item reaches the paper only with a URL the run actually found or fetched.
import type { EngineRun, Item } from "./app";

const FIELDS = ["headline", "source", "url", "topic", "summary", "whyItMatters"] as const;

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

export type Dropped = { item: Partial<Item>; reason: string };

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
      kept.push(item);
    }
  }
  return { kept, dropped };
}
