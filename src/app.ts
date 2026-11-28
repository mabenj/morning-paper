// The Morning paper: makes today's paper with the engine, keeps it in SQLite and serves it.
import type { Database } from "bun:sqlite";
import { paperText, renderArchive, renderPaper, type PaperView } from "./page";
import { checkItems } from "./links";
import { ITEM_SCHEMA, paperPrompt, type RecentStory } from "./prompt";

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
  /** The plan's usage limits at the start and end of the run, as fractions; null when the engine has none. */
  allowance: { from: Allowance; to: Allowance } | null;
};
export type Allowance = { fiveHour: number; week: number };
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
  /** Claude's answer only: the id of the earlier item this is an Update of. */
  updateOf?: string | null;
};
/** An Item as the paper keeps it; `update` is the earlier item it continues, when it's an Update. */
export type PaperItem = Omit<Item, "updateOf"> & { update: { id: string; headline: string } | null };

/** Fewer items than this, after the link check, is no paper: a slow day still has four stories worth reading. */
const MIN_ITEMS = 4;

/** A run that ended without a paper. */
export class PaperFailed extends Error {}

export type AppDeps = {
  db: Database;
  engine: Engine;
  now: () => Date;
  /** The seed Interest profile, imported only while the app has none. */
  seedProfile: string | null;
  print: (line: string) => void;
};

