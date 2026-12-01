// The data feeds behind the paper's Feed lines: weather, spot price and the Markets strip, and the helpers every Feed reads with.
// Figures go from the source's response to the line unchanged, apart from rounding for display,
// and never pass through Claude. Each feed tries its primary source, then its backup.
import type { Feeds, Place } from "./app";
import { dateWithoutYear, dayOf, shortDate } from "./dates";
import { daylight, type Daylight } from "./sun";
import type { Pick, Score } from "./football";

/** A Feed line in short, for the paper's row of figures: a label, the figure, a line or two under it, and which way it went. */
export type Brief = { label: string; figure: string; under: string[]; trend?: "up" | "down" };
/** The weather for the widget: the day in sum, each hour from 06 to 23 (local), and the daylight. */
export type WeatherDay = {
  place: string; conditions: string; low: number; high: number; windMs: number; gustMs: number | null; precipMm: number;
  hours: { hour: number; temp: number; precip: number; sky: string }[];
  daylight: Daylight | null;
};
/** One price slot of the day (15 minutes, or an hour from a source that gives hours), local time, c/kWh incl. VAT. */
export type PriceSlot = { hour: number; minute: number; cents: number };
/** One Markets figure for the widget: its change from the close before, and the close's date. */
export type MarketFigure = { name: string; change: string; date: string; note?: string };
/** How the roads around the place are today: 0 normal, 1 poor, 2 very poor; when the worst begins, and the commonest surface then. */
export type RoadState = { level: 0 | 1 | 2; from: number | null; surface: string | null };
/**
 * One Feed line: its text, the credit its source asks for, and what the page draws from it.
 * Papers made before the short forms have no `brief`; papers made before the widgets have none of the fields after it.
 */
export type FeedLine = {
  text: string; credits: string[]; brief?: Brief;
  day?: WeatherDay; slots?: PriceSlot[]; figures?: MarketFigure[]; missing?: string[]; state?: RoadState;
  /** The football widget's games: Fixtures from the Feed that Claude picked, and the final scores of the paper before's picks. */
  picks?: Pick[]; scores?: Score[];
};
/**
 * The Feed lines; null is a Feed that failed. Papers made before the widgets have no `roads`, and before football no
 * `football`.
 */
export type FeedLines = {
  weather: FeedLine | null; spot: FeedLine | null; markets: FeedLine | null; roads?: FeedLine | null; football?: FeedLine | null;
};

/** Why a read failed, from what it threw. */
export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Reads all of `requests` at once: `answers` of those read, `failed` with why for the others, and `none` when every one failed. */
export async function readAll<R, T>(requests: R[], read: (request: R) => Promise<T>) {
  const results = await Promise.allSettled(requests.map(read));
  const answers: { request: R; answer: T }[] = [];
  const failed: { request: R; why: string }[] = [];
  results.forEach((result, i) => {
    if (result.status === "fulfilled") answers.push({ request: requests[i]!, answer: result.value });
    else failed.push({ request: requests[i]!, why: errorText(result.reason) });
  });
  return { answers, failed, none: failed.length === requests.length };
}

/** A source that fails throws; the message says why. `credit` is how the paper credits it. */
type Source<T> = { name: string; credit: string; read: () => Promise<T> };

