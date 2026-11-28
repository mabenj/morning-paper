import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { build, fakeEngine, plain, page } from "./helpers";

test("an app with no Interest profile starts from the seed profile", async () => {
  const { engine, requests } = fakeEngine();
  const { app } = build({ engine, seed: "Topics:\n- Beekeeping: hives and honey\n" });
  await app.job("make-paper");

  expect(requests[0].prompt).toContain("- Beekeeping: hives and honey");
});

test("once the app has a profile, a different seed is ignored", async () => {
  const db = new Database(":memory:");
  build({ db, seed: "Topics:\n- Beekeeping: hives and honey\n" });

  const { engine, requests } = fakeEngine();
  const { app } = build({ db, engine, seed: "Topics:\n- Origami: folding\n" });
  await app.job("make-paper");

  expect(requests[0].prompt).toContain("- Beekeeping: hives and honey");
  expect(requests[0].prompt).not.toContain("Origami");
});

test("with no profile and no seed, no paper is made and the run says why", async () => {
  const { engine, requests } = fakeEngine();
  const { app, output } = build({ engine, seed: null });

  expect(await app.job("make-paper")).not.toBe(0);
  expect(requests).toHaveLength(0);
  expect(output()).toContain("No Interest profile");
  expect(plain((await page(app)).html)).toContain("No paper today");
});
