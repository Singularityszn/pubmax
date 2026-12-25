import { describe, expect, it } from "vitest";

import { conditionForCode } from "@/lib/weatherCondition.mjs";
import {
  conditionsForWeather,
  validateWeatherRecommendation,
  weatherRecommendationErrorField,
  WEATHER_RECOMMENDATION_ERRORS,
} from "@/lib/weatherRecommendations";

describe("validateWeatherRecommendation", () => {
  it("removes markup and control characters before storing the opinion", () => {
    const result = validateWeatherRecommendation({
      venueId: "venue-1",
      condition: "cold",
      reason: "<b>Fire\u0000 in the snug</b>",
      contributorHandle: "night_owl",
    });
    expect(result).toEqual({
      ok: true,
      value: {
        venueId: "venue-1",
        condition: "cold",
        reason: "bFire in the snug/b",
        contributorHandle: "night_owl",
      },
    });
  });
});

describe("conditionsForWeather", () => {
  it("reads rain off the current condition, never a forecast probability", () => {
    expect(
      conditionsForWeather({
        condition: "Drizzle",
        feelsLikeC: 12,
        precipitationProbabilityPct: 20,
        windKph: null,
      }),
    ).toEqual(["raining"]);
    expect(
      conditionsForWeather({
        condition: "Rain",
        feelsLikeC: 12,
        precipitationProbabilityPct: 0,
        windKph: 8,
      }),
    ).toEqual(["raining"]);
    expect(
      conditionsForWeather({
        condition: "Thunderstorm",
        feelsLikeC: 12,
        precipitationProbabilityPct: 0,
        windKph: 8,
      }),
    ).toEqual(["raining"]);
    expect(
      conditionsForWeather({
        condition: "Cloudy",
        feelsLikeC: 12,
        precipitationProbabilityPct: 95,
        windKph: 8,
      }),
    ).toEqual([]);
  });
});

describe("the matcher against the shipped condition vocabulary", () => {
  // Every WMO code both producers translate, run through the matcher, so a
  // reworded condition (say WMO 85 becoming "Snow showers") fails here rather
  // than quietly re-entering the raining set.
  const SNOW_CODES = [71, 73, 75, 77, 85, 86];

  function conditionsFor(code: number): string[] {
    return conditionsForWeather({
      condition: conditionForCode(code),
      feelsLikeC: 12,
      precipitationProbabilityPct: 50,
      windKph: 10,
    });
  }

  it("never calls a snow code raining", () => {
    for (const code of SNOW_CODES) {
      expect(conditionsFor(code), `code ${code}`).toEqual([]);
    }
  });
});

describe("weatherRecommendationErrorField", () => {
  it("routes every refusal the validator can produce to its own field", () => {
    const refusals = [
      validateWeatherRecommendation({
        venueId: "venue-1",
        condition: "warm",
        reason: "The garden stays bright.",
        contributorHandle: "",
      }),
      validateWeatherRecommendation({
        venueId: "venue-1",
        condition: "warm",
        reason: "Nice.",
        contributorHandle: "night_owl",
      }),
      validateWeatherRecommendation({
        venueId: "",
        condition: "warm",
        reason: "The garden stays bright.",
        contributorHandle: "night_owl",
      }),
    ].map((result) => (result.ok ? "" : result.error));

    expect(refusals.map(weatherRecommendationErrorField)).toEqual([
      "handle",
      "reason",
      null,
    ]);
    expect(
      weatherRecommendationErrorField(
        WEATHER_RECOMMENDATION_ERRORS.reasonUnclear,
      ),
    ).toBe("reason");
  });
});
