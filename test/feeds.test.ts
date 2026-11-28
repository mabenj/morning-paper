import { afterAll, beforeAll, expect, test } from "bun:test";
import { build, FEEDS_MORNING, page, plain, recordedFeeds } from "./helpers";

// The recordings are for a Finnish morning, so these tests read the clock in Helsinki time.
const zone = process.env.TZ;
beforeAll(() => void (process.env.TZ = "Europe/Helsinki"));
afterAll(() => void (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));

async function paperWith(feeds = recordedFeeds().feeds, now = FEEDS_MORNING) {
  const { app, output } = build({ feeds, now });
  expect(await app.job("make-paper")).toBe(0);
  return { text: plain((await page(app)).html), output: output() };
}

test("the paper opens with today's weather from FMI, above the Must-know items", async () => {
  const { text } = await paperWith();

  const line = "Northfield today: 1…5 °C, cloudy, dry, wind up to 6 m/s, gusts 11 m/s.";
  expect(text).toContain(line);
  expect(text.indexOf(line)).toBeLessThan(text.indexOf("Must-know"));
});

test("the paper gives today's spot price range, average and dearest hours from sahkotin.fi", async () => {
  const { text } = await paperWith();

  const line = "Spot price today: 7.31–18.82 c/kWh incl. VAT, average 12.68, dearest 01–02 and 17–20.";
  expect(text).toContain(line);
  expect(text.indexOf(line)).toBeLessThan(text.indexOf("Must-know"));
});

test("the Markets strip gives each index at the previous close from Yahoo, and EUR/USD from the ECB", async () => {
  const { text } = await paperWith();

  const line =
    "Markets at the close on Friday 27 November: OMX Helsinki 25 6,059.73 +1.08% · S&P 500 7,297.49 +1.60% · " +
    "Nasdaq 24,129.50 +2.31% · STOXX 600 643.85 +1.08% · EUR/USD 1.0957 -0.16% (ECB)";
  expect(text).toContain(line);
  expect(text.indexOf(line)).toBeLessThan(text.indexOf("Must-know"));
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
  const { text } = await paperWith(recordedFeeds({ down: [down] }).feeds);

  expect(text).toContain(line);
  expect(text).toContain(credit);
});
