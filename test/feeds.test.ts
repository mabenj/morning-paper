import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { precipitation } from "../src/page";
import { build, fakeEngine, FEEDS_MORNING, page, plain, recordedFeeds } from "./helpers";

// The recordings are for a Finnish morning, so these tests read the clock in Helsinki time.
const zone = process.env.TZ;
beforeAll(() => void (process.env.TZ = "Europe/Helsinki"));
afterAll(() => void (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));

/** Makes the paper: `text` is its page as a reader sees it, `lines` its Feed lines in full, as the dry-run prints them. */
async function paperWith(feeds = recordedFeeds().feeds, now = FEEDS_MORNING) {
  const { app, output } = build({ feeds, now });
  expect(await app.job("dry-run")).toBe(0);
  const lines = output();
  expect(await app.job("make-paper")).toBe(0);
  return { text: plain((await page(app)).html), lines, output: output() };
}

test("the paper opens with today's weather from FMI, above the Must-know items", async () => {
  const { text, lines } = await paperWith();

  // Now (06:40) it's 2°; the day's steps, when it rains or snows, and the daylight follow.
  const widget = "Weather 2° Northfield · Cloudy H 5° L 1° · wind up to 6 m/s Dry all day 06 2° 09 1° 12 3° 15 4° 18 4° 21 4° Sun 09:03–15:23 · 6 h 20 min, 4 min shorter";
  expect(text).toContain(widget.replace("Weather ", ""));
  expect(text.indexOf("Northfield · Cloudy")).toBeLessThan(text.indexOf("Must-know"));
  expect(lines).toContain("Northfield today: 1…5 °C, cloudy, dry, wind up to 6 m/s, gusts 11 m/s.");
});

test("the roads around the place come from Fintraffic, and poor roads stand out", async () => {
  const normal = await paperWith();
  expect(normal.text).toContain("Roads normal");
  expect(normal.lines).toContain("Roads around Northfield: normal.");

  const poor = { forecastSections: [{ forecasts: [
    { time: "2026-11-29T04:00:00Z", overallRoadCondition: "NORMAL_CONDITION", roadCondition: "DRY" },
    { time: "2026-11-29T13:00:00Z", overallRoadCondition: "POOR_CONDITION", roadCondition: "ICE" },
    { time: "2026-11-29T15:00:00Z", overallRoadCondition: "POOR_CONDITION", roadCondition: "ICE" },
    { time: "2026-11-29T17:00:00Z", overallRoadCondition: "POOR_CONDITION", roadCondition: "WET_SALTY" },
  ] }] };
  const { app } = build({ feeds: recordedFeeds({ answers: { "tie.digitraffic.fi": JSON.stringify(poor) } }).feeds, now: FEEDS_MORNING });
  expect(await app.job("dry-run")).toBe(0);
  await app.job("make-paper");
  const { html } = await page(app);
  expect(html).toContain('<span class="bad">');
  expect(plain(html)).toContain("Roads poor from 15, ice");
});

test("the weather says when rain or snow comes", () => {
  const day = (wet: Record<number, number>, sky = "light snow") =>
    Array.from({ length: 18 }, (_, i) => ({ hour: 6 + i, temp: 0, precip: wet[6 + i] ?? 0, sky: wet[6 + i] ? sky : "cloudy" }));
  expect(precipitation(day({}))).toBe("Dry all day");
  expect(precipitation(day({ 15: 1, 16: 1.2, 20: 0.6, 23: 0.4 }))).toBe("Snow from 15, about 3 mm");
  expect(precipitation(day({ 6: 0.5, 7: 0.3, 10: 0.2 }, "light rain"))).toBe("Rain until 11, about 1 mm");
  expect(precipitation(day({ 9: 2, 12: 2 }, "sleet"))).toBe("Sleet 09–13, about 4 mm");
});

