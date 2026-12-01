import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { build, fakeEngine, OWNER, PARTNER, page, paths, plain, post, recordedRun } from "./helpers";

// The deal forums' times are read in Finnish time, as in the deals tests.
const zone = process.env.TZ;
beforeAll(() => void (process.env.TZ = "Europe/Helsinki"));
afterAll(() => void (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));

/** 10:35 in Helsinki on Tuesday 1.12.2026, just after the forums were recorded. */
const DEALS_DAY = new Date("2026-12-01T08:35:00Z");

const BRAUN = {
  product: "Braun Series 9 PRO 9467cc", price: "186,75 €", store: "Notino.fi", why: "Last year's flagship shaver at its lowest price",
  url: "https://bbs.io-tech.fi/threads/braun-series-9-pro-9467cc-parranajokone-pesuasemalla.689455/",
};
const BITDEFENDER = {
  product: "Bitdefender Total Security", price: "34,99 €", store: "Bitdefender", why: "Five devices for a year at half price",
  url: "https://bbs.io-tech.fi/threads/bitdefender-total-security-5-laitetta-1-vuosi-34-99eur.689138/",
};

/** The day's paper with Claude giving the Braun and Bitdefender Deals. */
async function paperWithDeals(options: { owner?: string | null; db?: Database } = {}) {
  const engine = fakeEngine(recordedRun((run) => Object.assign(run.output as object, { deals: [BRAUN, BITDEFENDER] }))).engine;
  const built = build({ engine, now: DEALS_DAY, ...options });
  expect(await built.app.job("make-paper")).toBe(0);
  return built;
}

type App = Awaited<ReturnType<typeof paperWithDeals>>["app"];

/** The Deals widget as `reader`'s page shows it. */
async function dealsOf(app: App, reader?: string, path = "/") {
  const { html } = await page(app, path, reader);
  return html.slice(html.indexOf('<section class="deals"'), html.indexOf("</section>", html.indexOf('<section class="deals"')));
}

/** The pressed state of each Deal's 👍 and 👎, as the owner's page shows them. */
async function dealVotes(app: App) {
  const widget = await dealsOf(app, OWNER);
  return [...widget.matchAll(/<li[\s\S]*?<\/li>/g)].map(([li]) => ({
    up: /value="up"[^>]*aria-pressed="true"/.test(li),
    down: /value="down"[^>]*aria-pressed="true"/.test(li),
  }));
}

test("the owner's 👍 on a Deal records and shows on the page", async () => {
  const { app } = await paperWithDeals();
  expect(await dealVotes(app)).toEqual([{ up: false, down: false }, { up: false, down: false }]);
  const forms = paths(await dealsOf(app, OWNER), /\/vote$/);
  expect(forms).toHaveLength(2);

  const response = await post(app, forms[1]!, { vote: "up" }, OWNER);

  expect(response.status).toBe(303);
  expect(response.location).toBe("/#deal-2");
  expect(await dealVotes(app)).toEqual([{ up: false, down: false }, { up: true, down: false }]);
  expect(app.feedback()).toEqual([expect.objectContaining({ kind: "up", who: OWNER, deal: expect.objectContaining({ product: BITDEFENDER.product }) })]);
});

test("another Household member sees the Deals with no 👍/👎, and their vote is refused and records nothing", async () => {
  const { app } = await paperWithDeals();
  const [form] = paths(await dealsOf(app, OWNER), /\/vote$/);

  for (const reader of [PARTNER, undefined]) {
    const widget = await dealsOf(app, reader);
    expect(plain(widget)).toContain(BRAUN.product);
    expect(widget).not.toContain("👍");
    expect(paths(widget, /\/vote$/)).toEqual([]);
    expect((await post(app, form!, { vote: "up" }, reader)).status).toBe(403);
  }
  expect(await dealVotes(app)).toEqual([{ up: false, down: false }, { up: false, down: false }]);
  expect(app.feedback()).toEqual([]);
});

test("with no owner configured, nobody gets 👍/👎 on Deals", async () => {
  const { app } = await paperWithDeals({ owner: null });

  expect(paths(await dealsOf(app, OWNER), /\/vote$/)).toEqual([]);
});

test("the owner's open of a Deal is recorded and lands on its io-tech thread", async () => {
  const { app } = await paperWithDeals();
  const [link] = paths(await dealsOf(app, OWNER), /\/open$/);

  const opened = await page(app, link!, OWNER);

  expect(opened.status).toBe(302);
  expect(opened.location).toBe(BRAUN.url);
  expect(app.feedback()).toEqual([
    expect.objectContaining({ kind: "open", who: OWNER, at: "2026-12-01T08:35:00.000Z", deal: expect.objectContaining({ url: BRAUN.url }) }),
  ]);
});

