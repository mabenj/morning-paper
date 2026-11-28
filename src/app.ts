// The Morning paper: makes today's paper with the engine, keeps it in SQLite and serves it.
import type { Database } from "bun:sqlite";
import { renderPaper, type PaperView } from "./page";

export type EngineRequest = { prompt: string; schema: object };
export type EngineRun = {
  ok: boolean;
  error?: string;
  /** The structured answer, unchecked. */
  output: unknown;
  /** URLs that came back in the run's search results. */
  found: string[];
  /** Pages the run fetched; `ok` when the fetch succeeded. */
  fetched: { url: string; ok: boolean; text: string }[];
  /** What the run reported it cost at API prices. */
  costUsd: number | null;
};
/** The seam to Claude: one run of a prompt with a JSON schema for the answer. */
export type Engine = { run(request: EngineRequest): Promise<EngineRun> };

export type Item = {
  headline: string;
  source: string;
  url: string;
  topic: string;
  mustKnow: boolean;
  summary: string;
  whyItMatters: string;
};

export type AppDeps = {
  db: Database;
  engine: Engine;
  now: () => Date;
  /** The seed Interest profile, imported only while the app has none. */
  seedProfile: string | null;
  print: (line: string) => void;
};

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["headline", "source", "url", "topic", "mustKnow", "summary", "whyItMatters"],
        properties: {
          headline: { type: "string" },
          source: { type: "string", description: "Outlet name" },
          url: { type: "string", description: "Exact URL of the article, taken from a search result or a fetched page in this run" },
          topic: { type: "string", description: "One of the Topics named in the Interest profile" },
          mustKnow: { type: "boolean" },
          summary: { type: "string", description: "2-3 sentences in English" },
          whyItMatters: { type: "string", description: "One line" },
        },
      },
    },
  },
};

function migrate(db: Database) {
  db.run(`CREATE TABLE IF NOT EXISTS papers (
    id INTEGER PRIMARY KEY, date TEXT NOT NULL, made_at TEXT NOT NULL, cost_usd REAL)`);
  db.run(`CREATE TABLE IF NOT EXISTS items (
    paper_id INTEGER NOT NULL REFERENCES papers(id), position INTEGER NOT NULL,
    headline TEXT NOT NULL, source TEXT NOT NULL, url TEXT NOT NULL, topic TEXT NOT NULL,
    must_know INTEGER NOT NULL, summary TEXT NOT NULL, why TEXT NOT NULL)`);
}

/** The paper's date: the local calendar day of `now`. */
const dayOf = (now: Date) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

export function createApp(deps: AppDeps) {
  const { db } = deps;
  migrate(db);

  async function makePaper() {
    const now = deps.now();
    const run = await deps.engine.run({ prompt: "", schema: SCHEMA });
    const items = (run.output as { items: Item[] }).items;
    const paper = db
      .query("INSERT INTO papers (date, made_at, cost_usd) VALUES (?, ?, ?) RETURNING id")
      .get(dayOf(now), now.toISOString(), run.costUsd) as { id: number };
    const insert = db.query(
      "INSERT INTO items (paper_id, position, headline, source, url, topic, must_know, summary, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    items.forEach((item, i) =>
      insert.run(paper.id, i, item.headline, item.source, item.url, item.topic, item.mustKnow ? 1 : 0, item.summary, item.whyItMatters),
    );
    return 0;
  }

  function todaysPaper(): PaperView | null {
    const paper = db
      .query("SELECT id, date, made_at AS madeAt, cost_usd AS costUsd FROM papers WHERE date = ? ORDER BY id DESC LIMIT 1")
      .get(dayOf(deps.now())) as { id: number; date: string; madeAt: string; costUsd: number | null } | null;
    if (!paper) return null;
    const items = db
      .query(
        `SELECT headline, source, url, topic, must_know AS mustKnow, summary, why AS whyItMatters
         FROM items WHERE paper_id = ? ORDER BY position`,
      )
      .all(paper.id) as (Item & { mustKnow: number })[];
    return { ...paper, items: items.map((item) => ({ ...item, mustKnow: item.mustKnow === 1 })) };
  }

  return {
    async fetch(request: Request): Promise<Response> {
      const { pathname } = new URL(request.url);
      if (request.method !== "GET" || pathname !== "/") return new Response("Not found", { status: 404 });
      return new Response(renderPaper(todaysPaper()), { headers: { "content-type": "text/html; charset=utf-8" } });
    },

    /** Runs a command; the result is the process exit code. */
    async job(name: "make-paper" | "dry-run"): Promise<number> {
      return makePaper();
    },
  };
}