test("the electricity widget charts the day's prices from sahkotin.fi, with its average and the dearest hours", async () => {
  const { app } = build({ feeds: recordedFeeds().feeds, now: FEEDS_MORNING });
  await app.job("dry-run");
  await app.job("make-paper");
  const { html } = await page(app);

  expect(plain(html)).toContain("Electricity today 12.68 c/kWh average");
  expect(html.match(/<rect /g)).toHaveLength(96);
  // The dearest hours, 01–02 and 17–20, are four hours of four quarters each.
  expect(html.match(/<rect [^>]*class="dear"/g)).toHaveLength(16);
  // Now is the 06:30 quarter.
  expect(html.match(/<rect [^>]*class="now"/g)).toHaveLength(1);
});

test("the dry-run gives the spot price range, average and dearest hours", async () => {
  const { lines } = await paperWith();
  expect(lines).toContain("Spot price today: 7.31–18.82 c/kWh incl. VAT, average 12.68, dearest 01–02 and 17–20.");
});

test("the chart goes below zero for negative prices", async () => {
  const prices = Array.from({ length: 96 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 10, 28, 22) + i * 15 * 60000).toISOString(),
    value: i < 48 ? -2.5 : 4,
  }));
  const { app } = build({ feeds: recordedFeeds({ answers: { "sahkotin.fi": JSON.stringify({ prices }) } }).feeds, now: FEEDS_MORNING });
  await app.job("make-paper");

  const text = plain((await page(app)).html);
  expect(text).toContain("Electricity today 0.75 c/kWh average 5 2.5 0 −5");
});

test("the Markets widget gives each index's change at the previous close from Yahoo, and EUR/USD's from the ECB", async () => {
  const { text, lines } = await paperWith();

  const widget = "Markets At the close, Fri 27 Nov OMX Helsinki 25 +1.08% S&P 500 +1.60% Nasdaq +2.31% STOXX 600 +1.08% EUR/USD ECB −0.16%";
  expect(text).toContain(widget);
  expect(text.indexOf(widget)).toBeLessThan(text.indexOf("Must-know"));
  // The page gives the trend only; the closes are in the line.
  expect(text).not.toContain("6,059.73");
  expect(lines).toContain(
    "Markets at the close on Friday 27 November: OMX Helsinki 25 6,059.73 +1.08% · S&P 500 7,297.49 +1.60% · " +
      "Nasdaq 24,129.50 +2.31% · STOXX 600 643.85 +1.08% · EUR/USD 1.0957 -0.16% (ECB)",
  );
});

test("each Markets figure says which way it went", async () => {
  const { app } = build({ feeds: recordedFeeds().feeds, now: FEEDS_MORNING });
  await app.job("make-paper");

  const { html } = await page(app);
  expect(html).toContain('<strong class="up">+1.08%</strong>');
  expect(html).toContain('<strong class="down">−0.16%</strong>');
});

test("the footer credits the sources the lines came from", async () => {
  const { text } = await paperWith();

  expect(text).toContain(
    "Data: weather from the Finnish Meteorological Institute (CC BY 4.0) · spot price from Nord Pool via sahkotin.fi · " +
      "indices from Yahoo Finance · EUR/USD from the European Central Bank's euro reference rate · " +
      "road conditions from Fintraffic / digitraffic.fi (CC BY 4.0)",
  );
});