test("another Household member's Deal links land on the thread and record nothing", async () => {
  const { app } = await paperWithDeals();

  for (const reader of [PARTNER, undefined]) {
    const links = paths(await dealsOf(app, reader), /\/open$/);
    expect(links).toHaveLength(2);
    expect(await Promise.all(links.map(async (link) => (await page(app, link, reader)).location))).toEqual([BRAUN.url, BITDEFENDER.url]);
  }
  expect(app.feedback()).toEqual([]);
});

test("Feedback on a Deal the paper doesn't have goes nowhere", async () => {
  const { app } = await paperWithDeals();

  expect((await page(app, "/papers/1/deals/2/open", OWNER)).status).toBe(404);
  expect((await post(app, "/papers/1/deals/2/vote", { vote: "up" }, OWNER)).status).toBe(404);
  expect((await post(app, "/papers/1/deals/2/vote", { vote: "up" }, PARTNER)).status).toBe(403);
  expect(app.feedback()).toEqual([]);
});

test("a 👍 on a Deal leaves the item with the same place unvoted, and the other way round", async () => {
  const { app } = await paperWithDeals();
  const [dealForm] = paths(await dealsOf(app, OWNER), /\/vote$/);
  await post(app, dealForm!, { vote: "up" }, OWNER);

  const { html } = await page(app, "/", OWNER);
  const firstItem = html.slice(html.indexOf('<article id="item-1"'), html.indexOf("</article>", html.indexOf('<article id="item-1"')));
  expect(firstItem).not.toMatch(/aria-pressed="true"/);

  const [itemForm] = paths(firstItem, /\/vote$/);
  await post(app, itemForm!, { vote: "down" }, OWNER);
  expect(await dealVotes(app)).toEqual([{ up: true, down: false }, { up: false, down: false }]);
});

/** The prompt the weekly revision on the Sunday night after the deals day asks Claude with. */
async function revisionPrompt(db: Database) {
  const { engine, requests } = fakeEngine({ ok: true, output: { profile: "Revised.", reason: "Likes shavers." }, found: [], fetched: [], costUsd: null, allowance: null });
  expect(await build({ db, engine, now: new Date("2026-12-06T20:00:00Z") }).app.job("revise-profile")).toBe(0);
  return requests[0]!.prompt;
}

test("the revision reads the week's votes and opens on Deals, marked as Deals", async () => {
  const db = new Database(":memory:");
  const { app } = await paperWithDeals({ db });
  const forms = paths(await dealsOf(app, OWNER), /\/vote$/);
  await post(app, forms[0]!, { vote: "up" }, OWNER);
  await post(app, forms[1]!, { vote: "up" }, OWNER);
  await post(app, forms[1]!, { vote: "down" }, OWNER);
  const links = paths(await dealsOf(app, OWNER), /\/open$/);
  await page(app, links[0]!, OWNER);
  await page(app, links[0]!, OWNER);
  await page(app, links[1]!, PARTNER);

  const prompt = await revisionPrompt(db);

  expect(prompt).toContain("👍 Deal: Braun Series 9 PRO 9467cc · 186,75 € · Notino.fi (2026-12-01)");
  expect(prompt).toContain("👎 Deal: Bitdefender Total Security · 34,99 € · Bitdefender (2026-12-01)");
  expect(prompt).not.toContain("👍 Deal: Bitdefender");
  expect(prompt).toContain("Opened Deal: Braun Series 9 PRO 9467cc · 186,75 € · Notino.fi (2026-12-01), 2 times");
  expect(prompt).not.toContain("Opened Deal: Bitdefender");
  expect(prompt).not.toContain("null");
});

test("the paper's Run is told to weigh what the Interest profile learned about deals", async () => {
  const { engine, requests } = fakeEngine();
  await build({ engine, now: DEALS_DAY }).app.job("make-paper");

  expect(requests[0]!.prompt).toContain("what the Interest profile says about the deals the reader values");
});

