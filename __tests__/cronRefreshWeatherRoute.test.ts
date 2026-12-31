import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Hermetic route test: no Supabase env (so the store is process-memory) and the
// Open-Meteo provider is driven through a stubbed global fetch — no live network.

import { forecastForPlan } from "@/lib/weatherForecast.server";
import { GET } from "@/app/api/cron/refresh-weather/route";
import { memoryWeatherSnapshotStore, __resetWeatherSnapshotStore } from "@/lib/weatherSnapshotStore";
import { LONDON_NIGHT_AREA_SLUGS } from "@/lib/nightAreas";

// A time ~1h in the past, in Open-Meteo's "YYYY-MM-DDTHH:MM" shape (the provider
// appends "Z"); guarantees observedAt < generatedAt for the contract.
function openMeteoTime(): string {
  return new Date(Date.now() - 3_600_000).toISOString().slice(0, 16);
}

function okPayload() {
  return {
    ok: true,
    status: 200,
    json: async () => LONDON_NIGHT_AREA_SLUGS.map((_, i) => ({
      current: { time: openMeteoTime(), apparent_temperature: 10 + i, weather_code: 1, wind_speed_10m: 10 },
      hourly: { precipitation_probability: [0, 90] },
    })),
  };
}

function req(auth?: string): Request {
  return new Request("https://pubmaxxing.com/api/cron/refresh-weather", {
    headers: auth ? { authorization: auth } : {},
  });
}

beforeEach(() => {
  __resetWeatherSnapshotStore();
  vi.stubEnv("CRON_SECRET", "test-secret");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("GET /api/cron/refresh-weather", () => {
  it("writes fresh observations to the store on success", async () => {
    const fetchWeather = vi.fn(async () => okPayload());
    vi.stubGlobal("fetch", fetchWeather);
    const res = await GET(req("Bearer test-secret"));
    expect(fetchWeather).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.written).toBe(LONDON_NIGHT_AREA_SLUGS.length);
    const snap = await memoryWeatherSnapshotStore.readSnapshot();
    expect(snap?.observations[0]?.precipitationProbabilityPct).toBe(90);
    expect(snap?.observations.map(({ nightArea, feelsLikeC }) => [nightArea, feelsLikeC]))
      .toEqual(LONDON_NIGHT_AREA_SLUGS.map((slug, i) => [slug, 10 + i]));
  });

  it("refreshes the week without promoting a partial or expired forecast", async () => {
    const now = Date.parse("2026-10-24T18:00:00Z");
    vi.useFakeTimers({ now });
    try {
      const rows = await okPayload().json();
      const time = Array.from({ length: 175 }, (_, i) => new Date(now + i * 3_600_000).toISOString().slice(0, 16));
      const hourly = {
        time, apparent_temperature: time.map(() => 16), weather_code: time.map(() => 0),
        precipitation_probability: time.map((_, i) => i === 9 ? 80 : 0),
      };
      for (const row of rows) row.hourly = hourly;
      const fetchWeather = vi.fn(async (url: string) => {
        expect(new URL(url).searchParams.get("forecast_hours")).toBe("175");
        return Response.json(rows);
      });
      vi.stubGlobal("fetch", fetchWeather);
      const response = await GET(req("Bearer test-secret"));
      expect(await response.json()).toMatchObject({ forecasts: 20, written: 20 });
      expect(fetchWeather).toHaveBeenCalledTimes(1);
      const slot = { startsAt: "2026-10-24T23:30:00Z", endsAt: "2026-10-25T03:00:00Z" };
      expect(await forecastForPlan("clapham", now, slot)).toMatchObject({ kind: "rainy" });
      const last = { startsAt: "2026-10-31T16:00:00Z", endsAt: "2026-10-31T18:00:00Z" };
      expect(await forecastForPlan("clapham", now, last)).toMatchObject({ kind: "warm-dry" });
      expect(await forecastForPlan("clapham", now, { ...last, endsAt: "2026-10-31T18:01:00Z" })).toBeNull();
      hourly.time[8] = "2026-10-25T03:00";
      const partial = await GET(req("Bearer test-secret"));
      expect(await partial.json()).toMatchObject({ forecasts: 0, written: 20 });
      expect(await forecastForPlan("clapham", now, slot)).toMatchObject({ kind: "rainy" });
      expect(await forecastForPlan("clapham", now + 86_400_000, last)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a short batch instead of assigning readings to the wrong areas", async () => {
    const rows = await okPayload().json();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(rows.slice(1))));
    const res = await GET(req("Bearer test-secret"));
    expect(res.status).toBe(502);
    expect(await memoryWeatherSnapshotStore.readSnapshot()).toBeNull();
  });

  it("502s and writes nothing when the provider is down (never fakes data)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })));
    const res = await GET(req("Bearer test-secret"));
    expect(res.status).toBe(502);
    expect(await memoryWeatherSnapshotStore.readSnapshot()).toBeNull();
  });
});
