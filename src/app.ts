// The Morning paper: makes today's paper with the engine, keeps it in SQLite and serves it.
import type { Database } from "bun:sqlite";
import { day, paperText, renderArchive, renderLogin, renderPaper, renderProfile, type PaperView } from "./page";
import { checkItems } from "./links";
import { ITEM_SCHEMA, paperPrompt, REVISION_SCHEMA, revisionPrompt, type RecentStory } from "./prompt";
import { readFeeds, type FeedLines } from "./feeds";
import { createLogin, tokenDates, type StartLogin } from "./login";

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
  /** The run was refused because Claude's login is missing, invalid or expired. */
  loginRejected?: boolean;
};
export type Allowance = { fiveHour: number; week: number };
/** The seam to Claude: one run of a prompt with a JSON schema for the answer. */
export type Engine = { run(request: EngineRequest): Promise<EngineRun> };

/** Where the weather line is for. */
export type Place = { name: string; lat: number; lon: number };
/** The seam to the data feeds: plain HTTP GETs to their sources, and the place for the weather. */
export type Feeds = { place: Place | null; get(url: string): Promise<Response> };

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

/** The login check warns this many days before the token's year runs out. */
const WARN_DAYS = 10;

/** Fewer items than this, after the link check, is no paper: a slow day still has four stories worth reading. */
const MIN_ITEMS = 4;

/** A run that ended without a paper. */
export class PaperFailed extends Error {}
/** A run Claude refused for its login: only the owner can fix it, on the login page. */
class LoginNeeded extends Error {}
const rejected = (run: EngineRun) => `Claude's login was rejected: ${run.error?.replace(/\.$/, "")}.`;

/** Exit codes of the jobs: no paper could be made, or the owner has to log in to Claude again. */
export const NO_PAPER = 1;
export const NEEDS_LOGIN = 3;

const WEEK_MS = 7 * 24 * 3600 * 1000;

export type AppDeps = {
  db: Database;
  engine: Engine;
  feeds: Feeds;
  now: () => Date;
  /** The seed Interest profile, imported only while the app has none. */
  seedProfile: string | null;
  print: (line: string) => void;
  /** The owner's Sign-in name: only their Feedback counts. Null when nobody is the owner. */
  owner: string | null;
  /** Where readers reach the app, e.g. `https://news.example`, for links in the jobs' messages. Null prints bare paths. */
  baseUrl: string | null;
  /** Starts `claude setup-token` in a terminal, for the owner's login page. */
  login: StartLogin;
  /** Where the login page keeps the token the engine runs with. */
  tokenFile: string;
};

/** Votes are kept as events: an item's latest vote is the one that stands. */
export type Vote = "up" | "down";
export type FeedbackEvent = {
  kind: Vote | "open" | "note";
  who: string;
  /** When it was given, as an ISO timestamp. */
  at: string;
  /** The paper it was given on, and that paper's date. */
  paperId: number;
  date: string;
  /** The Note's text; null for the other kinds. */
  text: string | null;
  /** The item it was about, by its place in the paper (0-based); null for a Note. */
  position: number | null;
  headline: string | null;
  topic: string | null;
  url: string | null;
  mustKnow: boolean;
};

/** A feedback event as SQLite returns it: `mustKnow` is 0 or 1, or null when the item is gone. */
type FeedbackRow = Omit<FeedbackEvent, "mustKnow"> & { mustKnow: number | null };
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
  db.run(`CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('up', 'down', 'open', 'note')),
    paper_id INTEGER NOT NULL REFERENCES papers(id), position INTEGER, text TEXT,
    who TEXT NOT NULL, at TEXT NOT NULL, applied_at TEXT)`);
  db.run(`CREATE TABLE IF NOT EXISTS feed_lines (
    paper_id INTEGER PRIMARY KEY REFERENCES papers(id), json TEXT NOT NULL)`);
  // Every change to the Interest profile, with the profile as it was after it.
  db.run(`CREATE TABLE IF NOT EXISTS profile_log (
    id INTEGER PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('seed', 'owner', 'revision')),
    who TEXT, reason TEXT, text TEXT NOT NULL)`);
}

/** One change in the profile log: the seed import, an owner edit or a weekly revision. */
export type ProfileChange = { at: string; kind: "seed" | "owner" | "revision"; who: string | null; reason: string | null; text: string };

/** After a form post: a page load gets sent back to the page, the page's own script just gets an answer. */
const done = (request: Request, back: string) =>
  request.headers.get("accept")?.includes("text/html")
    ? new Response(null, { status: 303, headers: { location: back } })
    : new Response(null, { status: 204 });

