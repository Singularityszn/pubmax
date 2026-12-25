import { beforeEach, describe, expect, it, vi } from "vitest";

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

  it("keeps keyless development rows across a route module reload", async () => {
    vi.resetModules();
    const firstModule = await import("@/lib/weatherRecommendationStore");
    firstModule.__resetWeatherRecommendations();
    await firstModule.memoryWeatherRecommendationStore.create(input(), 1_000);

    vi.resetModules();
    const reloadedModule = await import("@/lib/weatherRecommendationStore");

    expect(
      await reloadedModule.memoryWeatherRecommendationStore.listForVenue(
        "venue-1",
      ),
    ).toMatchObject({
      status: "ready",
      recommendations: [
        expect.objectContaining({ contributorHandle: "night_owl" }),
      ],
    });
    reloadedModule.__resetWeatherRecommendations();
  });
});
