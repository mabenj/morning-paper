// The test seam: the whole app, with the engine, the feeds and the clock faked and an in-memory SQLite.
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { createApp, type Engine, type EngineRequest, type EngineRun, type Feeds } from "../src/app";
import { readStream } from "../src/claude";

const RECORDED = readFileSync(new URL("./fixtures/paper-run.stream.jsonl", import.meta.url), "utf8");

export const SEED = `I live in Lakeside, a mid-sized town in Examplia, and read in English.

Topics, roughly in order of interest:
- Cycling: road racing, the big tours
- Lakeside: local news
- Examplia: national news
- World: international news
- Space: missions and astronomy
- Open source: releases and what's hot, incl. security fixes
`;

/** The recorded run, as the engine reported it. `change` edits a fresh copy for one test. */
export function recordedRun(change: (run: EngineRun) => void = () => {}): EngineRun {
  const run = readStream(RECORDED);
  change(run);
  return run;
}

export type Item = { headline: string; source: string; url: string; topic: string; mustKnow: boolean; summary: string; whyItMatters: string };
export const itemsOf = (run: EngineRun) => (run.output as { items: Item[] }).items;

export function fakeEngine(run: EngineRun | (() => EngineRun) = recordedRun()) {
  const requests: EngineRequest[] = [];
  const engine: Engine = {
    async run(request) {
      requests.push(request);
      return typeof run === "function" ? run() : run;
    },
  };
  return { engine, requests };
}

export const MORNING = new Date("2026-03-14T06:40:00Z");

/** Recorded responses of the real feed sources, by host (coordinates in them changed to the test place's). */
const FEED_RECORDINGS: Record<string, string> = {
  "opendata.fmi.fi": "fmi-forecast.xml",
  "api.met.no": "metno-compact.json",
  "sahkotin.fi": "sahkotin-prices.json",
  "api.spot-hinta.fi": "spot-hinta-today.json",
  "query1.finance.yahoo.com": "yahoo-spark.json",
  "quote.cnbc.com": "cnbc-quotes.json",
  "data-api.ecb.europa.eu": "ecb-eurusd.csv",
};

/** The morning the feed recordings are for: 06:40 in Helsinki on Sunday 29.11.2026. */
export const FEEDS_MORNING = new Date("2026-11-29T04:40:00Z");
export const PLACE = { name: "Northfield", lat: 61, lon: 24 };

/**
 * Feeds that answer with the recorded responses. Hosts in `down` answer 503;
 * `answers` replaces a host's recorded body.
 */
export function recordedFeeds(options: { down?: string[]; answers?: Record<string, string> } = {}) {
  const requested: string[] = [];
  const feeds: Feeds = {
    place: PLACE,
    async get(url) {
      requested.push(url);
      const host = new URL(url).hostname;
      if (options.down?.includes(host)) return new Response("Service unavailable", { status: 503 });
      if (options.answers?.[host] !== undefined) return new Response(options.answers[host]);
      const file = FEED_RECORDINGS[host];
      if (!file) return new Response("Not found", { status: 404 });
      return new Response(readFileSync(new URL(`./fixtures/feeds/${file}`, import.meta.url), "utf8"));
    },
  };
  return { feeds, requested };
}

/** Sign-in names: the owner, whose Feedback counts, and another Household member. */
export const OWNER = "alex";
export const PARTNER = "sam";

export function build(options: { engine?: Engine; feeds?: Feeds; now?: Date; seed?: string | null; db?: Database; owner?: string | null } = {}) {
  const lines: string[] = [];
  const app = createApp({
    db: options.db ?? new Database(":memory:"),
    engine: options.engine ?? fakeEngine().engine,
    feeds: options.feeds ?? recordedFeeds().feeds,
    now: () => options.now ?? MORNING,
    seedProfile: options.seed === undefined ? SEED : options.seed,
    owner: options.owner === undefined ? OWNER : options.owner,
    print: (line) => lines.push(line),
  });
  return { app, output: () => lines.join("\n") };
}

type App = ReturnType<typeof createApp>;
/** The header the Sign-in sets; no `user` is a request without it. */
const signedIn = (user?: string): Record<string, string> => (user ? { "remote-user": user } : {});

export async function page(app: App, path = "/", user?: string) {
  const response = await app.fetch(new Request(`http://paper.test${path}`, { headers: signedIn(user) }));
  return { status: response.status, html: await response.text(), location: response.headers.get("location") };
}

/** A form post, as the page's forms send it without JS. */
export async function post(app: App, path: string, form: Record<string, string>, user?: string) {
  const response = await app.fetch(
    new Request(`http://paper.test${path}`, {
      method: "POST",
      headers: { ...signedIn(user), accept: "text/html", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form),
    }),
  );
  return { status: response.status, location: response.headers.get("location") };
}

/** The paths of the forms and links on a page, in order, matching `pattern`. */
export const paths = (html: string, pattern: RegExp) =>
  [...html.matchAll(/(?:action|href)="([^"]+)"/g)].map(([, path]) => path!).filter((path) => pattern.test(path));

/** The page's text as a reader sees it: tags dropped, entities decoded, whitespace collapsed. */
export const plain = (html: string) =>
  html
    .replace(/<(style|script)[\s\S]*?<\/\1>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
