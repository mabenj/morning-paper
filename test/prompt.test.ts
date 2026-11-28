import { expect, test } from "bun:test";
import { build, fakeEngine, SEED } from "./helpers";

test("Claude is asked with today's date, the Interest profile, the definition of hot and the Must-know rule", async () => {
  const { engine, requests } = fakeEngine();
  const { app } = build({ engine, now: new Date("2026-03-14T06:40:00Z") });
  await app.job("make-paper");

  const [{ prompt }] = requests;
  expect(prompt).toContain("Today is Saturday 14 March 2026.");
  expect(prompt).toContain(SEED.trim());
  expect(prompt).toContain('"Hot" means widely discussed by practitioners in the last day');
  expect(prompt).toContain("Hacker News");
  expect(prompt).toContain("Mark 2-3 items as mustKnow");
  expect(prompt).toContain("regardless of the reader's interests");
  expect(prompt).toContain("Every item's url must be the exact URL");
});

test("Claude is asked for items of a fixed shape", async () => {
  const { engine, requests } = fakeEngine();
  const { app } = build({ engine });
  await app.job("make-paper");

  const [{ schema }] = requests as unknown as { schema: { properties: { items: { items: { required: string[] } } } } }[];
  expect(schema.properties.items.items.required.sort()).toEqual(
    ["headline", "mustKnow", "source", "summary", "topic", "updateOf", "url", "whyItMatters"],
  );
});
