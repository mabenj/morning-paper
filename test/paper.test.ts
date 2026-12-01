import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { build, fakeEngine, itemsOf, page, plain, recordedRun } from "./helpers";

test("today's paper opens with the Must-know items, then the rest under their Topics", async () => {
  const { app } = build();
  expect(await app.job("make-paper")).toBe(0);

  // The order of the sections themselves, after the widgets.
  const { html } = await page(app);
  const text = plain(html.slice(html.indexOf('<section id="must-know"')));
  const order = [
    "Must-know",
    "Examplia's parliament passes the rail link budget",
    "Ceasefire talks resume",
    "Lakeside",
    "Lakeside opens its new harbour bridge",
    "Lakeside council approves a second night-bus line",
    "Cycling",
    "Rider breaks away on the final climb",
    "Space",
    "Probe returns its first close-up images",
    "Open source",
    "Popular build tool ships version 5",
    "Critical flaw in a widely used image library",
  ];
  const positions = order.map((part) => text.indexOf(part));
  expect(positions).not.toContain(-1);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
});

test("each item shows its source, headline, why it matters, the summary behind a tap, and the link", async () => {
  const { app } = build();
  await app.job("make-paper");

  const { html } = await page(app);
  const text = plain(html);
  expect(text).toContain(
    "Orbit Report Probe returns its first close-up images of the outer moon " +
      "Confirming water there would make it a prime target for the next mission. What happened " +
      "The probe passed 1,200 km above the moon's surface on Thursday and sent back the first detailed images. " +
      "Scientists say the ridges suggest liquid water below the ice. More data will come down over the next three weeks. " +
      "Read at Orbit Report",
  );
  const probe = html.slice(html.lastIndexOf("<article", html.indexOf("Probe returns")));
  const link = probe.match(/href="([^"]+)"/)![1]!;
  expect((await page(app, link)).location).toBe("https://orbitreport.example/missions/probe-first-close-up-outer-moon");
});

test("markup in Claude's text shows as text and never reaches the page as HTML", async () => {
  const { engine } = fakeEngine(
    recordedRun((run) => {
      const [first] = itemsOf(run);
      first.headline = 'Budget passes <script>alert("x")</script>';
      first.summary = "<img src=x onerror=alert(1)> It passed.";
      first.source = "<b>Examplia</b> Broadcasting";
    }),
  );
  const { app } = build({ engine });
  await app.job("make-paper");

  const { html } = await page(app);
  expect(html).not.toContain("<script>alert");
  expect(html).not.toContain("<img");
  expect(html).not.toContain("<b>");
  expect(plain(html)).toContain('<b>Examplia</b> Broadcasting · Examplia Budget passes <script>alert("x")</script>');
  expect(plain(html)).toContain("What happened <img src=x onerror=alert(1)> It passed. Read at <b>Examplia</b> Broadcasting");
});

test("the paper says what its run cost at API prices", async () => {
  const { app } = build();
  await app.job("make-paper");

  expect(plain((await page(app)).html)).toContain("This paper's run cost $1.13 at API prices.");
});

test("a paper made yesterday is not today's paper", async () => {
  const db = new Database(":memory:");
  await build({ db, now: new Date("2026-03-13T06:40:00Z") }).app.job("make-paper");
  const { app } = build({ db, now: new Date("2026-03-14T06:40:00Z") });

  expect(plain((await page(app)).html)).toContain("No paper today");
});

/** The headlines under each section header of today's page, in order. */
async function sectionsOf(app: ReturnType<typeof build>["app"]) {
  const { html } = await page(app);
  return [...html.matchAll(/<section id="[^"]+"[^>]*><h2>([^<]+?) <span>\d+<\/span><\/h2>([\s\S]*?)<\/section>/g)].map(([, header, body]) => [
    header,
    [...body!.matchAll(/<h3><a [^>]+>([^<]+)<\/a>/g)].map(([, headline]) => headline!.slice(0, 20)),
  ]);
}

test("more than three Must-know items: the first three open the paper, the rest go under their Topics", async () => {
  const { engine } = fakeEngine(recordedRun((run) => itemsOf(run).slice(2, 5).forEach((item) => (item.mustKnow = true))));
  const { app } = build({ engine });
  expect(await app.job("make-paper")).toBe(0);

  expect(await sectionsOf(app)).toEqual([
    ["Must-know", ["Examplia&#39;s parli", "Ceasefire talks resu", "Lakeside opens its n"]],
    ["Cycling", ["Rider breaks away on"]],
    ["Space", ["Probe returns its fi"]],
    ["Open source", ["Popular build tool s", "Critical flaw in a w"]],
    ["Lakeside", ["Lakeside council app"]],
  ]);
});

test("a paper with fewer than two Must-know items is still made", async () => {
  const { engine } = fakeEngine(recordedRun((run) => itemsOf(run).forEach((item) => (item.mustKnow = false))));
  const { app } = build({ engine });

  expect(await app.job("make-paper")).toBe(0);
  expect((await sectionsOf(app)).map(([header]) => header)).not.toContain("Must-know");
});

