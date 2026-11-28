import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { build, fakeEngine } from "./helpers";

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
