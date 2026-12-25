import { describe, expect, it } from "vitest";

import { formatWeatherObservationFacts, observationFacts } from "@/lib/weatherObservationCopy";

const NOW = new Date("2026-09-24T13:30:00.000Z");

describe("formatWeatherObservationFacts", () => {
  it("never pairs a precipitating sky with a 0% chance of rain", () => {
    const line = formatWeatherObservationFacts({
      feelsLikeC: 11,
      condition: "Drizzle",
      precipitationProbabilityPct: 0,
      windKph: null,
      isDay: true,
      sunsetAt: null,
      now: NOW,
    });
    expect(line).toBe("Feels like 11°C, drizzle, daylight.");
  });
});

describe("observationFacts", () => {
  it("keeps an old day's sunset and darkness off a stale reading", () => {
    // Observed 01:45 BST on 3 Sept, read at 09:30 BST on 25 Sept: that night's
    // sunset and darkness must not sit beside today's date.
    const facts = observationFacts({
      observation: {
        feelsLikeC: 19,
        condition: "Cloudy",
        precipitationProbabilityPct: 6,
        windKph: 14,
        observedAt: "2026-09-03T00:45:00.000Z",
      },
      nightArea: "shoreditch",
      now: new Date("2026-09-25T08:30:00.000Z"),
      stale: true,
    });
    expect(facts.factsLine).toBe("Last reading: feels like 19°C, cloudy, 6% chance of rain, 9 mph wind.");
    expect(facts.isDay).toBeNull();
    expect(facts.checkedLabel).toBe("Last checked 22 days ago");
  });
});
