import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { build, fakeEngine, OWNER, page, paths, post, recordedRun, SEED } from "./helpers";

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
  expect(prompt).toContain("a language the Interest profile says the reader reads: then write them in the source's language");
});

test("Claude is asked for items of a fixed shape", async () => {
  const { engine, requests } = fakeEngine();
  const { app } = build({ engine });
  await app.job("make-paper");

  const [{ schema }] = requests as unknown as { schema: { properties: { items: { items: { required: string[] } } } } }[];
  expect(schema.properties.items.items.required.sort()).toEqual(
    ["headline", "language", "mustKnow", "source", "summary", "topic", "updateOf", "url", "whyItMatters"],
  );
});

test("the next morning's prompt carries the owner's unapplied Notes, and the morning after doesn't repeat them", async () => {
  const db = new Database(":memory:");
  const { engine, requests } = fakeEngine();
  const day = (date: string) => build({ db, engine, now: new Date(`${date}T06:40:00Z`) }).app;

  const friday = day("2026-03-13");
  await friday.job("make-paper");
  const [form] = paths((await page(friday, "/", OWNER)).html, /\/note$/);
  await post(friday, form!, { note: "More local news, less funding rounds." }, OWNER);
  await post(friday, form!, { note: "No more transfer gossip." }, OWNER);

  await day("2026-03-14").job("make-paper");
  await day("2026-03-15").job("make-paper");

  const [, saturday, sunday] = requests.map((r) => r.prompt);
  expect(saturday).toContain("More local news, less funding rounds.");
  expect(saturday).toContain("No more transfer gossip.");
  expect(sunday).not.toContain("More local news");
  expect(sunday).not.toContain("transfer gossip");
});

test("a Note stays unapplied until a paper is saved: a failed run or a dry-run doesn't use it up", async () => {
  const db = new Database(":memory:");
  let ok = true;
  const { engine, requests } = fakeEngine(() => recordedRun((run) => { run.ok = ok; if (!ok) run.output = null; }));
  const day = (date: string) => build({ db, engine, now: new Date(`${date}T06:40:00Z`) }).app;

  const friday = day("2026-03-13");
  await friday.job("make-paper");
  const [form] = paths((await page(friday, "/", OWNER)).html, /\/note$/);
  await post(friday, form!, { note: "More local news." }, OWNER);

  ok = false;
  expect(await day("2026-03-14").job("make-paper")).toBe(1);
  ok = true;
  await day("2026-03-14").job("dry-run");
  await day("2026-03-14").job("make-paper");

  expect(requests.slice(1).map((r) => r.prompt.includes("More local news."))).toEqual([true, true, true]);
});

test("a morning with no Notes asks without a Notes section", async () => {
  const { engine, requests } = fakeEngine();
  await build({ engine }).app.job("make-paper");

  expect(requests[0]!.prompt).not.toContain("<notes>");
});
