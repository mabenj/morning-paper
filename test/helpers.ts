// The test seam: the whole app, with the engine, the feeds and the clock faked and an in-memory SQLite.
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, type Engine, type EngineRequest, type EngineRun, type Feeds, type Item } from "../src/app";
import type { StartLogin } from "../src/login";
import { readStream } from "../src/claude";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const RECORDED = fixture("paper-run.stream.jsonl");

/** A recorded run that failed before Claude answered: `login-rejected` (a bad token) or `not-logged-in` (no login at all). */
export const failedRun = (name: "login-rejected" | "not-logged-in") => readStream(fixture(`${name}.stream.jsonl`));

export const SEED = `I live in Lakeside, a mid-sized town in Examplia, and read in English.

Topics, roughly in order of interest:
- Cycling: road racing, the big tours
- Lakeside: local news
- Examplia: national news
- World: international news
- Space: missions and astronomy
- Open source: releases and what's hot, incl. security fixes
`;

/** The recorded run, as the engine reported it. `change` edits a fresh copy for one test. */
export function recordedRun(change: (run: EngineRun) => void = () => {}): EngineRun {
  const run = readStream(RECORDED);
  change(run);
  return run;
}

/** The recorded run with more transcript lines after it, each event as Claude Code would print it. */
export const recordedRunWith = (...events: unknown[]) => readStream([RECORDED, ...events.map((e) => JSON.stringify(e))].join("\n"));

export type { Item };
export const itemsOf = (run: EngineRun) => (run.output as { items: Item[] }).items;

export function fakeEngine(run: EngineRun | (() => EngineRun) = recordedRun()) {
  const requests: EngineRequest[] = [];
  const engine: Engine = {
    async run(request) {
      requests.push(request);
      return typeof run === "function" ? run() : run;
    },
  };
  return { engine, requests };
}

export const MORNING = new Date("2026-03-14T06:40:00Z");

/** What the fake `claude setup-token` prints and takes, in the shapes the real one uses. */
export const AUTHORIZE_URL =
  "https://claude.ai/oauth/authorize?code=true&client_id=00000000-test&response_type=code&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&scope=user%3Ainference&code_challenge=Ab-_9z&code_challenge_method=S256&state=St4te";
export const CODE = "c0de-from-claude-ai#St4te";
export const TOKEN = "sk-ant-oat01-Fake_token-for-tests-only";

/**
 * A fake `claude setup-token` in a terminal. Like the real one it prints the authorize link, echoes what's typed,
 * submits only on a `\r` sent on its own, then prints the token for the right code or ends on a wrong one.
 */
export function fakeSetupToken() {
  const runs: { killed: boolean; ended: boolean }[] = [];
  const start: StartLogin = (onOutput) => {
    const run = { killed: false, ended: false };
    runs.push(run);
    let typed = "";
    let exit!: (code: number) => void;
    const exited = new Promise<number>((resolve) => (exit = resolve)).then((code) => ((run.ended = true), code));
    const print = (text: string) => setTimeout(() => !run.ended && onOutput(text), 1);
    print(
      `\x1b[2J\x1b[H\x1b[1mWelcome to Claude Code\x1b[22m\r\n\r\nBrowser didn't open? Use the url below to sign in:\r\n\r\n` +
        `\x1b[2m${AUTHORIZE_URL}\x1b[22m\r\n\r\n\x1b[1mPaste code here if prompted >\x1b[22m `,
    );
    return {
      write(text) {
        if (text !== "\r") return void ((typed += text), print(text));
        const right = typed === CODE;
        print(
          right
            ? `\r\n\x1b[32m✓\x1b[39m Long-lived authentication token created successfully!\r\n\r\nYour OAuth token (valid for 1 year):\r\n\r\n\x1b[1m${TOKEN}\x1b[22m\r\n\r\nStore this token securely.\r\n`
            : "\r\nOAuth error: Request failed with status code 400\r\n",
        );
        setTimeout(() => exit(right ? 0 : 1), 5);
      },
      kill() {
        run.killed = true;
        exit(143);
      },
      exited,
    };
  };
  return { start, runs };
}

/** A clock a test can move. */
export function clock(start = MORNING) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now = new Date(now.getTime() + ms)), set: (to: Date) => (now = to) };
}

const SCRATCH = mkdtempSync(join(tmpdir(), "morning-paper-test-"));
process.on("exit", () => rmSync(SCRATCH, { recursive: true, force: true }));
let files = 0;
/** A token file path of its own, in a folder that doesn't exist yet. */
export const freshTokenFile = () => join(SCRATCH, String(++files), "claude-token");

