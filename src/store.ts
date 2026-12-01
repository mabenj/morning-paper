// The paper's SQLite store: the tables, their migrations, and every query the app makes.
import type { Database } from "bun:sqlite";
import type { Item } from "./app";
import type { FeedLines } from "./feeds";
import type { Deal, PaperDeals, ShownDeal } from "./deals";
import type { PaperView } from "./page";

/** Votes are kept as events: an item's latest vote is the one that stands. */
export type Vote = "up" | "down";
/** A vote, a link opened, or a Note. */
export type FeedbackKind = Vote | "open" | "note";
export type FeedbackEvent = {
  kind: FeedbackKind;
  who: string;
  /** When it was given, as an ISO timestamp. */
  at: string;
  /** The paper it was given on, and that paper's date. */
  paperId: number;
  date: string;
  /** The Note's text; null for the other kinds. */
  text: string | null;
  /** The item it was about, by its place in the paper (0-based); null for a Note or a Deal. */
  position: number | null;
  headline: string | null;
  topic: string | null;
  url: string | null;
  mustKnow: boolean;
  /** The Deal it was about, as the paper showed it; null for an item or a Note. */
  deal: Deal | null;
};

/** What Feedback is about: an item or a Deal, by its place in the paper (0-based), or the paper itself for a Note. */
export type FeedbackTarget = { item: number } | { deal: number } | null;

/** One change in the profile log: the seed import, an owner edit or a weekly revision. */
export type ProfileChange = { at: string; kind: "seed" | "owner" | "revision"; who: string | null; reason: string | null; text: string };

/**
 * What the `feed_lines` table keeps of a paper: its Feed lines, and its Deals beside them under `deals`. The Deals
 * aren't a Feed line; they're kept there because that's where they were first saved.
 */
type StoredLines = FeedLines & { deals?: PaperDeals | null };
/** A paper's `position`th Deal (0-based) from its stored lines. */
const dealIn = (json: string | null, position: number) => (json ? (JSON.parse(json) as StoredLines).deals?.deals[position] : null) ?? null;

/** A feedback event as SQLite returns it: `mustKnow` is 0 or 1, or null when the item is gone; a Deal is its place and its paper's stored lines. */
type FeedbackRow = Omit<FeedbackEvent, "mustKnow" | "deal"> & { mustKnow: number | null; dealPosition: number | null; lines: string | null };
/** An item as SQLite returns it: `mustKnow` is 0 or 1, and the Update's earlier item is in two columns. */
type ItemRow = Omit<Item, "mustKnow" | "updateOf"> & { mustKnow: number; updateOf: string | null; updateHeadline: string | null };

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
  // Added later still: the language Claude wrote the item in. The papers before it were all in English.
  if (!columns.includes("language")) db.run("ALTER TABLE items ADD COLUMN language TEXT NOT NULL DEFAULT 'en'");
  db.run(`CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('up', 'down', 'open', 'note')),
    paper_id INTEGER NOT NULL REFERENCES papers(id), position INTEGER, text TEXT,
    who TEXT NOT NULL, at TEXT NOT NULL, applied_at TEXT)`);
  // Added with the Deals: the Deal a vote or open is about, by its place among the paper's Deals. Earlier Feedback is all on items or Notes.
  const feedbackColumns = (db.query("PRAGMA table_info(feedback)").all() as { name: string }[]).map((c) => c.name);
  if (!feedbackColumns.includes("deal")) db.run("ALTER TABLE feedback ADD COLUMN deal INTEGER");
  // Added with the name days: the day's name days as the paper showed them. Null for the papers made before.
  const paperColumns = (db.query("PRAGMA table_info(papers)").all() as { name: string }[]).map((c) => c.name);
  if (!paperColumns.includes("name_days")) db.run("ALTER TABLE papers ADD COLUMN name_days TEXT");
  db.run(`CREATE TABLE IF NOT EXISTS feed_lines (
    paper_id INTEGER PRIMARY KEY REFERENCES papers(id), json TEXT NOT NULL)`);
  // Every change to the Interest profile, with the profile as it was after it.
  db.run(`CREATE TABLE IF NOT EXISTS profile_log (
    id INTEGER PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('seed', 'owner', 'revision')),
    who TEXT, reason TEXT, text TEXT NOT NULL)`);
}

