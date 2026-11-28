import { expect, test } from "bun:test";
import { build, fakeEngine, itemsOf, page, plain, recordedRun } from "./helpers";

test("a run left with too few items fails and saves no paper", async () => {
  const { engine } = fakeEngine(
    recordedRun((run) => {
      for (const item of itemsOf(run).slice(1)) item.url = `${item.url}-made-up`;
    }),
  );
  const { app, output } = build({ engine });

  expect(await app.job("make-paper")).not.toBe(0);
  expect(output()).toContain("No paper: only 1 item passed the link check");
  expect(plain((await page(app)).html)).toContain("No paper today");
});

test("a run with just enough items makes a paper", async () => {
  const { engine } = fakeEngine(recordedRun((run) => (run.output = { items: itemsOf(run).slice(0, 4) })));
  const { app } = build({ engine });

  expect(await app.job("make-paper")).toBe(0);
  expect(plain((await page(app)).html)).toContain("Lakeside opens its new harbour bridge");
});

test("a run the engine reports as failed makes no paper", async () => {
  const { engine } = fakeEngine(
    recordedRun((run) => {
      run.ok = false;
      run.error = "Login expired";
      run.output = null;
    }),
  );
  const { app, output } = build({ engine });

  expect(await app.job("make-paper")).not.toBe(0);
  expect(output()).toContain("No paper: the engine failed: Login expired");
  expect(plain((await page(app)).html)).toContain("No paper today");
});