function migrate(db: Database) {
  db.run(`CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK (id = 1), text TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  db.run(`CREATE TABLE IF NOT EXISTS papers (
    id INTEGER PRIMARY KEY, date TEXT NOT NULL, made_at TEXT NOT NULL, cost_usd REAL)`);
  db.run(`CREATE TABLE IF NOT EXISTS items (
    paper_id INTEGER NOT NULL REFERENCES papers(id), position INTEGER NOT NULL,
    headline TEXT NOT NULL, source TEXT NOT NULL, url TEXT NOT NULL, topic TEXT NOT NULL,
    must_know INTEGER NOT NULL, summary TEXT NOT NULL, why TEXT NOT NULL)`);
  // Added after the first papers: the earlier item an Update continues, its headline kept so the paper reads as it was.
  const columns = (db.query("PRAGMA table_info(items)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("update_of")) {
    db.run("ALTER TABLE items ADD COLUMN update_of TEXT");
    db.run("ALTER TABLE items ADD COLUMN update_headline TEXT");
  }
}

/** The paper's date: the local calendar day of `now`. */
const dayOf = (now: Date) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

export function createApp(deps: AppDeps) {
  const { db } = deps;
  migrate(db);
  if (deps.seedProfile?.trim() && !profile()) {
    db.query("INSERT INTO profile (id, text, updated_at) VALUES (1, ?, ?)").run(deps.seedProfile, deps.now().toISOString());
  }

  function profile() {
    return (db.query("SELECT text FROM profile WHERE id = 1").get() as { text: string } | null)?.text ?? null;
  }

  /** Asks the engine for today's paper. Throws PaperFailed when there's no paper to make. */
  async function makePaper() {
    const now = deps.now();
    const text = profile();
    if (!text) throw new PaperFailed("No Interest profile: set a seed profile file for the first run.");
    const recent = recentStories(now);
    const run = await deps.engine.run({ prompt: paperPrompt({ now, profile: text, recent }), schema: ITEM_SCHEMA });
    if (!run.ok) throw new PaperFailed(`the engine failed: ${run.error}`);
    const { kept, dropped } = checkItems(run);
    for (const { item, reason } of dropped) deps.print(`Dropped: ${item?.headline} (${item?.url}): ${reason}`);
    if (kept.length < MIN_ITEMS) {
      throw new PaperFailed(`only ${kept.length} item${kept.length === 1 ? "" : "s"} passed the link check, ${MIN_ITEMS} are needed.`);
    }
    const byId = new Map(recent.map((story) => [story.id, story]));
    const items = kept.map(({ updateOf, ...item }): PaperItem => {
      const earlier = updateOf ? byId.get(updateOf) : undefined;
      if (updateOf && !earlier) deps.print(`Not an Update: ${item.headline} names ${updateOf}, which no recent paper has.`);
      return { ...item, update: earlier ? { id: earlier.id, headline: earlier.headline } : null };
    });
    return { paper: { date: dayOf(now), madeAt: now.toISOString(), costUsd: run.costUsd, items }, run };
  }

  function save(paper: PaperView) {
    db.transaction(() => {
      const { id } = db
        .query("INSERT INTO papers (date, made_at, cost_usd) VALUES (?, ?, ?) RETURNING id")
        .get(paper.date, paper.madeAt, paper.costUsd) as { id: number };
      const insert = db.query(
        `INSERT INTO items (paper_id, position, headline, source, url, topic, must_know, summary, why, update_of, update_headline)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      paper.items.forEach((item, i) =>
        insert.run(
          id, i, item.headline, item.source, item.url, item.topic, item.mustKnow ? 1 : 0, item.summary, item.whyItMatters,
          item.update?.id ?? null, item.update?.headline ?? null,
        ),
      );
    })();
  }

  /** The stories covered by the papers of the week before `now`, newest paper first. */
  function recentStories(now: Date): RecentStory[] {
    const weekAgo = dayOf(new Date(now.getTime() - 7 * 24 * 3600 * 1000));
    const dates = db
      .query("SELECT DISTINCT date FROM papers WHERE date >= ? AND date < ? ORDER BY date DESC")
      .all(weekAgo, dayOf(now)) as { date: string }[];
    return dates.flatMap(({ date }) =>
      paperOn(date)!.items.map((item, i) => ({ id: `${date}/${i + 1}`, headline: item.headline, source: item.source })),
    );
  }

  /** The paper of a day: the last one made that day. */
  function paperOn(date: string): PaperView | null {
    const paper = db
      .query("SELECT id, date, made_at AS madeAt, cost_usd AS costUsd FROM papers WHERE date = ? ORDER BY id DESC LIMIT 1")
      .get(date) as { id: number; date: string; madeAt: string; costUsd: number | null } | null;
    if (!paper) return null;
    const items = db
      .query(
        `SELECT headline, source, url, topic, must_know AS mustKnow, summary, why AS whyItMatters,
           update_of AS updateOf, update_headline AS updateHeadline
         FROM items WHERE paper_id = ? ORDER BY position`,
      )
      .all(paper.id) as (Item & { mustKnow: number; updateOf: string | null; updateHeadline: string | null })[];
    return {
      ...paper,
      items: items.map(({ updateOf, updateHeadline, ...item }) => ({
        ...item,
        mustKnow: item.mustKnow === 1,
        update: updateOf ? { id: updateOf, headline: updateHeadline ?? "" } : null,
      })),
    };
  }

  return {
    async fetch(request: Request): Promise<Response> {
      const { pathname } = new URL(request.url);
      const notFound = new Response("Not found", { status: 404 });
      const html = (body: string) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
      if (request.method !== "GET") return notFound;
      if (pathname === "/") {
        const today = dayOf(deps.now());
        const latest = db.query("SELECT MAX(date) AS date FROM papers WHERE date < ?").get(today) as { date: string | null };
        return html(renderPaper(paperOn(today), latest.date));
      }
      if (pathname === "/archive") {
        const papers = db.query("SELECT DISTINCT date FROM papers ORDER BY date DESC").all() as { date: string }[];
        return html(renderArchive(papers.map(({ date }) => ({ date, items: paperOn(date)!.items.length }))));
      }
      const date = pathname.match(/^\/archive\/(\d{4}-\d{2}-\d{2})$/)?.[1];
      const paper = date ? paperOn(date) : null;
      return paper ? html(renderPaper(paper)) : notFound;
    },

    /** Runs a command; the result is the process exit code. */
    async job(name: "make-paper" | "dry-run"): Promise<number> {
      try {
        const { paper, run } = await makePaper();
        if (name === "dry-run") deps.print(paperText(paper));
        else save(paper);
        const what = name === "dry-run" ? "Dry-run, nothing saved" : "Saved";
        deps.print(`${what}: the paper for ${paper.date}, ${paper.items.length} items.`);
        if (run.costUsd !== null) deps.print(`Cost: $${run.costUsd.toFixed(2)} at API prices`);
        if (run.allowance) {
          const pct = (n: number) => `${Math.round(n * 100)}%`;
          const { from, to } = run.allowance;
          deps.print(`Allowance used: 5-hour window ${pct(from.fiveHour)} → ${pct(to.fiveHour)}, week ${pct(from.week)} → ${pct(to.week)}`);
        }
        return 0;
      } catch (error) {
        if (!(error instanceof PaperFailed)) throw error;
        deps.print(`No paper: ${error.message}`);
        return 1;
      }
    },
  };
}
