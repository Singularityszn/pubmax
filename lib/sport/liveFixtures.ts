import { londonWallClockToIso } from "../../scripts/whatson/sportFixtures.mjs";
import type { SportFixture } from "../../scripts/whatson/sportFixtures.d.mts";
import { POINT_ROW_GRACE_MS } from "@/lib/whatsOn";
import { openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { normaliseFixtureTitle } from "@/lib/sport/fixtureIdentity";

/**
 * How far ahead the refresh keeps fixtures and weekly nights. Nine days covers
 * today and the next seven whole nights until the following run, without
 * fanning weeks of fixtures out across every sport pub.
 */
export const NIGHTS_AHEAD_MS = 9 * 24 * 60 * 60 * 1000;

/** One deadline per provider lane, so a slow upstream cannot eat the cron budget. */
const SPORT_LANE_TIMEOUT_MS = 8_000;

const FOOTBALL_DATA_SOURCE = {
  label: "football-data.org",
  url: "https://www.football-data.org/",
};

/** football-data.org competitions we care about for pub screens, with the name its rows carry. */
const FOOTBALL_DATA_COMPETITIONS = {
  PL: "Premier League",
  CL: "UEFA Champions League",
  ELC: "Championship",
} as const;
type CompetitionCode = keyof typeof FOOTBALL_DATA_COMPETITIONS;

/** The league a stored fixture title names. Rows written before this release say "Champions League". */
export function fixtureLeague(title: string): string {
  const league = title.slice(title.lastIndexOf(" - ") + 3);
  return league === "Champions League" ? FOOTBALL_DATA_COMPETITIONS.CL : league;
}

/**
 * UK football's Saturday 14:45-17:15 broadcast blackout: no pub can legally
 * screen a match kicking off inside it, so a row claiming one would be false.
 */
function isFootballBlackoutKickoff(wall: { date: string; time: string }): boolean {
  const saturday = new Date(`${wall.date}T12:00:00Z`).getUTCDay() === 6;
  return saturday && wall.time >= "14:45" && wall.time < "17:15";
}

export type FetchLiveSportFixturesOpts = {
  now: number;
  endMs: number;
  fetchImpl?: typeof fetch;
};

type LaneOpts = FetchLiveSportFixturesOpts & { startMs: number; signal: AbortSignal };

function readEnvKey(name: string): string | undefined {
  const value = process.env[name];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function isoDateUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function londonWallClockFromUtc(isoUtc: string): { date: string; time: string } | null {
  const instant = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(isoUtc) ? isoUtc : `${isoUtc}Z`);
  if (!Number.isFinite(instant)) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date(instant));
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value;
  const day = pick("day");
  const month = pick("month");
  const year = pick("year");
  const hour = pick("hour");
  const minute = pick("minute");
  if (!day || !month || !year || hour === undefined || minute === undefined) return null;
  const hh = hour === "24" ? "00" : hour;
  return {
    date: `${year}-${month}-${day}`,
    time: `${hh}:${minute}`,
  };
}

function fixtureInstantMs(fixture: SportFixture): number | null {
  const iso = londonWallClockToIso(fixture.kickoffLondonDate, fixture.kickoffLondonTime);
  if (!iso) return null;
  return Date.parse(iso);
}

function inWindow(fixture: SportFixture, startMs: number, endMs: number): boolean {
  const kickoff = fixtureInstantMs(fixture);
  if (kickoff === null || !Number.isFinite(kickoff)) return false;
  return kickoff >= startMs && kickoff <= endMs;
}

