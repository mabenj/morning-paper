// The football Feed: the day's Fixtures from ESPN's soccer scoreboards, and the games Claude picks from them.
// Kickoffs, teams and competitions come from ESPN only; Claude only chooses which Fixtures show and why.
import type { Feeds } from "./app";
import { dayOf } from "./dates";

/** A game from the football Feed. `kickoff` is an ISO moment; `stage` and `notes` say where in the competition it stands. */
export type Fixture = {
  id: string; league: string; kickoff: string; home: string; away: string; competition: string; stage: string | null; notes: string[];
};
/** A Fixture shown on the Paper, with Claude's reason for it (none for a Finland game Claude left out). */
export type Pick = Fixture & { reason: string | null };
/** A finished game's final score: the goals home and away, and how it was settled after 90 minutes, if it was ("a.e.t.", "4–2 pens"). */
export type Score = { id: string; kickoff: string; home: string; away: string; competition: string; goals: [string, string]; after: string | null };

export const FOOTBALL_CREDIT = "football fixtures from ESPN";

/**
 * The leagues Claude picks from: the big five, the UEFA club competitions, the major domestic cups, and men's and
 * women's internationals. Veikkausliiga isn't here: ESPN has no data for it.
 */
const LEAGUES = [
  "eng.1", "esp.1", "ita.1", "ger.1", "fra.1",
  "uefa.champions", "uefa.europa", "uefa.europa.conf",
  "eng.fa", "esp.copa_del_rey", "ger.dfb_pokal", "ita.coppa_italia",
  "fifa.world", "fifa.worldq.uefa", "fifa.wcq.ply", "uefa.euro", "uefa.euroq", "uefa.nations", "fifa.friendly",
  "fifa.wwc", "fifa.wworldq.uefa", "uefa.weuro", "uefa.w.nations", "fifa.friendly.w",
];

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

/** Games that won't be played on the day aren't Fixtures. */
const OFF = new Set(["STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_ABANDONED"]);

/** `YYYYMMDD`, as ESPN's `dates` takes it. */
const compact = (day: Date) => dayOf(day).replaceAll("-", "");

/**
 * The day's Fixtures, the Finland men's games, and with `results` the games that ended yesterday. `unread` are the
 * leagues whose scoreboards of yesterday couldn't all be read. Throws when no scoreboard could be read.
 */
export async function readFixtures(feeds: Feeds, now: Date, problems: string[], { results: withResults = false } = {}) {
  const day = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  const [today, yesterday] = [dayOf(now), dayOf(day(-1))];
  // ESPN's days are US Eastern days, so the early hours of a Finnish day are on the scoreboard of the day before.
  const days = [...(withResults ? [day(-2)] : []), day(-1), now].map(compact);
  const requests = LEAGUES.flatMap((league) => days.map((day) => ({ league, day })));
  const answers = await Promise.all(
    requests.map(async ({ league, day }) => {
      try {
        const response = await feeds.get(`https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?dates=${day}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return { league, board: (await response.json()) as Scoreboard };
      } catch (error) {
        return { league, day, error: error instanceof Error ? error.message : String(error) };
      }
    }),
  );
  const failed = answers.flatMap((a) => ("error" in a ? [`${a.league} ${a.day}: ${a.error}`] : []));
  if (failed.length === answers.length) throw new Error(failed[0]!.replace(/^\S+ \S+: /, ""));
  if (failed.length) problems.push(`Football: some scoreboards failed (${failed.join("; ")})`);
  const unread = new Set(answers.flatMap((a) => ("error" in a && a.day !== compact(now) ? [a.league] : [])));

  const byId = new Map<string, Fixture>();
  const ended = new Map<string, Score>();
  const finland = new Set<string>();
  for (const answer of answers) {
    if (!("board" in answer)) continue;
    const competition = answer.board.leagues?.[0]?.name?.trim() ?? answer.league;
    for (const event of answer.board.events ?? []) {
      const game = event.competitions?.[0];
      const kickoff = new Date(event.date);
      if (byId.has(event.id) || ended.has(event.id) || !game || Number.isNaN(kickoff.getTime())) continue;
      const side = (where: "home" | "away") => game.competitors.find((c) => c.homeAway === where);
      const [home, away] = [side("home"), side("away")];
      if (!home || !away) continue;
      const teams = { id: event.id, kickoff: kickoff.toISOString(), home: home.team.displayName.trim(), away: away.team.displayName.trim() };
      if (home.team.id === FINLAND_MEN || away.team.id === FINLAND_MEN) finland.add(event.id);
      if (dayOf(kickoff) === yesterday && withResults && event.status?.type?.completed) {
        const shootout = home.shootoutScore != null && away.shootoutScore != null ? `${home.shootoutScore}–${away.shootoutScore} pens` : null;
        const after = shootout ?? (event.status.type.name === "STATUS_FINAL_AET" ? "a.e.t." : null);
        ended.set(event.id, { ...teams, competition, goals: [home.score ?? "", away.score ?? ""], after });
      }
      if (dayOf(kickoff) !== today || OFF.has(event.status?.type?.name ?? "")) continue;
      const stage = game.altGameNote?.trim();
      byId.set(event.id, {
        ...teams, league: answer.league, competition, stage: stage && stage !== competition ? stage : null,
        notes: (game.notes ?? []).flatMap((n) => (n.headline?.trim() ? [n.headline.trim()] : [])),
      });
    }
  }
  const fixtures = [...byId.values()].sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  return { fixtures, finland, results: [...ended.values()], unread };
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

/** The football widget's Feed line: the picked games, then last night's scores, credited to ESPN when there are any. */
export function footballLine(picks: Pick[], { scores = [], unread = false }: { scores?: Score[]; unread?: boolean } = {}) {
  const games = picks.map((p) => `  ${fixtureLine(p)}${p.reason ? `: ${p.reason}` : ""}`);
  const missing = unread ? [SCORES_UNREAD] : [];
  const yesterday = [...scores.map((s) => `  ${scoreLine(s)} (${s.competition})`), ...missing.map((m) => `  ${m}`)];
  return {
    text: [...(picks.length ? ["Football today:", ...games] : []), ...(yesterday.length ? ["Football yesterday:", ...yesterday] : [])].join("\n"),
    credits: picks.length || scores.length ? [FOOTBALL_CREDIT] : [], picks, scores, missing,
  };
}

const SCORES_UNREAD = "Some of yesterday's scores couldn't be read.";

/** A final score on one line: "Arsenal 2–2 Manchester City", with "(4–2 pens)" or "(a.e.t.)" after a game that went on. */
export const scoreLine = (s: Score) => `${s.home} ${s.goals[0]}–${s.goals[1]} ${s.away}${s.after ? ` (${s.after})` : ""}`;

/** A kickoff in local time: "19:00". */
export const kickoffTime = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** A Fixture on one line, as the prompt and the Dry-run give it. */
export const fixtureLine = (f: Fixture) =>
  `${kickoffTime(f.kickoff)} ${f.home} v ${f.away} (${[f.stage ?? f.competition, ...f.notes].join("; ")})`;