/** A database as the live one was before Deal Feedback: a paper of 30.11.2026 with the owner's Feedback on its items. */
function oldDatabase() {
  const db = new Database(":memory:");
  db.run(`CREATE TABLE profile (id INTEGER PRIMARY KEY CHECK (id = 1), text TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  db.run(`CREATE TABLE papers (id INTEGER PRIMARY KEY, date TEXT NOT NULL, made_at TEXT NOT NULL, cost_usd REAL)`);
  db.run(`CREATE TABLE items (
    paper_id INTEGER NOT NULL REFERENCES papers(id), position INTEGER NOT NULL,
    headline TEXT NOT NULL, source TEXT NOT NULL, url TEXT NOT NULL, topic TEXT NOT NULL,
    must_know INTEGER NOT NULL, summary TEXT NOT NULL, why TEXT NOT NULL, update_of TEXT, update_headline TEXT,
    language TEXT NOT NULL DEFAULT 'en')`);
  db.run(`CREATE TABLE feedback (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('up', 'down', 'open', 'note')),
    paper_id INTEGER NOT NULL REFERENCES papers(id), position INTEGER, text TEXT,
    who TEXT NOT NULL, at TEXT NOT NULL, applied_at TEXT)`);
  db.run(`CREATE TABLE feed_lines (paper_id INTEGER PRIMARY KEY REFERENCES papers(id), json TEXT NOT NULL)`);
  db.run(`CREATE TABLE profile_log (
    id INTEGER PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('seed', 'owner', 'revision')),
    who TEXT, reason TEXT, text TEXT NOT NULL)`);
  db.run(`INSERT INTO profile VALUES (1, 'Cycling and local news.', '2026-11-01T00:00:00.000Z')`);
  db.run(`INSERT INTO papers VALUES (1, '2026-11-30', '2026-11-30T04:40:00.000Z', 1.1)`);
  const item = db.query(`INSERT INTO items (paper_id, position, headline, source, url, topic, must_know, summary, why) VALUES (1, ?, ?, 'Courier', ?, ?, 0, 'What happened.', 'Why.')`);
  item.run(0, "Harbour bridge opens to cyclists", "https://courier.example/bridge", "Lakeside");
  item.run(1, "Sprinter wins the opening stage", "https://pitchside.example/stage", "Cycling");
  const feedback = db.query(`INSERT INTO feedback (kind, paper_id, position, text, who, at) VALUES (?, 1, ?, ?, ?, ?)`);
  feedback.run("up", 0, null, OWNER, "2026-11-30T05:00:00.000Z");
  feedback.run("down", 0, null, OWNER, "2026-11-30T05:01:00.000Z");
  feedback.run("up", 1, null, OWNER, "2026-11-30T05:02:00.000Z");
  feedback.run("open", 1, null, OWNER, "2026-11-30T05:03:00.000Z");
  feedback.run("open", 1, null, OWNER, "2026-11-30T05:04:00.000Z");
  feedback.run("note", null, "More gravel racing.", OWNER, "2026-11-30T05:05:00.000Z");
  return db;
}

test("a database from before Deal Feedback opens with its Feedback reading and counting the same, and takes Deal Feedback too", async () => {
  const db = oldDatabase();

  const { app } = await paperWithDeals({ db });
  expect(app.feedback().map(({ kind, position, headline, text, deal }) => ({ kind, position, headline, text, deal }))).toEqual([
    { kind: "up", position: 0, headline: "Harbour bridge opens to cyclists", text: null, deal: null },
    { kind: "down", position: 0, headline: "Harbour bridge opens to cyclists", text: null, deal: null },
    { kind: "up", position: 1, headline: "Sprinter wins the opening stage", text: null, deal: null },
    { kind: "open", position: 1, headline: "Sprinter wins the opening stage", text: null, deal: null },
    { kind: "open", position: 1, headline: "Sprinter wins the opening stage", text: null, deal: null },
    { kind: "note", position: null, headline: null, text: "More gravel racing.", deal: null },
  ]);
  const archived = (await page(app, "/archive/2026-11-30", OWNER)).html;
  const pressed = (n: number) => archived.slice(archived.indexOf(`id="item-${n}"`), archived.indexOf("</article>", archived.indexOf(`id="item-${n}"`)))
    .match(/value="(\w+)"[^>]*aria-pressed="true"/)?.[1];
  expect([pressed(1), pressed(2)]).toEqual(["down", "up"]);
  expect(plain(archived)).toContain("More gravel racing.");

  const [form] = paths(await dealsOf(app, OWNER), /\/vote$/);
  await post(app, form!, { vote: "up" }, OWNER);
  // Opening it again changes nothing.
  build({ db, now: DEALS_DAY });

  const prompt = await revisionPrompt(db);
  expect(prompt).toContain("👎 Harbour bridge opens to cyclists (Lakeside, 2026-11-30)");
  expect(prompt).toContain("👍 Sprinter wins the opening stage (Cycling, 2026-11-30)");
  expect(prompt).toContain("Opened: Sprinter wins the opening stage (Cycling, 2026-11-30), 2 times");
  expect(prompt).toContain("Note (2026-11-30): More gravel racing.");
  expect(prompt).toContain("👍 Deal: Braun Series 9 PRO 9467cc · 186,75 € · Notino.fi (2026-12-01)");
});
