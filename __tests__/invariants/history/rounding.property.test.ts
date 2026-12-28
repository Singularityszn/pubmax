// CLASS: rounding and pence.
// A figure that is rounded or split still agrees with the whole it came from:
// the parts add up, and the unit shown agrees with the rounded number.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { check } from "./support";

const T0 = Date.UTC(2026, 10, 14, 19, 0, 0);
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
// A unit changes at 1000 m, so half of the distances sit close to that boundary.
const distanceKm = fc.oneof(fc.double({ min: 0.1, max: 40, noNaN: true }), fc.double({ min: 0.99, max: 1.01, noNaN: true }));

describe("rounding and pence: parts add up and the unit agrees with the number", () => {
  it("round shares add up to the spend when people join and leave", async () => {
    const { splitRoundTab } = await import("@/lib/splitRoundTab");
    const member = fc.record({ joined: fc.integer({ min: 0, max: 60 }), stay: fc.option(fc.integer({ min: 1, max: 240 }), { nil: null }) });
    const spend = fc.record({ minute: fc.integer({ min: 0, max: 300 }), payer: fc.nat(), pence: fc.integer({ min: 1, max: 20_000 }) });
    await check(fc.property(fc.array(member, { minLength: 1, maxLength: 6 }), fc.array(spend, { maxLength: 12 }), (people, turns) => {
      const members = people.map((person, index) => ({
        handle: `p${index}`,
        joinedAt: at(person.joined),
        departedAt: person.stay === null ? null : at(person.joined + person.stay),
      }));
      const spends = turns.flatMap((turn, index) => {
        const present = people.flatMap((person, who) =>
          person.joined <= turn.minute && (person.stay === null || turn.minute < person.joined + person.stay) ? [who] : []);
        if (present.length === 0) return [];
        return [{ id: `s${index}`, payerHandle: `p${present[turn.payer % present.length]}`, recordedAt: at(turn.minute), totalPence: turn.pence }];
      });
      const tab = splitRoundTab(members, spends);
      const total = spends.reduce((sum, turn) => sum + turn.totalPence, 0);
      expect(tab).not.toBeNull();
      expect(tab!.totalPence).toBe(total);
      expect(tab!.people.reduce((sum, person) => sum + person.sharePence, 0)).toBe(total);
      expect(tab!.people.reduce((sum, person) => sum + person.paidPence, 0)).toBe(total);
      for (const person of tab!.people) expect(Number.isInteger(person.sharePence) && person.sharePence >= 0).toBe(true);
    }));
  });

  it("a search distance in metres is under 1000, and the label is near the distance", async () => {
    const { formatSuggestDistance } = await import("@/lib/mapSearchSuggest");
    await check(fc.property(distanceKm, (km) => {
      const label = formatSuggestDistance(km, "user");
      const metres = /^(\d+) m away$/.exec(label);
      const kilometres = /^(\d+\.\d) km away$/.exec(label);
      expect(metres !== null || kilometres !== null).toBe(true);
      if (metres) {
        expect(Number(metres[1])).toBeLessThan(1000);
        expect(Math.abs(Number(metres[1]) - km * 1000)).toBeLessThanOrEqual(0.5);
      } else {
        expect(Math.abs(Number(kilometres![1]) - km)).toBeLessThanOrEqual(0.05 + 1e-9);
      }
    }));
  });

  it("a walking distance in metres is under 1000", async () => {
    const { legWalkSummary } = await import("@/lib/legOptions");
    await check(fc.property(
      distanceKm.map((km) => km * 1000), fc.constantFrom("walk" as const, "transit" as const), fc.boolean(),
      (walkMetres, kind, estimate) => {
        const summary = legWalkSummary({ kind, estimate, walkMetres });
        const metres = /^~?(\d+) m\b/.exec(summary ?? "");
        const kilometres = /^~?(\d+\.\d) km\b/.exec(summary ?? "");
        expect(metres !== null || kilometres !== null).toBe(true);
        if (metres) expect(Number(metres[1])).toBeLessThan(1000);
      },
    ));
  });

  it("the weather line never puts a 0% chance of rain beside rain", async () => {
    const { formatWeatherObservationFacts } = await import("@/lib/weatherObservationCopy");
    const wet = fc.constantFrom("Light drizzle", "Rain", "Heavy rain showers", "Sleet", "Snow", "Thunderstorm", "Light rain");
    await check(fc.property(wet, fc.double({ min: 0, max: 100, noNaN: true }), fc.double({ min: -5, max: 30, noNaN: true }), fc.boolean(),
      (condition, precipitationProbabilityPct, feelsLikeC, stale) => {
        const line = formatWeatherObservationFacts({
          feelsLikeC, condition, precipitationProbabilityPct, windKph: null, sunsetAt: null, isDay: null, stale, now: new Date(T0),
        } as Parameters<typeof formatWeatherObservationFacts>[0]);
        expect(line).not.toMatch(/\b0% chance of rain/);
      },
    ));
  });
});
