import { afterAll, beforeAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { build, fakeEngine, page, plain, recordedFeeds, recordedRun } from "./helpers";

// Kickoffs are shown in Finnish time, so these tests read the clock in Helsinki.
const zone = process.env.TZ;
beforeAll(() => void (process.env.TZ = "Europe/Helsinki"));
afterAll(() => void (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));

const ESPN = "site.api.espn.com";
const scoreboard = (name: string) => readFileSync(new URL(`./fixtures/feeds/espn-scoreboard-${name}.json`, import.meta.url), "utf8");

/** 06:40 in Helsinki on Tuesday 1.12.2026, the day of the German Cup recording. */
const CUP_DAY = new Date("2026-12-01T04:40:00Z");

type PickAnswer = { id: string; reason: string };
/** The recorded run, with Claude's picks added to its answer. */
const picking = (...picks: PickAnswer[]) => fakeEngine(recordedRun((run) => Object.assign(run.output as object, { picks }))).engine;
const espnAnswers = (body: string) => recordedFeeds({ answers: { [ESPN]: body } }).feeds;

/** Makes the day's paper with Claude picking `picks`, and gives the page as a reader sees it and the job's output. */
async function paperPicking(picks: PickAnswer[], options: { espn?: string; now?: Date } = {}) {
  const { app, output } = build({ engine: picking(...picks), feeds: espnAnswers(options.espn ?? scoreboard("scheduled")), now: options.now ?? CUP_DAY });
  expect(await app.job("make-paper")).toBe(0);
  return { app, text: plain((await page(app)).html), output: output() };
}

test("Claude is asked with the day's fixtures, what makes a game notable, and that no Item merely announces a game", async () => {
  const { engine, requests } = fakeEngine();
  const { app } = build({ engine, feeds: recordedFeeds({ answers: { [ESPN]: scoreboard("scheduled") } }).feeds, now: CUP_DAY });
  await app.job("make-paper");

  const [{ prompt }] = requests;
  expect(prompt).toContain("[401932919] 19:00 Holstein Kiel v FC Cologne (German Cup, Round of 16)");
  expect(prompt).toContain("[401932935] 21:45 Bayern Munich v Hertha Berlin (German Cup, Round of 16)");
  expect(prompt).toContain("top clubs or nations");
  expect(prompt).toContain("semi-finals");
  expect(prompt).toContain("relegation");
  expect(prompt).toContain("No item may merely announce a game");
  // Every league answers with the same recording here, and each game is listed once.
  expect(prompt.match(/\[401932919\]/g)).toHaveLength(1);
});

test("a picked game shows after the Markets with its kickoff in Finnish time, its teams and competition, and Claude's reason", async () => {
  const { text } = await paperPicking([{ id: "401932935", reason: "Holders Bayern host a Hertha side top of 2. Bundesliga" }]);

  expect(text).toContain("Football today 21:45 Bayern Munich – Hertha Berlin German Cup Holders Bayern host a Hertha side top of 2. Bundesliga");
  expect(text.indexOf("Markets")).toBeLessThan(text.indexOf("Football today"));
  expect(text.indexOf("Football today")).toBeLessThan(text.indexOf("Must-know"));
  expect(text).not.toContain("Holstein Kiel");
});

test("a pick whose id isn't among the day's fixtures is ignored, and the job says so", async () => {
  const { text, output } = await paperPicking([
    { id: "999999999", reason: "A derby that isn't on today" },
    { id: "401932919", reason: "Kiel's first cup quarter-final in reach" },
  ]);

  expect(text).toContain("19:00 Holstein Kiel – FC Cologne German Cup Kiel's first cup quarter-final in reach");
  expect(text).not.toContain("A derby that isn't on today");
  expect(output).toContain("Not a fixture: pick 999999999 (A derby that isn't on today)");
});

test("Finland's men's game shows even when Claude leaves it out, without a reason", async () => {
  const { text } = await paperPicking([], { espn: scoreboard("finland-men"), now: new Date("2026-11-15T04:40:00Z") });

  expect(text).toContain("Football today 19:00 Finland – San Marino UEFA Nations League Must-know");
  expect(text).not.toContain("England");
});

test("women's games are left out: Claude never sees them, and a pick of one is not shown", async () => {
  const WOMENS = ["fifa.wwc", "fifa.wworldq.uefa", "uefa.weuro", "uefa.w.nations", "fifa.friendly.w"];
  const { feeds } = recordedFeeds();
  const womenOnly: typeof feeds.get = async (url) =>
    new URL(url).hostname !== ESPN ? feeds.get(url)
      : new Response(WOMENS.some((slug) => url.includes(`/${slug}/`)) ? scoreboard("finland-women") : JSON.stringify({ leagues: [], events: [] }));
  const { engine, requests } = fakeEngine(recordedRun((run) => Object.assign(run.output as object, { picks: [{ id: "401916359", reason: "Play-off for the World Cup, 1st leg" }] })));
  const { app } = build({ engine, feeds: { ...feeds, get: womenOnly }, now: CUP_DAY });
  expect(await app.job("make-paper")).toBe(0);

  expect(requests[0]!.prompt).not.toContain("Finland v Italy");
  expect(plain((await page(app)).html)).not.toContain("Finland – Italy");
});

test("a game in the early hours of the Finnish day shows, though ESPN files it under the day before", async () => {
  const { feeds } = recordedFeeds();
  const byDay: typeof feeds.get = async (url) =>
    new URL(url).hostname !== ESPN ? feeds.get(url)
      : new Response(url.endsWith("dates=20260329") ? scoreboard("penalties") : JSON.stringify({ leagues: [], events: [] }));
  const { app } = build({ engine: picking(), feeds: { ...feeds, get: byDay }, now: new Date("2026-03-30T03:40:00Z") });
  await app.job("make-paper");

  const text = plain((await page(app)).html);
  expect(text).toContain("Football today 06:00 Cape Verde – Finland International Friendly");
  // France's game kicked off at 22:00 the evening before.
  expect(text).not.toContain("France");
});

test("with no games picked the widget is absent, with nothing in its place", async () => {
  const { app } = build({ engine: picking(), feeds: espnAnswers(scoreboard("scheduled")), now: CUP_DAY });
  await app.job("make-paper");
  const { html } = await page(app);

  expect(plain(html)).not.toContain("Football");
  expect(plain(html)).not.toContain("ESPN");
  expect(html).not.toContain('aria-label="Football"');
});

test("when no fixture source can be read, the widget is left out with a note, Claude is told there are no fixtures, and the paper is still made", async () => {
  const { engine, requests } = fakeEngine(recordedRun((run) => Object.assign(run.output as object, { picks: [{ id: "401932935", reason: "Cup tie" }] })));
  const { app, output } = build({ engine, feeds: recordedFeeds({ down: [ESPN, VEIKKAUSLIIGA] }).feeds, now: CUP_DAY });

  expect(await app.job("make-paper")).toBe(0);
  const text = plain((await page(app)).html);
  expect(text).toContain("Football today No fixtures this morning. Must-know");
  expect(text).not.toContain("Bayern");
  expect(output()).toContain("Football failed (ESPN: HTTP 503; veikkausliiga.com: HTTP 503)");
  expect(requests[0]!.prompt).toContain("The fixtures couldn't be read this morning");
});

test("the paper is made as usual with ESPN's default scoreboard, which has no games on the test morning", async () => {
  const { app, output } = build();
  expect(await app.job("make-paper")).toBe(0);

  expect(plain((await page(app)).html)).not.toContain("Football");
  expect(output()).not.toContain("Football failed");
});

test("an archived paper shows its games as they were, whatever ESPN says later", async () => {
  const db = new Database(":memory:");
  const { app } = build({ db, engine: picking({ id: "401932935", reason: "Holders at home" }), feeds: espnAnswers(scoreboard("scheduled")), now: CUP_DAY });
  await app.job("make-paper");

  const nextDay = build({ db, feeds: recordedFeeds({ down: [ESPN] }).feeds, now: new Date("2026-12-02T04:40:00Z") }).app;
  const text = plain((await page(nextDay, "/archive/2026-12-01")).html);
  expect(text).toContain("Football today 21:45 Bayern Munich – Hertha Berlin German Cup Holders at home");
  expect(text).toContain("football fixtures from ESPN");
});

test("the dry-run prints the picked games", async () => {
  const { app, output } = build({
    engine: picking({ id: "401932935", reason: "Holders at home" }, { id: "401932919", reason: "Kiel in form" }), feeds: espnAnswers(scoreboard("scheduled")), now: CUP_DAY,
  });
  expect(await app.job("dry-run")).toBe(0);

  expect(output()).toContain(
    "Football today:\n  19:00 Holstein Kiel v FC Cologne (German Cup, Round of 16): Kiel in form\n  21:45 Bayern Munich v Hertha Berlin (German Cup, Round of 16): Holders at home",
  );
});

test("a postponed or cancelled game isn't a fixture", async () => {
  const board = JSON.parse(scoreboard("scheduled"));
  board.events[2].status.type = { name: "STATUS_POSTPONED", state: "post", completed: false };
  board.events[3].status.type = { name: "STATUS_CANCELED", state: "post", completed: false };
  const { engine, requests } = fakeEngine();
  await build({ engine, feeds: espnAnswers(JSON.stringify(board)), now: CUP_DAY }).app.job("make-paper");

  const [{ prompt }] = requests;
  expect(prompt).toContain("Holstein Kiel v FC Cologne");
  expect(prompt).not.toContain("Bayern Munich");
  expect(prompt).not.toContain("Darmstadt");
});

test("a league whose scoreboard fails leaves the other leagues' games, and the job says which failed", async () => {
  const { feeds } = recordedFeeds();
  const cupDown: typeof feeds.get = async (url) =>
    url.includes("/ger.dfb_pokal/") ? new Response("Service unavailable", { status: 503 })
      : new URL(url).hostname === ESPN ? new Response(scoreboard("finland-women")) : feeds.get(url);
  const { app, output } = build({ engine: picking({ id: "401916358", reason: "England away" }), feeds: { ...feeds, get: cupDown }, now: CUP_DAY });
  expect(await app.job("make-paper")).toBe(0);

  expect(plain((await page(app)).html)).toContain("19:00 Ukraine – England");
  expect(output()).toContain("Football: some scoreboards failed (ger.dfb_pokal 20261130: HTTP 503; ger.dfb_pokal 20261201: HTTP 503)");
});

test("a fixture in the prompt says where in its competition the game stands", async () => {
  const { engine, requests } = fakeEngine();
  await build({ engine, feeds: espnAnswers(scoreboard("second-leg")), now: new Date("2026-05-06T03:40:00Z") }).app.job("make-paper");

  expect(requests[0]!.prompt).toContain(
    "[401862895] 22:00 Bayern Munich v Paris Saint-Germain (UEFA Champions League, Semifinals; 2nd Leg - Paris Saint-Germain advance 6-5 on aggregate)",
  );
});

// Last night's scores: the next paper reads the final scores of the games the paper before it picked.

const EMPTY_BOARD = JSON.stringify({ leagues: [], events: [] });
/** ESPN answering each day's scoreboard (`YYYYMMDD`) with a recording, every league alike; other days have no games. */
function espnByDay(boards: Record<string, string>, change: (url: string) => Response | undefined = () => undefined) {
  const { feeds } = recordedFeeds();
  const get: typeof feeds.get = async (url) =>
    new URL(url).hostname !== ESPN ? feeds.get(url) : change(url) ?? new Response(boards[new URL(url).searchParams.get("dates") ?? ""] ?? EMPTY_BOARD);
  return { ...feeds, get };
}

/** 06:40 in Helsinki on `day`, in November or December. */
const morningOf = (day: string) => new Date(`${day}T04:40:00Z`);

/** Makes a paper on each day in turn, in one database, and gives the last one's page and job output. */
async function papersOn(
  days: { day: string; at?: Date; picks?: PickAnswer[]; feeds: ReturnType<typeof espnByDay>; job?: "make-paper" | "dry-run" }[],
  db = new Database(":memory:"),
) {
  let last = { text: "", output: "" };
  for (const { day, at, picks = [], feeds, job = "make-paper" } of days) {
    const { app, output } = build({ db, engine: picking(...picks), feeds, now: at ?? morningOf(day) });
    expect(await app.job(job)).toBe(0);
    last = { text: plain((await page(app)).html), output: output() };
  }
  return last;
}

test("the next paper shows the final scores of the games the paper before picked", async () => {
  const feeds = espnByDay({ "20261129": scoreboard("final") });
  const { text } = await papersOn([
    { day: "2026-11-29", picks: [{ id: "401878753", reason: "1st vs 2nd" }], feeds },
    { day: "2026-11-30", feeds },
  ]);

  expect(text).toContain("Yesterday Arsenal 2–2 Manchester City English Premier League");
  expect(text).not.toContain("Everton");
});

test("Finland's men's game of the day before shows its score though the paper before didn't pick it", async () => {
  const { text } = await papersOn([
    { day: "2026-11-15", feeds: recordedFeeds({ down: [ESPN] }).feeds as ReturnType<typeof espnByDay> },
    { day: "2026-11-16", feeds: espnByDay({ "20261115": scoreboard("finland-men") }) },
  ]);

  expect(text).toContain("Football Yesterday Finland 7–2 San Marino UEFA Nations League");
  expect(text).not.toContain("England");
});

test("after a day without a paper no scores show, not even Finland's", async () => {
  const feeds = espnByDay({ "20261115": scoreboard("finland-men") });
  const { text, output } = await papersOn([
    { day: "2026-11-14", feeds },
    { day: "2026-11-16", feeds },
  ]);

  expect(text).not.toContain("San Marino");
  expect(text).not.toContain("Football");
  expect(output).not.toContain("Football");
});

test("with neither games today nor scores from the picks before, the widget is still absent", async () => {
  const feeds = espnByDay({ "20261129": scoreboard("final") });
  const { text } = await papersOn([
    { day: "2026-11-29", feeds },
    { day: "2026-11-30", feeds },
  ]);

  expect(text).not.toContain("Football");
  expect(text).not.toContain("Arsenal");
});

/** The German Cup's games of 1.12.2026, moved to `day` so they're on a day after a recorded result. */
const cupGamesOn = (day: string) => scoreboard("scheduled").replaceAll("2026-12-01", day);

test("when yesterday's scoreboard of a picked game fails, the scores are left out with a note and today's games still show", async () => {
  const unavailable = () => new Response("Service unavailable", { status: 503 });
  const { text, output } = await papersOn([
    { day: "2026-11-29", picks: [{ id: "401878753", reason: "1st vs 2nd" }], feeds: espnByDay({ "20261129": scoreboard("final") }) },
    {
      day: "2026-11-30", picks: [{ id: "401932935", reason: "Holders at home" }],
      feeds: espnByDay({ "20261130": cupGamesOn("2026-11-30") }, (url) => (url.includes("/eng.1/") && !url.endsWith("20261130") ? unavailable() : undefined)),
    },
  ]);

  expect(text).toContain("Football today 21:45 Bayern Munich – Hertha Berlin German Cup Holders at home Yesterday Some of yesterday's scores couldn't be read.");
  expect(text).not.toContain("Arsenal");
  expect(output).toContain("Football: some scoreboards failed (eng.1 20261128: HTTP 503; eng.1 20261129: HTTP 503)");
});

test("a game settled on penalties shows the shootout after its score", async () => {
  const feeds = espnByDay({ "20260329": scoreboard("penalties") });
  const { text } = await papersOn([
    { day: "2026-03-30", at: new Date("2026-03-30T03:40:00Z"), feeds },
    { day: "2026-03-31", at: new Date("2026-03-31T03:40:00Z"), feeds },
  ]);

  expect(text).toContain("Yesterday Cape Verde 1–1 Finland (4–2 pens) International Friendly");
});

test("the dry-run prints last night's scores after the day's games", async () => {
  const feeds = espnByDay({ "20261129": scoreboard("final"), "20261130": cupGamesOn("2026-11-30") });
  const { output } = await papersOn([
    { day: "2026-11-29", picks: [{ id: "401878753", reason: "1st vs 2nd" }, { id: "401879229", reason: "Merseyside derby" }], feeds },
    { day: "2026-11-30", picks: [{ id: "401932935", reason: "Holders at home" }], feeds, job: "dry-run" },
  ]);

  expect(output).toContain(
    "Football today:\n  21:45 Bayern Munich v Hertha Berlin (German Cup, Round of 16): Holders at home\n" +
      "Football yesterday:\n  Everton 1–1 Liverpool (English Premier League)\n  Arsenal 2–2 Manchester City (English Premier League)",
  );
});

test("an archived paper shows the scores it had, and the next day's paper doesn't show them again", async () => {
  const db = new Database(":memory:");
  const feeds = espnByDay({ "20261129": scoreboard("final") });
  await papersOn([
    { day: "2026-11-29", picks: [{ id: "401878753", reason: "1st vs 2nd" }], feeds },
    { day: "2026-11-30", feeds },
  ], db);
  const { text } = await papersOn([{ day: "2026-12-01", feeds: recordedFeeds({ down: [ESPN] }).feeds as ReturnType<typeof espnByDay> }], db);
  expect(text).not.toContain("Arsenal");

  const archived = plain((await page(build({ db, now: morningOf("2026-12-01") }).app, "/archive/2026-11-30")).html);
  expect(archived).toContain("Yesterday Arsenal 2–2 Manchester City English Premier League");
  expect(archived).toContain("football fixtures from ESPN");
});

test("a game decided in extra time says so after its score", async () => {
  const board = JSON.parse(scoreboard("final"));
  board.events.find((e: { id: string }) => e.id === "401878753").status.type = { name: "STATUS_FINAL_AET", state: "post", completed: true, detail: "AET" };
  const feeds = espnByDay({ "20261129": JSON.stringify(board) });
  const { text } = await papersOn([
    { day: "2026-11-29", picks: [{ id: "401878753", reason: "1st vs 2nd" }], feeds },
    { day: "2026-11-30", feeds },
  ]);

  expect(text).toContain("Yesterday Arsenal 2–2 Manchester City (a.e.t.) English Premier League");
});

// Veikkausliiga, which ESPN doesn't have, comes from veikkausliiga.com's match list: the whole season on one page.

const VEIKKAUSLIIGA = "www.veikkausliiga.com";
/** 06:40 in Helsinki on Sunday 8.11.2026, the day of the recorded Veikkausliiga round. */
const LEAGUE_DAY = morningOf("2026-11-08");

test("Veikkausliiga's games are among the fixtures Claude picks from, with ids of their own, read from the season's match list", async () => {
  const { feeds, requested } = recordedFeeds();
  const { engine, requests } = fakeEngine();
  await build({ engine, feeds, now: LEAGUE_DAY }).app.job("make-paper");

  expect(requests[0]!.prompt).toContain("[veikkausliiga-4353558] 15:00 HJK v AC Oulu (Veikkausliiga)");
  expect(requests[0]!.prompt).toContain("[veikkausliiga-4353569] 15:00 KuPS v FC Inter (Veikkausliiga)");
  expect(requests[0]!.prompt).not.toContain("FC Inter v VPS");
  expect(requested).toContain("https://www.veikkausliiga.com/tilastot/2026/veikkausliiga/ottelut/?group=0");
});

test("a picked Veikkausliiga game shows with veikkausliiga.com credited, and its final score the next morning", async () => {
  const feeds = espnByDay({});
  const picked = await papersOn([{ day: "2026-11-08", picks: [{ id: "veikkausliiga-4353558", reason: "Title decider" }], feeds }]);
  expect(picked.text).toContain("Football today 15:00 HJK – AC Oulu Veikkausliiga Title decider");
  expect(picked.text).toContain("Veikkausliiga from veikkausliiga.com");

  const { text } = await papersOn([
    { day: "2026-11-08", picks: [{ id: "veikkausliiga-4353558", reason: "Title decider" }], feeds },
    { day: "2026-11-09", feeds },
  ]);
  expect(text).toContain("Yesterday HJK 3–3 AC Oulu Veikkausliiga");
  expect(text).not.toContain("KuPS");
  expect(text).toContain("Veikkausliiga from veikkausliiga.com");
  expect(text).not.toContain("football fixtures from ESPN");
});

test("when veikkausliiga.com fails, ESPN's games are still there to pick and show, and the job says Veikkausliiga failed", async () => {
  const { engine, requests } = fakeEngine(recordedRun((run) => Object.assign(run.output as object, { picks: [{ id: "401932935", reason: "Holders at home" }] })));
  const { app, output } = build({ engine, feeds: recordedFeeds({ answers: { [ESPN]: scoreboard("scheduled") }, down: [VEIKKAUSLIIGA] }).feeds, now: CUP_DAY });
  expect(await app.job("make-paper")).toBe(0);

  expect(requests[0]!.prompt).toContain("[401932935] 21:45 Bayern Munich v Hertha Berlin");
  expect(plain((await page(app)).html)).toContain("Football today 21:45 Bayern Munich – Hertha Berlin German Cup Holders at home");
  expect(output()).toContain("Football: Veikkausliiga failed (veikkausliiga.com: HTTP 503)");
});

test("when every ESPN scoreboard fails, Veikkausliiga's games are still there to pick and show, and the job says ESPN failed", async () => {
  const { engine, requests } = fakeEngine(recordedRun((run) => Object.assign(run.output as object, { picks: [{ id: "veikkausliiga-4353558", reason: "Title decider" }] })));
  const { app, output } = build({ engine, feeds: recordedFeeds({ down: [ESPN] }).feeds, now: LEAGUE_DAY });
  expect(await app.job("make-paper")).toBe(0);

  expect(requests[0]!.prompt).toContain("[veikkausliiga-4353558] 15:00 HJK v AC Oulu (Veikkausliiga)");
  const text = plain((await page(app)).html);
  expect(text).toContain("Football today 15:00 HJK – AC Oulu Veikkausliiga Title decider");
  expect(text).not.toContain("No fixtures this morning");
  expect(output()).toContain("Football: ESPN failed (HTTP 503)");
  expect(output()).not.toContain("Football failed");
});

test("when veikkausliiga.com fails the morning after a Veikkausliiga pick, its score is left out with a note", async () => {
  const { feeds } = recordedFeeds({ down: [VEIKKAUSLIIGA] });
  const { text } = await papersOn([
    { day: "2026-11-08", picks: [{ id: "veikkausliiga-4353558", reason: "Title decider" }], feeds: espnByDay({}) },
    { day: "2026-11-09", feeds: { ...feeds, get: async (url) => (new URL(url).hostname === ESPN ? new Response(EMPTY_BOARD) : feeds.get(url)) } },
  ]);

  expect(text).toContain("Football Yesterday Some of yesterday's scores couldn't be read.");
  expect(text).not.toContain("HJK");
});

const LIIGA_PAGE = readFileSync(new URL("./fixtures/feeds/veikkausliiga-ottelut-2026.html", import.meta.url), "utf8");
/** The recorded match list with game `id`'s row changed by `edit`. */
function liigaPageWith(id: string, edit: (row: string) => string) {
  const row = LIIGA_PAGE.match(new RegExp(`<tr[^>]*>(?:(?!</tr>)[\\s\\S])*/ottelut/${id}/[\\s\\S]*?</tr>`))![0];
  return LIIGA_PAGE.replace(row, edit(row));
}
/** The recorded feeds, with ESPN's scoreboards empty and veikkausliiga.com answering `body`. */
const liigaAnswers = (body: string) => recordedFeeds({ answers: { [ESPN]: EMPTY_BOARD, [VEIKKAUSLIIGA]: body } }).feeds as ReturnType<typeof espnByDay>;

test("a Veikkausliiga kickoff is read as Finnish time, summer or winter, wherever the app runs", async () => {
  process.env.TZ = "UTC";
  try {
    const summer = fakeEngine();
    await build({ engine: summer.engine, feeds: liigaAnswers(LIIGA_PAGE), now: new Date("2026-04-04T04:40:00Z") }).app.job("make-paper");
    expect(summer.requests[0]!.prompt).toContain("[veikkausliiga-4036852] 10:00 FC Inter v VPS (Veikkausliiga)");

    const winter = fakeEngine();
    await build({ engine: winter.engine, feeds: liigaAnswers(LIIGA_PAGE), now: new Date("2026-11-08T05:40:00Z") }).app.job("make-paper");
    expect(winter.requests[0]!.prompt).toContain("[veikkausliiga-4353558] 13:00 HJK v AC Oulu (Veikkausliiga)");
  } finally {
    process.env.TZ = "Europe/Helsinki";
  }
});

test("a Veikkausliiga game with no score the next morning isn't finished: no score shows, and nothing is missing", async () => {
  const unplayed = liigaPageWith("4353558", (row) => row.replace("<span>3 &mdash; 3</span>", "<span> - </span>"));
  const { text } = await papersOn([
    { day: "2026-11-08", picks: [{ id: "veikkausliiga-4353558", reason: "Title decider" }], feeds: liigaAnswers(unplayed) },
    { day: "2026-11-09", feeds: liigaAnswers(unplayed) },
  ]);

  expect(text).not.toContain("HJK");
  expect(text).not.toContain("couldn't be read");
});

test("a Veikkausliiga score counts as final only once 2 h 15 min have passed since kickoff", async () => {
  const late = liigaPageWith("4353558", (row) => row.replaceAll("15:00", "23:00"));
  const nightAfter = (at: string) =>
    papersOn([
      { day: "2026-11-08", picks: [{ id: "veikkausliiga-4353558", reason: "Title decider" }], feeds: liigaAnswers(late) },
      { day: "2026-11-09", at: new Date(at), feeds: liigaAnswers(late) },
    ]);

  // 23:00 + 2 h 15 min is 01:15 in Helsinki on 9.11, 23:15Z on 8.11.
  expect((await nightAfter("2026-11-08T23:10:00Z")).text).not.toContain("HJK");
  expect((await nightAfter("2026-11-08T23:20:00Z")).text).toContain("Yesterday HJK 3–3 AC Oulu Veikkausliiga");
});

test("a Veikkausliiga game with no kickoff time yet is left out, and the rest of the round is still there", async () => {
  const untimed = liigaPageWith("4353569", (row) => row.replace(/(<td class="desktop-only align-center">)\s*\d{1,2}:\d{2}\s*(<\/td>)/, "$1$2"));
  const { engine, requests } = fakeEngine();
  const { app, output } = build({ engine, feeds: liigaAnswers(untimed), now: LEAGUE_DAY });
  expect(await app.job("make-paper")).toBe(0);

  expect(requests[0]!.prompt).toContain("[veikkausliiga-4353558] 15:00 HJK v AC Oulu (Veikkausliiga)");
  expect(requests[0]!.prompt).not.toContain("KuPS v FC Inter");
  expect(output()).not.toContain("Veikkausliiga failed");
});

test("before the season's match list is published, there are no Veikkausliiga games and nothing failed", async () => {
  const { feeds } = recordedFeeds({ answers: { [ESPN]: scoreboard("scheduled") } });
  const unpublished: typeof feeds.get = async (url) =>
    new URL(url).hostname === VEIKKAUSLIIGA ? new Response("Not found", { status: 404 }) : feeds.get(url);
  const { engine, requests } = fakeEngine();
  const { app, output } = build({ engine, feeds: { ...feeds, get: unpublished }, now: new Date("2027-01-05T04:40:00Z") });
  expect(await app.job("make-paper")).toBe(0);

  expect(requests[0]!.prompt).not.toContain("(Veikkausliiga)");
  expect(output()).not.toContain("Veikkausliiga failed");
});

test("a match list that doesn't read as expected is a Veikkausliiga failure saying why, and ESPN's games are still there", async () => {
  const changed = {
    "<html><body><p>Huoltokatko</p></body></html>": "the match list has no games table",
    [LIIGA_PAGE.replace(/<tbody>[\s\S]*<\/tbody>/, "<tbody></tbody>")]: "the match list has no games",
    [liigaPageWith("4353565", (row) => row.replace(/<a href="\/tilastot[^"]*\/4353565\/">[^<]*<\/a>/, "IF Gnistan - VPS"))]: "game 4 of the match list couldn't be read",
  };
  for (const [body, why] of Object.entries(changed)) {
    const { engine, requests } = fakeEngine();
    const { app, output } = build({ engine, feeds: recordedFeeds({ answers: { [ESPN]: scoreboard("scheduled"), [VEIKKAUSLIIGA]: body } }).feeds, now: CUP_DAY });
    expect(await app.job("make-paper")).toBe(0);

    expect(requests[0]!.prompt).toContain("[401932935] 21:45 Bayern Munich v Hertha Berlin");
    expect(output()).toContain(`Football: Veikkausliiga failed (veikkausliiga.com: ${why})`);
  }
});
