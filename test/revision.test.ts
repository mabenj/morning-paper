import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import type { EngineRun } from "../src/app";
import { build, fakeEngine, itemsOf, OWNER, PARTNER, page, paths, plain, post, recordedRun, SEED } from "./helpers";

const REVISED = `${SEED.trim()}\n- More road racing, fewer build-tool releases.\n`;
const REASON = "More weight on cycling: 👍 on the classic and no interest in build tools this week.";

/** What Claude answers to "revise the profile". */
const revisionRun = (output: unknown = { profile: REVISED, reason: REASON }, change: Partial<EngineRun> = {}): EngineRun => ({
  ok: true, output, found: [], fetched: [], costUsd: 0.12, allowance: null, ...change,
});

const at = (iso: string) => new Date(iso);
const FRIDAY = at("2026-03-13T06:40:00Z");
const SATURDAY = at("2026-03-14T06:40:00Z");
const SUNDAY_NIGHT = at("2026-03-15T20:00:00Z");
const MONDAY = at("2026-03-16T06:40:00Z");
const TUESDAY = at("2026-03-17T06:40:00Z");

/** The vote form of the item at `position` (0-based, the paper's own order) on a page the owner reads. */
async function vote(app: ReturnType<typeof build>["app"], path: string, position: number, value: "up" | "down") {
  const form = paths((await page(app, path, OWNER)).html, /\/vote$/).find((f) => f.endsWith(`/items/${position}/vote`));
  expect(form).toBeDefined();
  await post(app, form!, { vote: value }, OWNER);
}

async function open(app: ReturnType<typeof build>["app"], path: string, position: number) {
  const link = paths((await page(app, path, OWNER)).html, /\/open$/).find((l) => l.endsWith(`/items/${position}/open`));
  await page(app, link!, OWNER);
}

async function note(app: ReturnType<typeof build>["app"], path: string, text: string) {
  const [form] = paths((await page(app, path, OWNER)).html, /\/note$/);
  await post(app, form!, { note: text }, OWNER);
}

/** A week of papers and the owner's Feedback on them. Positions: 0-1 Must-know, 3 Cycling, 4 Space, 5 build tool, 7 night bus. */
async function aWeekOfFeedback(db: Database) {
  const lastWeek = build({ db, now: at("2026-03-06T06:40:00Z") }).app;
  await lastWeek.job("make-paper");
  await vote(lastWeek, "/", 7, "up");

  const friday = build({ db, now: FRIDAY }).app;
  await friday.job("make-paper");
  await vote(friday, "/", 3, "up");
  await vote(friday, "/", 5, "up");
  await vote(friday, "/", 5, "down");
  await vote(friday, "/", 0, "up");
  await open(friday, "/", 4);
  await open(friday, "/", 1);

  const saturday = build({ db, now: SATURDAY }).app;
  await saturday.job("make-paper");
  await note(saturday, "/", "More road racing, please.");
}

async function revise(db: Database, engine = fakeEngine(revisionRun()), now = SUNDAY_NIGHT) {
  const built = build({ db, engine: engine.engine, now });
  const code = await built.app.job("revise-profile");
  return { ...built, code, requests: engine.requests };
}

test("the revision asks Claude with the current profile and the week's 👍/👎, opens and Notes", async () => {
  const db = new Database(":memory:");
  await aWeekOfFeedback(db);

  const { requests } = await revise(db);

  const [{ prompt }] = requests;
  expect(prompt).toContain(SEED.trim());
  expect(prompt).toContain("👍 Rider breaks away on the final climb to win the spring classic (Cycling, 2026-03-13)");
  expect(prompt).toContain("👎 Popular build tool ships version 5 with a rewritten cache (Open source, 2026-03-13)");
  expect(prompt).not.toContain("👍 Popular build tool");
  expect(prompt).toContain("Opened: Probe returns its first close-up images of the outer moon (Space, 2026-03-13)");
  expect(prompt).toContain("Note (2026-03-14): More road racing, please.");
});

test("Feedback on two papers made the same day counts for each paper's own items", async () => {
  const db = new Database(":memory:");
  const morning = build({ db, now: FRIDAY }).app;
  await morning.job("make-paper");
  await vote(morning, "/", 3, "up");
  await open(morning, "/", 4);
  const remade = fakeEngine(recordedRun((run) => {
    itemsOf(run)[3]!.headline = "Sprinter takes the stage after a late crash";
    itemsOf(run)[4]!.headline = "Telescope spots a comet heading inwards";
  }));
  const later = build({ db, engine: remade.engine, now: at("2026-03-13T09:00:00Z") }).app;
  await later.job("make-paper");
  await vote(later, "/", 3, "down");
  await open(later, "/", 4);

  const [{ prompt }] = (await revise(db)).requests;
  expect(prompt).toContain("👍 Rider breaks away on the final climb to win the spring classic (Cycling, 2026-03-13)");
  expect(prompt).toContain("👎 Sprinter takes the stage after a late crash (Cycling, 2026-03-13)");
  expect(prompt).toContain("Opened: Probe returns its first close-up images of the outer moon (Space, 2026-03-13)\n");
  expect(prompt).toContain("Opened: Telescope spots a comet heading inwards (Space, 2026-03-13)\n");
});