async function firstOf<T>(sources: Source<T>[], problems: string[], feed: string) {
  const why: string[] = [];
  for (const source of sources) {
    try {
      return { value: await source.read(), credit: source.credit };
    } catch (error) {
      why.push(`${source.name}: ${errorText(error)}`);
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

type Weather = { low: number; high: number; conditions: string; precipMm: number; windMs: number; gustMs: number | null; hours: Hour[] };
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
    hours,
  };
}

const inDay = (day: Date) => (time: Date) => time >= at(day, DAY_FROM) && time <= at(day, DAY_TO);

async function fmiWeather(feeds: Feeds, { lat, lon }: Place, day: Date): Promise<Weather> {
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

type MetNoStep = {
  time: string;
  data: {
    instant: { details: { air_temperature: number; wind_speed: number } };
    next_1_hours?: { summary: { symbol_code: string }; details: { precipitation_amount?: number } };
  };
};

/** MET Norway's symbol codes, such as `lightrainshowers_day`, as words. */
const metNoWords = (code: string) =>
  code
    .replace(/_(day|night|polartwilight)$/, "")
    .replace(/(light|heavy|rain|sleet|snow|showers|and|thunder|partly|clear)(?=[a-z])/g, "$1 ")
    .replace("clear sky", "clear");

async function metNoWeather(feeds: Feeds, { lat, lon }: Place, day: Date): Promise<Weather> {
  const url = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`;
  const steps = (await json(feeds, url)).properties.timeseries as MetNoStep[];
  const hours = steps.flatMap(({ time, data }): Hour[] =>
    data.next_1_hours
      ? [{
          time: new Date(time), temp: data.instant.details.air_temperature, wind: data.instant.details.wind_speed, gust: null,
          precip: data.next_1_hours.details.precipitation_amount ?? 0, symbol: metNoWords(data.next_1_hours.summary.symbol_code),
        }]
      : [],
  );
  return summarise(hours.filter((h) => inDay(day)(h.time)), (s) => /rain|sleet|snow|showers|thunder/.test(s));
}

function weatherLine(place: Place, w: Weather, day: Date): Omit<FeedLine, "credits"> {
  const precip = Math.round(w.precipMm * 10) / 10;
  const temperature = `${round(w.low)}…${round(w.high)} °C`;
  const rest = [
    w.conditions,
    precip ? `${precip} mm of precipitation` : "dry",
    `wind up to ${round(w.windMs)} m/s` + (w.gustMs === null ? "" : `, gusts ${round(w.gustMs)} m/s`),
  ].join(", ");
  const tenth = (n: number) => Math.round(n * 10) / 10;
  return {
    text: `${place.name ? `${place.name} today` : "Today"}: ${temperature}, ${rest}.`,
    brief: { label: place.name || "Weather", figure: temperature, under: [rest] },
    day: {
      place: place.name, conditions: w.conditions, low: tenth(w.low), high: tenth(w.high),
      windMs: tenth(w.windMs), gustMs: w.gustMs === null ? null : tenth(w.gustMs), precipMm: tenth(w.precipMm),
      hours: w.hours.map((h) => ({ hour: h.time.getHours(), temp: tenth(h.temp), precip: tenth(h.precip), sky: h.symbol })),
      daylight: daylight(dayOf(day), place),
    },
  };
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

async function spotHinta(feeds: Feeds): Promise<Slot[]> {
  const rows = (await json(feeds, "https://api.spot-hinta.fi/Today")) as { DateTime: string; PriceWithTax: number }[];
  return rows.map((r) => ({ start: new Date(r.DateTime), cents: r.PriceWithTax * 100 }));
}

function spotLine(slots: Slot[]): Omit<FeedLine, "credits"> {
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
  const range = `${c(Math.min(...prices))}–${c(Math.max(...prices))}`;
  return {
    text: `Spot price today: ${range} c/kWh incl. VAT, average ${c(mean(prices))}, dearest ${list}.`,
    brief: { label: "Electricity", figure: c(mean(prices)), under: ["c/kWh average, incl. VAT", `${range}, dearest ${list}`] },
    slots: slots.map((s) => ({ hour: s.start.getHours(), minute: s.start.getMinutes(), cents: Math.round(s.cents * 1000) / 1000 })),
  };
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

type CnbcQuote = { symbol: string; last: string; change_pct: string; last_time: string };

/** CNBC gives the close and its change as display text, used as given. */
async function cnbcIndices(feeds: Feeds): Promise<Figure[]> {
  const url =
    "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol" +
    `?symbols=${encodeURIComponent(INDICES.map((i) => i.cnbc).join("|"))}` +
    "&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1";
  const quotes = (await json(feeds, url)).FormattedQuoteResult.FormattedQuote as CnbcQuote[];
  return INDICES.map(({ name, cnbc }) => {
    const quote = quotes.find((q) => q.symbol === cnbc);
    if (!quote?.last || !quote.change_pct || !quote.last_time) throw new Error(`no quote for ${cnbc}`);
    return { name, value: quote.last, change: quote.change_pct === "UNCH" ? "+0.00%" : quote.change_pct, date: quote.last_time.slice(0, 10) };
  });
}

async function yahooEurUsd(feeds: Feeds, now: Date): Promise<Figure> {
  const close = (await yahooCloses(feeds, ["EURUSD=X"], now)).get("EURUSD=X");
  if (!close) throw new Error("no close for EURUSD=X");
  return { name: "EUR/USD", value: close.last.toFixed(4), change: percent(close.last, close.before), date: close.date };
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

/** The short names the figures row uses, where the full one is too long for it. */
const SHORT_NAMES: Record<string, string> = { "OMX Helsinki 25": "OMXH25" };

function marketsLine(indices: Figure[] | null, eurusd: Figure | null): Omit<FeedLine, "credits"> {
  const figures = [...(indices ?? []), ...(eurusd ? [eurusd] : [])];
  const newest = figures.map((f) => f.date).sort().at(-1)!;
  const shown = figures.map(
    (f) => `${f.name} ${f.value} ${f.change}` + [f.note, f.date === newest ? "" : shortDate(f.date)].filter(Boolean).map((n) => ` (${n})`).join(""),
  );
  const missing = [indices ? "" : "no index figures this morning", eurusd ? "" : "no EUR/USD rate this morning"].filter(Boolean);
  // The short form leads with the first figure, Helsinki's index when there is one; the rest go under it.
  const name = (f: Figure) => SHORT_NAMES[f.name] ?? f.name;
  const dated = (f: Figure) => (f.date === newest ? "" : ` (${shortDate(f.date)})`);
  const [lead, ...rest] = figures;
  const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
  return {
    text: `Markets at the close on ${dateWithoutYear(newest)}: ${shown.join(" · ")}${missing.length ? `; ${missing.join(", ")}` : ""}`,
    brief: {
      label: `${name(lead!)}${dated(lead!)}`,
      figure: lead!.change,
      under: [...rest.map((f) => `${name(f)} ${f.change}${dated(f)}`), ...missing.map(capital)],
      trend: lead!.change.startsWith("-") ? "down" : "up",
    },
    figures: figures.map((f) => ({ name: f.name, change: f.change, date: f.date, ...(f.note ? { note: f.note } : {}) })),
    missing: missing.map(capital),
  };
}

// ---- Roads ----------------------------------------------------------------------------------

const ROAD_LEVELS: Record<string, 0 | 1 | 2> = { NORMAL_CONDITION: 0, POOR_CONDITION: 1, EXTREMELY_POOR_CONDITION: 2 };
const SURFACES: Record<string, string> = {
  DRY: "dry", MOIST: "damp", MOIST_SALTY: "damp and salted", PROBABLY_MOIST: "probably damp", PROBABLY_MOIST_SALTY: "probably damp",
  WET: "wet", WET_SALTY: "wet and salted", FROST: "frost", SNOW: "snow", ICE: "ice",
};
type RoadForecast = { time: string; overallRoadCondition?: string; roadCondition?: string };

/** Fintraffic's road weather forecasts for the road sections around the place: now, and 2, 4, 6 and 12 hours on. */
async function fintrafficRoads(feeds: Feeds, { lat, lon }: Place, day: Date): Promise<RoadState> {
  const box = `xMin=${(lon - 0.15).toFixed(2)}&yMin=${(lat - 0.06).toFixed(2)}&xMax=${(lon + 0.15).toFixed(2)}&yMax=${(lat + 0.06).toFixed(2)}`;
  const body = await json(feeds, `https://tie.digitraffic.fi/api/weather/v2/forecast-sections/forecasts?${box}`);
  const today = dayOf(day);
  const forecasts = (body.forecastSections as { forecasts: RoadForecast[] }[])
    .flatMap((section) => section.forecasts)
    .filter((f) => f.overallRoadCondition! in ROAD_LEVELS && dayOf(new Date(f.time)) === today);
  if (!forecasts.length) throw new Error("no road forecasts for today");
  const level = Math.max(...forecasts.map((f) => ROAD_LEVELS[f.overallRoadCondition!]!)) as 0 | 1 | 2;
  if (!level) return { level, from: null, surface: null };
  const worst = forecasts.filter((f) => ROAD_LEVELS[f.overallRoadCondition!] === level);
  const counts = new Map<string, number>();
  for (const f of worst) if (f.roadCondition) counts.set(f.roadCondition, (counts.get(f.roadCondition) ?? 0) + 1);
  const commonest = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  return { level, from: Math.min(...worst.map((f) => new Date(f.time).getHours())), surface: commonest ? SURFACES[commonest] ?? null : null };
}

/** "Roads normal", "Roads poor from 15, ice": the short form the page and the line share. */
export const roadWords = ({ level, from, surface }: RoadState) =>
  level === 0
    ? "Roads normal"
    : `Roads ${level === 2 ? "very poor" : "poor"}${from === null ? "" : ` from ${String(from).padStart(2, "0")}`}${surface ? `, ${surface}` : ""}`;

function roadsLine(place: string, state: RoadState): Omit<FeedLine, "credits"> {
  const words = roadWords(state).replace(/^Roads /, "");
  return { text: `Roads around ${place || "the place"}: ${words}.`, state };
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
      [
        { name: "FMI", credit: "weather from the Finnish Meteorological Institute (CC BY 4.0)", read: () => fmiWeather(feeds, place, now) },
        { name: "MET Norway", credit: "weather from MET Norway (CC BY 4.0)", read: () => metNoWeather(feeds, place, now) },
      ],
      problems, "Weather",
    );
    return got && { ...weatherLine(place, got.value, now), credits: [got.credit] };
  };

  const spot = async (): Promise<FeedLine | null> => {
    const got = await firstOf(
      [
        { name: "sahkotin.fi", credit: "spot price from Nord Pool via sahkotin.fi", read: async () => spotLine(await sahkotin(feeds, now)) },
        { name: "spot-hinta.fi", credit: "spot price from Nord Pool via spot-hinta.fi", read: async () => spotLine(await spotHinta(feeds)) },
      ],
      problems, "Spot price",
    );
    return got && { ...got.value, credits: [got.credit] };
  };

  const markets = async (): Promise<FeedLine | null> => {
    const [indices, eurusd] = await Promise.all([
      firstOf(
        [
          { name: "Yahoo Finance", credit: "indices from Yahoo Finance", read: () => yahooIndices(feeds, now) },
          { name: "CNBC", credit: "indices from CNBC", read: () => cnbcIndices(feeds) },
        ],
        problems, "Indices",
      ),
      firstOf(
        [
          { name: "ECB", credit: "EUR/USD from the European Central Bank's euro reference rate", read: () => ecbEurUsd(feeds) },
          { name: "Yahoo Finance", credit: "EUR/USD from Yahoo Finance", read: () => yahooEurUsd(feeds, now) },
        ],
        problems, "EUR/USD",
      ),
    ]);
    if (!indices && !eurusd) return null;
    return {
      ...marketsLine(indices?.value ?? null, eurusd?.value ?? null),
      credits: [indices?.credit, eurusd?.credit].filter((c): c is string => !!c),
    };
  };

  const roads = async (): Promise<FeedLine | null> => {
    if (!place) return null;
    const got = await firstOf(
      [{ name: "Fintraffic", credit: "road conditions from Fintraffic / digitraffic.fi (CC BY 4.0)", read: () => fintrafficRoads(feeds, place, now) }],
      problems, "Roads",
    );
    return got && { ...roadsLine(place.name, got.value), credits: [got.credit] };
  };

  const [w, s, m, r] = await Promise.all([weather(), spot(), markets(), roads()]);
  return { lines: { weather: w, spot: s, markets: m, roads: r }, problems };
}
