import { expect, test } from "bun:test";
import { build, fakeEngine, itemsOf, page, plain, recordedRun } from "./helpers";

test("the dry-run prints a real paper and saves nothing", async () => {
  const { app, output } = build();

  expect(await app.job("dry-run")).toBe(0);
  expect(output()).toContain("Morning paper, Saturday 14 March 2026\nNimipäivä: Lehtiö, Lehti");
  expect(output()).toContain("MUST-KNOW");
  expect(output()).toContain("Probe returns its first close-up images of the outer moon (Orbit Report)");
  expect(output()).toContain("https://orbitreport.example/missions/probe-first-close-up-outer-moon");
  expect(output()).toContain("Cost: $1.13 at API prices");
  expect(output()).toContain("Allowance used: 5-hour window 2% → 6%, week 11% → 12%");
  expect(plain((await page(app)).html)).toContain("No paper today");
});

test("a dry-run that ends with too few items fails like a real run", async () => {
  const { engine } = fakeEngine(recordedRun((run) => (run.output = { items: itemsOf(run).slice(0, 2) })));
  const { app } = build({ engine });

  expect(await app.job("dry-run")).not.toBe(0);
});