test("Must-know items and Feedback older than the week are not part of what's learned", async () => {
  const db = new Database(":memory:");
  await aWeekOfFeedback(db);

  const [{ prompt }] = (await revise(db)).requests;

  expect(prompt).not.toContain("Examplia's parliament passes");
  expect(prompt).not.toContain("Ceasefire talks");
  expect(prompt).not.toContain("night-bus");
});

test("the revision asks for a revised profile and a short reason", async () => {
  const db = new Database(":memory:");
  await aWeekOfFeedback(db);

  const [{ schema }] = (await revise(db)).requests as unknown as { schema: { required: string[] } }[];

  expect(schema.required.sort()).toEqual(["profile", "reason"]);
});

test("the revised profile replaces the old one, the log records its reason, and the next paper is asked with it", async () => {
  const db = new Database(":memory:");
  await aWeekOfFeedback(db);

  const { code } = await revise(db);

  expect(code).toBe(0);
  const { app } = build({ db, now: MONDAY });
  const text = plain((await page(app, "/profile", OWNER)).html);
  expect(text).toContain("More road racing, fewer build-tool releases.");
  expect(text).toContain("Sunday 15 March 2026");
  expect(text).toContain("Weekly revision");
  expect(text).toContain(REASON);

  const { engine, requests } = fakeEngine();
  await build({ db, engine, now: MONDAY }).app.job("make-paper");
  expect(requests[0]!.prompt).toContain("- More road racing, fewer build-tool releases.");
});

test("a failed revision exits non-zero and leaves the profile and the log as they were", async () => {
  const db = new Database(":memory:");
  await aWeekOfFeedback(db);

  for (const run of [revisionRun(null, { ok: false, error: "rate limited" }), revisionRun({ profile: "  ", reason: "Nothing" }), revisionRun({ reason: "No profile" })]) {
    const { code, output } = await revise(db, fakeEngine(run));
    expect(code).toBe(1);
    expect(output()).toContain("Profile not revised");
  }

  const text = plain((await page(build({ db, now: MONDAY }).app, "/profile", OWNER)).html);
  expect(text).not.toContain("More road racing, fewer");
  expect(text).not.toContain("Weekly revision");
});

test("a week with no Feedback leaves the profile as it is and asks Claude nothing", async () => {
  const db = new Database(":memory:");
  const friday = build({ db, now: FRIDAY }).app;
  await friday.job("make-paper");
  await vote(friday, "/", 0, "up");

  const { code, requests, output } = await revise(db);

  expect(code).toBe(0);
  expect(requests).toHaveLength(0);
  expect(output()).toContain("No Feedback this week");
  expect(plain((await page(build({ db }).app, "/profile", OWNER)).html)).not.toContain("Weekly revision");
});

/** The text of a day's paper as `reader` sees it, up to its first item. */
async function opening(db: Database, now: Date, reader = OWNER) {
  const { app } = build({ db, now });
  await app.job("make-paper");
  const { html } = await page(app, "/", reader);
  return plain(html.slice(0, html.indexOf("<article")));
}

test("Monday's paper opens with the week's reason; Tuesday's doesn't", async () => {
  const db = new Database(":memory:");
  await aWeekOfFeedback(db);
  await revise(db);

  const monday = await opening(db, MONDAY);
  expect(monday).toContain("Your profile this week");
  expect(monday).toContain(REASON);

  const tuesday = await opening(db, TUESDAY);
  expect(tuesday).not.toContain("Your profile this week");
  expect(tuesday).not.toContain(REASON);
});

test("Monday's note is the owner's: another Household member reads the paper without it", async () => {
  const db = new Database(":memory:");
  await aWeekOfFeedback(db);
  await revise(db);

  const monday = await opening(db, MONDAY, PARTNER);
  expect(monday).not.toContain("Your profile this week");
  expect(monday).not.toContain(REASON);
});

test("a Monday after a week with no revision opens without the note", async () => {
  const db = new Database(":memory:");
  await aWeekOfFeedback(db);
  await revise(db, fakeEngine(revisionRun()), at("2026-03-08T20:00:00Z"));

  expect(await opening(db, MONDAY)).not.toContain("Your profile this week");
});

test("an owner edit is not Monday's note", async () => {
  const db = new Database(":memory:");
  const sunday = build({ db, now: SUNDAY_NIGHT }).app;
  await post(sunday, "/profile", { profile: REVISED, reason: "Tidied the wording." }, OWNER);

  expect(await opening(db, MONDAY)).not.toContain("Your profile this week");
});
