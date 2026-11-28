import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { build, fakeEngine, itemsOf, page, plain, recordedRun } from "./helpers";

const FRIDAY = new Date("2026-03-13T06:40:00Z");
const SATURDAY = new Date("2026-03-14T06:40:00Z");

test("Claude is told which stories recent papers covered, to leave them out unless they moved on", async () => {
  const db = new Database(":memory:");
  await build({ db, now: FRIDAY }).app.job("make-paper");

  const { engine, requests } = fakeEngine();
  await build({ db, engine, now: SATURDAY }).app.job("make-paper");

  const [{ prompt }] = requests;
  expect(prompt).toContain("[2026-03-13/1] Examplia's parliament passes the rail link budget after an all-night session (Examplia Broadcasting)");
  expect(prompt).toContain("Probe returns its first close-up images of the outer moon (Orbit Report)");
  expect(prompt).toContain("Leave out a story already covered there unless it has a real development");
  expect(prompt).toContain("set updateOf to the earlier item's id");
});

test("papers more than a week old are not in the history", async () => {
  const db = new Database(":memory:");
  await build({ db, now: new Date("2026-03-06T06:40:00Z") }).app.job("make-paper");

  const { engine, requests } = fakeEngine();
  await build({ db, engine, now: SATURDAY }).app.job("make-paper");

  expect(requests[0].prompt).not.toContain("[2026-03-06/");
  expect(requests[0].prompt).toContain("No stories covered in the last week.");
});

test("the first paper's prompt says there is no history yet", async () => {
  const { engine, requests } = fakeEngine();
  await build({ engine }).app.job("make-paper");

  expect(requests[0].prompt).toContain("No stories covered in the last week.");
});

/** Saturday's run, its first item brought back as an Update of `updateOf`. */
const saturdayWithUpdate = (updateOf: string) =>
  fakeEngine(
    recordedRun((run) => {
      const [first] = itemsOf(run) as (ReturnType<typeof itemsOf>[number] & { updateOf?: string | null })[];
      first.headline = "Rail link budget signed into law";
      first.updateOf = updateOf;
    }),
  ).engine;

test("an Update renders as one and links to the earlier paper's item", async () => {
  const db = new Database(":memory:");
  await build({ db, now: FRIDAY }).app.job("make-paper");
  const { app } = build({ db, engine: saturdayWithUpdate("2026-03-13/1"), now: SATURDAY });
  await app.job("make-paper");

  const { html } = await page(app);
  expect(plain(html)).toContain(
    "Rail link budget signed into law Update to Examplia's parliament passes the rail link budget after an all-night session (Friday 13 March)",
  );
  expect(html).toContain('href="/archive/2026-03-13#item-1"');
});

test("an item naming an earlier item that isn't in the history renders as an ordinary item", async () => {
  const db = new Database(":memory:");
  await build({ db, now: FRIDAY }).app.job("make-paper");
  const { app } = build({ db, engine: saturdayWithUpdate("2026-03-13/99"), now: SATURDAY });
  await app.job("make-paper");

  const text = plain((await page(app)).html);
  expect(text).toContain("Rail link budget signed into law");
  expect(text).not.toContain("Update to");
});
