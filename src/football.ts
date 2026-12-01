// The football Feed: the day's Fixtures from ESPN's soccer scoreboards and veikkausliiga.com's match list, yesterday's final
// scores from the same, and the games Claude picks from them.
// Kickoffs, teams, competitions and scores come from the sources only; Claude only chooses which Fixtures show and why.
import type { Feeds } from "./app";
import { clockTime, dayOf } from "./dates";
import { errorText, readAll } from "./feeds";

/**
 * A game from the football Feed. `kickoff` is an ISO moment; `stage` and `notes` say where in the competition it stands.
 * `league` is the ESPN league's slug, or `veikkausliiga`, whose ids start `veikkausliiga-` so they never meet an ESPN id.
 */
export type Fixture = {
  id: string; league: string; kickoff: string; home: string; away: string; competition: string; stage: string | null; notes: string[];
};
/** A Fixture shown on the Paper, with Claude's reason for it (none for a Finland game Claude left out). */
export type Pick = Fixture & { reason: string | null };
/** A finished game's final score: the goals home and away, and how it was settled after 90 minutes, if it was ("a.e.t.", "4–2 pens"). */
export type Score = { id: string; kickoff: string; home: string; away: string; competition: string; goals: [string, string]; after: string | null };

export const FOOTBALL_CREDIT = "football fixtures from ESPN";
export const VEIKKAUSLIIGA_CREDIT = "Veikkausliiga from veikkausliiga.com";

/**
 * The leagues Claude picks from: the big five, the UEFA club competitions, the major domestic cups, and men's
 * internationals. The owner doesn't follow women's football, so its competitions aren't read. Veikkausliiga comes
 * from veikkausliiga.com: ESPN has no data for it.
 */
const LEAGUES = [
  "eng.1", "esp.1", "ita.1", "ger.1", "fra.1",
  "uefa.champions", "uefa.europa", "uefa.europa.conf",
  "eng.fa", "esp.copa_del_rey", "ger.dfb_pokal", "ita.coppa_italia",
  "fifa.world", "fifa.worldq.uefa", "fifa.wcq.ply", "uefa.euro", "uefa.euroq", "uefa.nations", "fifa.friendly",
];
const VEIKKAUSLIIGA = "veikkausliiga";
const VEIKKAUSLIIGA_PREFIX = "veikkausliiga-";

/** ESPN's id for Finland's men's team. The women's team (7536) has the same name, so only the id tells them apart. */
const FINLAND_MEN = "458";

type EspnEvent = {
  id: string;
  date: string;
  status?: { type?: { name?: string; completed?: boolean } };
  competitions: {
    altGameNote?: string;
    notes?: { headline?: string }[];
    competitors: { homeAway: "home" | "away"; score?: string; shootoutScore?: number | null; team: { id: string; displayName: string } }[];
  }[];
};
type Scoreboard = { leagues?: { name?: string }[]; events?: EspnEvent[] };

/** A game as a source gives it: its Fixture, whether it's called off, whether Finland's men play, and its final score once it has ended. */
type Game = { fixture: Fixture; off: boolean; finland: boolean; ended: { goals: [string, string]; after: string | null } | null };

/** Games that won't be played on the day aren't Fixtures. */
const OFF = new Set(["STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_ABANDONED"]);

/** `YYYYMMDD`, as ESPN's `dates` takes it. */
const espnDate = (day: Date) => dayOf(day).replaceAll("-", "");

/**
 * The games on each league's ESPN scoreboard for `days`. `unread` are the leagues of which a day before `today` failed;
 * `error` says why when every scoreboard failed.
 */
