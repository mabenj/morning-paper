import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { build, fakeEngine, page, paths, plain, recordedFeeds, recordedRun } from "./helpers";

// The deal forums' times are shown in Finnish time, so these tests read the clock in Helsinki.
const zone = process.env.TZ;
beforeAll(() => void (process.env.TZ = "Europe/Helsinki"));
afterAll(() => void (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));

const IOTECH = "bbs.io-tech.fi";
const forum = (name: "tekniikka" | "ruoka") => readFileSync(new URL(`./fixtures/feeds/iotech-${name}.rss`, import.meta.url), "utf8");

/** 10:35 in Helsinki on Tuesday 1.12.2026, just after the forums were recorded. */
const DEALS_DAY = new Date("2026-12-01T08:35:00Z");

type DealAnswer = { product: string; price: string; store: string; why: string; url: string };
const BRAUN: DealAnswer = {
  product: "Braun Series 9 PRO 9467cc", price: "186,75 €", store: "Notino.fi", why: "Last year's flagship shaver at its lowest price, and the thread is buying",
  url: "https://bbs.io-tech.fi/threads/braun-series-9-pro-9467cc-parranajokone-pesuasemalla.689455/",
};
/** The recorded run, with Claude's Deals added to its answer. */
const dealing = (...deals: DealAnswer[]) => fakeEngine(recordedRun((run) => Object.assign(run.output as object, { deals }))).engine;

/** Where the first Deal's link on the page lands: it goes through the app, which redirects to the io-tech thread. */
async function dealLinkLandsOn(app: ReturnType<typeof build>["app"], html: string) {
  const widget = html.slice(html.indexOf('<section class="deals"'));
  const [link] = paths(widget, /./);
  return (await page(app, link!)).location;
}

/** Makes the day's paper with Claude giving `deals`, and gives the page and the job's output. */
async function paperDealing(deals: DealAnswer[], options: { feeds?: ReturnType<typeof recordedFeeds>["feeds"]; now?: Date } = {}) {
  const { app, output } = build({ engine: dealing(...deals), feeds: options.feeds ?? recordedFeeds().feeds, now: options.now ?? DEALS_DAY });
  const code = await app.job("make-paper");
  const { html } = await page(app);
  return { app, code, html, text: plain(html), output: output() };
}