test.each([
  {
    down: "opendata.fmi.fi",
    line: "Northfield today: 1…5 °C, cloudy, dry, wind up to 7 m/s.",
    credit: "weather from MET Norway (CC BY 4.0)",
  },
  {
    down: "sahkotin.fi",
    line: "Spot price today: 7.31–18.82 c/kWh incl. VAT, average 12.68, dearest 01–02 and 17–20.",
    credit: "spot price from Nord Pool via spot-hinta.fi",
  },
  {
    down: "query1.finance.yahoo.com",
    line: "OMX Helsinki 25 6,059.73 +1.08% · S&P 500 7,297.49 +1.60% · Nasdaq 24,129.50 +2.31% · STOXX 600 643.85 +1.08%",
    credit: "indices from CNBC",
  },
  {
    down: "data-api.ecb.europa.eu",
    line: "STOXX 600 643.85 +1.08% · EUR/USD 1.0972 +0.02%",
    credit: "EUR/USD from Yahoo Finance",
  },
])("when $down is down, the line comes from its backup and credits it", async ({ down, line, credit }) => {
  const { text, lines } = await paperWith(recordedFeeds({ down: [down] }).feeds);

  expect(lines).toContain(line);
  expect(text).toContain(credit);
});

test("a feed whose sources all fail leaves only its own line out, says so, and the paper is still made", async () => {
  const { text, output } = await paperWith(recordedFeeds({ down: ["sahkotin.fi", "api.spot-hinta.fi"] }).feeds);

  expect(text).toContain("Electricity today No prices this morning.");
  expect(text).not.toContain("c/kWh");
  expect(text).toContain("Northfield · Cloudy");
  expect(text).toContain("OMX Helsinki 25 +1.08%");
  expect(text).toContain("Probe returns its first close-up images of the outer moon");
  expect(text).not.toContain("Nord Pool");
  expect(output).toContain("Spot price failed (sahkotin.fi: HTTP 503; spot-hinta.fi: HTTP 503)");
});

test("when every feed fails, each line says so and the paper is still made", async () => {
  const { feeds } = recordedFeeds();
  const { text } = await paperWith({ ...feeds, get: async () => Promise.reject(new Error("network down")) });

  expect(text).toContain("Weather No forecast this morning. Electricity today No prices this morning. Markets No figures this morning. Football today No fixtures this morning. Must-know");
  expect(text).not.toContain("Roads");
  expect(text).not.toContain("Data:");
});

test("an index feed that fails leaves EUR/USD in the Markets strip and says the indices are missing", async () => {
  const { text, lines } = await paperWith(recordedFeeds({ down: ["query1.finance.yahoo.com", "quote.cnbc.com"] }).feeds);

  expect(text).toContain("Markets At the close, Fri 27 Nov EUR/USD ECB −0.16% No index figures this morning");
  expect(lines).toContain("Markets at the close on Friday 27 November: EUR/USD 1.0957 -0.16% (ECB); no index figures this morning");
});

test("FMI's error answer, which comes with HTTP 200, counts as a failure", async () => {
  const exception = `<?xml version="1.0"?><ExceptionReport><Exception exceptionCode="OperationParsingFailed"/></ExceptionReport>`;
  const { text, lines } = await paperWith(recordedFeeds({ answers: { "opendata.fmi.fi": exception } }).feeds);

  expect(lines).toContain("Northfield today: 1…5 °C, cloudy, dry, wind up to 7 m/s.");
  expect(text).toContain("weather from MET Norway");
});

test("a weather feed with no place set says so", async () => {
  const { feeds } = recordedFeeds();
  const { text, output } = await paperWith({ ...feeds, place: null });

  expect(text).toContain("Weather No forecast this morning.");
  expect(text).not.toContain("Roads");
  expect(output).toContain("Weather failed (no place set)");
});

test("a paper made while markets are open shows the last finished session, dated when it isn't the newest figure", async () => {
  // Friday 27.11 at 17:00 in Helsinki: Helsinki, Europe and New York are all still trading.
  // New York was shut on Thursday 26.11 for Thanksgiving, so its last close is Wednesday's.
  const { text, lines } = await paperWith(recordedFeeds().feeds, new Date("2026-11-27T15:00:00Z"));

  expect(lines).toContain(
    "Markets at the close on Friday 27 November: OMX Helsinki 25 5,994.73 +2.18% (26 Nov) · S&P 500 7,182.78 -0.25% (25 Nov) · " +
      "Nasdaq 23,585.80 -0.62% (25 Nov) · STOXX 600 636.98 +1.75% (26 Nov) · EUR/USD 1.0957 -0.16% (ECB)",
  );
  expect(text).toContain(
    "At the close, Fri 27 Nov OMX Helsinki 25 26 Nov +2.18% S&P 500 25 Nov −0.25% Nasdaq 25 Nov −0.62% STOXX 600 26 Nov +1.75% EUR/USD ECB −0.16%",
  );
});

