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
  status?: { type?: { name?: string } };
  competitions: {
    altGameNote?: string;
    notes?: { headline?: string }[];
    competitors: { homeAway: "home" | "away"; team: { id: string; displayName: string } }[];
  }[];
};
type Scoreboard = { leagues?: { name?: string }[]; events?: EspnEvent[] };

/** Games that won't be played on the day aren't Fixtures. */
const OFF = new Set(["STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_ABANDONED"]);

/** `YYYYMMDD`, as ESPN's `dates` takes it. */
const compact = (day: Date) => dayOf(day).replaceAll("-", "");

/** The day's Fixtures and the Finland men's games among them. Throws when no scoreboard could be read. */
export async function readFixtures(feeds: Feeds, now: Date, problems: string[]) {
  const today = dayOf(now);
  // ESPN's days are US Eastern days, so the early hours of a Finnish day are on the scoreboard of the day before.
  const days = [new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1), now].map(compact);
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

  const byId = new Map<string, Fixture>();
  const finland = new Set<string>();
  for (const answer of answers) {
    if (!("board" in answer)) continue;
    const competition = answer.board.leagues?.[0]?.name?.trim() ?? answer.league;
    for (const event of answer.board.events ?? []) {
      const game = event.competitions?.[0];
      const kickoff = new Date(event.date);
      if (byId.has(event.id) || !game || Number.isNaN(kickoff.getTime()) || dayOf(kickoff) !== today) continue;
      if (OFF.has(event.status?.type?.name ?? "")) continue;
      const side = (where: "home" | "away") => game.competitors.find((c) => c.homeAway === where)?.team;
      const [home, away] = [side("home"), side("away")];
      if (!home || !away) continue;
      const stage = game.altGameNote?.trim();
      byId.set(event.id, {
        id: event.id, league: answer.league, kickoff: kickoff.toISOString(), home: home.displayName.trim(), away: away.displayName.trim(),
        competition, stage: stage && stage !== competition ? stage : null,
        notes: (game.notes ?? []).flatMap((n) => (n.headline?.trim() ? [n.headline.trim()] : [])),
      });
      if (home.id === FINLAND_MEN || away.id === FINLAND_MEN) finland.add(event.id);
    }
  }
  const fixtures = [...byId.values()].sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  return { fixtures, finland };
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

/** The football widget's Feed line: the picked games, credited to ESPN when there are any. */
export function footballLine(picks: Pick[]) {
  const games = picks.map((p) => `  ${fixtureLine(p)}${p.reason ? `: ${p.reason}` : ""}`);
  return { text: `Football today:\n${games.join("\n")}`, credits: picks.length ? [FOOTBALL_CREDIT] : [], picks };
}

/** A kickoff in local time: "19:00". */
export const kickoffTime = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** A Fixture on one line, as the prompt and the Dry-run give it. */
export const fixtureLine = (f: Fixture) =>
  `${kickoffTime(f.kickoff)} ${f.home} v ${f.away} (${[f.stage ?? f.competition, ...f.notes].join("; ")})`;