/** Recorded responses of the real feed sources, by host (coordinates in them changed to the test place's, and Fintraffic's times moved to the test morning). */
const FEED_RECORDINGS: Record<string, string> = {
  "opendata.fmi.fi": "fmi-forecast.xml",
  "api.met.no": "metno-compact.json",
  "sahkotin.fi": "sahkotin-prices.json",
  "api.spot-hinta.fi": "spot-hinta-today.json",
  "query1.finance.yahoo.com": "yahoo-spark.json",
  "quote.cnbc.com": "cnbc-quotes.json",
  "data-api.ecb.europa.eu": "ecb-eurusd.csv",
  "tie.digitraffic.fi": "digitraffic-forecasts.json",
  // Veikkausliiga's 2026 match list, any season: its first two games (4.4.2026) and its last three (8.11.2026).
  "www.veikkausliiga.com": "veikkausliiga-ottelut-2026.html",
  // Every league's scoreboard, any day: the German Cup's games of 1.12.2026.
  "site.api.espn.com": "espn-scoreboard-scheduled.json",
  // Every deal forum's RSS: io-tech's tech deals forum as it was at 10:31 in Helsinki on 1.12.2026.
  "bbs.io-tech.fi": "iotech-tekniikka.rss",
};

/** The morning the feed recordings are for: 06:40 in Helsinki on Sunday 29.11.2026. */
export const FEEDS_MORNING = new Date("2026-11-29T04:40:00Z");
export const PLACE = { name: "Northfield", lat: 61, lon: 24 };

/**
 * Feeds that answer with the recorded responses. Hosts in `down` answer 503;
 * `answers` replaces a host's recorded body.
 */
export function recordedFeeds(options: { down?: string[]; answers?: Record<string, string> } = {}) {
  const requested: string[] = [];
  const feeds: Feeds = {
    place: PLACE,
    async get(url) {
      requested.push(url);
      const host = new URL(url).hostname;
      if (options.down?.includes(host)) return new Response("Service unavailable", { status: 503 });
      if (options.answers?.[host] !== undefined) return new Response(options.answers[host]);
      const file = FEED_RECORDINGS[host];
      if (!file) return new Response("Not found", { status: 404 });
      return new Response(readFileSync(new URL(`./fixtures/feeds/${file}`, import.meta.url), "utf8"));
    },
  };
  return { feeds, requested };
}

/** Made-up name days for a few dates: the real list is under catalogue protection and stays out of the repo. */
export const NAME_DAYS = new URL("./fixtures/namedays.json", import.meta.url).pathname;

/** Sign-in names: the owner, whose Feedback counts, and another Household member. */
export const OWNER = "alex";
export const PARTNER = "sam";

export function build(
  options: {
    engine?: Engine; feeds?: Feeds; now?: Date | (() => Date); seed?: string | null; db?: Database; owner?: string | null;
    baseUrl?: string | null; login?: StartLogin; tokenFile?: string; nameDaysFile?: string;
  } = {},
) {
  const lines: string[] = [];
  const now = options.now;
  const app = createApp({
    db: options.db ?? new Database(":memory:"),
    engine: options.engine ?? fakeEngine().engine,
    feeds: options.feeds ?? recordedFeeds().feeds,
    now: typeof now === "function" ? now : () => now ?? MORNING,
    login: options.login ?? fakeSetupToken().start,
    tokenFile: options.tokenFile ?? freshTokenFile(),
    nameDaysFile: options.nameDaysFile ?? NAME_DAYS,
    seedProfile: options.seed === undefined ? SEED : options.seed,
    owner: options.owner === undefined ? OWNER : options.owner,
    baseUrl: options.baseUrl === undefined ? "https://news.example" : options.baseUrl,
    print: (line) => lines.push(line),
  });
  return { app, output: () => lines.join("\n") };
}

type App = ReturnType<typeof createApp>;
/** The header the Sign-in sets; no `user` is a request without it. */
const signedIn = (user?: string): Record<string, string> => (user ? { "remote-user": user } : {});

export async function page(app: App, path = "/", user?: string) {
  const response = await app.fetch(new Request(`http://paper.test${path}`, { headers: signedIn(user) }));
  return { status: response.status, html: await response.text(), location: response.headers.get("location") };
}

/** A form post, as the page's forms send it without JS. */
export async function post(app: App, path: string, form: Record<string, string>, user?: string) {
  const response = await app.fetch(
    new Request(`http://paper.test${path}`, {
      method: "POST",
      headers: { ...signedIn(user), accept: "text/html", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form),
    }),
  );
  return { status: response.status, location: response.headers.get("location") };
}

/** The paths of the forms and links on a page, in order, matching `pattern`. */
export const paths = (html: string, pattern: RegExp) =>
  [...html.matchAll(/(?:action|href)="([^"]+)"/g)].map(([, path]) => path!).filter((path) => pattern.test(path));

/** The page's text as a reader sees it: tags dropped, entities decoded, whitespace collapsed. */
export const plain = (html: string) =>
  html
    .replace(/<(style|script)[\s\S]*?<\/\1>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