/** A post's form fields; null when its body isn't a form. */
const formOf = (request: Request) => request.formData().catch(() => null);

/** The paper's date: the local calendar day of `now`. */
const dayOf = (now: Date) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

export function createApp(deps: AppDeps) {
  const { db } = deps;
  const loginLink = `${deps.baseUrl?.replace(/\/+$/, "") ?? ""}/claude-login`;
  const login = createLogin({ start: deps.login, tokenFile: deps.tokenFile, now: deps.now });
  migrate(db);
  if (deps.seedProfile?.trim() && !profile()) setProfile({ kind: "seed", who: null, reason: null, text: deps.seedProfile });

  /** Replaces the Interest profile and logs the change. */
  function setProfile(change: Omit<ProfileChange, "at">) {
    const at = deps.now().toISOString();
    db.transaction(() => {
      db.query("INSERT INTO profile (id, text, updated_at) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at")
        .run(change.text, at);
      db.query("INSERT INTO profile_log (at, kind, who, reason, text) VALUES (?, ?, ?, ?, ?)")
        .run(at, change.kind, change.who, change.reason, change.text);
    })();
  }

  /** The profile log, newest first. */
  function profileLog() {
    return db.query("SELECT at, kind, who, reason, text FROM profile_log ORDER BY id DESC").all() as ProfileChange[];
  }

  /** The reason of the weekly revision a Monday paper opens with: the latest one in the week before the paper was made. */
  function thisWeek(paper: PaperView) {
    if (new Date(`${paper.date}T12:00:00Z`).getUTCDay() !== 1) return null;
    const from = new Date(new Date(paper.madeAt).getTime() - WEEK_MS).toISOString();
    const row = db
      .query("SELECT reason FROM profile_log WHERE kind = 'revision' AND at > ? AND at <= ? ORDER BY id DESC LIMIT 1")
      .get(from, paper.madeAt) as { reason: string | null } | null;
    return row?.reason ?? null;
  }

  /** Feedback events from `since` on (an ISO timestamp), oldest first, with the item each was about. */
  function feedback(since = ""): FeedbackEvent[] {
    return db
      .query(
        `SELECT f.kind, f.who, f.at, f.text, f.paper_id AS paperId, p.date, f.position, i.headline, i.topic, i.url, i.must_know = 1 AS mustKnow
         FROM feedback f JOIN papers p ON p.id = f.paper_id
         LEFT JOIN items i ON i.paper_id = f.paper_id AND i.position = f.position
         WHERE f.at >= ? ORDER BY f.id`,
      )
      .all(since)
      .map((row) => {
        const event = row as FeedbackRow;
        return { ...event, mustKnow: event.mustKnow === 1 };
      });
  }

  /** Asks Claude for a revised profile from the week's Feedback, Must-know aside. The result is the exit code. */
  async function reviseProfile() {
    const notRevised = (why: string) => (deps.print(`Profile not revised: ${why}`), 1);
    const current = profile();
    if (!current) return notRevised("there is no Interest profile yet.");
    const since = new Date(deps.now().getTime() - WEEK_MS).toISOString();
    const week = feedback(since).filter((event) => event.who === deps.owner && !event.mustKnow);
    if (!week.length) {
      deps.print("No Feedback this week: the profile stays as it is.");
      return 0;
    }
    const run = await deps.engine.run({ prompt: revisionPrompt({ profile: current, feedback: week }), schema: REVISION_SCHEMA });
    if (!run.ok && run.loginRejected) {
      deps.print(`Profile not revised: ${rejected(run)} Log in at ${loginLink}`);
      return NEEDS_LOGIN;
    }
    if (!run.ok) return notRevised(`the engine failed: ${run.error}`);
    const answer = run.output as { profile?: unknown; reason?: unknown } | null;
    const [text, reason] = [answer?.profile, answer?.reason];
    if (typeof text !== "string" || !text.trim() || typeof reason !== "string" || !reason.trim()) {
      return notRevised("the answer had no profile or no reason.");
    }
    setProfile({ kind: "revision", who: null, reason: reason.trim(), text });
    deps.print(`Revised the profile: ${reason.trim()}`);
    if (run.costUsd !== null) deps.print(`Cost: $${run.costUsd.toFixed(2)} at API prices`);
    return 0;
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
    const notes = unappliedNotes();
    const prompt = paperPrompt({ now, profile: text, recent, notes: notes.map((note) => note.text) });
    const [run, feeds] = await Promise.all([deps.engine.run({ prompt, schema: ITEM_SCHEMA }), readFeeds(deps.feeds, now)]);
    for (const problem of feeds.problems) deps.print(problem);
    if (!run.ok && run.loginRejected) throw new LoginNeeded(rejected(run));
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
    const paper = { date: dayOf(now), madeAt: now.toISOString(), costUsd: run.costUsd, lines: feeds.lines, items };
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
        `INSERT INTO items (paper_id, position, headline, source, url, topic, must_know, summary, why, update_of, update_headline)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      paper.items.forEach((item, i) =>
        insert.run(
          id, i, item.headline, item.source, item.url, item.topic, item.mustKnow ? 1 : 0, item.summary, item.whyItMatters,
          item.update?.id ?? null, item.update?.headline ?? null,
        ),
      );
      if (paper.lines) db.query("INSERT INTO feed_lines (paper_id, json) VALUES (?, ?)").run(id, JSON.stringify(paper.lines));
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

  function storedPaper(paperId: number) {
    return db.query("SELECT date FROM papers WHERE id = ?").get(paperId) as { date: string } | null;
  }

  function storedItem(paperId: number, position: number) {
    return db.query("SELECT url FROM items WHERE paper_id = ? AND position = ?").get(paperId, position) as { url: string } | null;
  }

  function record(kind: Vote | "open" | "note", paperId: number, position: number | null, who: string, text: string | null = null) {
    db.query("INSERT INTO feedback (kind, paper_id, position, text, who, at) VALUES (?, ?, ?, ?, ?, ?)").run(
      kind, paperId, position, text, who, deps.now().toISOString(),
    );
  }

  /** The page a paper is read on: today's at /, any other in the archive. */
  const pageOf = (date: string) => (date === dayOf(deps.now()) ? "/" : `/archive/${date}`);

  /** The paper of a day: the last one made that day. */
  function paperOn(date: string): (PaperView & { id: number }) | null {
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
      .all(paper.id) as ItemRow[];
    const lines = db.query("SELECT json FROM feed_lines WHERE paper_id = ?").get(paper.id) as { json: string } | null;
    return {
      ...paper,
      lines: lines ? (JSON.parse(lines.json) as FeedLines) : null,
      items: items.map(({ updateOf, updateHeadline, ...item }) => ({
        ...item,
        mustKnow: item.mustKnow === 1,
        update: updateOf ? { id: updateOf, headline: updateHeadline ?? "" } : null,
      })),
    };
  }

  /** Passes while the saved token has more than WARN_DAYS left; otherwise says so with the login page's link. */
  function checkLogin() {
    const token = tokenDates(deps.tokenFile);
    if (!token) {
      deps.print(`No Claude login yet. Log in at ${loginLink}`);
      return NEEDS_LOGIN;
    }
    const now = deps.now();
    // Whole calendar days, so the 5th to the 14th is 9 days whatever the hour.
    const days = (Date.parse(dayOf(token.ends)) - Date.parse(dayOf(now))) / (24 * 3600 * 1000);
    if (days > WARN_DAYS) {
      deps.print(`Claude's login is good until ${day(token.ends)}.`);
      return 0;
    }
    const when = now >= token.ends
      ? `ended on ${day(token.ends)}`
      : `ends on ${day(token.ends)}, ${days === 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`}`;
    deps.print(`Claude's login ${when}. Log in again at ${loginLink}`);
    return NEEDS_LOGIN;
  }

  return {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      const { pathname } = url;
      const notFound = new Response("Not found", { status: 404 });
      const html = (body: string) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
      const user = request.headers.get("remote-user") || null;
      const isOwner = deps.owner !== null && user === deps.owner;
      const ownerOnly = new Response("Only the owner can change Claude's login.", { status: 403 });
      const ownerView = (paper: (PaperView & { id: number }) | null) =>
        isOwner && paper ? { votes: votes(paper.id), notes: notesOn(paper.id), thisWeek: thisWeek(paper) } : null;

      if (request.method === "POST") {
        // A post from another site's page is refused. Only the host is compared: Caddy in front speaks HTTPS, the app plain HTTP.
        const origin = request.headers.get("origin");
        if (origin !== null && URL.parse(origin)?.host !== url.host) return new Response("Cross-site post refused.", { status: 403 });
        const notAForm = new Response("Expected a form post.", { status: 400 });
        const notOwnersFeedback = new Response("Only the owner's Feedback counts.", { status: 403 });

        if (pathname === "/claude-login/start" || pathname === "/claude-login/code") {
          if (!isOwner) return ownerOnly;
          if (pathname === "/claude-login/start") await login.start();
          else {
            const form = await formOf(request);
            if (!form) return notAForm;
            await login.submit(String(form.get("code") ?? ""));
          }
          return new Response(null, { status: 303, headers: { location: "/claude-login" } });
        }

        const vote = pathname.match(/^\/papers\/(\d+)\/items\/(\d+)\/vote$/);
        if (vote) {
          const [paperId, position] = [Number(vote[1]), Number(vote[2])];
          const paper = storedPaper(paperId);
          if (!isOwner) return notOwnersFeedback;
          if (!paper || !storedItem(paperId, position)) return notFound;
          const form = await formOf(request);
          if (!form) return notAForm;
          const value = form.get("vote");
          if (value !== "up" && value !== "down") return new Response("vote must be up or down", { status: 400 });
          record(value, paperId, position, user!);
          return done(request, `${pageOf(paper.date)}#item-${position + 1}`);
        }

        if (pathname === "/profile") {
          if (!isOwner) return new Response("Only the owner can change the Interest profile.", { status: 403 });
          const form = await formOf(request);
          if (!form) return notAForm;
          const text = String(form.get("profile") ?? "").replace(/\r\n/g, "\n");
          if (!text.trim()) return new Response("The profile can't be empty.", { status: 400 });
          const reason = String(form.get("reason") ?? "").trim() || null;
          if (text !== profile() || reason) setProfile({ kind: "owner", who: user, reason, text });
          return done(request, "/profile");
        }

        const note = pathname.match(/^\/papers\/(\d+)\/note$/);
        if (note) {
          const paperId = Number(note[1]);
          const paper = storedPaper(paperId);
          if (!isOwner) return notOwnersFeedback;
          if (!paper) return notFound;
          const form = await formOf(request);
          if (!form) return notAForm;
          const text = String(form.get("note") ?? "").trim();
          if (text) record("note", paperId, null, user!, text);
          return done(request, `${pageOf(paper.date)}#note`);
        }
        return notFound;
      }

      if (request.method !== "GET") return notFound;

      if (pathname === "/claude-login") {
        if (!isOwner) return ownerOnly;
        // It holds a one-off login link, so no copy is kept anywhere.
        const response = html(renderLogin(login.view()));
        response.headers.set("cache-control", "no-store");
        return response;
      }

      const open = pathname.match(/^\/papers\/(\d+)\/items\/(\d+)\/open$/);
      if (open) {
        const [paperId, position] = [Number(open[1]), Number(open[2])];
        const item = storedItem(paperId, position);
        if (!item) return notFound;
        if (isOwner) record("open", paperId, position, user!);
        return new Response(null, { status: 302, headers: { location: item.url, "referrer-policy": "no-referrer" } });
      }

      if (pathname === "/") {
        const today = dayOf(deps.now());
        const latest = db.query("SELECT MAX(date) AS date FROM papers WHERE date < ?").get(today) as { date: string | null };
        const paper = paperOn(today);
        return html(renderPaper(paper, latest.date, ownerView(paper)));
      }
      if (pathname === "/profile") {
        if (!isOwner) return new Response("Only the owner sees the Interest profile.", { status: 403 });
        return html(renderProfile(profile(), profileLog()));
      }
      if (pathname === "/archive") {
        const papers = db.query("SELECT DISTINCT date FROM papers ORDER BY date DESC").all() as { date: string }[];
        return html(renderArchive(papers.map(({ date }) => ({ date, items: paperOn(date)!.items.length }))));
      }
      const date = pathname.match(/^\/archive\/(\d{4}-\d{2}-\d{2})$/)?.[1];
      const paper = date ? paperOn(date) : null;
      return paper ? html(renderPaper(paper, null, ownerView(paper))) : notFound;
    },

    /** Every Feedback event, oldest first, with the item it was about; `since` (an ISO timestamp) leaves out older ones. */
    feedback,

    /** Runs a command; the result is the process exit code. */
    async job(name: "make-paper" | "dry-run" | "revise-profile" | "check-login"): Promise<number> {
      if (name === "check-login") return checkLogin();
      if (name === "revise-profile") return reviseProfile();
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
        if (error instanceof LoginNeeded) {
          deps.print(`No paper: ${error.message} Log in at ${loginLink}`);
          return NEEDS_LOGIN;
        }
        if (!(error instanceof PaperFailed)) throw error;
        deps.print(`No paper: ${error.message}`);
        return NO_PAPER;
      }
    },
  };
}
