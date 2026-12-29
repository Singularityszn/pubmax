import { describe, expect, it } from "vitest";

import {
  BRIEF_DEFAULT_AREA,
  buildWeatherBrief,
  rankTonightPicks,
  type WeatherBrief,
} from "@/lib/todayBrief";
import type { WhatsOnRow } from "@/lib/whatsOn";

// Fixed clock (BST): Saturday 18 July 2026, 09:00 London.
const NOW = new Date("2026-07-18T08:00:00.000Z");
const NOW_MS = NOW.getTime();

// A well-formed weather snapshot with one observation for the default area.
// `ageHours` positions observedAt before NOW; `ttlHours` sets the expiry window.
function snapshot(overrides: {
  feelsLikeC?: number;
  precipitationProbabilityPct?: number;
  condition?: string;
  ageHours?: number;
  ttlHours?: number;
  area?: string;
} = {}) {
  const ageMs = (overrides.ageHours ?? 1) * 3_600_000;
  const observedAt = new Date(NOW_MS - ageMs).toISOString();
  const expiresAt = new Date(NOW_MS - ageMs + (overrides.ttlHours ?? 12) * 3_600_000).toISOString();
  return {
    version: 1,
    generatedAt: observedAt,
    observations: [
      {
        nightArea: overrides.area ?? BRIEF_DEFAULT_AREA,
        observedAt,
        expiresAt,
        condition: overrides.condition ?? "Cloudy",
        feelsLikeC: overrides.feelsLikeC ?? 19.4,
        precipitationProbabilityPct: overrides.precipitationProbabilityPct ?? 0,
        windKph: 13.3,
        source: {
          sourceUrl: "https://api.open-meteo.com/v1/forecast?x=1",
          publisher: "Open-Meteo",
          publishedAt: observedAt,
        },
      },
    ],
  };
}

function makeRow(overrides: Partial<WhatsOnRow> = {}): WhatsOnRow {
  return {
    id: "quiz-1",
    placeName: "The Test Arms",
    kind: "quiz",
    startsAt: "2026-07-18T19:30:00+01:00",
    title: "Pub quiz",
    source: { label: "Question One", url: "https://questionone.com/venues/test-arms/" },
    observedAt: "2026-07-18T06:00:00.000Z",
    confidence: "listed",
    ...overrides,
  };
}

describe("buildWeatherBrief", () => {
  it("builds a fresh verdict with a Checked line and Open-Meteo provenance", () => {
    const brief = buildWeatherBrief(snapshot({ feelsLikeC: 19.4, ageHours: 2 }), NOW) as WeatherBrief;
    expect(brief).not.toBeNull();
    expect(brief.stale).toBe(false);
    expect(brief.factsLine).toMatch(/^Feels like 19°C, cloudy, 0% chance of rain, /);
    expect(brief.checkedLabel).toBe("Checked 2 hours ago");
    // 19.4C, 0% rain, July -> the warm-dry / summer-garden verdict fires.
    expect(brief.verdictLine.length).toBeGreaterThan(0);
    expect(brief.drinkSuggestion.length).toBeGreaterThan(0);
    expect(brief.source).toEqual({
      publisher: "Open-Meteo",
      url: "https://api.open-meteo.com/v1/forecast?x=1",
    });
  });

  it("has no reading once the observation is older than the cut-off", () => {
    // Owner ruling, 17 Oct 2026: /today opened on a reading 44 days old.
    expect(buildWeatherBrief(snapshot({ ageHours: 31 }), NOW)).toBeNull();
    expect(buildWeatherBrief(snapshot({ ageHours: 72 }), NOW)).toBeNull();
    expect(buildWeatherBrief(snapshot({ ageHours: 44 * 24 }), NOW)).toBeNull();
  });

  it("reads 25 July 23:00 at 20C and dry as a terrace night from the area's own sunset", () => {
    const at = new Date("2026-07-25T22:00:00.000Z");
    const observedAt = "2026-07-25T21:45:00.000Z";
    const brief = buildWeatherBrief(
      {
        version: 1,
        generatedAt: observedAt,
        observations: [
          {
            nightArea: BRIEF_DEFAULT_AREA,
            observedAt,
            expiresAt: "2026-07-26T09:45:00.000Z",
            condition: "Clear",
            feelsLikeC: 20,
            precipitationProbabilityPct: 5,
            windKph: 8,
            source: {
              sourceUrl: "https://api.open-meteo.com/v1/forecast?x=1",
              publisher: "Open-Meteo",
              publishedAt: observedAt,
            },
          },
        ],
      },
      at,
    ) as WeatherBrief;
    expect(brief.ruleId).toBe("warm-night");
    expect(brief.venueLens).toBe("any");
    expect(brief.verdictLine).toBe("Warm and dry after dark. Terrace or open-window weather.");
    expect(brief.factsLine).toMatch(/^Feels like 20°C, clear, 5% chance of rain, 5 mph wind, sunset was \d{2}:\d{2}, night\.$/);
  });

  it("keeps the facts but claims no verdict on a grey in-between evening", () => {
    // 12C with 45% rain in July trips the cool-default band (precip < 50): resolves.
    const resolves = buildWeatherBrief(
      snapshot({ feelsLikeC: 12, precipitationProbabilityPct: 45, condition: "Overcast" }),
      NOW,
    );
    // 12C with 55% rain sits in the gap: not hard rain (>= 60), not cool-default
    // (< 50), no seasonal band in July. No verdict.
    const grey = buildWeatherBrief(
      snapshot({ feelsLikeC: 12, precipitationProbabilityPct: 55, condition: "Overcast" }),
      NOW,
    );
    expect(resolves?.ruleId).toBe("cool-default");
    expect(grey).toMatchObject({
      stale: false,
      ruleId: null,
      verdictLine: "",
      drinkSuggestion: "",
      venueLens: "any",
      checkedLabel: "Checked 1 hour ago",
    });
    expect(grey?.factsLine).toMatch(/^Feels like 12°C, overcast, 55% chance of rain, 8 mph wind, /);
  });
});

describe("rankTonightPicks", () => {
  it("orders by confidence, then soonest start, then input order; caps at limit", () => {
    const rows = [
      makeRow({ id: "listed-late", title: "Late music", confidence: "listed", startsAt: "2026-07-18T21:00:00+01:00" }),
      makeRow({ id: "confirmed", title: "Confirmed quiz", confidence: "confirmed", startsAt: "2026-07-18T20:00:00+01:00" }),
      makeRow({ id: "derived", title: "Early deal", confidence: "derived", startsAt: "2026-07-18T18:00:00+01:00" }),
      makeRow({ id: "untimed", title: "A quiz", confidence: "listed", startsAt: undefined }),
      makeRow({ id: "listed-early", title: "Listed quiz", confidence: "listed", startsAt: "2026-07-18T19:00:00+01:00" }),
    ];
    expect(rankTonightPicks(rows, 3).map((r) => r.id)).toEqual([
      "confirmed",
      "listed-early",
      "listed-late",
    ]);
  });
});
