import { describe, expect, it, vi } from "vitest";

import {
  fetchLiveSportFixtures,
  liveSportFixtureInternals,
  SPORT_FIXTURE_HORIZON_MS,
} from "@/lib/sport/liveFixtures";

const FOOTBALL_MATCH = {
  id: 77,
  homeTeam: { name: "Arsenal" },
  awayTeam: { name: "Spurs" },
  utcDate: "2026-10-07T19:00:00Z",
  status: "SCHEDULED",
  competition: { name: "Premier League" },
};

const NOW = Date.parse("2026-10-05T12:00:00.000Z");

function stubSportKeys(footballKey = "", sportsDbKey = "paid-test-key") {
  vi.stubEnv("FOOTBALL_DATA_API_KEY", footballKey);
  vi.stubEnv("THESPORTSDB_API_KEY", sportsDbKey);
}

describe("live sport fixtures", () => {
  it("drops finished, cancelled and postponed football matches", () => {
    for (const status of ["FINISHED", "CANCELLED", "POSTPONED"]) {
      expect(liveSportFixtureInternals.normaliseFootballDataMatch({ ...FOOTBALL_MATCH, status })).toBeNull();
    }
  });

  it("reads kickoff from UTC, not the venue's local clock", () => {
    for (const utcDate of ["2026-10-21T19:00:00", "2026-10-21T19:00:00Z", "2026-10-21T19:00:00+00:00"]) {
      expect(liveSportFixtureInternals.normaliseFootballDataMatch({ ...FOOTBALL_MATCH, utcDate })).toMatchObject({
        kickoffLondonDate: "2026-10-21",
        kickoffLondonTime: "20:00",
      });
    }
  });

  it("drops football kicking off in the Saturday 3pm blackout", () => {
    const match = (id: number, utcDate: string) => ({
      id,
      utcDate,
      status: "TIMED",
      homeTeam: { name: "Home" },
      awayTeam: { name: "Away" },
    });

    expect(liveSportFixtureInternals.normaliseFootballDataMatch(match(1, "2026-10-10T14:00:00Z"))).toBeNull();
    expect(
      liveSportFixtureInternals.normaliseFootballDataMatch(match(2, "2026-10-10T16:30:00Z")),
    ).toMatchObject({ kickoffLondonTime: "17:30" });
    expect(
      liveSportFixtureInternals.normaliseFootballDataMatch(match(3, "2026-10-11T14:00:00Z")),
    ).toMatchObject({ kickoffLondonTime: "15:00" });
  });

  it("ignores TheSportsDB fixtures alongside permitted football", async () => {
    stubSportKeys("test-key", "paid-test-key");
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("football-data.org")) {
        const matches = url.includes("/PL/")
          ? [{
            id: 77,
            utcDate: "2026-10-07T19:00:00Z",
            status: "TIMED",
            homeTeam: { name: "Arsenal" },
            awayTeam: { name: "Spurs" },
            competition: { name: "Premier League" },
          }]
          : [];
        return { ok: true, status: 200, json: async () => ({ matches }) } as Response;
      }
      if (url.includes("id=4414")) {
        const events = [{
          idEvent: "rugby-1",
          strHomeTeam: "Harlequins",
          strAwayTeam: "Saracens",
          strTimestamp: "2026-10-10T14:00:00",
          strStatus: "NS",
        }];
        return { ok: true, status: 200, json: async () => ({ events }) } as Response;
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    const fixtures = await fetchLiveSportFixtures({
      now: NOW,
      endMs: NOW + SPORT_FIXTURE_HORIZON_MS,
      fetchImpl,
    });
    expect(fixtures.map((fixture) => fixture.id)).toEqual(["fd-77"]);
    vi.unstubAllEnvs();
  });
});
