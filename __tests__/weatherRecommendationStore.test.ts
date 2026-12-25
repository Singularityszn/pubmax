import { beforeEach, describe, expect, it } from "vitest";

import {
  __resetWeatherRecommendations,
  memoryWeatherRecommendationStore,
} from "@/lib/weatherRecommendationStore";
import type {
  WeatherRecommendationInput,
} from "@/lib/weatherRecommendations";

function input(
  overrides: Partial<
    WeatherRecommendationInput & { actorHash: string }
  > = {},
): WeatherRecommendationInput & { actorHash: string } {
  return {
    venueId: "venue-1",
    condition: "warm",
    reason: "The back garden catches the evening light.",
    contributorHandle: "night_owl",
    actorHash: "actor-a",
    ...overrides,
  };
}

describe("memoryWeatherRecommendationStore", () => {
  beforeEach(() => {
    __resetWeatherRecommendations();
  });

  it("refuses a write when private actor provenance is unavailable", async () => {
    const withoutActor = input();
    delete (withoutActor as Partial<typeof withoutActor>).actorHash;

    await expect(
      memoryWeatherRecommendationStore.create(withoutActor, 1_000),
    ).rejects.toThrow("Account key is missing.");
  });
});
