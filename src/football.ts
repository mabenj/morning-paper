// The football Feed: the day's Fixtures from ESPN's soccer scoreboards and FotMob's Veikkausliiga, yesterday's final
// scores from the same, and the games Claude picks from them.
// Kickoffs, teams, competitions and scores come from the sources only; Claude only chooses which Fixtures show and why.
import type { Feeds } from "./app";
import { dayOf } from "./dates";

/**
 * A game from the football Feed. `kickoff` is an ISO moment; `stage` and `notes` say where in the competition it stands.
 * `league` is the ESPN league's slug, or `veikkausliiga`, whose ids start `fotmob-` so they never meet an ESPN id.
 */
export type Fixture = {
  id: string; league: string; kickoff: string; home: string; away: string; competition: string; stage: string | null; notes: string[];
};
/** A Fixture shown on the Paper, with Claude's reason for it (none for a Finland game Claude left out). */
export type Pick = Fixture & { reason: string | null };
/** A finished game's final score: the goals home and away, and how it was settled after 90 minutes, if it was ("a.e.t.", "4–2 pens"). */
export type Score = { id: string; kickoff: string; home: string; away: string; competition: string; goals: [string, string]; after: string | null };

export const FOOTBALL_CREDIT = "football fixtures from ESPN";
export const VEIKKAUSLIIGA_CREDIT = "Veikkausliiga from FotMob";

/**
 * The leagues Claude picks from: the big five, the UEFA club competitions, the major domestic cups, and men's and
 * women's internationals. Veikkausliiga comes from FotMob: ESPN has no data for it. The women's Euro qualifiers are
 * played as the Women's Nations League, so `uefa.w.nations` covers them: ESPN has no slug of their own.
 */
const LEAGUES = [
  "eng.1", "esp.1", "ita.1", "ger.1", "fra.1",
  "uefa.champions", "uefa.europa", "uefa.europa.conf",
  "eng.fa", "esp.copa_del_rey", "ger.dfb_pokal", "ita.coppa_italia",
  "fifa.world", "fifa.worldq.uefa", "fifa.wcq.ply", "uefa.euro", "uefa.euroq", "uefa.nations", "fifa.friendly",
  "fifa.wwc", "fifa.wworldq.uefa", "uefa.weuro", "uefa.w.nations", "fifa.friendly.w",
];
const VEIKKAUSLIIGA = "veikkausliiga";
const FOTMOB_PREFIX = "fotmob-";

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
type FotmobMatch = {
  id: string | number; home: { name: string }; away: { name: string };
  status: { utcTime: string; finished?: boolean; cancelled?: boolean; scoreStr?: string };
};
type FotmobLeague = { details?: { name?: string }; fixtures?: { allMatches?: FotmobMatch[] } };

/** A game as a source gives it: its Fixture, whether it's called off, whether Finland's men play, and its final score once it has ended. */
type Game = { fixture: Fixture; off: boolean; finland: boolean; ended: { goals: [string, string]; after: string | null } | null };

/** Games that won't be played on the day aren't Fixtures. */
const OFF = new Set(["STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_ABANDONED"]);

/** `YYYYMMDD`, as ESPN's `dates` takes it. */
const compact = (day: Date) => dayOf(day).replaceAll("-", "");

const why = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The games on each league's ESPN scoreboard for `days`. `unread` are the leagues of which a day before `today` failed;
 * `error` says why when every scoreboard failed.
 */