test("no feed figure reaches Claude", async () => {
  const { engine, requests } = fakeEngine();
  const { app } = build({ engine, feeds: recordedFeeds().feeds, now: FEEDS_MORNING });
  await app.job("make-paper");

  const [{ prompt }] = requests;
  for (const figure of ["6,059.73", "6059.73", "1.0957", "18.82", "7.31", "c/kWh", "°C", "Northfield"]) expect(prompt).not.toContain(figure);
});

test("the dry-run prints the Feed lines with the paper", async () => {
  const { app, output } = build({ feeds: recordedFeeds().feeds, now: FEEDS_MORNING });

  expect(await app.job("dry-run")).toBe(0);
  expect(output()).toContain(
    "Northfield today: 1…5 °C, cloudy, dry, wind up to 6 m/s, gusts 11 m/s.\n" +
      "Spot price today: 7.31–18.82 c/kWh incl. VAT, average 12.68, dearest 01–02 and 17–20.\n" +
      "Markets at the close on Friday 27 November: OMX Helsinki 25 6,059.73 +1.08%",
  );
});

/** Makes a paper, then strips its saved Feed lines back to what an older paper kept. */
async function olderPaper(strip: (line: Record<string, unknown>) => void) {
  const db = new Database(":memory:");
  const { app } = build({ db, feeds: recordedFeeds().feeds, now: FEEDS_MORNING });
  await app.job("make-paper");
  const { json } = db.query("SELECT json FROM feed_lines").get() as { json: string };
  const lines = JSON.parse(json);
  delete lines.roads;
  delete lines.football;
  for (const line of Object.values(lines) as Record<string, unknown>[]) for (const key of ["day", "slots", "figures", "missing"]) delete line[key];
  for (const line of Object.values(lines) as Record<string, unknown>[]) strip(line);
  db.run("UPDATE feed_lines SET json = ?", [JSON.stringify(lines)]);
  return plain((await page(app)).html);
}

test("a paper saved before the widgets shows its row of figures", async () => {
  const text = await olderPaper(() => {});
  expect(text).toContain("Northfield 1…5 °C cloudy, dry, wind up to 6 m/s, gusts 11 m/s");
  expect(text).toContain("Electricity 12.68 c/kWh average, incl. VAT 7.31–18.82, dearest 01–02 and 17–20");
  expect(text).toContain("OMXH25 +1.08% S&P 500 +1.60% Nasdaq +2.31% STOXX 600 +1.08% EUR/USD −0.16%");
});

test("a paper saved before the row of figures shows its Feed lines in full", async () => {
  // Papers made before the short forms kept only each line's text and credits.
  const text = await olderPaper((line) => delete line.brief);
  expect(text).toContain("Northfield today: 1…5 °C, cloudy, dry, wind up to 6 m/s, gusts 11 m/s.");
  expect(text).toContain("Spot price today: 7.31–18.82 c/kWh incl. VAT, average 12.68, dearest 01–02 and 17–20.");
});

test("a past paper's weather shows the day's high, and its chart has no now", async () => {
  let now = FEEDS_MORNING;
  const { app } = build({ feeds: recordedFeeds().feeds, now: () => now });
  await app.job("make-paper");
  now = new Date("2026-11-30T05:00:00Z");

  const { html } = await page(app, "/archive/2026-11-29");
  expect(plain(html)).toContain("5° Northfield · Cloudy");
  expect(html).not.toContain('class="now"');
});