test("an item Claude wrote in Finnish is marked Finnish on the page; the rest stay English", async () => {
  const run = recordedRun((r) => {
    const [first, second] = itemsOf(r);
    Object.assign(first!, { language: "fi", headline: "Eduskunta hyväksyi ratayhteyden budjetin" });
    second!.language = "en";
  });
  const { app } = build({ engine: fakeEngine(run).engine });
  await app.job("make-paper");

  const { html } = await page(app);
  expect(html).toContain('<h3 lang="fi"><a');
  expect(html).toContain("Eduskunta hyväksyi ratayhteyden budjetin");
  expect(html.match(/lang="fi"/g)).toHaveLength(3);
});

test("an item without a usable language is shown as English", async () => {
  const run = recordedRun((r) => {
    itemsOf(r)[0]!.language = "Finnish<script>";
  });
  const { app } = build({ engine: fakeEngine(run).engine });
  await app.job("make-paper");

  const { html } = await page(app);
  expect(html).not.toMatch(/<(h3|p|span) lang=/);
});

test("an item's summary is folded away until the reader opens it", async () => {
  const { app } = build();
  await app.job("make-paper");

  const { html } = await page(app);
  expect(html.match(/<details><summary>What happened<\/summary>/g)).toHaveLength(8);
  expect(html).not.toContain("<details open");
});

test("the paper is headed by its date and the day's name days, with the widgets straight under it", async () => {
  const { app } = build();
  await app.job("make-paper");

  const { html } = await page(app);
  expect(html).toContain('<h1 class="dateline">Saturday 14 March 2026</h1>');
  expect(plain(html)).toMatch(/Archive Saturday 14 March 2026 Nimipäivä: Lehtiö, Lehti Weather/);
  expect(html).not.toContain("Flag day");
});

test("a flag day is named under the date, on one line with the day's name days", async () => {
  const { app } = build({ now: new Date("2026-12-06T05:00:00Z") });
  await app.job("make-paper");

  expect(plain((await page(app)).html)).toContain("Sunday 6 December 2026 Flag day · Independence Day · Nimipäivä: Itsenäinen, Vapaa");
});

test("29 February has its name days too", async () => {
  const { app } = build({ now: new Date("2028-02-29T05:00:00Z") });
  await app.job("make-paper");

  expect(plain((await page(app)).html)).toContain("Tuesday 29 February 2028 Nimipäivä: Karkaus, Karkko");
});

test("without the name-day table the date line has no name days, and the paper is still made", async () => {
  const { app } = build({ nameDaysFile: "/nonexistent/namedays.json" });
  expect(await app.job("make-paper")).toBe(0);

  const text = plain((await page(app)).html);
  expect(text).toMatch(/Archive Saturday 14 March 2026 Weather/);
  expect(text).not.toContain("Nimipäivä");
});

const TABLES = mkdtempSync(join(tmpdir(), "morning-paper-namedays-"));
process.on("exit", () => rmSync(TABLES, { recursive: true, force: true }));
/** A name-day table of its own, naming `names` on 14 March. */
function nameDaysWith(names: string[]) {
  const file = join(TABLES, `${names.join("-")}.json`);
  writeFileSync(file, JSON.stringify({ "03-14": names }));
  return file;
}

test("an archived paper shows its name days as they were that day, whatever the table says later", async () => {
  const db = new Database(":memory:");
  await build({ db }).app.job("make-paper");

  const later = build({ db, now: new Date("2026-03-20T05:00:00Z"), nameDaysFile: nameDaysWith(["Muutettu"]) }).app;
  const text = plain((await page(later, "/archive/2026-03-14")).html);
  expect(text).toContain("Saturday 14 March 2026 Nimipäivä: Lehtiö, Lehti");
  expect(text).not.toContain("Muutettu");
});

test("a paper made before name days were kept with it shows the table's", async () => {
  const db = new Database(":memory:");
  db.run(`CREATE TABLE papers (id INTEGER PRIMARY KEY, date TEXT NOT NULL, made_at TEXT NOT NULL, cost_usd REAL)`);
  db.run(`CREATE TABLE items (
    paper_id INTEGER NOT NULL REFERENCES papers(id), position INTEGER NOT NULL,
    headline TEXT NOT NULL, source TEXT NOT NULL, url TEXT NOT NULL, topic TEXT NOT NULL,
    must_know INTEGER NOT NULL, summary TEXT NOT NULL, why TEXT NOT NULL)`);
  db.run(`INSERT INTO papers VALUES (1, '2026-03-14', '2026-03-14T04:40:00.000Z', 1.1)`);
  db.run(`INSERT INTO items VALUES (1, 0, 'Harbour bridge opens to cyclists', 'Courier', 'https://courier.example/bridge', 'Lakeside', 0, 'What happened.', 'Why.')`);

  const { app } = build({ db, now: new Date("2026-03-20T05:00:00Z"), nameDaysFile: nameDaysWith(["Ennen", "Nyt"]) });
  expect(plain((await page(app, "/archive/2026-03-14")).html)).toContain("Saturday 14 March 2026 Nimipäivä: Ennen, Nyt");
});
