import { expect, test } from "bun:test";
import { build, fakeEngine, itemsOf, page, plain, recordedRun, recordedRunWith, type Item } from "./helpers";

const extra = (url: string, headline: string): Item => ({
  headline, source: "Somewhere", url, topic: "World", mustKnow: false,
  summary: "Something happened.", whyItMatters: "It might matter.", language: "en",
});

async function paperWith(...added: Item[]) {
  const { engine } = fakeEngine(recordedRun((run) => itemsOf(run).push(...added)));
  const { app, output } = build({ engine });
  const code = await app.job("make-paper");
  return { code, text: plain((await page(app)).html), output: output() };
}

test("an item whose URL the run never found or fetched is dropped", async () => {
  const { code, text } = await paperWith(extra("https://wiredesk.example/world/made-up-story", "A story nobody linked"));

  expect(code).toBe(0);
  expect(text).not.toContain("A story nobody linked");
  expect(text).toContain("Ceasefire talks resume");
});

test("an item linked only from inside a page the run fetched is kept", async () => {
  const { text } = await paperWith();

  expect(text).toContain("Lakeside council approves a second night-bus line");
});

test("an item whose page the run failed to fetch is dropped", async () => {
  const { text } = await paperWith(
    extra("https://blocked-news.example/2026/03/13/ceasefire", "A page that answered 403"),
    extra("https://blocked-news.example/world/ceasefire-live", "A domain the fetcher may not reach"),
  );

  expect(text).not.toContain("A page that answered 403");
  expect(text).not.toContain("A domain the fetcher may not reach");
});

test("an item with a link that isn't a web address is dropped", async () => {
  const { engine } = fakeEngine(
    recordedRun((run) => {
      run.found.push("javascript:alert(1)");
      itemsOf(run).push(extra("javascript:alert(1)", "A script link"));
    }),
  );
  const { app } = build({ engine });
  await app.job("make-paper");

  expect(plain((await page(app)).html)).not.toContain("A script link");
});

test("the run says which items it dropped and why", async () => {
  const { output } = await paperWith(extra("https://wiredesk.example/world/made-up-story", "A story nobody linked"));

  expect(output).toContain("Dropped: A story nobody linked (https://wiredesk.example/world/made-up-story): not found or fetched in this run");
});

test("a search result list with a null entry in it still counts the links beside it", async () => {
  const url = "https://wiredesk.example/world/found-beside-a-null";
  const run = recordedRunWith({ type: "user", tool_use_result: { results: [null, { content: [{ url }] }] } });
  itemsOf(run).push(extra(url, "A story found beside a null"));
  const { app } = build({ engine: fakeEngine(run).engine });

  expect(await app.job("make-paper")).toBe(0);
  expect(plain((await page(app)).html)).toContain("A story found beside a null");
});