/** Opens the store on `db`, creating or migrating its tables. `now` stamps what it records. */
export function createStore(db: Database, now: () => Date) {
  migrate(db);

  /** The paper of a day: the last one made that day. */
  function paperOn(date: string): (PaperView & { id: number }) | null {
    const paper = db
      .query("SELECT id, date, made_at AS madeAt, cost_usd AS costUsd, name_days AS nameDays FROM papers WHERE date = ? ORDER BY id DESC LIMIT 1")
      .get(date) as { id: number; date: string; madeAt: string; costUsd: number | null; nameDays: string | null } | null;
    if (!paper) return null;
    const items = db
      .query(
        `SELECT headline, source, url, topic, must_know AS mustKnow, summary, why AS whyItMatters, language,
           update_of AS updateOf, update_headline AS updateHeadline
         FROM items WHERE paper_id = ? ORDER BY position`,
      )
      .all(paper.id) as ItemRow[];
    const stored = db.query("SELECT json FROM feed_lines WHERE paper_id = ?").get(paper.id) as { json: string } | null;
    const { deals, ...lines } = stored ? (JSON.parse(stored.json) as StoredLines) : { deals: undefined };
    return {
      ...paper,
      nameDays: paper.nameDays === null ? undefined : (JSON.parse(paper.nameDays) as string[]),
      lines: stored ? (lines as FeedLines) : null,
      deals,
      items: items.map(({ updateOf, updateHeadline, ...item }) => ({
        ...item,
        mustKnow: item.mustKnow === 1,
        update: updateOf ? { id: updateOf, headline: updateHeadline ?? "" } : null,
      })),
    };
  }

  return {
    profile() {
      return (db.query("SELECT text FROM profile WHERE id = 1").get() as { text: string } | null)?.text ?? null;
    },

    /** Replaces the Interest profile and logs the change. */
    setProfile(change: Omit<ProfileChange, "at">) {
      const at = now().toISOString();
      db.transaction(() => {
        db.query("INSERT INTO profile (id, text, updated_at) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at")
          .run(change.text, at);
        db.query("INSERT INTO profile_log (at, kind, who, reason, text) VALUES (?, ?, ?, ?, ?)")
          .run(at, change.kind, change.who, change.reason, change.text);
      })();
    },

    /** The profile log, newest first. */
    profileLog() {
      return db.query("SELECT at, kind, who, reason, text FROM profile_log ORDER BY id DESC").all() as ProfileChange[];
    },

    /** The reason of the latest weekly revision after `from` and up to `to` (ISO timestamps). */
    revisionReason(from: string, to: string) {
      const row = db
        .query("SELECT reason FROM profile_log WHERE kind = 'revision' AND at > ? AND at <= ? ORDER BY id DESC LIMIT 1")
        .get(from, to) as { reason: string | null } | null;
      return row?.reason ?? null;
    },

    /** Feedback events from `since` on (an ISO timestamp), oldest first, with the item or Deal each was about. */
    feedback(since = ""): FeedbackEvent[] {
      return db
        .query(
          `SELECT f.kind, f.who, f.at, f.text, f.paper_id AS paperId, p.date, f.position, i.headline, i.topic, i.url, i.must_know = 1 AS mustKnow,
             f.deal AS dealPosition, l.json AS lines
           FROM feedback f JOIN papers p ON p.id = f.paper_id
           LEFT JOIN items i ON i.paper_id = f.paper_id AND i.position = f.position
           LEFT JOIN feed_lines l ON l.paper_id = f.paper_id AND f.deal IS NOT NULL
           WHERE f.at >= ? ORDER BY f.id`,
        )
        .all(since)
        .map((row) => {
          const { dealPosition, lines, ...event } = row as FeedbackRow;
          const deal = dealPosition === null ? null : dealIn(lines, dealPosition);
          return { ...event, mustKnow: event.mustKnow === 1, deal };
        });
    },

    /** Notes no saved paper has been asked with yet. */
    unappliedNotes() {
      return db.query("SELECT id, text FROM feedback WHERE kind = 'note' AND applied_at IS NULL ORDER BY id").all() as { id: number; text: string }[];
    },

    /** Saves the paper; the Notes it was asked with count as applied from then on. */
    save(paper: PaperView, noteIds: number[]) {
      db.transaction(() => {
        const applied = db.query("UPDATE feedback SET applied_at = ? WHERE id = ?");
        for (const id of noteIds) applied.run(paper.madeAt, id);
        const { id } = db
          .query("INSERT INTO papers (date, made_at, cost_usd, name_days) VALUES (?, ?, ?, ?) RETURNING id")
          .get(paper.date, paper.madeAt, paper.costUsd, paper.nameDays ? JSON.stringify(paper.nameDays) : null) as { id: number };
        const insert = db.query(
          `INSERT INTO items (paper_id, position, headline, source, url, topic, must_know, summary, why, language, update_of, update_headline)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        paper.items.forEach((item, i) =>
          insert.run(
            id, i, item.headline, item.source, item.url, item.topic, item.mustKnow ? 1 : 0, item.summary, item.whyItMatters,
            item.language, item.update?.id ?? null, item.update?.headline ?? null,
          ),
        );
        if (paper.lines) db.query("INSERT INTO feed_lines (paper_id, json) VALUES (?, ?)").run(id, JSON.stringify({ ...paper.lines, deals: paper.deals }));
      })();
    },

    paperOn,

    /** Every date that has a paper, newest first. */
    paperDates() {
      return (db.query("SELECT DISTINCT date FROM papers ORDER BY date DESC").all() as { date: string }[]).map((row) => row.date);
    },

    /** The dates from `from` up to the day before `before` that have a paper, newest first. */
    paperDatesBetween(from: string, before: string) {
      return (db.query("SELECT DISTINCT date FROM papers WHERE date >= ? AND date < ? ORDER BY date DESC").all(from, before) as { date: string }[])
        .map((row) => row.date);
    },

    /**
     * Every Deal the papers before `date` showed, with its paper's date, newest paper first. A day's paper is its last
     * one, as on the page. Only the papers with Deals are read, and only their Deals.
     */
    shownDeals(before: string): ShownDeal[] {
      const rows = db
        .query(
          `SELECT p.date, json_extract(l.json, '$.deals.deals') AS deals
           FROM papers p JOIN feed_lines l ON l.paper_id = p.id
           WHERE p.date < ? AND json_array_length(l.json, '$.deals.deals') > 0 AND p.id IN (SELECT MAX(id) FROM papers GROUP BY date)
           ORDER BY p.date DESC`,
        )
        .all(before) as { date: string; deals: string }[];
      return rows.flatMap(({ date, deals }) => (JSON.parse(deals) as Deal[]).map((deal) => ({ date, deal })));
    },

    /** The latest date before `date` that has a paper. */
    latestBefore(date: string) {
      return (db.query("SELECT MAX(date) AS date FROM papers WHERE date < ?").get(date) as { date: string | null }).date;
    },

    /** The owner's standing vote on each item of a paper, or with `deals` on each of its Deals, by position. */
    votes(paperId: number, of: "items" | "deals" = "items") {
      const column = of === "items" ? "position" : "deal";
      const rows = db
        .query(
          `SELECT ${column} AS position, kind FROM feedback WHERE id IN (
             SELECT MAX(id) FROM feedback WHERE paper_id = ? AND kind IN ('up', 'down') AND ${column} IS NOT NULL GROUP BY ${column})`,
        )
        .all(paperId) as { position: number; kind: Vote }[];
      return new Map(rows.map((row) => [row.position, row.kind]));
    },

    notesOn(paperId: number) {
      return (db.query("SELECT text FROM feedback WHERE kind = 'note' AND paper_id = ? ORDER BY id").all(paperId) as { text: string }[])
        .map((row) => row.text);
    },

    storedPaper(paperId: number) {
      return db.query("SELECT date FROM papers WHERE id = ?").get(paperId) as { date: string } | null;
    },

    storedItem(paperId: number, position: number) {
      return db.query("SELECT url FROM items WHERE paper_id = ? AND position = ?").get(paperId, position) as { url: string } | null;
    },

    /** The paper's `position`th Deal (0-based), as it showed it. */
    storedDeal(paperId: number, position: number) {
      const lines = db.query("SELECT json FROM feed_lines WHERE paper_id = ?").get(paperId) as { json: string } | null;
      return dealIn(lines?.json ?? null, position);
    },

    record(kind: FeedbackKind, paperId: number, about: FeedbackTarget, who: string, text: string | null = null) {
      const [position, deal] = about === null ? [null, null] : "item" in about ? [about.item, null] : [null, about.deal];
      db.query("INSERT INTO feedback (kind, paper_id, position, deal, text, who, at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        kind, paperId, position, deal, text, who, now().toISOString(),
      );
    },
  };
}

export type Store = ReturnType<typeof createStore>;
