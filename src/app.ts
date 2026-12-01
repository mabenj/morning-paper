// The Morning paper: makes today's paper with the engine, keeps it in the store and serves it, and runs the jobs.
import type { Database } from "bun:sqlite";
import { createStore, type FeedbackTarget } from "./store";
import { nameDays } from "./namedays";
import { paperText, renderArchive, renderLogin, renderPaper, renderProfile, type PaperView } from "./page";
import { checkDeals, checkItems } from "./links";
import { ITEM_SCHEMA, paperPrompt, REVISION_SCHEMA, revisionPrompt, storyId, type RecentStory } from "./prompt";
import { readFeeds } from "./feeds";
import { choosePicks, footballLine, lastNight, readFixtures } from "./football";
import { paperDeals, readDealThreads, type ShownDeal } from "./deals";
import { createLogin, tokenDates, type StartLogin } from "./login";
import { DAY_MS, dayOf, localDay, WEEK_MS } from "./dates";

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
  /** The language the headline, summary and whyItMatters are written in, as a code such as "en" or "fi". */
  language: string;
  /** Claude's answer only: the id of the earlier item this is an Update of. */
  updateOf?: string | null;
};
/** An Item as the paper keeps it; `update` is the earlier item it continues, when it's an Update. */
export type PaperItem = Omit<Item, "updateOf"> & { update: { id: string; headline: string } | null };

/** The login check warns this many days before the token's year runs out. */
const WARN_DAYS = 10;

/** The prompt names the Deals of this many days' papers; older ones are long gone from the deals Feed's threads. */
const SHOWN_DEALS_DAYS = 30;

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
  /** The name-day table, a JSON file the owner keeps out of the repo. */
  nameDaysFile: string;
};

/** After a form post: a page load gets sent back to the page, the page's own script just gets an answer. */
const afterPost = (request: Request, back: string) =>
  request.headers.get("accept")?.includes("text/html")
    ? new Response(null, { status: 303, headers: { location: back } })
    : new Response(null, { status: 204 });

/** A post's form fields; null when its body isn't a form. */
const formOf = (request: Request) => request.formData().catch(() => null);

