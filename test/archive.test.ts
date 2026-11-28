import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { build, fakeEngine, itemsOf, page, plain, recordedRun } from "./helpers";

const at = (date: string) => new Date(`${date}T06:40:00Z`);

/** Makes a paper on each date, its first headline naming the day so the papers differ. */
async function papersOn(db: Database, ...dates: string[]) {
  for (const date of dates) {
    const engine = fakeEngine(recordedRun((run) => (itemsOf(run)[0].headline = `The lead story of ${date}`))).engine;
    expect(await build({ db, engine, now: at(date) }).app.job("make-paper")).toBe(0);
  }
}

test("the archive lists the papers by date, newest first, each linking to its paper", async () => {
  const db = new Database(":memory:");
  await papersOn(db, "2026-03-11", "2026-03-13", "2026-03-14");
  const { app } = build({ db, now: at("2026-03-14") });

  const { status, html } = await page(app, "/archive");
  expect(status).toBe(200);
  const text = plain(html);
  const order = ["Saturday 14 March 2026", "Friday 13 March 2026", "Wednesday 11 March 2026"].map((d) => text.indexOf(d));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(html).toContain('href="/archive/2026-03-13"');
  expect(html).toContain('href="/archive/2026-03-11"');
});

test("a past paper opens by its date as it was", async () => {
  const db = new Database(":memory:");
  await papersOn(db, "2026-03-13", "2026-03-14");
  const { app } = build({ db, now: at("2026-03-14") });

  const { status, html } = await page(app, "/archive/2026-03-13");
  expect(status).toBe(200);
  const text = plain(html);
  expect(text).toContain("Friday 13 March 2026");
  expect(text).toContain("The lead story of 2026-03-13");
  expect(text).toContain("Probe returns its first close-up images of the outer moon");
  expect(text).not.toContain("The lead story of 2026-03-14");
});

test("today's paper links to the archive", async () => {
  const db = new Database(":memory:");
  await papersOn(db, "2026-03-14");
  const { app } = build({ db, now: at("2026-03-14") });

  expect((await page(app)).html).toContain('href="/archive"');
});

test("a date without a paper is not found", async () => {
  const db = new Database(":memory:");
  await papersOn(db, "2026-03-14");
  const { app } = build({ db, now: at("2026-03-14") });

  expect((await page(app, "/archive/2026-03-12")).status).toBe(404);
  expect((await page(app, "/archive/yesterday")).status).toBe(404);
});

test("with no paper today, the page says so and links to the latest earlier paper", async () => {
  const db = new Database(":memory:");
  await papersOn(db, "2026-03-11", "2026-03-12");
  const { app } = build({ db, now: at("2026-03-14") });

  const { html } = await page(app);
  const text = plain(html);
  expect(text).toContain("No paper today.");
  expect(text).toContain("The latest is Thursday 12 March 2026's.");
  expect(html).toContain('href="/archive/2026-03-12"');
});

test("with no paper ever, the page says there's none today and links to no earlier paper", async () => {
  const { app } = build();

  const { html } = await page(app);
  expect(plain(html)).toContain("No paper today.");
  expect(html).not.toContain('href="/archive/2');
});