async function espnGames(feeds: Feeds, days: string[], today: string, problems: string[]) {
  const requests = LEAGUES.flatMap((league) => days.map((day) => ({ league, day })));
  const { answers, failed, none } = await readAll(requests, async ({ league, day }) => {
    const response = await feeds.get(`https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?dates=${day}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()) as Scoreboard;
  });
  const error = none ? failed[0]!.why : null;
  if (failed.length && !none) {
    problems.push(`Football: some scoreboards failed (${failed.map(({ request, why }) => `${request.league} ${request.day}: ${why}`).join("; ")})`);
  }

  const games = answers.flatMap(({ request: { league }, answer: board }) => {
    const competition = board.leagues?.[0]?.name?.trim() ?? league;
    return (board.events ?? []).flatMap((event): Game[] => {
      const game = event.competitions?.[0];
      const side = (where: "home" | "away") => game?.competitors.find((c) => c.homeAway === where);
      const [home, away] = [side("home"), side("away")];
      if (!game || !home || !away) return [];
      const stage = game.altGameNote?.trim();
      const status = event.status?.type;
      const shootout = home.shootoutScore != null && away.shootoutScore != null ? `${home.shootoutScore}–${away.shootoutScore} pens` : null;
      return [{
        fixture: {
          id: event.id, league, kickoff: event.date, home: home.team.displayName.trim(), away: away.team.displayName.trim(),
          competition, stage: stage && stage !== competition ? stage : null,
          notes: (game.notes ?? []).flatMap((n) => (n.headline?.trim() ? [n.headline.trim()] : [])),
        },
        off: OFF.has(status?.name ?? ""),
        finland: home.team.id === FINLAND_MEN || away.team.id === FINLAND_MEN,
        ended: status?.completed
          ? { goals: [home.score ?? "", away.score ?? ""], after: shootout ?? (status.name === "STATUS_FINAL_AET" ? "a.e.t." : null) }
          : null,
      }];
    });
  });
  return { games, error, unread: new Set(failed.flatMap(({ request }) => (request.day !== today ? [request.league] : []))) };
}

/** The UTC moment of a wall-clock time in Helsinki, wherever the app runs: EET (+2) in winter, EEST (+3) in summer. */
function helsinkiTime(date: string, time: string) {
  const asUtc = Date.parse(`${date}T${time}:00Z`);
  const offset = (moment: number) => {
    const parts = Object.fromEntries(HELSINKI.formatToParts(moment).map((p) => [p.type, p.value]));
    return Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour! % 24, +parts.minute!) - moment;
  };
  // Helsinki's offset at the guess is right except within an hour of a change, where the second pass fixes it.
  const guess = asUtc - offset(asUtc);
  return new Date(asUtc - offset(guess));
}
const HELSINKI = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Helsinki", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

/**
 * Veikkausliiga's games of the season, from veikkausliiga.com's match list (`group=0` is every stage; without it the
 * page lists only the first). Each game is a row of the games table with its date (`data-time`), its kickoff in
 * Finnish time, a link to the game whose path ends in its id, "Home - Away" as the link's text, and its score as
 * "3 &mdash; 1", or " - " before it's played. A page that doesn't read that way fails, saying what's missing.
 */
async function veikkausliigaGames(feeds: Feeds, now: Date): Promise<Game[]> {
  const season = dayOf(now).slice(0, 4);
  const response = await feeds.get(`https://www.veikkausliiga.com/tilastot/${season}/veikkausliiga/ottelut/?group=0`);
  // The season's page is a 404 until its match list is published, which is no failure: there are no games yet.
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const table = (await response.text()).match(/<table[^>]*id="games"[^>]*>([\s\S]*?)<\/table>/)?.[1];
  if (!table) throw new Error("the match list has no games table");
  const rows = [...table.matchAll(/<tr[^>]*data-time="([^"]*)"[^>]*>([\s\S]*?)<\/tr>/g)];
  if (!rows.length) throw new Error("the match list has no games");
  return rows.flatMap(([, day, row], i) => {
    const date = day!.match(/^(\d{4})(\d{2})(\d{2})$/);
    const link = row!.match(/href="\/tilastot\/[^"]*\/ottelut\/(\d+)\/"[^>]*>([^<]*?)\s+-\s+([^<]*?)\s*<\/a>/);
    if (!date || !link) throw new Error(`game ${i + 1} of the match list couldn't be read`);
    // A game whose kickoff isn't set yet has no time to show, so it waits until the list gives one.
    const time = row!.match(/<td class="desktop-only align-center">\s*(\d{1,2}):(\d{2})\s*<\/td>/);
    if (!time) return [];
    const kickoff = helsinkiTime(`${date[1]}-${date[2]}-${date[3]}`, `${time[1]!.padStart(2, "0")}:${time[2]}`);
    const score = row!.match(/<span>\s*(\d+)\s*(?:&mdash;|—)\s*(\d+)\s*<\/span>/);
    return [{
      fixture: {
        id: `${VEIKKAUSLIIGA_PREFIX}${link[1]}`, league: VEIKKAUSLIIGA, kickoff: kickoff.toISOString(),
        home: decode(link[2]!), away: decode(link[3]!), competition: "Veikkausliiga", stage: null, notes: [],
      },
      off: false,
      finland: false,
      ended: score && kickoff.getTime() + GAME_LENGTH_MS <= now.getTime() ? { goals: [score[1]!, score[2]!], after: null } : null,
    }];
  });
}

/** How long after kickoff a game with a score is surely over: 90 minutes, half-time and stoppage time, with room to spare. */
const GAME_LENGTH_MS = (2 * 60 + 15) * 60 * 1000;

/** A team name as the page writes it, with its character references decoded. */
const decode = (html: string) =>
  html
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(+code))
    .replace(/&amp;/g, "&")
    .trim();

/**
 * The day's Fixtures, the Finland men's games, and with `results` the games that ended yesterday. `unread` are the
 * leagues whose games of yesterday couldn't all be read. Throws when neither ESPN's scoreboards nor veikkausliiga.com
 * could be read; either one failing leaves the other's games.
 */
export async function readFixtures(feeds: Feeds, now: Date, problems: string[], { results: withResults = false } = {}) {
  const day = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  const [today, yesterday] = [dayOf(now), dayOf(day(-1))];
  // ESPN's days are US Eastern days, so the early hours of a Finnish day are on the scoreboard of the day before.
  const days = [...(withResults ? [day(-2)] : []), day(-1), now].map(espnDate);
  const [espn, liiga] = await Promise.all([
    espnGames(feeds, days, espnDate(now), problems),
    veikkausliigaGames(feeds, now).then((games) => ({ games, error: null }), (error) => ({ games: [], error: errorText(error) })),
  ]);
  if (espn.error && liiga.error) throw new Error(`ESPN: ${espn.error}; veikkausliiga.com: ${liiga.error}`);
  if (espn.error) problems.push(`Football: ESPN failed (${espn.error})`);
  if (liiga.error) {
    problems.push(`Football: Veikkausliiga failed (veikkausliiga.com: ${liiga.error})`);
    espn.unread.add(VEIKKAUSLIIGA);
  }

  const fixtures = new Map<string, Fixture>();
  const ended = new Map<string, Score>();
  const finland = new Set<string>();
  for (const { fixture, off, finland: finlandPlays, ended: score } of [...espn.games, ...liiga.games]) {
    const kickoff = new Date(fixture.kickoff);
    if (fixtures.has(fixture.id) || ended.has(fixture.id) || Number.isNaN(kickoff.getTime())) continue;
    const game = { ...fixture, kickoff: kickoff.toISOString() };
    if (finlandPlays) finland.add(game.id);
    if (withResults && score && dayOf(kickoff) === yesterday) {
      ended.set(game.id, { id: game.id, kickoff: game.kickoff, home: game.home, away: game.away, competition: game.competition, ...score });
    }
    if (dayOf(kickoff) === today && !off) fixtures.set(game.id, game);
  }
  return {
    fixtures: [...fixtures.values()].sort((a, b) => a.kickoff.localeCompare(b.kickoff)),
    finland, results: [...ended.values()], unread: espn.unread,
  };
}

/**
 * Last night's scores: of the games the paper before picked, and of Finland's men's games, picked or not, in kickoff
 * order. `unread` says a pick's score is missing because its league's scoreboard couldn't be read.
 */
export function lastNight(before: Pick[], football: Awaited<ReturnType<typeof readFixtures>>) {
  const picked = new Set(before.map((p) => p.id));
  const scores = football.results.filter((r) => picked.has(r.id) || football.finland.has(r.id)).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  const unread = before.some((p) => !scores.some((s) => s.id === p.id) && football.unread.has(p.league));
  return { scores, unread };
}

/**
 * Claude's picks as Fixtures from the Feed, in kickoff order, each with its reason, and Finland's men's games whether
 * Claude picked them or not. `ignored` are picks of no Fixture.
 */
export function choosePicks(answer: unknown, { fixtures, finland }: { fixtures: Fixture[]; finland: Set<string> }) {
  const reasons = new Map<string, string | null>();
  for (const raw of Array.isArray(answer) ? answer : []) {
    const { id, reason } = (raw ?? {}) as { id?: unknown; reason?: unknown };
    if (typeof id === "string" && !reasons.has(id)) reasons.set(id, typeof reason === "string" && reason.trim() ? reason.trim() : null);
  }
  const ids = new Set(fixtures.map((f) => f.id));
  return {
    picks: fixtures.flatMap((f): Pick[] => (reasons.has(f.id) || finland.has(f.id) ? [{ ...f, reason: reasons.get(f.id) ?? null }] : [])),
    ignored: [...reasons].filter(([id]) => !ids.has(id)).map(([id, reason]) => `${id}${reason ? ` (${reason})` : ""}`),
  };
}

/** The football widget's Feed line: the picked games, then last night's scores, each credited to its source. */
export function footballLine(picks: Pick[], { scores = [], unread = false }: { scores?: Score[]; unread?: boolean } = {}) {
  const games = picks.map((p) => `  ${fixtureLine(p)}${p.reason ? `: ${p.reason}` : ""}`);
  const missing = unread ? [SCORES_UNREAD] : [];
  const yesterday = [...scores.map((s) => `  ${scoreLine(s)} (${s.competition})`), ...missing.map((m) => `  ${m}`)];
  return {
    text: [...(picks.length ? ["Football today:", ...games] : []), ...(yesterday.length ? ["Football yesterday:", ...yesterday] : [])].join("\n"),
    credits: credits([...picks, ...scores].map((g) => g.id)), picks, scores, missing,
  };
}

/** The sources the shown games came from, as the footer credits them. */
const credits = (ids: string[]) => [
  ...(ids.some((id) => !id.startsWith(VEIKKAUSLIIGA_PREFIX)) ? [FOOTBALL_CREDIT] : []),
  ...(ids.some((id) => id.startsWith(VEIKKAUSLIIGA_PREFIX)) ? [VEIKKAUSLIIGA_CREDIT] : []),
];

const SCORES_UNREAD = "Some of yesterday's scores couldn't be read.";

/** A final score on one line: "Arsenal 2–2 Manchester City", with "(4–2 pens)" or "(a.e.t.)" after a game that went on. */
export const scoreLine = (s: Score) => `${s.home} ${s.goals[0]}–${s.goals[1]} ${s.away}${s.after ? ` (${s.after})` : ""}`;

/** A kickoff in local time: "19:00". */
export const kickoffTime = (iso: string) => clockTime(new Date(iso));

/** A Fixture on one line, as the prompt and the Dry-run give it. */
export const fixtureLine = (f: Fixture) =>
  `${kickoffTime(f.kickoff)} ${f.home} v ${f.away} (${[f.stage ?? f.competition, ...f.notes].join("; ")})`;