export function createApp(deps: AppDeps) {
  const store = createStore(deps.db, deps.now);
  const { profile, setProfile } = store;
  const loginLink = `${deps.baseUrl?.replace(/\/+$/, "") ?? ""}/claude-login`;
  const login = createLogin({ start: deps.login, tokenFile: deps.tokenFile, now: deps.now });
  if (deps.seedProfile?.trim() && !profile()) setProfile({ kind: "seed", who: null, reason: null, text: deps.seedProfile });

  /** The paper with its date's name days: those kept with it, or for a paper made before they were kept, the table's. */
  const withNameDays = <P extends PaperView>(paper: P | null) =>
    paper && (paper.nameDays ? paper : { ...paper, nameDays: nameDays(deps.nameDaysFile, paper.date) });

  /** The reason of the weekly revision a Monday paper opens with: the latest one in the week before the paper was made. */
  function weeksRevisionReason(paper: PaperView) {
    if (new Date(`${paper.date}T12:00:00Z`).getUTCDay() !== 1) return null;
    const from = new Date(new Date(paper.madeAt).getTime() - WEEK_MS).toISOString();
    return store.revisionReason(from, paper.madeAt);
  }

  /** Asks Claude for a revised profile from the week's Feedback, Must-know aside. The result is the exit code. */
  async function reviseProfile() {
    const notRevised = (why: string) => (deps.print(`Profile not revised: ${why}`), 1);
    const current = profile();
    if (!current) return notRevised("there is no Interest profile yet.");
    const since = new Date(deps.now().getTime() - WEEK_MS).toISOString();
    const week = store.feedback(since).filter((event) => event.who === deps.owner && !event.mustKnow);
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

  /** Asks the engine for today's paper. Throws PaperFailed when there's no paper to make. */
  async function makePaper() {
    const now = deps.now();
    const text = profile();
    if (!text) throw new PaperFailed("No Interest profile: set a seed profile file for the first run.");
    const recent = recentStories(now);
    const notes = store.unappliedNotes();
    // Claude picks the day's games from the football Feed, so it's read before the Run.
    // The paper before is yesterday's: after a day without one there are no scores.
    const before = store.paperOn(dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)));
    const footballProblems: string[] = [];
    const football = await readFixtures(deps.feeds, now, footballProblems, { results: before !== null }).catch((error: Error) => {
      footballProblems.push(`Football failed (${error.message})`);
      return null;
    });
    // Claude picks Deals from the deals Feed's threads, so they're read before the Run too.
    const dealProblems: string[] = [];
    const dealThreads = await readDealThreads(deps.feeds, now, dealProblems).catch((error: Error) => {
      dealProblems.push(`Deals failed (io-tech: ${error.message})`);
      return null;
    });
    const shown = shownDeals(now);
    const lately = dayOf(new Date(now.getTime() - SHOWN_DEALS_DAYS * DAY_MS));
    const prompt = paperPrompt({
      now, profile: text, recent, notes: notes.map((note) => note.text), fixtures: football?.fixtures ?? null, dealThreads,
      shownDeals: shown.filter(({ date }) => date >= lately),
    });
    const [run, feeds] = await Promise.all([deps.engine.run({ prompt, schema: ITEM_SCHEMA }), readFeeds(deps.feeds, now)]);
    for (const problem of [...feeds.problems, ...footballProblems, ...dealProblems]) deps.print(problem);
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
    const chosen = football && choosePicks((run.output as { picks?: unknown } | null)?.picks, football);
    for (const pick of chosen?.ignored ?? []) deps.print(`Not a fixture: pick ${pick} isn't among today's games.`);
    const scores = football && before ? lastNight(before.lines?.football?.picks ?? [], football) : undefined;
    const checked = dealThreads && checkDeals(run, dealThreads.map((t) => t.url), shown);
    for (const { deal, reason } of checked?.dropped ?? []) deps.print(`Dropped Deal: ${deal?.product} (${deal?.url}): ${reason}`);
    const lines = { ...feeds.lines, football: chosen && footballLine(chosen.picks, scores) };
    const deals = checked && paperDeals(checked.kept);
    const date = dayOf(now);
    const paper = { date, madeAt: now.toISOString(), costUsd: run.costUsd, nameDays: nameDays(deps.nameDaysFile, date), lines, deals, items };
    return { paper, run, noteIds: notes.map((note) => note.id) };
  }

  /** The stories covered by the papers of the week before `now`, newest paper first. */
  function recentStories(now: Date): RecentStory[] {
    const weekAgo = dayOf(new Date(now.getTime() - WEEK_MS));
    return store.paperDatesBetween(weekAgo, dayOf(now)).flatMap((date) =>
      store.paperOn(date)!.items.map((item, i) => ({ id: storyId(date, i + 1), headline: item.headline, source: item.source })),
    );
  }

  /** Every Deal the papers before `now`'s day showed, newest paper first. */
  function shownDeals(now: Date): ShownDeal[] {
    return store.paperDatesBetween("", dayOf(now)).flatMap((date) =>
      (store.paperOn(date)!.deals?.deals ?? []).map((deal) => ({ date, deal })),
    );
  }

  /** The item or Deal a Feedback path names, by its place in the paper; null when the paper has none there. */
  const stored = (what: string, paperId: number, position: number) =>
    what === "items" ? store.storedItem(paperId, position) : store.storedDeal(paperId, position);
  const target = (what: string, position: number): FeedbackTarget => (what === "items" ? { item: position } : { deal: position });

  /** The page a paper is read on: today's at /, any other in the archive. */
  const pageOf = (date: string) => (date === dayOf(deps.now()) ? "/" : `/archive/${date}`);

  /** Passes while the saved token has more than WARN_DAYS left; otherwise says so with the login page's link. */
  function checkLogin() {
    const token = tokenDates(deps.tokenFile);
    if (!token) {
      deps.print(`No Claude login yet. Log in at ${loginLink}`);
      return NEEDS_LOGIN;
    }
    const now = deps.now();
    // Whole calendar days, so the 5th to the 14th is 9 days whatever the hour.
    const days = (Date.parse(dayOf(token.ends)) - Date.parse(dayOf(now))) / DAY_MS;
    if (days > WARN_DAYS) {
      deps.print(`Claude's login is good until ${localDay(token.ends)}.`);
      return 0;
    }
    const when = now >= token.ends
      ? `ended on ${localDay(token.ends)}`
      : `ends on ${localDay(token.ends)}, ${days === 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`}`;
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
        isOwner && paper ? { votes: store.votes(paper.id), dealVotes: store.votes(paper.id, "deals"), notes: store.notesOn(paper.id), thisWeek: weeksRevisionReason(paper) } : null;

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

        const vote = pathname.match(/^\/papers\/(\d+)\/(items|deals)\/(\d+)\/vote$/);
        if (vote) {
          const [paperId, position] = [Number(vote[1]), Number(vote[3])];
          const paper = store.storedPaper(paperId);
          if (!isOwner) return notOwnersFeedback;
          if (!paper || !stored(vote[2]!, paperId, position)) return notFound;
          const form = await formOf(request);
          if (!form) return notAForm;
          const value = form.get("vote");
          if (value !== "up" && value !== "down") return new Response("vote must be up or down", { status: 400 });
          store.record(value, paperId, target(vote[2]!, position), user!);
          return afterPost(request, `${pageOf(paper.date)}#${vote[2] === "items" ? "item" : "deal"}-${position + 1}`);
        }

        if (pathname === "/profile") {
          if (!isOwner) return new Response("Only the owner can change the Interest profile.", { status: 403 });
          const form = await formOf(request);
          if (!form) return notAForm;
          const text = String(form.get("profile") ?? "").replace(/\r\n/g, "\n");
          if (!text.trim()) return new Response("The profile can't be empty.", { status: 400 });
          const reason = String(form.get("reason") ?? "").trim() || null;
          if (text !== profile() || reason) setProfile({ kind: "owner", who: user, reason, text });
          return afterPost(request, "/profile");
        }

        const note = pathname.match(/^\/papers\/(\d+)\/note$/);
        if (note) {
          const paperId = Number(note[1]);
          const paper = store.storedPaper(paperId);
          if (!isOwner) return notOwnersFeedback;
          if (!paper) return notFound;
          const form = await formOf(request);
          if (!form) return notAForm;
          const text = String(form.get("note") ?? "").trim();
          if (text) store.record("note", paperId, null, user!, text);
          return afterPost(request, `${pageOf(paper.date)}#note`);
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

      const open = pathname.match(/^\/papers\/(\d+)\/(items|deals)\/(\d+)\/open$/);
      if (open) {
        const [paperId, position] = [Number(open[1]), Number(open[3])];
        const linked = stored(open[2]!, paperId, position);
        if (!linked) return notFound;
        if (isOwner) store.record("open", paperId, target(open[2]!, position), user!);
        return new Response(null, { status: 302, headers: { location: linked.url, "referrer-policy": "no-referrer" } });
      }

      if (pathname === "/") {
        const today = dayOf(deps.now());
        const paper = store.paperOn(today);
        return html(renderPaper(withNameDays(paper), store.latestBefore(today), ownerView(paper), deps.now()));
      }
      if (pathname === "/profile") {
        if (!isOwner) return new Response("Only the owner sees the Interest profile.", { status: 403 });
        return html(renderProfile(profile(), store.profileLog()));
      }
      if (pathname === "/archive") {
        return html(renderArchive(store.paperDates().map((date) => ({ date, items: store.paperOn(date)!.items.length }))));
      }
      const date = pathname.match(/^\/archive\/(\d{4}-\d{2}-\d{2})$/)?.[1];
      const paper = date ? store.paperOn(date) : null;
      return paper ? html(renderPaper(withNameDays(paper), null, ownerView(paper), deps.now())) : notFound;
    },

    /** Every Feedback event, oldest first, with the item it was about; `since` (an ISO timestamp) leaves out older ones. */
    feedback: store.feedback,

    /** Runs a command; the result is the process exit code. */
    async job(name: "make-paper" | "dry-run" | "revise-profile" | "check-login"): Promise<number> {
      if (name === "check-login") return checkLogin();
      if (name === "revise-profile") return reviseProfile();
      try {
        const { paper, run, noteIds } = await makePaper();
        if (name === "dry-run") deps.print(paperText(paper));
        else store.save(paper, noteIds);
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
