import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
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

  const figure = "Northfield 1…5 °C cloudy, dry, wind up to 6 m/s, gusts 11 m/s";
  expect(text).toContain(figure);
  expect(text.indexOf(figure)).toBeLessThan(text.indexOf("Must-know"));
  expect(lines).toContain("Northfield today: 1…5 °C, cloudy, dry, wind up to 6 m/s, gusts 11 m/s.");
});

test("the paper gives today's spot price range, average and dearest hours from sahkotin.fi", async () => {
  const { text, lines } = await paperWith();

  const figure = "Electricity 12.68 c/kWh average, incl. VAT 7.31–18.82, dearest 01–02 and 17–20";
  expect(text).toContain(figure);
  expect(text.indexOf(figure)).toBeLessThan(text.indexOf("Must-know"));
  expect(lines).toContain("Spot price today: 7.31–18.82 c/kWh incl. VAT, average 12.68, dearest 01–02 and 17–20.");
});

test("the Markets strip gives each index at the previous close from Yahoo, and EUR/USD from the ECB", async () => {
  const { text, lines } = await paperWith();

  const figure = "OMXH25 +1.08% S&P 500 +1.60% Nasdaq +2.31% STOXX 600 +1.08% EUR/USD −0.16%";
  expect(text).toContain(figure);
  expect(text.indexOf(figure)).toBeLessThan(text.indexOf("Must-know"));
  expect(lines).toContain(
    "Markets at the close on Friday 27 November: OMX Helsinki 25 6,059.73 +1.08% · S&P 500 7,297.49 +1.60% · " +
      "Nasdaq 24,129.50 +2.31% · STOXX 600 643.85 +1.08% · EUR/USD 1.0957 -0.16% (ECB)",
  );
});

test("the Markets figure says which way Helsinki's index went", async () => {
  const { app } = build({ feeds: recordedFeeds().feeds, now: FEEDS_MORNING });
  await app.job("make-paper");

  expect((await page(app)).html).toContain('<strong class="up">+1.08%</strong>');
});

test("the footer credits the sources the lines came from", async () => {
  const { text } = await paperWith();

  expect(text).toContain(
    "Data: weather from the Finnish Meteorological Institute (CC BY 4.0) · spot price from Nord Pool via sahkotin.fi · " +
      "indices from Yahoo Finance · EUR/USD from the European Central Bank's euro reference rate",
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

  expect(text).toContain("Electricity — No prices this morning.");
  expect(text).not.toContain("c/kWh");
  expect(text).toContain("Northfield 1…5 °C");
  expect(text).toContain("OMXH25 +1.08%");
  expect(text).toContain("Probe returns its first close-up images of the outer moon");
  expect(text).not.toContain("Nord Pool");
  expect(output).toContain("Spot price failed (sahkotin.fi: HTTP 503; spot-hinta.fi: HTTP 503)");
});

test("when every feed fails, each line says so and the paper is still made", async () => {
  const { feeds } = recordedFeeds();
  const { text } = await paperWith({ ...feeds, get: async () => Promise.reject(new Error("network down")) });

  expect(text).toContain(
    "Weather — No forecast this morning. Electricity — No prices this morning. Markets — No figures this morning. Must-know",
  );
  expect(text).not.toContain("Data:");
});

test("an index feed that fails leaves EUR/USD in the Markets strip and says the indices are missing", async () => {
  const { text, lines } = await paperWith(recordedFeeds({ down: ["query1.finance.yahoo.com", "quote.cnbc.com"] }).feeds);

  expect(text).toContain("EUR/USD −0.16% No index figures this morning");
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

  expect(text).toContain("Weather — No forecast this morning.");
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
  expect(text).toContain("OMXH25 (26 Nov) +2.18% S&P 500 −0.25% (25 Nov) Nasdaq −0.62% (25 Nov) STOXX 600 +1.75% (26 Nov) EUR/USD −0.16%");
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

test("a paper saved before the row of figures shows its Feed lines in full", async () => {
  const db = new Database(":memory:");
  const { app } = build({ db, feeds: recordedFeeds().feeds, now: FEEDS_MORNING });
  await app.job("make-paper");
  // Papers made before the short forms kept only each line's text and credits.
  const { json } = db.query("SELECT json FROM feed_lines").get() as { json: string };
  const lines = JSON.parse(json);
  for (const line of Object.values(lines) as { brief?: unknown }[]) delete line.brief;
  db.run("UPDATE feed_lines SET json = ?", [JSON.stringify(lines)]);

  const text = plain((await page(app)).html);
  expect(text).toContain("Northfield today: 1…5 °C, cloudy, dry, wind up to 6 m/s, gusts 11 m/s.");
  expect(text).toContain("Spot price today: 7.31–18.82 c/kWh incl. VAT, average 12.68, dearest 01–02 and 17–20.");
});