export function dedupeFixtures(fixtures: SportFixture[]): SportFixture[] {
  const seen = new Set<string>();
  const out: SportFixture[] = [];
  for (const fixture of fixtures) {
    const title = normaliseFixtureTitle(fixture.title);
    const key = `${fixture.kickoffLondonDate}|${fixture.kickoffLondonTime}|${title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(fixture);
  }
  out.sort((a, b) => {
    const ak = fixtureInstantMs(a) ?? 0;
    const bk = fixtureInstantMs(b) ?? 0;
    return ak - bk || a.id.localeCompare(b.id);
  });
  return out;
}

type FootballDataMatch = {
  id?: number;
  utcDate?: string;
  status?: string;
  /** A tie with no teams drawn yet names them null. */
  homeTeam?: { name?: string | null };
  awayTeam?: { name?: string | null };
  venue?: string;
};

/** Finished, cancelled or postponed. Read first, because such an entry needs no kickoff or teams. */
function isOff(match: FootballDataMatch | null): boolean {
  return /^(?:FINISHED|CANCELLED|POSTPONED)$/i.test(match?.status ?? "");
}

/** A tie with no teams drawn yet is readable. One with no team field or no real kickoff is not. */
function isReadable(match: FootballDataMatch | null): boolean {
  return typeof match?.utcDate === "string" && londonWallClockFromUtc(match.utcDate) !== null &&
    match.homeTeam?.name !== undefined && match.awayTeam?.name !== undefined;
}

function normaliseFootballDataMatch(match: FootballDataMatch, competition: string): SportFixture | null {
  const utcDate = match.utcDate;
  const home = match.homeTeam?.name;
  const away = match.awayTeam?.name;
  if (!utcDate || !home || !away) return null;
  if (isOff(match)) return null;
  const wall = londonWallClockFromUtc(utcDate);
  if (!wall || isFootballBlackoutKickoff(wall)) return null;
  const venue = typeof match.venue === "string" && match.venue.length > 0 ? match.venue : "TBC";
  const id = typeof match.id === "number" ? `fd-${match.id}` : `fd-${home}-${away}-${wall.date}`;
  return {
    id,
    title: `${home} v ${away} - ${competition}`,
    competition,
    venue,
    kickoffLondonDate: wall.date,
    kickoffLondonTime: wall.time,
    source: FOOTBALL_DATA_SOURCE,
  };
}

/** Ids are `fd-<match id>`, as in a stored row. `unreadable` is set when an entry cannot even be named. */
type LeagueRead = { fixtures: SportFixture[]; offIds: string[]; unreadIds: string[]; unreadable: boolean };

async function fetchFootballDataCompetition(opts: LaneOpts, key: string, code: CompetitionCode): Promise<LeagueRead> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = openDataSourceUrl("football-data-fixtures", `competitions/${code}/matches`);
  url.searchParams.set("dateFrom", isoDateUtc(opts.startMs));
  url.searchParams.set("dateTo", isoDateUtc(opts.endMs));
  const res = await fetchImpl(url, {
    headers: {
      accept: "application/json",
      "X-Auth-Token": key,
      "user-agent": "PubmaxxingBot/0.1 (+https://pubmaxxing.com)",
    },
    redirect: "error",
    signal: opts.signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`returned ${res.status}${body ? `: ${body.slice(0, 120)}` : ""}`);
  }
  const payload = (await res.json()) as { matches?: FootballDataMatch[] } | null;
  const matches = payload?.matches;
  if (!Array.isArray(matches)) throw new Error("match list unreadable");
  const named = (match: FootballDataMatch | null) => typeof match?.id === "number" ? [`fd-${match.id}`] : [];
  const unread = matches.filter((match) => !isOff(match) && !isReadable(match));
  return {
    fixtures: matches.flatMap((match) => (isReadable(match) && normaliseFootballDataMatch(match, FOOTBALL_DATA_COMPETITIONS[code])) || [])
      .filter((fixture) => inWindow(fixture, opts.startMs, opts.endMs)),
    offIds: matches.filter(isOff).flatMap(named),
    unreadIds: unread.flatMap(named),
    unreadable: unread.some((match) => named(match).length === 0),
  };
}

export type LiveSportFixtures = {
  /** False without a key. football-data.org was not asked. */
  configured: boolean;
  fixtures: SportFixture[];
  /** Matches that are over, cancelled or postponed. No stored row for them stands. */
  offIds: string[];
  /** Matches still listed that we could not read. Their stored rows stand. */
  unreadIds: string[];
  /** Leagues that could not be read. Their stored rows stand. */
  failed: { competition: string; reason: string }[];
};

export async function fetchLiveSportFixtures(opts: FetchLiveSportFixturesOpts): Promise<LiveSportFixtures> {
  const key = readEnvKey("FOOTBALL_DATA_API_KEY");
  const answer: LiveSportFixtures = { configured: key !== undefined, fixtures: [], offIds: [], unreadIds: [], failed: [] };
  if (!key) return answer;
  const lane = { ...opts, startMs: opts.now - POINT_ROW_GRACE_MS.sport, signal: AbortSignal.timeout(SPORT_LANE_TIMEOUT_MS) };
  const codes = Object.keys(FOOTBALL_DATA_COMPETITIONS) as CompetitionCode[];
  const reads = await Promise.allSettled(codes.map((code) => fetchFootballDataCompetition(lane, key, code)));
  reads.forEach((read, index) => {
    const competition = FOOTBALL_DATA_COMPETITIONS[codes[index]!];
    if (read.status === "rejected") {
      answer.failed.push({ competition, reason: read.reason instanceof Error ? read.reason.message : String(read.reason) });
      return;
    }
    answer.fixtures.push(...read.value.fixtures);
    answer.offIds.push(...read.value.offIds);
    answer.unreadIds.push(...read.value.unreadIds);
    if (read.value.unreadable) answer.failed.push({ competition, reason: "a match could not be read" });
  });
  answer.fixtures = dedupeFixtures(answer.fixtures);
  return answer;
}

export const liveSportFixtureInternals = {
  normaliseFootballDataMatch,
  londonWallClockFromUtc,
  inWindow,
};