test("Claude is asked with the deal threads of the last two days, the pinned threads to fetch, and what makes a very good deal", async () => {
  const { engine, requests } = fakeEngine();
  const { feeds, requested } = recordedFeeds();
  await build({ engine, feeds, now: DEALS_DAY }).app.job("make-paper");

  const [{ prompt }] = requests;
  expect(prompt).toContain("Braun Series 9 PRO 9467cc parranajokone pesuasemalla");
  expect(prompt).toContain("https://bbs.io-tech.fi/threads/braun-series-9-pro-9467cc-parranajokone-pesuasemalla.689455/");
  expect(prompt).toContain("13 replies");
  // The opening post says what the deal is, and whether it still holds.
  expect(prompt).toContain("Kauppa: Notino.fi");
  expect(prompt).toContain("Edit: Hinta noussut");
  expect(prompt).toContain("Bitdefender Total Security 5 laitetta 1 vuosi - 34,99€");
  // Threads quiet for more than two days are left out.
  expect(prompt).not.toContain("Samsung watch ultra 2");
  expect(prompt).not.toContain("Nikon Z6 II");
  // The pinned threads are there to fetch, not as deals.
  expect(prompt).not.toContain("Tämä viestiketju");
  for (const id of ["354489", "354491", "354492", "354493"]) expect(prompt).toContain(`https://bbs.io-tech.fi/threads/${id}/latest`);
  expect(prompt).toContain("regret missing");
  expect(prompt).toContain("ended");
  // Every forum answers with the same recording here, and each thread is listed once.
  expect(prompt.match(/\.689455\//g)).toHaveLength(1);

  const forums = requested.filter((url) => new URL(url).hostname === IOTECH);
  for (const id of ["tekniikkatarjoukset.101", "pelitarjoukset.102", "ruoka-ja-taloustarviketarjoukset.103", "muut-tarjoukset.104"]) {
    expect(forums).toContain(`https://bbs.io-tech.fi/forums/${id}/index.rss?order=post_date`);
  }
});

test("a Deal shows after the Topics as product, price, store and why, linking to its io-tech thread", async () => {
  const { app, html, text } = await paperDealing([BRAUN]);

  expect(text).toContain("Deals Braun Series 9 PRO 9467cc · 186,75 € · Notino.fi Last year's flagship shaver at its lowest price, and the thread is buying");
  expect(await dealLinkLandsOn(app, html)).toBe(BRAUN.url);
  expect(text.indexOf("Open source")).toBeLessThan(text.indexOf("Deals Braun"));
  expect(text).toContain("deals from io-tech.fi");
});

test("a Deal whose link neither the deals Feed gave nor the run found or fetched is dropped, and the job says so", async () => {
  const madeUp = { ...BRAUN, product: "A made-up TV", url: "https://bbs.io-tech.fi/threads/made-up-tv.999999/" };
  const { code, text, output } = await paperDealing([madeUp, BRAUN]);

  expect(code).toBe(0);
  expect(text).not.toContain("A made-up TV");
  expect(text).toContain("Braun Series 9 PRO 9467cc");
  expect(output).toContain("Dropped Deal: A made-up TV (https://bbs.io-tech.fi/threads/made-up-tv.999999/): not found or fetched in this run");
});

test("a Deal that doesn't link to io-tech is dropped, even when the run fetched its page", async () => {
  const store = "https://www.notino.fi/braun/series-9-pro-9467cc-sahkoinen-karvanpoistolaite/";
  const engine = fakeEngine(recordedRun((run) => {
    run.found.push(store);
    Object.assign(run.output as object, { deals: [{ ...BRAUN, url: store }] });
  })).engine;
  const { app, output } = build({ engine, feeds: recordedFeeds().feeds, now: DEALS_DAY });
  await app.job("make-paper");

  expect(plain((await page(app)).html)).not.toContain("Braun");
  expect(output()).toContain(`Dropped Deal: Braun Series 9 PRO 9467cc (${store}): not a link to io-tech's forums`);
});

test("a Deal linked from a pinned thread's page the run fetched is kept", async () => {
  const post = "https://bbs.io-tech.fi/threads/hyvat-tekniikkatarjoukset.354489/post-19572600";
  const pinned = { ...BRAUN, product: "Sony WH-1000XM6", price: "279 €", store: "Gigantti", why: "Fifty replies in an hour, most saying ordered", url: post };
  const engine = fakeEngine(recordedRun((run) => {
    run.fetched.push({
      url: "https://bbs.io-tech.fi/threads/hyvat-tekniikkatarjoukset.354489/page-63", ok: true,
      text: `Tarjousbotti: Sony WH-1000XM6 279 € Gigantti ${post}`,
    });
    Object.assign(run.output as object, { deals: [pinned] });
  })).engine;
  const { app } = build({ engine, feeds: recordedFeeds().feeds, now: DEALS_DAY });
  await app.job("make-paper");

  expect(plain((await page(app)).html)).toContain("Deals Sony WH-1000XM6 · 279 € · Gigantti Fifty replies in an hour");
});

/** The recorded run having fetched a pinned thread's page with posts linking `posts`, and Claude giving `deals`. */
const fetchedPinnedPage = (posts: string[], deals: DealAnswer[]) =>
  fakeEngine(recordedRun((run) => {
    run.fetched.push({ url: PINNED_PAGE, ok: true, text: posts.map((p) => `Tarjousbotti: ${p}`).join("\n") });
    Object.assign(run.output as object, { deals });
  })).engine;
const PINNED_PAGE = "https://bbs.io-tech.fi/threads/hyvat-tekniikkatarjoukset.354489/page-63";

test("two deals posted on the same page of a pinned thread are two Deals, whichever days they're shown", async () => {
  const sony = { ...BRAUN, product: "Sony WH-1000XM6", url: `${PINNED_PAGE}#post-19572600` };
  const lego = { ...BRAUN, product: "LEGO Titanic", url: `${PINNED_PAGE}#post-19572611` };
  const db = new Database(":memory:");
  await build({ db, engine: fetchedPinnedPage([sony.url], [sony]), feeds: recordedFeeds().feeds, now: DEALS_DAY }).app.job("make-paper");

  const nextDay = build({ db, engine: fetchedPinnedPage([sony.url, lego.url], [lego]), feeds: recordedFeeds().feeds, now: new Date("2026-12-02T04:40:00Z") });
  await nextDay.app.job("make-paper");
  expect(plain((await page(nextDay.app)).html)).toContain("Deals LEGO Titanic");
  expect(nextDay.output()).not.toContain("Dropped Deal");
});

test("a Deal linking to a pinned thread's latest page, or a page of it with no post, is dropped, and Claude is asked for the post", async () => {
  const latest = { ...BRAUN, product: "Whatever is newest", url: "https://bbs.io-tech.fi/threads/354489/latest" };
  const bare = { ...BRAUN, product: "A page of deals", url: PINNED_PAGE };
  const { engine, requests } = fakeEngine(recordedRun((run) => {
    run.fetched.push({ url: latest.url, ok: true, text: "Tarjousbotti" }, { url: bare.url, ok: true, text: "Tarjousbotti" });
    Object.assign(run.output as object, { deals: [latest, bare] });
  }));
  const { app, output } = build({ engine, feeds: recordedFeeds().feeds, now: DEALS_DAY });
  await app.job("make-paper");

  expect(plain((await page(app)).html)).not.toContain("Deals");
  expect(output()).toContain(`Dropped Deal: Whatever is newest (${latest.url}): a pinned thread's page, not the deal's post`);
  expect(output()).toContain(`Dropped Deal: A page of deals (${bare.url}): a pinned thread's page, not the deal's post`);
  expect(requests[0]!.prompt).toContain("link to its post");
});

test("a Deal an earlier paper showed is dropped, and Claude is told which Deals were shown", async () => {
  const db = new Database(":memory:");
  await build({ db, engine: dealing(BRAUN), feeds: recordedFeeds().feeds, now: DEALS_DAY }).app.job("make-paper");

  const huawei = {
    product: "Huawei Watch D3", price: "452,43 €", store: "Amazon", why: "Blood pressure watch well under its usual price",
    url: "https://bbs.io-tech.fi/threads/huawei-watch-d3-452-43eur-amazon.689552/",
  };
  const { engine, requests } = fakeEngine(recordedRun((run) => Object.assign(run.output as object, {
    deals: [{ ...BRAUN, url: BRAUN.url.replace(/\/$/, "/page-2#post-19572509") }, huawei],
  })));
  const nextDay = build({ db, engine, feeds: recordedFeeds().feeds, now: new Date("2026-12-02T04:40:00Z") });
  expect(await nextDay.app.job("make-paper")).toBe(0);

  const text = plain((await page(nextDay.app)).html);
  expect(text).toContain("Deals Huawei Watch D3");
  expect(text).not.toContain("Braun");
  expect(nextDay.output()).toContain(`Dropped Deal: Braun Series 9 PRO 9467cc (${BRAUN.url.replace(/\/$/, "/page-2#post-19572509")}): shown in the paper of 2026-12-01`);
  expect(requests[0]!.prompt).toContain(`<earlier-deals>\n- Braun Series 9 PRO 9467cc · 186,75 € · Notino.fi ${BRAUN.url} (1 Dec)\n</earlier-deals>`);
});

test("a Deal given twice in one run is shown once, and the job says the second was dropped", async () => {
  const again = { ...BRAUN, why: "Still cheap", url: BRAUN.url.replace(/\/$/, "/page-2") };
  const engine = fakeEngine(recordedRun((run) => {
    run.found.push(again.url);
    Object.assign(run.output as object, { deals: [BRAUN, again] });
  })).engine;
  const { app, output } = build({ engine, feeds: recordedFeeds().feeds, now: DEALS_DAY });
  expect(await app.job("make-paper")).toBe(0);

  const text = plain((await page(app)).html);
  expect(text.match(/Braun Series 9/g)).toHaveLength(1);
  expect(text).not.toContain("Still cheap");
  expect(output()).toContain(`Dropped Deal: Braun Series 9 PRO 9467cc (${again.url}): the same deal as one above`);
});

test("Deals don't count toward the Items: a run with too few Items makes no paper whatever its Deals", async () => {
  const engine = fakeEngine(recordedRun((run) => {
    const items = (run.output as { items: unknown[] }).items;
    run.output = { items: items.slice(0, 3), deals: [BRAUN, BRAUN, BRAUN, BRAUN] };
  })).engine;
  const { app, output } = build({ engine, feeds: recordedFeeds().feeds, now: DEALS_DAY });

  expect(await app.job("make-paper")).not.toBe(0);
  expect(output()).toContain("No paper: only 3 items passed the link check, 4 are needed.");
  expect(plain((await page(app)).html)).toContain("No paper today");
});

test("with no Deals the widget is absent, with nothing in its place", async () => {
  const { html, text } = await paperDealing([]);

  expect(text).not.toContain("Deals");
  expect(text).not.toContain("io-tech");
  expect(html).not.toContain('aria-label="Deals"');
});

test("when the deal forums can't be read, the widget is left out with a note, Claude is told, and the paper is still made", async () => {
  const { engine, requests } = fakeEngine(recordedRun((run) => Object.assign(run.output as object, { deals: [BRAUN] })));
  const { app, output } = build({ engine, feeds: recordedFeeds({ down: [IOTECH] }).feeds, now: DEALS_DAY });

  expect(await app.job("make-paper")).toBe(0);
  const text = plain((await page(app)).html);
  expect(text).toContain("Deals The deal forums couldn't be read this morning.");
  expect(text).not.toContain("Braun");
  expect(output()).toContain("Deals failed (io-tech: HTTP 503)");
  expect(requests[0]!.prompt).toContain("the forums couldn't be read this morning, so give no deals");
});

test("a deal forum that fails leaves the others' threads, and the job says which failed", async () => {
  const { feeds } = recordedFeeds();
  const techDown: typeof feeds.get = async (url) =>
    url.includes("/tekniikkatarjoukset.101/") ? new Response("Service unavailable", { status: 503 })
      : new URL(url).hostname === IOTECH ? new Response(forum("ruoka")) : feeds.get(url);
  const { engine, requests } = fakeEngine();
  const { app, output } = build({ engine, feeds: { ...feeds, get: techDown }, now: DEALS_DAY });
  expect(await app.job("make-paper")).toBe(0);

  const [{ prompt }] = requests;
  expect(prompt).toContain("[Ruoka] Ravintola Harald: 50€ lahjakortti hintaan 37€");
  // A title split over two lines reads as one.
  expect(prompt).toContain("[Ruoka] Livia Air Fryer 8 l kaksoisvastus 44,00 € Prisma");
  expect(prompt).not.toContain("Braun");
  expect(output()).toContain("Deals: some forums failed (Tekniikka: HTTP 503)");
});

test("an archived paper shows its Deals as they were, whatever the forums say later", async () => {
  const db = new Database(":memory:");
  await build({ db, engine: dealing(BRAUN), feeds: recordedFeeds().feeds, now: DEALS_DAY }).app.job("make-paper");

  const later = build({ db, feeds: recordedFeeds({ down: [IOTECH] }).feeds, now: new Date("2026-12-09T04:40:00Z") }).app;
  const { html } = await page(later, "/archive/2026-12-01");
  expect(plain(html)).toContain("Deals Braun Series 9 PRO 9467cc · 186,75 € · Notino.fi Last year's flagship shaver");
  expect(await dealLinkLandsOn(later, html)).toBe(BRAUN.url);
  expect(plain(html)).toContain("deals from io-tech.fi");
});

test("the dry-run prints the Deals", async () => {
  const { app, output } = build({ engine: dealing(BRAUN), feeds: recordedFeeds().feeds, now: DEALS_DAY });
  expect(await app.job("dry-run")).toBe(0);

  expect(output()).toContain(
    `Deals:\n  Braun Series 9 PRO 9467cc · 186,75 € · Notino.fi: Last year's flagship shaver at its lowest price, and the thread is buying\n  ${BRAUN.url}`,
  );
});

test("the dry-run says when the deal forums couldn't be read, and prints nothing for a day without Deals", async () => {
  const failed = build({ feeds: recordedFeeds({ down: [IOTECH] }).feeds, now: DEALS_DAY });
  await failed.app.job("dry-run");
  expect(failed.output()).toContain("Deals: the deal forums couldn't be read this morning.");

  const none = build({ engine: dealing(), feeds: recordedFeeds().feeds, now: DEALS_DAY });
  await none.app.job("dry-run");
  expect(none.output()).not.toContain("Deals");
});
