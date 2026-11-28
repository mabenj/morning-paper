// The Morning paper: makes today's paper with the engine, keeps it in SQLite and serves it.
import type { Database } from "bun:sqlite";
import { paperText, renderPaper, type PaperView } from "./page";
import { checkItems } from "./links";
import { ITEM_SCHEMA, paperPrompt } from "./prompt";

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
};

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
  /** The owner's Sign-in name: only their Feedback counts. Null when nobody is the owner. */
  owner: string | null;
};

/** One Feedback event. Votes are kept as events too: an item's latest vote is the one that stands. */
export type Vote = "up" | "down";
export type FeedbackEvent = {
  kind: Vote | "open" | "note";
  who: string;
  /** When it was given, as an ISO timestamp. */
  at: string;
  /** The date of the paper it was given on. */
  date: string;
  /** The Note's text; null for the other kinds. */
  text: string | null;
  /** The item it was about; null for a Note. */
  headline: string | null;
  topic: string | null;
  url: string | null;
  mustKnow: boolean;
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
  db.run(`CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('up', 'down', 'open', 'note')),
    paper_id INTEGER NOT NULL REFERENCES papers(id), position INTEGER, text TEXT,
    who TEXT NOT NULL, at TEXT NOT NULL, applied_at TEXT)`);
}

/** The paper's date: the local calendar day of `now`. */
const dayOf = (now: Date) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

