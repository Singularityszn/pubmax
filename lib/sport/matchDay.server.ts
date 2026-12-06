import "server-only";

import { createHash } from "node:crypto";
import { londonDayKey } from "@/lib/londonHour";
import { operatorProposalsStore } from "@/lib/operatorProposalsStore";
import { sportFixtureSource } from "@/lib/sport/fixtureSource";
import { normaliseFixtureTitle } from "@/lib/sport/fixtureIdentity";
import { londonMatchTime, type MatchFixture } from "@/lib/sport/matchDay";
import { isPastDated } from "@/lib/whatsOn";
import { whatsOnListingStore } from "@/lib/whatsOnListingStore";
import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { SPORT_FIXTURES, londonWallClockToIso } from "../../scripts/whatson/sportFixtures.mjs";

export function matchFixtureKey(title: string, kickoff: string): string {
  return createHash("sha256").update(JSON.stringify([normaliseFixtureTitle(title), kickoff])).digest("hex");
}

export async function matchFixtures(now = Date.now(), includeStarted = false): Promise<MatchFixture[]> {
  const catalog = new Map<string, MatchFixture>();
  function add(title: string, startsAt: string | null, source: MatchFixture["source"]) {
    const instant = Date.parse(startsAt ?? "");
    if (!Number.isFinite(instant) || (!includeStarted && instant <= now)) return;
    const kickoff = new Date(instant).toISOString();
    const key = matchFixtureKey(title, kickoff);
    catalog.set(key, { key, title, kickoff, source });
  }
  for (const fixture of SPORT_FIXTURES) {
    add(fixture.title, londonWallClockToIso(fixture.kickoffLondonDate, fixture.kickoffLondonTime), fixture.source);
  }
  const snapshot = await whatsOnListingStore().readAll({ kind: "sport", ...(includeStarted ? {} : { sportStartsFrom: now }) });
  if (snapshot.failed) throw new Error("Fixture listings are unavailable");
  for (const row of snapshot.rows) {
    const source = sportFixtureSource(row.id);
    if (source && row.startsAt && (includeStarted || !isPastDated(row, now))) add(row.title, row.startsAt, source);
  }
  return [...catalog.values()].sort((a, b) => a.kickoff.localeCompare(b.kickoff) || a.title.localeCompare(b.title));
}

export function screeningEvent(fixture: MatchFixture) {
  const kickoff = Date.parse(fixture.kickoff);
  return {
    title: `Showing ${fixture.title}`,
    startsAt: `${londonMatchTime.format(kickoff)} London time`,
    onDate: londonDayKey(kickoff),
  };
}

export async function screeningConfirmations(key: string) {
  const confirmations = new Map<string, string>();
  for (const row of await operatorProposalsStore().listScreenings(key)) {
    const id = canonicalBundledVenueId(row.venueId);
    if (!confirmations.has(id)) confirmations.set(id, row.confirmedAt);
  }
  return confirmations;
}

export async function matchScreenings(key: string) {
  const fixture = (await matchFixtures()).find((row) => row.key === key);
  const confirmations = fixture ? await screeningConfirmations(key) : new Map<string, string>();
  return { fixture, confirmations };
}
