// The test seam: the whole app, with the engine, the feeds and the clock faked and an in-memory SQLite.
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { createApp, type Engine, type EngineRequest, type EngineRun } from "../src/app";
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

export function build(options: { engine?: Engine; now?: Date; seed?: string | null; db?: Database } = {}) {
  const lines: string[] = [];
  const app = createApp({
    db: options.db ?? new Database(":memory:"),
    engine: options.engine ?? fakeEngine().engine,
    now: () => options.now ?? MORNING,
    seedProfile: options.seed === undefined ? SEED : options.seed,
    print: (line) => lines.push(line),
  });
  return { app, output: () => lines.join("\n") };
}

export async function page(app: ReturnType<typeof createApp>, path = "/") {
  const response = await app.fetch(new Request(`http://paper.test${path}`));
  return { status: response.status, html: await response.text() };
}

/** The page's text as a reader sees it: tags dropped, entities decoded, whitespace collapsed. */
export const plain = (html: string) =>
  html
    .replace(/<(style|script)[\s\S]*?<\/\1>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