/** After a form post: a page load gets sent back to the page, the page's own script just gets an answer. */
const done = (request: Request, back: string) =>
  request.headers.get("accept")?.includes("text/html")
    ? new Response(null, { status: 303, headers: { location: back } })
    : new Response(null, { status: 204 });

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
    const notes = unappliedNotes();
    const prompt = paperPrompt({ now, profile: text, notes: notes.map((note) => note.text) });
    const run = await deps.engine.run({ prompt, schema: ITEM_SCHEMA });
    if (!run.ok) throw new PaperFailed(`the engine failed: ${run.error}`);
    const { kept, dropped } = checkItems(run);
    for (const { item, reason } of dropped) deps.print(`Dropped: ${item?.headline} (${item?.url}): ${reason}`);
    if (kept.length < MIN_ITEMS) {
      throw new PaperFailed(`only ${kept.length} item${kept.length === 1 ? "" : "s"} passed the link check, ${MIN_ITEMS} are needed.`);
    }
    const paper = { date: dayOf(now), madeAt: now.toISOString(), costUsd: run.costUsd, items: kept };
    return { paper, run, noteIds: notes.map((note) => note.id) };
  }

  /** Notes no saved paper has been asked with yet. */
  function unappliedNotes() {
    return db.query("SELECT id, text FROM feedback WHERE kind = 'note' AND applied_at IS NULL ORDER BY id").all() as { id: number; text: string }[];
  }

  /** Saves the paper; the Notes it was asked with count as applied from then on. */
  function save(paper: PaperView, noteIds: number[]) {
    db.transaction(() => {
      const applied = db.query("UPDATE feedback SET applied_at = ? WHERE id = ?");
      for (const id of noteIds) applied.run(paper.madeAt, id);
      const { id } = db
        .query("INSERT INTO papers (date, made_at, cost_usd) VALUES (?, ?, ?) RETURNING id")
        .get(paper.date, paper.madeAt, paper.costUsd) as { id: number };
      const insert = db.query(
        "INSERT INTO items (paper_id, position, headline, source, url, topic, must_know, summary, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
      paper.items.forEach((item, i) =>
        insert.run(id, i, item.headline, item.source, item.url, item.topic, item.mustKnow ? 1 : 0, item.summary, item.whyItMatters),
      );
    })();
  }

  /** The owner's standing vote on each item of a paper, by position. */
  function votes(paperId: number) {
    const rows = db
      .query(
        `SELECT position, kind FROM feedback WHERE paper_id = ? AND kind IN ('up', 'down')
         AND id IN (SELECT MAX(id) FROM feedback WHERE paper_id = ? AND kind IN ('up', 'down') GROUP BY position)`,
      )
      .all(paperId, paperId) as { position: number; kind: Vote }[];
    return new Map(rows.map((row) => [row.position, row.kind]));
  }

  function notesOn(paperId: number) {
    return (db.query("SELECT text FROM feedback WHERE kind = 'note' AND paper_id = ? ORDER BY id").all(paperId) as { text: string }[])
      .map((row) => row.text);
  }

  function storedItem(paperId: number, position: number) {
    return db.query("SELECT url FROM items WHERE paper_id = ? AND position = ?").get(paperId, position) as { url: string } | null;
  }

  function record(kind: Vote | "open" | "note", paperId: number, position: number | null, who: string, text: string | null = null) {
    db.query("INSERT INTO feedback (kind, paper_id, position, text, who, at) VALUES (?, ?, ?, ?, ?, ?)").run(
      kind, paperId, position, text, who, deps.now().toISOString(),
    );
  }

  function todaysPaper(): (PaperView & { id: number }) | null {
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
      const url = new URL(request.url);
      const { pathname } = url;
      const user = request.headers.get("remote-user") || null;
      // A post from another site's page is refused. Only the host is compared: Caddy in front speaks HTTPS, the app plain HTTP.
      const origin = request.headers.get("origin");
      if (request.method === "POST" && origin !== null && URL.parse(origin)?.host !== url.host) {
        return new Response("Cross-site post refused.", { status: 403 });
      }
      const isOwner = deps.owner !== null && user === deps.owner;

      if (request.method === "GET" && pathname === "/") {
        const paper = todaysPaper();
        const reader = isOwner && paper ? { votes: votes(paper.id), notes: notesOn(paper.id) } : null;
        return new Response(renderPaper(paper, reader), { headers: { "content-type": "text/html; charset=utf-8" } });
      }

      const vote = pathname.match(/^\/papers\/(\d+)\/items\/(\d+)\/vote$/);
      if (request.method === "POST" && vote) {
        const [paperId, position] = [Number(vote[1]), Number(vote[2])];
        if (!storedItem(paperId, position)) return new Response("Not found", { status: 404 });
        if (!isOwner) return new Response("Only the owner's Feedback counts.", { status: 403 });
        const value = (await request.formData()).get("vote");
        if (value !== "up" && value !== "down") return new Response("vote must be up or down", { status: 400 });
        record(value, paperId, position, user!);
        return done(request, `/#item-${paperId}-${position}`);
      }

      const note = pathname.match(/^\/papers\/(\d+)\/note$/);
      if (request.method === "POST" && note) {
        const paperId = Number(note[1]);
        if (!db.query("SELECT 1 FROM papers WHERE id = ?").get(paperId)) return new Response("Not found", { status: 404 });
        if (!isOwner) return new Response("Only the owner's Feedback counts.", { status: 403 });
        const text = String((await request.formData()).get("note") ?? "").trim();
        if (text) record("note", paperId, null, user!, text);
        return done(request, "/#note");
      }

      const open = pathname.match(/^\/papers\/(\d+)\/items\/(\d+)\/open$/);
      if (request.method === "GET" && open) {
        const [paperId, position] = [Number(open[1]), Number(open[2])];
        const item = storedItem(paperId, position);
        if (!item) return new Response("Not found", { status: 404 });
        if (isOwner) record("open", paperId, position, user!);
        return new Response(null, { status: 302, headers: { location: item.url, "referrer-policy": "no-referrer" } });
      }

      return new Response("Not found", { status: 404 });
    },

    /** Every Feedback event, oldest first, with the item it was about: what the weekly revision reads. */
    feedback(): FeedbackEvent[] {
      return db
        .query(
          `SELECT f.kind, f.who, f.at, f.text, p.date, i.headline, i.topic, i.url, i.must_know = 1 AS mustKnow
           FROM feedback f JOIN papers p ON p.id = f.paper_id
           LEFT JOIN items i ON i.paper_id = f.paper_id AND i.position = f.position
           ORDER BY f.id`,
        )
        .all()
        .map((row) => {
          const event = row as FeedbackEvent & { mustKnow: number | null };
          return { ...event, mustKnow: event.mustKnow === 1 };
        });
    },

    /** Runs a command; the result is the process exit code. */
    async job(name: "make-paper" | "dry-run"): Promise<number> {
      try {
        const { paper, run, noteIds } = await makePaper();
        if (name === "dry-run") deps.print(paperText(paper));
        else save(paper, noteIds);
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