async function espnGames(feeds: Feeds, days: string[], today: string, problems: string[]) {
  const requests = LEAGUES.flatMap((league) => days.map((day) => ({ league, day })));
  const answers = await Promise.all(
    requests.map(async ({ league, day }) => {
      try {
        const response = await feeds.get(`https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?dates=${day}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return { league, board: (await response.json()) as Scoreboard };
      } catch (error) {
        return { league, day, error: why(error) };
      }
    }),
  );
  const failed = answers.flatMap((a) => ("error" in a ? [`${a.league} ${a.day}: ${a.error}`] : []));
  const error = failed.length === answers.length ? failed[0]!.replace(/^\S+ \S+: /, "") : null;
  if (failed.length && !error) problems.push(`Football: some scoreboards failed (${failed.join("; ")})`);

  const games = answers.flatMap((answer) => {
    if (!("board" in answer)) return [];
    const competition = answer.board.leagues?.[0]?.name?.trim() ?? answer.league;
    return (answer.board.events ?? []).flatMap((event): Game[] => {
      const game = event.competitions?.[0];
      const side = (where: "home" | "away") => game?.competitors.find((c) => c.homeAway === where);
      const [home, away] = [side("home"), side("away")];
      if (!game || !home || !away) return [];
      const stage = game.altGameNote?.trim();
      const status = event.status?.type;
      const shootout = home.shootoutScore != null && away.shootoutScore != null ? `${home.shootoutScore}–${away.shootoutScore} pens` : null;
      return [{
        fixture: {
          id: event.id, league: answer.league, kickoff: event.date, home: home.team.displayName.trim(), away: away.team.displayName.trim(),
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
  return { games, error, unread: new Set(answers.flatMap((a) => ("error" in a && a.day !== today ? [a.league] : []))) };
}

/** Veikkausliiga's games of the season, from FotMob. */
async function fotmobGames(feeds: Feeds): Promise<Game[]> {
  const response = await feeds.get("https://www.fotmob.com/api/data/leagues?id=51");
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const league = (await response.json()) as FotmobLeague;
  const competition = league.details?.name?.trim() || "Veikkausliiga";
  return (league.fixtures?.allMatches ?? []).map((match) => {
    const goals = match.status.scoreStr?.match(/^\s*(\d+)\s*-\s*(\d+)\s*$/);
    return {
      fixture: {
        id: `${FOTMOB_PREFIX}${match.id}`, league: VEIKKAUSLIIGA, kickoff: match.status.utcTime,
        home: match.home.name.trim(), away: match.away.name.trim(), competition, stage: null, notes: [],
      },
      off: match.status.cancelled === true,
      finland: false,
      ended: match.status.finished && !match.status.cancelled && goals ? { goals: [goals[1]!, goals[2]!], after: null } : null,
    };
  });
}

/**
 * The day's Fixtures, the Finland men's games, and with `results` the games that ended yesterday. `unread` are the
 * leagues whose games of yesterday couldn't all be read. Throws when neither ESPN's scoreboards nor FotMob could be
 * read; either one failing leaves the other's games.
 */
export async function readFixtures(feeds: Feeds, now: Date, problems: string[], { results: withResults = false } = {}) {
  const day = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  const [today, yesterday] = [dayOf(now), dayOf(day(-1))];
  // ESPN's days are US Eastern days, so the early hours of a Finnish day are on the scoreboard of the day before.
  const days = [...(withResults ? [day(-2)] : []), day(-1), now].map(compact);
  const [espn, fotmob] = await Promise.all([
    espnGames(feeds, days, compact(now), problems),
    fotmobGames(feeds).then((games) => ({ games, error: null }), (error) => ({ games: [], error: why(error) })),
  ]);
  if (espn.error && fotmob.error) throw new Error(`ESPN: ${espn.error}; FotMob: ${fotmob.error}`);
  if (espn.error) problems.push(`Football: ESPN failed (${espn.error})`);
  if (fotmob.error) {
    problems.push(`Football: Veikkausliiga failed (FotMob: ${fotmob.error})`);
    espn.unread.add(VEIKKAUSLIIGA);
  }

  const fixtures = new Map<string, Fixture>();
  const ended = new Map<string, Score>();
  const finland = new Set<string>();
  for (const { fixture, off, finland: finlandPlays, ended: score } of [...espn.games, ...fotmob.games]) {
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
  ...(ids.some((id) => !id.startsWith(FOTMOB_PREFIX)) ? [FOOTBALL_CREDIT] : []),
  ...(ids.some((id) => id.startsWith(FOTMOB_PREFIX)) ? [VEIKKAUSLIIGA_CREDIT] : []),
];

const SCORES_UNREAD = "Some of yesterday's scores couldn't be read.";

/** A final score on one line: "Arsenal 2–2 Manchester City", with "(4–2 pens)" or "(a.e.t.)" after a game that went on. */
export const scoreLine = (s: Score) => `${s.home} ${s.goals[0]}–${s.goals[1]} ${s.away}${s.after ? ` (${s.after})` : ""}`;

/** A kickoff in local time: "19:00". */
export const kickoffTime = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** A Fixture on one line, as the prompt and the Dry-run give it. */
export const fixtureLine = (f: Fixture) =>
  `${kickoffTime(f.kickoff)} ${f.home} v ${f.away} (${[f.stage ?? f.competition, ...f.notes].join("; ")})`;
