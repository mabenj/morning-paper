// The data feeds behind the paper's opening lines: weather, spot price and the Markets strip.
// Figures go from the source's response to the line unchanged, apart from rounding for display,
// and never pass through Claude. Each feed tries its primary source, then its backup.
import type { Feeds } from "./app";

/** One opening line, and the credit its source asks for. */
export type FeedLine = { text: string; credits: string[] };
/** The opening lines; null is a feed that failed. */
export type FeedLines = { weather: FeedLine | null; spot: FeedLine | null; markets: FeedLine | null };

/** A source that fails throws; the message says why. `credit` is how the paper credits it. */
type Source<T> = { name: string; credit: string; read: () => Promise<T> };

async function firstOf<T>(sources: Source<T>[], problems: string[], feed: string) {
  const why: string[] = [];
  for (const source of sources) {
    try {
      return { value: await source.read(), credit: source.credit };
    } catch (error) {
      why.push(`${source.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  problems.push(`${feed} failed (${why.join("; ")})`);
  return null;
}

async function text(feeds: Feeds, url: string) {
  const response = await feeds.get(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}
const json = async (feeds: Feeds, url: string) => JSON.parse(await text(feeds, url));

/** A local wall-clock time on `day`'s date. */
const at = (day: Date, hour: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour);
const round = (n: number) => String(Math.round(n));

// ---- Weather ----------------------------------------------------------------------------

/** The day the weather line covers: 06:00 to 23:00 local time. */
const DAY_FROM = 6;
const DAY_TO = 23;

type Weather = { low: number; high: number; conditions: string; precipMm: number; windMs: number; gustMs: number | null };
type Hour = { time: Date; temp: number; precip: number; wind: number; gust: number | null; symbol: string };

/** FMI WeatherSymbol3 codes. */
const FMI_SYMBOLS: Record<number, string> = {
  1: "clear", 2: "partly cloudy", 3: "cloudy",
  21: "light showers", 22: "showers", 23: "heavy showers",
  31: "light rain", 32: "rain", 33: "heavy rain",
  41: "light snow showers", 42: "snow showers", 43: "heavy snow showers",
  51: "light snow", 52: "snow", 53: "heavy snow",
  61: "thundershowers", 62: "heavy thundershowers", 63: "thunder", 64: "heavy thunder",
  71: "light sleet showers", 72: "sleet showers", 73: "heavy sleet showers",
  81: "light sleet", 82: "sleet", 83: "heavy sleet",
  91: "haze", 92: "fog",
};

function summarise(hours: Hour[], wet: (symbol: string) => boolean): Weather {
  if (!hours.length) throw new Error("no forecast for today");
  const most = (symbols: string[]) => {
    const counts = new Map<string, number>();
    for (const s of symbols) counts.set(s, (counts.get(s) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const gusts = hours.flatMap((h) => (h.gust === null ? [] : [h.gust]));
  return {
    low: Math.min(...hours.map((h) => h.temp)),
    high: Math.max(...hours.map((h) => h.temp)),
    // Rain or snow anywhere in the day outweighs the commonest sky.
    conditions: most(hours.map((h) => h.symbol).filter(wet)) ?? most(hours.map((h) => h.symbol))!,
    precipMm: hours.reduce((sum, h) => sum + h.precip, 0),
    windMs: Math.max(...hours.map((h) => h.wind)),
    gustMs: gusts.length ? Math.max(...gusts) : null,
  };
}

const inDay = (day: Date) => (time: Date) => time >= at(day, DAY_FROM) && time <= at(day, DAY_TO);

async function fmiWeather(feeds: Feeds, lat: number, lon: number, day: Date): Promise<Weather> {
  const url =
    "https://opendata.fmi.fi/wfs?service=WFS&version=2.0.0&request=getFeature" +
    "&storedquery_id=fmi::forecast::edited::weather::scandinavia::point::simple" +
    `&latlon=${lat},${lon}&starttime=${at(day, DAY_FROM).toISOString()}&endtime=${at(day, DAY_TO).toISOString()}&timestep=60` +
    "&parameters=Temperature,Precipitation1h,PoP,WindSpeedMS,HourlyMaximumGust,WeatherSymbol3";
  const xml = await text(feeds, url);
  if (xml.includes("ExceptionReport")) throw new Error("FMI answered with an exception report");
  const byTime = new Map<string, Record<string, number>>();
  const element =
    /<BsWfs:Time>([^<]+)<\/BsWfs:Time>\s*<BsWfs:ParameterName>([^<]+)<\/BsWfs:ParameterName>\s*<BsWfs:ParameterValue>([^<]+)<\/BsWfs:ParameterValue>/g;
  for (const [, time, name, value] of xml.matchAll(element)) {
    const n = Number(value);
    if (Number.isNaN(n)) continue;
    byTime.set(time!, { ...byTime.get(time!), [name!]: n });
  }
  const hours: Hour[] = [];
  for (const [time, p] of byTime) {
    if (p.Temperature === undefined || p.WindSpeedMS === undefined || p.WeatherSymbol3 === undefined) continue;
    hours.push({
      time: new Date(time), temp: p.Temperature, precip: p.Precipitation1h ?? 0, wind: p.WindSpeedMS,
      gust: p.HourlyMaximumGust ?? null, symbol: FMI_SYMBOLS[p.WeatherSymbol3] ?? "unsettled",
    });
  }
  return summarise(hours.filter((h) => inDay(day)(h.time)), (s) => !["clear", "partly cloudy", "cloudy", "haze", "fog"].includes(s));
}

function weatherLine(place: string, w: Weather) {
  const precip = Math.round(w.precipMm * 10) / 10;
  return [
    `${place ? `${place} today` : "Today"}: ${round(w.low)}…${round(w.high)} °C`,
    w.conditions,
    precip ? `${precip} mm of precipitation` : "dry",
    `wind up to ${round(w.windMs)} m/s` + (w.gustMs === null ? "" : `, gusts ${round(w.gustMs)} m/s`),
  ].join(", ") + ".";
}

// ---- Spot price ---------------------------------------------------------------------------

/** How many of the day's dearest hours the line names. */
const DEAR_HOURS = 4;

/** 15-minute slots of today's Finnish day-ahead price, c/kWh incl. VAT. */
type Slot = { start: Date; cents: number };

async function sahkotin(feeds: Feeds, day: Date): Promise<Slot[]> {
  const start = at(day, 0).toISOString();
  const end = at(new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1), 0).toISOString();
  const body = await json(feeds, `https://sahkotin.fi/prices?quarter&fix&vat&start=${start}&end=${end}`);
  return (body.prices as { date: string; value: number }[]).map((p) => ({ start: new Date(p.date), cents: p.value }));
}

function spotLine(slots: Slot[]) {
  const prices = slots.map((s) => s.cents).filter((n) => typeof n === "number" && Number.isFinite(n));
  if (!prices.length || prices.length !== slots.length) throw new Error("no prices for today");
  const byHour = new Map<number, number[]>();
  for (const s of slots) byHour.set(s.start.getHours(), [...(byHour.get(s.start.getHours()) ?? []), s.cents]);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const dear = [...byHour]
    .map(([hour, list]) => ({ hour, mean: mean(list) }))
    .sort((a, b) => b.mean - a.mean)
    .slice(0, DEAR_HOURS)
    .map((h) => h.hour)
    .sort((a, b) => a - b);
  // Adjacent hours merge into one span: 17, 18 and 19 read as 17–20.
  const spans: [number, number][] = [];
  for (const hour of dear) {
    const last = spans.at(-1);
    if (last && last[1] === hour) last[1] = hour + 1;
    else spans.push([hour, hour + 1]);
  }
  const hh = (h: number) => String(h).padStart(2, "0");
  const named = spans.map(([from, to]) => `${hh(from)}–${hh(to)}`);
  const list = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0];
  const c = (n: number) => n.toFixed(2);
  return `Spot price today: ${c(Math.min(...prices))}–${c(Math.max(...prices))} c/kWh incl. VAT, average ${c(mean(prices))}, dearest ${list}.`;
}

// ---- Markets ------------------------------------------------------------------------------

/** One figure in the Markets strip: its close as text, the change from the close before, and the close's date. */
type Figure = { name: string; value: string; change: string; date: string; note?: string };

const INDICES = [
  { name: "OMX Helsinki 25", yahoo: "^OMXH25", cnbc: ".OMXH25" },
  { name: "S&P 500", yahoo: "^GSPC", cnbc: ".SPX" },
  { name: "Nasdaq", yahoo: "^IXIC", cnbc: ".IXIC" },
  { name: "STOXX 600", yahoo: "^STOXX", cnbc: ".STOXX" },
];

const percent = (last: number, before: number) => {
  const pct = (last / before - 1) * 100;
  const shown = Math.abs(pct).toFixed(2);
  return `${pct < 0 && shown !== "0.00" ? "-" : "+"}${shown}%`;
};
const dateIn = (time: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(time);

type Spark = {
  symbol: string;
  response: {
    meta: { exchangeTimezoneName: string; currentTradingPeriod?: { regular?: { start: number; end: number } } };
    timestamp: number[];
    indicators: { quote: { close: (number | null)[] }[] };
  }[];
};

/** Yahoo's daily closes for `symbols`, keyed by symbol: the last two finished sessions. */
async function yahooCloses(feeds: Feeds, symbols: string[], now: Date) {
  const url = `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${symbols.map(encodeURIComponent).join(",")}&range=5d&interval=1d`;
  const results = (await json(feeds, url)).spark.result as Spark[];
  const closes = new Map<string, { last: number; before: number; date: string }>();
  for (const { symbol, response } of results) {
    const chart = response[0];
    if (!chart) continue;
    const closesOf = chart.indicators.quote[0]?.close ?? [];
    let bars = chart.timestamp.map((t, i) => ({ t, close: closesOf[i] })).filter((b): b is { t: number; close: number } => typeof b.close === "number");
    // A session still trading isn't a close yet.
    const regular = chart.meta.currentTradingPeriod?.regular;
    const lastBar = bars.at(-1);
    if (regular && lastBar && lastBar.t >= regular.start && now.getTime() / 1000 < regular.end) bars = bars.slice(0, -1);
    const [before, last] = bars.slice(-2);
    if (!before || !last) continue;
    closes.set(symbol, { last: last.close, before: before.close, date: dateIn(new Date(last.t * 1000), chart.meta.exchangeTimezoneName) });
  }
  return closes;
}

const points = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function yahooIndices(feeds: Feeds, now: Date): Promise<Figure[]> {
  const closes = await yahooCloses(feeds, INDICES.map((i) => i.yahoo), now);
  return INDICES.map(({ name, yahoo }) => {
    const close = closes.get(yahoo);
    if (!close) throw new Error(`no close for ${yahoo}`);
    return { name, value: points(close.last), change: percent(close.last, close.before), date: close.date };
  });
}

async function ecbEurUsd(feeds: Feeds): Promise<Figure> {
  const csv = await text(feeds, "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?lastNObservations=2&detail=dataonly&format=csvdata");
  const [header, ...rows] = csv.trim().split(/\r?\n/).map((line) => line.split(","));
  const day = header?.indexOf("TIME_PERIOD") ?? -1;
  const value = header?.indexOf("OBS_VALUE") ?? -1;
  const [before, last] = rows.slice(-2);
  if (day < 0 || value < 0 || !before || !last || !Number(last[value]) || !Number(before[value])) throw new Error("no rates in the answer");
  return { name: "EUR/USD", value: last[value]!, change: percent(Number(last[value]), Number(before[value])), date: last[day]!, note: "ECB" };
}

const longDay = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).replace(",", "");
const shortDay = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function marketsLine(indices: Figure[] | null, eurusd: Figure | null) {
  const figures = [...(indices ?? []), ...(eurusd ? [eurusd] : [])];
  const newest = figures.map((f) => f.date).sort().at(-1)!;
  const shown = figures.map(
    (f) => `${f.name} ${f.value} ${f.change}` + [f.note, f.date === newest ? "" : shortDay(f.date)].filter(Boolean).map((n) => ` (${n})`).join(""),
  );
  const missing = [indices ? "" : "no index figures this morning", eurusd ? "" : "no EUR/USD rate this morning"].filter(Boolean);
  return `Markets at the close on ${longDay(newest)}: ${shown.join(" · ")}${missing.length ? `; ${missing.join(", ")}` : ""}`;
}

// ---- All feeds ----------------------------------------------------------------------------

/** Reads every feed. Never throws: a feed that fails is null, and `problems` says why. */
export async function readFeeds(feeds: Feeds, now: Date): Promise<{ lines: FeedLines; problems: string[] }> {
  const problems: string[] = [];
  const place = feeds.place;

  const weather = async (): Promise<FeedLine | null> => {
    if (!place) {
      problems.push("Weather failed (no place set)");
      return null;
    }
    const got = await firstOf(
      [{ name: "FMI", credit: "weather from the Finnish Meteorological Institute (CC BY 4.0)", read: () => fmiWeather(feeds, place.lat, place.lon, now) }],
      problems, "Weather",
    );
    return got && { text: weatherLine(place.name, got.value), credits: [got.credit] };
  };

  const spot = async (): Promise<FeedLine | null> => {
    const got = await firstOf(
      [{ name: "sahkotin.fi", credit: "spot price from Nord Pool via sahkotin.fi", read: async () => spotLine(await sahkotin(feeds, now)) }],
      problems, "Spot price",
    );
    return got && { text: got.value, credits: [got.credit] };
  };

  const markets = async (): Promise<FeedLine | null> => {
    const [indices, eurusd] = await Promise.all([
      firstOf([{ name: "Yahoo Finance", credit: "indices from Yahoo Finance", read: () => yahooIndices(feeds, now) }], problems, "Indices"),
      firstOf(
        [{ name: "ECB", credit: "EUR/USD from the European Central Bank's euro reference rate", read: () => ecbEurUsd(feeds) }],
        problems, "EUR/USD",
      ),
    ]);
    if (!indices && !eurusd) return null;
    return {
      text: marketsLine(indices?.value ?? null, eurusd?.value ?? null),
      credits: [indices?.credit, eurusd?.credit].filter((c): c is string => !!c),
    };
  };

  const [w, s, m] = await Promise.all([weather(), spot(), markets()]);
  return { lines: { weather: w, spot: s, markets: m }, problems };
}
